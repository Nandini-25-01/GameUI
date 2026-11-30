"""Exact scenario playback, population exposure and template inflow forecasts."""
import csv
import json
import math
import hashlib
import secrets
import time
from functools import lru_cache
from pathlib import Path

import numpy as np
from shapely.geometry import Point, shape
from shapely.strtree import STRtree

ROOT = Path(__file__).resolve().parents[1]
PACKAGE = ROOT / 'Aji4_cesium_starter_6Nov'
MANIFEST = json.loads((PACKAGE / 'scenarios.json').read_text())
SCENARIOS = {s['id']: s for s in MANIFEST['scenarios']}
VILLAGES = json.loads((ROOT / 'data/aji4/villages_metadata.json').read_text())
START = MANIFEST['recommended_start_hour']
END = MANIFEST['last_hour']
MODEL_VERSION = 'template-prefix-v1'


@lru_cache(maxsize=30)
def hydrograph(scenario_id):
    scenario = SCENARIOS[scenario_id]
    with (PACKAGE / scenario['hydrograph_csv']).open() as stream:
        return [{k: float(v) for k, v in row.items()} for row in csv.DictReader(stream)]


@lru_cache(maxsize=8)
def depths(scenario_id):
    return np.memmap(PACKAGE / SCENARIOS[scenario_id]['depth_bin'], dtype='<u2', mode='r',
                     shape=(MANIFEST['n_frames'], MANIFEST['n_cells']))


@lru_cache(maxsize=1)
def population_mapping():
    grid = json.loads((ROOT / 'public/data/aji4/population-grid.geojson').read_text())
    mesh = json.loads((PACKAGE / 'mesh_cells.geojson').read_text())['features']
    tree = STRtree([shape(f['geometry']) for f in mesh])
    cells = []
    for feature in grid['features']:
        p = feature['properties']
        point = Point(p['longitude'], p['latitude'])
        candidates = tree.query(point, predicate='intersects')
        index = min((int(mesh[int(i)]['properties']['cell']) for i in candidates), default=-1)
        cells.append({**p, 'meshCell': index})
    return cells


def frame_at(hour):
    if not math.isfinite(hour) or not START <= hour <= END:
        raise ValueError(f'Model hour must be within {START}–{END}')
    return int(math.floor(hour / MANIFEST['time_step_hours'] + 1e-9))


def scenario_for(flood, groups):
    if groups not in (1, 2, 3):
        raise ValueError('Only supplied gate groups 1, 2 and 3 are supported')
    found = next((s for s in SCENARIOS.values() if s['flood'] == flood and s['gates_open'] == groups), None)
    if not found:
        raise ValueError('Unknown flood event')
    return found


def exposure(scenario_id, frame, threshold_m=0.1):
    """Cell-centre exposure at an explicit training threshold, not a fatality rule."""
    if not math.isfinite(threshold_m) or threshold_m <= 0:
        raise ValueError('Exposure threshold must be positive')
    values = depths(scenario_id)[frame]
    results = []
    for village in VILLAGES:
        cells = [p for p in population_mapping() if p['villageId'] == village['id']]
        covered = [p for p in cells if p['meshCell'] >= 0]
        wet = [p for p in covered if values[p['meshCell']] >= threshold_m * 100]
        unknown = math.fsum(p['population'] for p in cells if p['meshCell'] < 0)
        results.append({**village, 'floodDepth': max((float(values[p['meshCell']]) / 100 for p in covered), default=None),
            'exposedPopulation': math.fsum(p['population'] for p in wet),
            'unknownPopulation': unknown, 'coveredPopulation': math.fsum(p['population'] for p in covered),
            'status': 'FLOODED' if wet else 'UNKNOWN' if unknown else 'No exposure at threshold',
            'casualties': None, 'evacuated': None})
    return results


