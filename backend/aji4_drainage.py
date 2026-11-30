"""Trace a representative upstream runoff path on the precomputed Aji IV DEM grid."""
import math
from functools import lru_cache
from pathlib import Path

import numpy as np
from shapely.geometry import LineString

DRAINAGE_FILE = Path(__file__).resolve().parents[1] / 'data/aji4/runoff_drainage.npz'
KM_PER_DEGREE = 111.195


@lru_cache(maxsize=1)
def drainage_grid():
    with np.load(DRAINAGE_FILE, allow_pickle=False) as data:
        direction = data['direction']
        west, north, cell = data['origin']
        gate = data['gate'].tolist()
        neighbors = data['neighbors'].tolist()
    rows, cols = np.where(direction != -1)
    longitudes = west + (cols + .5) * cell
    latitudes = north - (rows + .5) * cell
    return direction, west, north, cell, gate, neighbors, rows, cols, longitudes, latitudes


def rounded_route(coords, max_trim):
    """Soften display corners while keeping the route within a grid cell."""
    result = [coords[0]]
    for left, middle, right in zip(coords, coords[1:], coords[2:]):
        incoming, outgoing = math.dist(left, middle), math.dist(middle, right)
        if min(incoming, outgoing) <= 0:
            continue
        trim = min(max_trim, .25 * incoming, .25 * outgoing)
        before = tuple(b + (a - b) * trim / incoming for a, b in zip(left, middle))
        after = tuple(b + (c - b) * trim / outgoing for b, c in zip(middle, right))
        for t in (0., .25, .5, .75, 1.):
            result.append(tuple((1 - t) ** 2 * a + 2 * t * (1 - t) * b + t ** 2 * c
                                for a, b, c in zip(before, middle, after)))
    result.append(coords[-1])
    return result


def runoff_path(origin, storm_lon, storm_lat, radius_km):
    if not DRAINAGE_FILE.is_file():
        return None

    direction, west, north, cell, gate, neighbors, rows, cols, longitudes, latitudes = drainage_grid()
    lon_scale = KM_PER_DEGREE * math.cos(math.radians(gate[1]))
    within_storm = ((longitudes - storm_lon) * lon_scale) ** 2 + ((latitudes - storm_lat) * KM_PER_DEGREE) ** 2 <= radius_km ** 2
    candidates = np.flatnonzero(within_storm)
    if not len(candidates):
        return None

    distance_sq = ((longitudes[candidates] - origin['longitude']) * lon_scale) ** 2 + (
        (latitudes[candidates] - origin['latitude']) * KM_PER_DEGREE) ** 2
    start = candidates[np.argmin(distance_sq)]
    row, col = int(rows[start]), int(cols[start])
    path = []
    for _ in range(direction.size):
        path.append((west + (col + .5) * cell, north - (row + .5) * cell))
        downstream = direction[row, col]
        if downstream == -2:
            path.append(gate)
            return rounded_route(list(LineString(path).simplify(cell * .48).coords), cell * .36)
        if downstream < 0:
            return None
        dr, dc = neighbors[downstream]
        row, col = row + dr, col + dc
    return None
