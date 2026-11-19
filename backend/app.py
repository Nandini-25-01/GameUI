"""Run: python -m uvicorn backend.app:app --host 127.0.0.1 --port 8000."""
import threading
import time
import uuid
from typing import Annotated

from fastapi import FastAPI, HTTPException
from pydantic import BaseModel, ConfigDict, Field
from .engine import (MANIFEST, SCENARIOS, START, END, hydrograph, initial_state,
                     next_state, snapshot, forecast, run_forecast, exposure, frame_at)

app = FastAPI(title='Aji 4 training game', version='1.0.0')
runs = {}
lock = threading.RLock()

class StrictModel(BaseModel):
    model_config = ConfigDict(extra='forbid', allow_inf_nan=False)

class CreateRun(StrictModel):
    flood: str = 'S303'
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
    state = bad_request(initial_state, request.flood, request.gateGroups)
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
    return {'runId': run_id, 'state': view, 'forecast': run_forecast(request.flood, START)}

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
