"""Aji IV HBV storm records and ensemble runoff estimates for the landscape preview."""
import csv
from functools import lru_cache
from pathlib import Path

import numpy as np
from shapely.geometry import Point

from .aji4_drainage import KM_PER_DEGREE, runoff_path
from .rainfall_runoff import catchment_geometry

PACKAGE = Path(__file__).resolve().parents[1] / 'Aji4_HBV_package'
DEFAULT_EVENT = 'flood_T050_tc24_r44_m05'
PARAMETERS = ('FC', 'BETA', 'PERC', 'UZL', 'K0', 'K1', 'K2')


@lru_cache(maxsize=1)
def event_manifest():
    manifest = PACKAGE / 'scenarios/manifest.csv'
    if not manifest.is_file():
        return {}
    with manifest.open(newline='') as stream:
        return {row['scenario_id']: row for row in csv.DictReader(stream)}


def event_label(row):
    kind = 'Compound storm' if row['kind'] == 'compound' else 'Design storm'
    return f"{kind} · {row['return_period_yr']}-year"


def catalogue():
    return [{'id': event, 'label': event_label(row), 'peakM3s': float(row['peak_m3s']),
             'stormRainMm': float(row['storm_rain_mm'])} for event, row in event_manifest().items()]


def supports_custom_storms():
    return (PACKAGE / 'ensembles_npz/aji4_bootstrap_76yr.npz').is_file()


def describe_storm(rain, inflow, **metadata):
    peak = int(np.argmax(inflow))
    maximum = float(inflow[peak])
    rain_peak_hour = int(np.argmax(rain))
    significant_rain = np.flatnonzero(rain >= max(float(rain[rain_peak_hour]) * .05, 1e-8))
    start = int(significant_rain[0]) if len(significant_rain) else 0
    baseline = float(inflow[start])
    rise = baseline + .05 * max(0, maximum - baseline)
    rising = np.flatnonzero(inflow[start:peak + 1] > rise)
    arrival = start + int(rising[0]) if len(rising) else start
    return {**metadata, 'startHour': start, 'arrivalHour': arrival,
            'peakHour': peak, 'hoursToPeak': max(0, peak - start),
            'peakM3s': maximum, 'totalRainMm': float(np.sum(rain)), 'endHour': len(rain) - 1,
            'points': [{'hour': hour, 'rainMmHr': float(p), 'inflowM3s': float(q)}
                       for hour, (p, q) in enumerate(zip(rain, inflow, strict=True))]}


@lru_cache(maxsize=8)
def design_storm(event):
    row = event_manifest()[event]
    folder = PACKAGE / 'scenarios'
    with (folder / f'{event}.csv').open(newline='') as flow_file, \
            (folder / 'precip' / f'{event}_precip.csv').open(newline='') as rain_file:
        records = list(zip(csv.DictReader(rain_file), csv.DictReader(flow_file), strict=True))
    if any(p['datetime'] != q['datetime'] for p, q in records):
        raise ValueError('HBV rainfall and inflow timestamps are misaligned')
    rain = np.array([float(p['precip_mm_h']) for p, _ in records])
    inflow = np.array([float(q['lateral_inflow_m3s']) for _, q in records])
    return describe_storm(rain, inflow, id=event, label=event_label(row), kind='hbv_design',
                          model='Aji IV HBV · supplied hourly design storm',
                          ensemblePeakP10=float(row['ensemble_peak_p10']), ensemblePeakP90=float(row['ensemble_peak_p90']))


@lru_cache(maxsize=1)
def ensemble():
    # Read numeric arrays only. The archive contains unrelated object arrays.
    with np.load(PACKAGE / 'ensembles_npz/aji4_bootstrap_76yr.npz', allow_pickle=False) as data:
        return float(data['area_km2']), {key: data[f'param_{key}'] for key in PARAMETERS}


def runoff_ensemble(rain, area, parameters):
    """Daily capped soil accounting, hourly recharge routing as in scen_aji4.py."""
    fc, beta = (parameters[key] for key in ('FC', 'BETA'))
    soil = .5 * fc  # standard HBV initialization for a stand-alone storm
    storage_fast = np.zeros_like(fc)
    storage_slow = np.zeros_like(fc)
    perc_rate = parameters['PERC'] / 24
    k0, k1, k2 = (1 - (1 - parameters[key]) ** (1 / 24) for key in ('K0', 'K1', 'K2'))
    flows = np.zeros((len(fc), len(rain)))
    for day in range(0, len(rain), 24):
        hourly = rain[day:day + 24]
        total = hourly.sum()
        recharge = total * np.clip(soil / fc, 0, 1) ** beta
        soil = soil + total - recharge
        overflow = np.maximum(0, soil - fc)
        soil = soil - overflow
        recharge += overflow
        # No evapotranspiration forcing is supplied for a player-designed event.
        for hour, weight in enumerate(hourly / total if total else hourly, day):
            storage_fast += recharge * weight
            percolation = perc_rate * (1 - np.exp(-storage_fast / (perc_rate + 1e-6)))
            storage_fast -= percolation
            storage_slow += percolation
            quickflow = k0 * np.maximum(0, storage_fast - parameters['UZL']) + k1 * storage_fast
            quickflow *= np.minimum(1, storage_fast / (quickflow + 1e-8))
            storage_fast -= quickflow
            baseflow = k2 * storage_slow
            storage_slow -= baseflow
            flows[:, hour] = quickflow + baseflow
    time = np.arange(24) + .5  # the package's 24 h triangular routing selection
    kernel = 1 - np.abs(2 * time / 24 - 1)
    kernel /= kernel.sum()
    return np.array([np.convolve(flow, kernel)[:len(rain)] for flow in flows]) * area / 3.6


def storm_geometry(storm):
    basin, dam_lon, dam_lat, lon_scale = catchment_geometry()
    lon, lat, radius = (storm[key] for key in ('longitude', 'latitude', 'radiusKm'))
    center = Point((lon - dam_lon) * lon_scale, (lat - dam_lat) * KM_PER_DEGREE)
    overlap = basin.intersection(center.buffer(radius, quad_segs=32))
    if overlap.is_empty or overlap.area <= 0:
        return 0., None
    centroid = overlap.centroid
    origin = {'longitude': dam_lon + centroid.x / lon_scale, 'latitude': dam_lat + centroid.y / KM_PER_DEGREE}
    return overlap.area, runoff_path(origin, lon, lat, radius)


def custom_storm(storm):
    area, parameters = ensemble()
    overlap, path = storm_geometry(storm)
    duration = storm['durationHours']
    # A local mm/h intensity becomes an equivalent catchment-average depth.
    rain = np.clip(duration - np.arange(168), 0, 1) * storm['intensityMmHr'] * min(1, overlap / area)
    flows = runoff_ensemble(rain, area, parameters)
    p10, median, p90 = np.percentile(flows, [10, 50, 90], axis=0)
    peak_p10, peak_p90 = np.percentile(flows.max(axis=1), [10, 90])
    result = describe_storm(rain, median, id='custom', label='Custom HBV storm', kind='hbv_custom',
                            model='Aji IV HBV · 50-member ensemble median', storm=storm,
                            catchmentOverlapKm2=overlap, runoffPath=path if np.any(median) else None,
                            ensemblePeakP10=float(peak_p10), ensemblePeakP90=float(peak_p90))
    for point, lower, upper in zip(result['points'], p10, p90, strict=True):
        point.update(p10M3s=float(lower), p90M3s=float(upper))
    return result


def attach_design_location(hydrology, storm):
    _, path = storm_geometry(storm)
    return {**hydrology, 'storm': storm, 'runoffPath': path}