def forecast(observations, exclude_flood=None):
    """Fit amplitude to observed prefix only; templates are the training library."""
    if not observations:
        raise ValueError('At least one inflow observation is required')
    hours = np.array([o['hour'] for o in observations], dtype=float)
    flows = np.array([o['inflowM3s'] for o in observations], dtype=float)
    if not np.isfinite(hours).all() or not np.isfinite(flows).all() or (flows < 0).any():
        raise ValueError('Observations must be finite with non-negative inflow')
    if (np.diff(hours) <= 0).any() or hours[0] < START or hours[-1] >= END:
        raise ValueError('Observation times must increase within the playable period, before hour 90')
    templates = {}
    for s in SCENARIOS.values():
        if s['flood'] == exclude_flood or s['flood'] in templates:
            continue
        templates[s['flood']] = hydrograph(s['id'])
    fits = []
    for flood, rows in templates.items():
        t = np.array([r['hour'] for r in rows])
        y = np.array([r['reservoir_inflow_m3s'] for r in rows])
        prefix = np.interp(hours, t, y)
        scale = float(np.clip(np.dot(prefix, flows) / max(1, np.dot(prefix, prefix)), .25, 4))
        mse = float(np.mean((prefix * scale - flows) ** 2))
        fits.append((mse, flood, t, y * scale))
    fits.sort(key=lambda fit: (fit[0], fit[1]))
    selected = fits[:3]
    weights = np.array([1 / (1 + fit[0]) for fit in selected]); weights /= weights.sum()
    timeline = selected[0][2]
    prediction = sum(w * fit[3] for w, fit in zip(weights, selected))
    points = [{'hour': float(t), 'inflowM3s': float(q)} for t, q in zip(timeline, prediction) if t > hours[-1]]
    peak = max(points, key=lambda p: p['inflowM3s'])
    return {'model': MODEL_VERSION, 'kind': 'prototype_forecast', 'asOfHour': float(hours[-1]),
        'points': points, 'peakM3s': peak['inflowM3s'], 'peakHour': peak['hour'],
        'hoursToPeak': peak['hour'] - float(hours[-1]), 'trainingEvents': len(templates),
        'matchedTemplates': [fit[1] for fit in selected],
        'limitations': 'Small template library; not calibrated for arbitrary rainfall. Early flat observations can be ambiguous. No probabilistic confidence interval.'}


def run_forecast(flood, hour):
    s = scenario_for(flood, 3)
    rows = hydrograph(s['id'])
    observations = [{'hour': r['hour'], 'inflowM3s': r['reservoir_inflow_m3s']}
                    for r in rows if START <= r['hour'] <= min(hour, END - .5)]
    # Hold this entire event out, including its alternative gate runs.
    return forecast(observations, exclude_flood=flood)


@lru_cache(maxsize=30)
def exposure_curve(scenario_id):
    data = depths(scenario_id)
    cells = [p for p in population_mapping() if p['meshCell'] >= 0]
    weights = np.array([p['population'] for p in cells])
    indices = np.array([p['meshCell'] for p in cells], dtype=int)
    return (data[:, indices] >= 10) @ weights


@lru_cache(maxsize=30)
def comparison(scenario_id):
    """A decision-table row. Outside-mesh residents remain unknown, never safe."""
    start = frame_at(START)
    cells = [p for p in population_mapping() if p['meshCell'] >= 0]
    weights = np.array([p['population'] for p in cells])
    data = depths(scenario_id)[start:, [p['meshCell'] for p in cells]]
    wet = data >= 10
    total = wet @ weights
    peak_index = int(total.argmax())
    villages = []
    for village in VILLAGES:
        mask = np.array([p['villageId'] == village['id'] for p in cells])
        village_wet = wet[:, mask]
        series = village_wet @ weights[mask]
        arrivals = np.flatnonzero(village_wet.any(axis=1))
        villages.append({'id': village['id'], 'name': village['name'],
            'peakExposedPopulation': float(series.max()),
            'exposedAtPeakPopulation': float(series[peak_index]),
            'everExposedPopulation': float(weights[mask][village_wet.any(axis=0)].sum()),
            'firstExposureHour': float(START + arrivals[0] * MANIFEST['time_step_hours']) if len(arrivals) else None,
            'maxDepthAtPopulationCellsM': float(data[:, mask].max()) / 100 if mask.any() else None,
            'unknownPopulation': math.fsum(p['population'] for p in population_mapping()
                if p['villageId'] == village['id'] and p['meshCell'] < 0)})
    return {'scenarioId': scenario_id, 'flood': SCENARIOS[scenario_id]['flood'],
        'gateGroups': SCENARIOS[scenario_id]['gates_open'],
        'peakReleaseM3s': max(r['dam_release_m3s'] for r in hydrograph(scenario_id)[start:]),
        'initialExposedPopulation': float(total[0]), 'peakExposedPopulation': float(total.max()),
        'peakExposureHour': float(START + peak_index * MANIFEST['time_step_hours']),
        'everExposedPopulation': float(weights[wet.any(axis=0)].sum()),
        # Hold each sample to the next frame. The final sample has no duration.
        'exposurePersonHours': float(total[:-1].sum() * MANIFEST['time_step_hours']),
        'unknownPopulation': math.fsum(p['population'] for p in population_mapping() if p['meshCell'] < 0),
        'villages': villages, 'thresholdM': .1,
        'metric': 'peak simultaneous exposure >= 0.1 m in covered population cells'}


