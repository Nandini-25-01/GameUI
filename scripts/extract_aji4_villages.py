#!/usr/bin/env python3
"""Sum pinned Meta/CIESIN HRSL counts within four DataMeet village polygons.

Install scripts/requirements-population.txt, then run this script. Reproduce offline:
python scripts/extract_aji4_villages.py --raster data/aji4/population/meta_hrsl_aji4.tif
No fabricated population fallback. See docs/population-data.md.
"""
import argparse
import hashlib
import json
import math
from pathlib import Path

import numpy as np
import rasterio
from rasterio.crs import CRS
from rasterio.features import geometry_mask, geometry_window
from shapely.geometry import box, shape

ROOT = Path(__file__).resolve().parents[1]
DAM_LON, DAM_LAT = 70.48465074, 22.71558032
SOURCE_URL = ('https://dataforgood-fb-data.s3.amazonaws.com/hrsl-cogs/'
              'hrsl_general/v1.5/cog_globallat_20_lon_70_general-v1.5.2.tif')
SELECTION = [('alpha', 'Morana', 1500), ('beta', 'Tarana', 2400),
             ('gamma', 'Madhapar', 3200), ('delta', 'Balambha', 4800)]
BOUNDARY_FILE = ROOT / 'data/datameet/gj.geojson'
MAPPING_FILE = ROOT / 'data/datameet/gj_village_2011_2001_code_mapping.txt'
CROP_FILE = ROOT / 'data/aji4/population/meta_hrsl_aji4.tif'


def distance_km(lon, lat):
    a = (math.sin(math.radians(lat - DAM_LAT) / 2) ** 2
         + math.cos(math.radians(lat)) * math.cos(math.radians(DAM_LAT))
         * math.sin(math.radians(lon - DAM_LON) / 2) ** 2)
    return round(6371 * 2 * math.asin(math.sqrt(a)), 2)


