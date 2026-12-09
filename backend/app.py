"""Run: python -m uvicorn backend.app:app --host 127.0.0.1 --port 8000."""
import threading
import time
import uuid
from pathlib import Path
from typing import Annotated

from fastapi import FastAPI, HTTPException
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, ConfigDict, Field
from .engine import (MANIFEST, SCENARIOS, START, END,
                     next_state, snapshot, forecast, exposure, frame_at,
                     initial_exercise, exercise_outlook, decision_table)
from .hbv import (DEFAULT_EVENT, attach_design_location, catalogue, custom_storm,
                  design_storm, storm_geometry, supports_custom_storms)
from .rainfall_runoff import rainfall_hydrograph

app = FastAPI(title='Aji 4 training game', version='1.0.0')
runs = {}
lock = threading.RLock()

class StrictModel(BaseModel):
    model_config = ConfigDict(extra='forbid', allow_inf_nan=False)

class CreateRun(StrictModel):
    flood: str | None = None
    seed: Annotated[int, Field(strict=True, ge=0, le=4294967295)] | None = None
    gateGroups: Annotated[int, Field(strict=True, ge=1, le=3)] = 3

class Action(StrictModel):
    gateGroups: Annotated[int, Field(strict=True, ge=1, le=3)] | None = None
    execute: bool = False
    paused: bool | None = None

class Step(StrictModel):
    expectedVersion: Annotated[int, Field(strict=True, ge=0)]
    dtSeconds: float = Field(default=0, ge=0, le=5)
    action: Action = Field(default_factory=Action)

class Observation(StrictModel):
    hour: float
    inflowM3s: float = Field(ge=0)

class ForecastRequest(StrictModel):
    observations: list[Observation] = Field(min_length=1, max_length=181)

class StormLocation(StrictModel):
    longitude: float = Field(ge=-180, le=180)
    latitude: float = Field(ge=-90, le=90)
    radiusKm: float = Field(default=4.3, ge=.1, le=50)

class RainfallForecastRequest(StormLocation):
    intensityMmHr: float = Field(ge=0, le=300)
    durationHours: float = Field(default=3, ge=.5, le=72)

class FloodRequest(StrictModel):
    scenarioId: str
    hour: float = Field(ge=START, le=END)


def bad_request(fn, *args):
    try:
        return fn(*args)
    except (ValueError, KeyError) as error:
        raise HTTPException(422, str(error)) from error

@app.get('/api/v1/health')
def health():
    return {'status': 'ok', 'mode': 'precomputed hydraulic scenarios', 'fatalityModel': None}

@app.get('/api/v1/scenarios')
def scenarios():
    events = {s['flood']: {'id': s['flood'], 'description': s['about'],
        'referencePeakM3s': s['inflow_peak_m3s']} for s in SCENARIOS.values()}
    return {'events': list(events.values()), 'gateGroups': [1, 2, 3], 'startHour': START,
        'endHour': END, 'gateMeaning': 'Supplied model groups; not percentages of the 57 physical gates',
        'initialConditions': 'Use supplied HEC-RAS conditions; no live reservoir level supplied',
        'source': 'Bhanu Shandilya / Aji-4 project HEC-RAS package, 6 Nov 2026'}

@app.post('/api/v1/hydrograph/predict')
def predict(request: ForecastRequest):
    return bad_request(forecast, [o.model_dump() for o in request.observations])

@app.post('/api/v1/hydrograph/from-rainfall')
def predict_from_rainfall(request: RainfallForecastRequest):
    return rainfall_hydrograph(**request.model_dump())

@app.post('/api/v1/runoff-path')
def map_runoff(request: StormLocation):
    _, path = bad_request(storm_geometry, request.model_dump())
    return {'runoffPath': path}

@app.get('/api/v1/hbv/scenarios')
def hbv_scenarios():
    events = catalogue()
    default = next((event for event in events if event['id'] == DEFAULT_EVENT), events[0] if events else None)
    return {'events': events, 'defaultEvent': default['id'] if default else None,
            'supportsCustomStorms': supports_custom_storms()}

