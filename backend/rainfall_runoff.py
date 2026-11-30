"""Experimental Aji IV storm runoff routed to the reservoir."""
import json
import math
from functools import lru_cache
from pathlib import Path

from shapely.affinity import affine_transform
from shapely.geometry import Point, shape
from .aji4_drainage import KM_PER_DEGREE, runoff_path

CATCHMENT_FILE = Path(__file__).resolve().parents[1] / 'public/data/aji4/catchment.geojson'
RUNOFF_FRACTION = 0.35
TRAVEL_SPEED_KMH = 5.0
STORAGE_HOURS = 3.0
STEP_HOURS = 0.5


@lru_cache(maxsize=1)
def catchment_geometry():
    feature = json.loads(CATCHMENT_FILE.read_text())['features'][0]
    dam_lon = feature['properties']['dam_lon']
    dam_lat = feature['properties']['dam_lat']
    lon_scale = KM_PER_DEGREE * math.cos(math.radians(dam_lat))
    # Use a local kilometre grid with the dam at (0, 0).
    basin = affine_transform(shape(feature['geometry']), [
        lon_scale, 0, 0, KM_PER_DEGREE, -dam_lon * lon_scale, -dam_lat * KM_PER_DEGREE
    ])
    return basin, dam_lon, dam_lat, lon_scale


def rainfall_hydrograph(*, longitude, latitude, intensityMmHr, durationHours, radiusKm):
    """Clip a uniform storm to the basin, then lag and attenuate its runoff."""
    basin, dam_lon, dam_lat, lon_scale = catchment_geometry()
    center = Point((longitude - dam_lon) * lon_scale, (latitude - dam_lat) * KM_PER_DEGREE)
    wet_area = basin.intersection(center.buffer(radiusKm, quad_segs=32))
    overlap_km2 = wet_area.area
    effective_volume_m3 = intensityMmHr * durationHours * overlap_km2 * 1000 * RUNOFF_FRACTION
    has_runoff = effective_volume_m3 > 0
    runoff_origin = wet_area.centroid if has_runoff else None
    lag_hours = math.hypot(runoff_origin.x, runoff_origin.y) / TRAVEL_SPEED_KMH if runoff_origin is not None else 0
    origin_coordinates = None if runoff_origin is None else {
        'longitude': dam_lon + runoff_origin.x / lon_scale,
        'latitude': dam_lat + runoff_origin.y / KM_PER_DEGREE,
    }
    path = runoff_path(origin_coordinates, longitude, latitude, radiusKm) if origin_coordinates else None
    peak_hour = lag_hours + durationHours if has_runoff else None
    runoff_rate = effective_volume_m3 / (durationHours * 3600)

    # Exact solution for a constant pulse through a linear reservoir, followed
    # by exponential recession. The peak occurs at the end of the delayed pulse.
    def inflow_at(hour):
        rain_hours = max(0, min(durationHours, hour - lag_hours))
        recession_hours = max(0, hour - lag_hours - durationHours)
        return runoff_rate * -math.expm1(-rain_hours / STORAGE_HOURS) * math.exp(-recession_hours / STORAGE_HOURS)

    last_hour = lag_hours + durationHours + 8 * STORAGE_HOURS
    hours = [step * STEP_HOURS for step in range(math.ceil(last_hour / STEP_HOURS) + 1)]
    if peak_hour is not None and peak_hour not in hours:
        hours.append(peak_hour)
        hours.sort()

    return {
        'model': 'aji4-rainfall-runoff-v1',
        'kind': 'prototype_rainfall_runoff',
        'storm': {'longitude': longitude, 'latitude': latitude, 'intensityMmHr': intensityMmHr,
                  'durationHours': durationHours, 'radiusKm': radiusKm},
        'catchmentOverlapKm2': overlap_km2,
        'runoffVolumeM3': effective_volume_m3,
        'runoffOrigin': origin_coordinates,
        'runoffPath': path,
        'travelLagHours': lag_hours if has_runoff else None,
        'hoursToPeak': peak_hour,
        'peakM3s': inflow_at(peak_hour) if has_runoff else 0.0,
        'points': [{'hour': hour, 'inflowM3s': inflow_at(hour)} for hour in hours],
        'assumptions': {'runoffFraction': RUNOFF_FRACTION, 'travelSpeedKmHr': TRAVEL_SPEED_KMH,
                        'storageHours': STORAGE_HOURS, 'baseflowM3s': 0},
    }