def exercise_event(seed):
    """Stable replay mapping, independent of gate choice and Python random versions."""
    if isinstance(seed, bool) or not isinstance(seed, int) or not 0 <= seed <= 4294967295:
        raise ValueError('Seed must be an integer between 0 and 4294967295')
    events = sorted({s['flood'] for s in SCENARIOS.values()})
    digest = hashlib.sha256(f'aji4-challenge-v1:{seed}'.encode()).digest()
    return events[int.from_bytes(digest[:8], 'big') % len(events)]


def initial_exercise(flood=None, groups=3, seed=None):
    seed = secrets.randbits(32) if seed is None else seed
    selected = exercise_event(seed)
    state = initial_state(selected if flood is None else flood, groups)
    state.update(seed=seed, exerciseMode='challenge' if flood is None else 'practice',
                 exerciseVersion='aji4-challenge-v1')
    return state


@lru_cache(maxsize=10)
def exercise_outlook(flood):
    """Select unscaled analogues using only observations through the decision hour.

    Retain all ties at the third-closest prefix. These are saved-case stress tests,
    not probability samples. Each case retains its own hydraulic initial conditions.
    """
    observed_rows = [r for r in hydrograph(scenario_for(flood, 3)['id']) if r['hour'] <= START]
    hours = np.array([r['hour'] for r in observed_rows])
    observed = np.array([r['reservoir_inflow_m3s'] for r in observed_rows])
    candidates = []
    for event in sorted({s['flood'] for s in SCENARIOS.values()}):
        rows = hydrograph(scenario_for(event, 3)['id'])
        prefix = np.interp(hours, [r['hour'] for r in rows], [r['reservoir_inflow_m3s'] for r in rows])
        candidates.append((float(np.sqrt(np.mean((prefix - observed) ** 2))), event, rows))
    candidates.sort(key=lambda item: (item[0], item[1]))
    cutoff = candidates[min(2, len(candidates) - 1)][0]
    selected = [c for c in candidates if c[0] <= cutoff + 1e-6]
    future = [[r for r in rows if r['hour'] > START] for _, _, rows in selected]
    values = np.array([[r['reservoir_inflow_m3s'] for r in rows] for rows in future])
    median = np.median(values, axis=0)
    points = [{'hour': r['hour'], 'inflowM3s': float(median[i]),
               'minM3s': float(values[:, i].min()), 'maxM3s': float(values[:, i].max())}
              for i, r in enumerate(future[0])]
    peaks = [max(rows, key=lambda r: r['reservoir_inflow_m3s']) for rows in future]
    peak = max(points, key=lambda p: p['inflowM3s'])
    return {'model': 'saved-prefix-analogues-v1', 'kind': 'library_outlook', 'asOfHour': START,
        'points': points, 'peakM3s': peak['inflowM3s'], 'peakHour': peak['hour'],
        'hoursToPeak': peak['hour'] - START, 'caseCount': len(selected),
        'peakRangeM3s': [min(r['reservoir_inflow_m3s'] for r in peaks), max(r['reservoir_inflow_m3s'] for r in peaks)],
        'hoursToPeakRange': [min(r['hour'] for r in peaks) - START, max(r['hour'] for r in peaks) - START],
        'observations': [{'hour': r['hour'], 'inflowM3s': r['reservoir_inflow_m3s']} for r in observed_rows],
        'caseIds': [event for _, event, _ in selected],
        'prefixRmseM3s': [error for error, _, _ in selected],
        'selection': 'Three closest unscaled inflow prefixes through hour 10, including all cutoff ties',
        'limitations': 'Saved-case range, not a confidence interval or event probabilities. Cases retain their own initial conditions. No scaled inflows or new hydraulic results.'}


@lru_cache(maxsize=10)
def decision_table(flood):
    return [comparison(scenario_for(flood, groups)['id']) for groups in (1, 2, 3)]


