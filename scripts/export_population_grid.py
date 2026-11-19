#!/usr/bin/env python3
"""Export native populated HRSL cells without resampling or per-cell rounding."""
import json
import math
from pathlib import Path
import numpy as np
import rasterio
from rasterio.features import geometry_mask
from rasterio.transform import xy
from shapely.geometry import box, shape

ROOT = Path(__file__).resolve().parents[1]


def export_grid():
    source = ROOT / 'data/aji4/population/meta_hrsl_aji4.tif'
    villages = json.loads((ROOT / 'data/aji4/villages.geojson').read_text())
    provenance = json.loads((ROOT / 'data/aji4/population/provenance.json').read_text())
    features, summaries, assigned = [], [], set()
    with rasterio.open(source) as src:
        if src.count != 1 or src.crs.to_epsg() != 4326:
            raise ValueError('Expected single-band EPSG:4326 population counts')
        values = src.read(1, masked=True)
        valid = ~np.ma.getmaskarray(values) & np.isfinite(values.data) & (values.data > 0)
        for village in villages['features']:
            props = village['properties']
            if not box(*src.bounds).covers(shape(village['geometry'])):
                raise ValueError('Incomplete village raster coverage')
            inside = geometry_mask([village['geometry']], values.shape, src.transform,
                                   invert=True, all_touched=False)
            cells, counts = [], []
            for row, col in zip(*np.where(inside & valid)):
                row, col = int(row), int(col)
                if (row, col) in assigned:
                    raise ValueError('A population cell was assigned to multiple villages')
                assigned.add((row, col))
                west, north = xy(src.transform, row, col, offset='ul')
                east, south = xy(src.transform, row, col, offset='lr')
                lon, lat = xy(src.transform, row, col)
                count = float(values.data[row, col])
                cell_id = f'aji4-r{row}-c{col}'
                counts.append(count)
                cells.append({'type': 'Feature', 'id': cell_id,
                    'properties': {'cellId': cell_id, 'villageId': props['id'],
                        'villageName': props['name'], 'population': count,
                        'longitude': lon, 'latitude': lat},
                    'geometry': {'type': 'Polygon', 'coordinates': [[
                        [west, north], [east, north], [east, south],
                        [west, south], [west, north]]]}})
            total = math.fsum(counts)
            if not cells or abs(total - props['populationEstimate']) > 0.00001:
                raise ValueError(f"Cell sum does not reproduce {props['name']} population")
            summaries.append({'id': props['id'], 'name': props['name'],
                'cellCount': len(cells), 'populationEstimate': total,
                'population': math.floor(total + 0.5)})
            features.extend(cells)
    output = {'type': 'FeatureCollection', 'schemaVersion': 1,
        'provenance': {**provenance, 'assignment': 'Native cell centre inside village polygon; full cell footprint retained',
            'scope': 'Positive population cells in the four selected villages only; omitted cells are not evidence of zero population',
            'cellIdNote': 'IDs refer to saved crop row/column; persist with this dataset version'},
        'villages': summaries, 'features': features}
    path = ROOT / 'public/data/aji4/population-grid.geojson'
    path.write_text(json.dumps(output, separators=(',', ':'), allow_nan=False) + '\n')
    print(f'Exported {len(features)} populated cells to {path}')
    for summary in summaries:
        print(summary)


if __name__ == '__main__':
    export_grid()
