"""Build the compact Aji IV drainage grid from the repository DEM."""
import heapq
import json
import math
from pathlib import Path

import numpy as np
import rasterio
from rasterio.features import geometry_mask
from rasterio.transform import from_origin, rowcol
from rasterio.warp import Resampling, reproject
from shapely.geometry import shape

ROOT = Path(__file__).resolve().parents[1]
DEM = ROOT / 'data/aji4/corrected_dem.tif'
CATCHMENT = ROOT / 'public/data/aji4/catchment.geojson'
OUTPUT = ROOT / 'data/aji4/runoff_drainage.npz'
CELL_DEGREES = .00081  # about 90 m north–south
NEIGHBORS = ((-1, 0), (0, 1), (1, 0), (0, -1), (-1, 1), (1, 1), (1, -1), (-1, -1))


def drainage_directions(elevation, outlet, longitude_scale):
    """Fill from the outlet, then use steepest descent on the filled surface."""
    height, width = elevation.shape
    direction = np.full(elevation.shape, -1, dtype=np.int8)
    filled = np.full(elevation.shape, np.inf)
    filled[outlet] = elevation[outlet]
    direction[outlet] = -2
    queue = [(filled[outlet], 0., *outlet)]
    distances = [math.hypot(dr, dc * longitude_scale) for dr, dc in NEIGHBORS]

    while queue:
        level, distance, row, col = heapq.heappop(queue)
        for index, (dr, dc) in enumerate(NEIGHBORS):
            r, c = row - dr, col - dc
            if 0 <= r < height and 0 <= c < width and direction[r, c] == -1 and math.isfinite(elevation[r, c]):
                filled[r, c] = max(level, elevation[r, c])
                direction[r, c] = index
                heapq.heappush(queue, (filled[r, c], distance + distances[index], r, c))

    # Cells on flats retain the priority-flood parent. Other cells descend the
    # steepest available slope, which follows valleys on the filled terrain.
    best_slope = np.zeros(elevation.shape)
    for index, (dr, dc) in enumerate(NEIGHBORS):
        neighbor = np.roll(filled, (-dr, -dc), axis=(0, 1))
        if dr: neighbor[-1 if dr > 0 else 0, :] = np.inf
        if dc: neighbor[:, -1 if dc > 0 else 0] = np.inf
        with np.errstate(invalid='ignore'):
            slope = (filled - neighbor) / distances[index]
        better = (direction >= 0) & (slope > best_slope)
        direction[better] = index
        best_slope[better] = slope[better]
    return direction


def main():
    feature = json.loads(CATCHMENT.read_text())['features'][0]
    geometry = feature['geometry']
    west, south, east, north = shape(geometry).bounds
    west -= CELL_DEGREES
    north += CELL_DEGREES
    transform = from_origin(west, north, CELL_DEGREES, CELL_DEGREES)
    size = (math.ceil((north - south) / CELL_DEGREES) + 1, math.ceil((east - west) / CELL_DEGREES) + 1)
    elevation = np.full(size, np.nan, dtype=np.float32)
    with rasterio.open(DEM) as source:
        reproject(rasterio.band(source, 1), elevation, dst_transform=transform, dst_crs='EPSG:4326',
                  dst_nodata=np.nan, resampling=Resampling.min)
    inside = geometry_mask([geometry], size, transform, invert=True, all_touched=True)
    elevation[~inside] = np.nan
    gate = np.array([feature['properties']['dam_lon'], feature['properties']['dam_lat']])
    outlet = tuple(rowcol(transform, *gate))
    if not math.isfinite(elevation[outlet]):
        raise ValueError('The configured dam point must be inside the drainage grid')
    direction = drainage_directions(elevation, outlet, math.cos(math.radians(gate[1])))
    np.savez_compressed(OUTPUT, direction=direction, origin=[west, north, CELL_DEGREES], gate=gate,
                        neighbors=NEIGHBORS)
    print(f'{np.count_nonzero(direction != -1):,} connected cells of {np.count_nonzero(np.isfinite(elevation)):,} DEM cells')
    print(OUTPUT)


if __name__ == '__main__':
    main()