@lru_cache(maxsize=10)
def library_review(flood):
    """Unweighted exposure stress test selected before any future observations."""
    outlook = exercise_outlook(flood)
    cases = [{'flood': event, 'settings': decision_table(event)} for event in outlook['caseIds']]
    settings = []
    for groups in (1, 2, 3):
        peaks = [case['settings'][groups - 1]['peakExposedPopulation'] for case in cases]
        excess = [peak - min(s['peakExposedPopulation'] for s in case['settings'])
                  for peak, case in zip(peaks, cases)]
        settings.append({'gateGroups': groups, 'minPeakExposedPopulation': min(peaks),
            'maxPeakExposedPopulation': max(peaks), 'maxExcessExposedPopulation': max(excess),
            'lowestExposureCaseCount': sum(math.isclose(e, 0, abs_tol=1e-6) for e in excess)})
    return {'caseCount': len(cases), 'settings': settings, 'cases': cases,
        'selection': outlook['selection'], 'probabilities': None, 'overallSafetyRating': None,
        'limitations': 'Library stress test only; counts are not probabilities. Downstream exposure does not assess reservoir safety, evacuation or fatalities.'}


def initial_state(flood, groups=3):
    scenario_for(flood, groups)
    return {'version': 0, 'flood': flood, 'gateGroups': groups, 'phase': 'OBSERVATION',
        'hour': START, 'observationSeconds': 0., 'paused': False, 'peakExposedPopulation': 0.}


def next_state(state, action, dt_seconds):
    """Pure transition; HTTP layer serializes and validates state versions."""
    if not math.isfinite(dt_seconds) or not 0 <= dt_seconds <= 5:
        raise ValueError('Time increment must be between 0 and 5 real seconds')
    new = dict(state)
    if action.get('gateGroups') is not None:
        if new['phase'] != 'OBSERVATION':
            raise ValueError('Gate setting is locked during this fixed-gate scenario')
        scenario_for(new['flood'], action['gateGroups'])
        new['gateGroups'] = action['gateGroups']
    if action.get('paused') is not None:
        new['paused'] = action['paused']
    if action.get('execute') and new['phase'] == 'OBSERVATION':
        new['phase'] = 'RESOLUTION'
    if not new['paused']:
        if new['phase'] == 'OBSERVATION':
            new['observationSeconds'] = min(60, new['observationSeconds'] + dt_seconds)
            if new['observationSeconds'] >= 60:
                new['phase'] = 'RESOLUTION'
        elif new['phase'] == 'RESOLUTION':
            new['hour'] = min(END, new['hour'] + dt_seconds * (END - START) / 30)
            if new['hour'] >= END:
                new['phase'] = 'DEBRIEF'
    scenario = scenario_for(new['flood'], new['gateGroups'])
    curve = exposure_curve(scenario['id'])
    begin, end = frame_at(state['hour']), frame_at(new['hour'])
    new['peakExposedPopulation'] = max(new['peakExposedPopulation'], float(curve[begin:end + 1].max()))
    new['version'] += 1
    return new


def snapshot(state):
    scenario = scenario_for(state['flood'], state['gateGroups'])
    frame = frame_at(state['hour'])
    row = hydrograph(scenario['id'])[frame]
    villages = exposure(scenario['id'], frame)
    exposed = math.fsum(v['exposedPopulation'] for v in villages)
    unknown = math.fsum(v['unknownPopulation'] for v in villages)
    result = {**state, 'modelHour': frame * .5, 'frame': frame, 'scenarioId': scenario['id'],
        'inflowM3s': row['reservoir_inflow_m3s'], 'releaseM3s': row['dam_release_m3s'],
        'floodedAreaKm2': row['flooded_area_km2'], 'villages': villages,
        'exposedPopulation': exposed, 'unknownPopulation': unknown,
        'fatalities': None, 'evacuated': None, 'reservoirLevelM': None,
        'thresholdM': .1, 'sampling': 'population-cell-centre to hydraulic cell',
        'depthUrl': f"/api/aji4/depth/{scenario['id']}.bin",
        'peakExposedPopulation': max(state['peakExposedPopulation'], exposed),
        'story': {'title': 'Observe the inflow' if state['phase'] == 'OBSERVATION' else
                  'Your decision is unfolding' if state['phase'] == 'RESOLUTION' else 'Review your decision',
            'message': 'You operate Aji 4. Inspect the forecast and population distribution; choose one of the supplied gate-group settings. The model is held at hour 10 until your decision. Residual startup water is already present; exposure is not necessarily caused by your choice.' if state['phase'] == 'OBSERVATION' else
              'Follow the release and population exposed to at least 0.1 m of water. One full scenario plays over 30 seconds. Gate groups are fixed for this supplied run.' if state['phase'] == 'RESOLUTION' else
              'Compare peak simultaneous exposure for the same flood under each gate setting. This is exposure, not fatalities. Evacuation, reservoir safety and loss of life are not modelled here.'}}
    if state['phase'] == 'DEBRIEF':
        result['comparison'] = decision_table(state['flood'])
        result['decisionReview'] = library_review(state['flood'])
    return result