@app.get('/api/v1/hbv/scenarios/{event_id}')
def hbv_scenario(event_id: str):
    return bad_request(design_storm, event_id)

@app.post('/api/v1/hbv/scenarios/{event_id}/preview')
def hbv_scenario_preview(event_id: str, request: StormLocation):
    return bad_request(attach_design_location, hbv_scenario(event_id), request.model_dump())

@app.post('/api/v1/hbv/from-rainfall')
def hbv_from_rainfall(request: RainfallForecastRequest):
    if not supports_custom_storms():
        raise HTTPException(503, 'HBV calibration package unavailable')
    return bad_request(custom_storm, request.model_dump())

@app.post('/api/v1/inundation/evaluate')
def inundation(request: FloodRequest):
    if request.scenarioId not in SCENARIOS:
        raise HTTPException(422, 'Unsupported scenario')
    frame = frame_at(request.hour)
    return {'scenarioId': request.scenarioId, 'frame': frame, 'hour': frame * .5,
        'depthUrl': f'/api/aji4/depth/{request.scenarioId}.bin', 'units': 'centimetres',
        'format': 'uint16 little-endian; frame*nCells+cell', 'nCells': MANIFEST['n_cells'],
        'meshUrl': '/api/aji4/mesh_cells.geojson', 'villages': exposure(request.scenarioId, frame),
        'fatalities': None}

@app.post('/api/v1/runs')
def create(request: CreateRun):
    state = bad_request(initial_exercise, request.flood, request.gateGroups, request.seed)
    with lock:
        now = time.monotonic()
        for key in list(runs):
            if now - runs[key]['touched'] > 7200:
                del runs[key]
        if len(runs) >= 100:
            raise HTTPException(503, 'Run capacity reached')
        run_id = uuid.uuid4().hex
        view = snapshot(state)
        state['peakExposedPopulation'] = view['peakExposedPopulation']
        runs[run_id] = {'state': state, 'touched': now}
    outlook = exercise_outlook(state['flood'])
    # The UI needs the range, not the names of the cases behind a blind exercise.
    public_outlook = {k: v for k, v in outlook.items() if k not in ('caseIds', 'prefixRmseM3s')}
    return {'runId': run_id, 'state': view, 'forecast': public_outlook}

@app.get('/api/v1/training/decision-table')
def training_decision_table():
    events = sorted({s['flood'] for s in SCENARIOS.values()})
    return {'thresholdM': .1, 'startHour': START, 'endHour': END,
        'rows': [row for event in events for row in decision_table(event)],
        'limitations': 'Saved hydraulic runs and covered population only. Initial flooding is included. No probabilities, reservoir safety rating, evacuation or fatalities.'}

@app.get('/api/v1/runs/{run_id}')
def get_run(run_id: str):
    with lock:
        run = runs.get(run_id)
        if not run:
            raise HTTPException(404, 'Run unavailable; start a new run')
        return {'runId': run_id, 'state': snapshot(run['state'])}

@app.post('/api/v1/runs/{run_id}/step')
def step(run_id: str, request: Step):
    with lock:
        run = runs.get(run_id)
        if not run:
            raise HTTPException(404, 'Run unavailable; start a new run')
        if run['state']['version'] != request.expectedVersion:
            raise HTTPException(409, 'Stale state version; fetch the current run before retrying')
        state = bad_request(next_state, run['state'], request.action.model_dump(), request.dtSeconds)
        view = snapshot(state)
        state['peakExposedPopulation'] = view['peakExposedPopulation']
        run.update(state=state, touched=time.monotonic())
        return {'runId': run_id, 'state': view}


# Mount after the API routes so requests to /api/v1 still reach their handlers.
frontend = Path(__file__).resolve().parents[1] / 'dist'
if (frontend / 'index.html').is_file():
    app.mount('/', StaticFiles(directory=frontend, html=True), name='game')