def sha256(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def write_json(path, value):
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(value, indent=2, allow_nan=False) + '\n')


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--raster', default=SOURCE_URL)
    args = parser.parse_args()
    features = json.loads(BOUNDARY_FILE.read_text())['features']
    selected = []
    for _, name, _ in SELECTION:
        matches = [f for f in features if f['properties']['NAME'] == name
                   and f['properties']['SUB_DISTRICT'] == 'Jodiya'
                   and f['properties']['DISTRICT'] == 'Jamnagar']
        if len(matches) != 1 or not shape(matches[0]['geometry']).is_valid:
            raise ValueError(f'Missing, ambiguous, or invalid boundary for {name}')
        selected.append(matches[0])

    codes = {}
    for line in MAPPING_FILE.read_text().splitlines()[1:]:
        p = line.strip().split(';')
        if len(p) >= 10:
            codes[p[7].zfill(2) + p[8].zfill(2) + p[9].zfill(4) + p[5].zfill(8)] = p[0]

    with rasterio.Env(GDAL_DISABLE_READDIR_ON_OPEN='EMPTY_DIR',
                      CPL_VSIL_CURL_ALLOWED_EXTENSIONS='.tif', GDAL_HTTP_TIMEOUT='60'):
        with rasterio.open(args.raster) as src:
            if src.crs != CRS.from_epsg(4326) or src.count != 1:
                raise ValueError('Expected a single-band WGS84 population-count raster')
            if not np.allclose(src.res, [1 / 3600, 1 / 3600]):
                raise ValueError('Expected native one-arcsecond HRSL resolution')
            for f in selected:
                if not box(*src.bounds).covers(shape(f['geometry'])):
                    raise ValueError('Raster does not cover complete village boundaries')
            window = geometry_window(src, [f['geometry'] for f in selected], pad_x=1, pad_y=1)
            values = src.read(1, window=window)
            transform = src.window_transform(window)
            profile = src.profile.copy()
            profile.update(width=values.shape[1], height=values.shape[0], transform=transform)

    # Save exact native pixels for offline reproduction; never resample counts.
    CROP_FILE.parent.mkdir(parents=True, exist_ok=True)
    with rasterio.open(CROP_FILE, 'w', **profile) as dst:
        dst.write(values, 1)

    output, metadata = [], []
    for (game_id, name, capacity), feature in zip(SELECTION, selected):
        geometry = feature['geometry']
        inside = geometry_mask([geometry], out_shape=values.shape,
                               transform=transform, invert=True, all_touched=False)
        valid = inside & np.isfinite(values) & (values >= 0)
        if profile['nodata'] is not None and np.isfinite(profile['nodata']):
            valid &= values != profile['nodata']
        populated = valid & (values > 0)
        if not populated.any():
            raise ValueError(f'No populated Meta pixels in {name}; refusing to invent a count')
        total = float(values[valid].sum(dtype=np.float64))
        polygon = shape(geometry)
        point = polygon.centroid if polygon.covers(polygon.centroid) else polygon.representative_point()
        coords = {'longitude': round(point.x, 6), 'latitude': round(point.y, 6)}
        old_code = feature['properties']['CENSUS_CODE_2001']
        record = {
            'id': game_id, 'sourceVillageId': name.lower(), 'name': name,
            'district': 'Jamnagar', 'subDistrict': 'Jodiya',
            'censusCode2001': old_code, 'censusCode2011': codes[old_code],
            'coordinates': coords, 'distanceKm': distance_km(point.x, point.y),
            'population': math.floor(total + 0.5), 'populationEstimate': round(total, 6),
            'populationSource': 'Meta / CIESIN HRSL', 'populationVersion': 'v1.5.2',
            'populationYear': None, 'populationIsEstimate': True,
            'populatedPixelCount': int(populated.sum()),
            'safeCapacityM3s': capacity,
        }
        metadata.append(record)
        output.append({'type': 'Feature', 'properties': record, 'geometry': geometry})
        print(f"{name}: {record['population']:,} people (unrounded {total:.6f}), "
              f"{record['distanceKm']} km, {record['populatedPixelCount']} populated cells")

    provenance = {
        'provider': 'Meta and CIESIN, Columbia University',
        'dataset': 'High Resolution Settlement Layer, general population',
        'version': 'v1.5.2', 'populationReferenceYear': None,
        'populationReferenceYearNote': 'Not specified in source GeoTIFF metadata; do not infer from file dates.',
        'sourceUrl': SOURCE_URL,
        'catalogUrl': 'https://registry.opendata.aws/dataforgood-fb-hrsl/',
        'populationLicense': 'CC BY 4.0',
        'boundarySource': 'https://github.com/datameet/indian_village_boundaries/tree/master/gj',
        'boundaryLicense': 'ODbL-1.0',
        'boundaryFileSha256': sha256(BOUNDARY_FILE),
        'censusMappingSha256': sha256(MAPPING_FILE),
        'cropFile': str(CROP_FILE.relative_to(ROOT)), 'cropSha256': sha256(CROP_FILE),
        'resolutionArcseconds': 1, 'units': 'people per pixel',
        'method': 'Sum native count pixels with centres inside each polygon; exclude nodata; round once to nearest person.',
        'markerMethod': 'Administrative polygon centroid or interior representative point; not surveyed settlement location.',
        'selectionSource': 'https://www.gsdma.org/uploads/Assets/ddmp/ddmpjamnagar201707122017023102058.pdf#page=151',
        'selectionNote': 'Morana, Tarana, Madhapar and Balambha are listed under Aji-4 in Jamnagar DDMP, May 2017.',
        'gameplayNote': 'Discharge thresholds, flood depths, casualties, shelters and evacuation routes are game assumptions, not validated hazard predictions.',
    }
    collection = {'type': 'FeatureCollection', 'provenance': provenance, 'features': output}
    write_json(ROOT / 'data/aji4/villages_metadata.json', metadata)
    write_json(ROOT / 'data/aji4/villages.geojson', collection)
    write_json(ROOT / 'public/data/aji4/villages.geojson', collection)
    write_json(ROOT / 'data/aji4/population/provenance.json', provenance)


if __name__ == '__main__':
    main()
