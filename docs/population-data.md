# Aji IV village populations

The playable Aji IV scenario uses Morana, Tarana, Madhapar and Balambha in
Jodiya taluka, Jamnagar, Gujarat. All four are listed under Aji-4 in the
[Jamnagar District Disaster Management Plan, May 2017, page 151](https://www.gsdma.org/uploads/Assets/ddmp/ddmpjamnagar201707122017023102058.pdf#page=151).
That document establishes the village selection; its population figures are
**not** the Meta population estimates used by this change.

| Village | Meta-derived estimate | Straight-line distance to polygon centroid |
| --- | ---: | ---: |
| Morana | 1,285 | 2.41 km |
| Tarana | 3,375 | 2.79 km |
| Madhapar | 1,415 | 3.46 km |
| Balambha | 3,781 | 7.40 km |

These are modeled estimates aggregated from **Meta / CIESIN HRSL v1.5.2**,
not surveyed village totals, live Meta-user counts, or 2026 census populations.
The source GeoTIFF specifies no population reference year. The UI and JSON
explicitly leave that year unspecified. Release/file/access dates must not be
substituted for the population year. The selected tile was referenced by the
public `hrsl_general-latest.vrt` index when checked on 28 October 2026.

## Sources and method

- [Meta dataset overview](https://ai.meta.com/ai-for-good/datasets/high-resolution-population-density-maps)
- [AWS open-data catalog](https://registry.opendata.aws/dataforgood-fb-hrsl/)
- [Pinned source GeoTIFF](https://dataforgood-fb-data.s3.amazonaws.com/hrsl-cogs/hrsl_general/v1.5/cog_globallat_20_lon_70_general-v1.5.2.tif)
- [Meta latest general-population raster index](https://dataforgood-fb-data.s3.amazonaws.com/hrsl-cogs/hrsl_general/hrsl_general-latest.vrt),
  used to locate the pinned source tile.
- [DataMeet Gujarat village boundaries](https://github.com/datameet/indian_village_boundaries/tree/master/gj),
  using the repository's existing `data/datameet/gj.geojson` and Census-code mapping.
- [Repository-provided Census 2001/2011 village-code mapping](../data/datameet/gj_village_2011_2001_code_mapping.txt),
  used for village identifiers, not population counts.
- [Central Water Commission National Register of Specified Dams, 2025](https://dharma.cwc.gov.in/dharma/public/uploads/front_upload_file/174860534186541140.pdf),
  consulted to cross-check Aji IV's geographic location.

The extraction uses WGS84 village polygons and native one-arcsecond (roughly
30 m) HRSL cells. Each cell holds people **per pixel**, so its value is summed
directly, without multiplying by pixel area. Cells are assigned by their centres;
nodata is excluded. The sum is rounded once, after aggregation. Complete raster
coverage, valid polygons, unique village identities, and positive population
coverage are required. Missing data raises an error rather than generating a
synthetic population.

Markers use administrative polygon centroids, or an interior representative
point where necessary. Distances are straight lines to the game's Aji IV dam
coordinates (70.48465074 E, 22.71558032 N), not river-routing or travel distances.
The four polygons do not overlap. Boundary versions and raster coverage can
affect these estimates; they should not be treated as exact headcounts.

Map labels show village names and flood status without population figures.
Population remains in the Settlements panel. Each settlement row is a button:
click it, or use Enter/Space, to fly the camera to the village's mapped position.

During selection, Sampar produced only about 98 people from 12 populated cells,
compared with 1,145 in the older district-plan entry spelled "Shampar". That
discrepancy remains unresolved; Balambha was selected instead. Other villages
also differ from the district-plan totals. No rescaling or invented growth
factor has been applied to make the datasets agree.

## Files and reproduction

`data/aji4/villages_metadata.json` is the shared source for dam configuration
and the simulation fallback. `data/aji4/villages.geojson` and its identical
`public/data/aji4/villages.geojson` copy expose the selected boundaries and counts.
`data/aji4/population/provenance.json` records the method, source URL, licenses,
unavailable reference year and input checksums. The small native raster crop is
retained at `data/aji4/population/meta_hrsl_aji4.tif` for independent inspection.
The runtime uses precomputed JSON; no GIS packages, Meta login or network query
are needed to display these populations.

```sh
python3 -m venv .venv-population
.venv-population/bin/pip install -r scripts/requirements-population.txt
# Reproduce using the saved native crop, without network access:
.venv-population/bin/python scripts/extract_aji4_villages.py \
  --raster data/aji4/population/meta_hrsl_aji4.tif
# Or extract directly from the pinned public source tile:
.venv-population/bin/python scripts/extract_aji4_villages.py
node --test tests/population.test.js
npm run build
# Optional browser UI check (local Vite server must be running):
node scripts/check-population-ui.mjs
```

For Pyrefly checks across all Python scripts, add the Earth Engine dependency
to this environment:

```sh
.venv-population/bin/pip install -r scripts/requirements-python.txt
```

The repository's `pyrefly.toml` points Pyrefly at
`.venv-population/bin/python`.

The browser check uses installed Google Chrome on macOS by default. Set
`CHROME_PATH` to another installed Chrome executable when needed. It verifies
the settlement UI independently of terrain loading and saves a panel screenshot
to `artifacts/aji4-settlements.png`.

Population data: Meta and Center for International Earth Science Information
Network (CIESIN), Columbia University, High Resolution Settlement Layer,
[CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). Source imagery for HRSL
© Maxar, per the AWS catalog citation. Village boundaries: DataMeet India
community, [ODbL 1.0](https://opendatacommons.org/licenses/odbl/1-0/).
The distributed village boundary database and its derived population attributes
are made available under ODbL 1.0, retaining the population-source attribution.

Discharge thresholds remain the existing game balance values. Flood depths,
casualty formulas, water-flow paths, shelters and evacuation routes remain
illustrative game mechanics, not validated flood forecasts or surveyed safe
locations. Shelter labels follow the selected villages and explicitly say
they are game shelters.

## Code map

- `src/main.js`: scene lifecycle, dam selection, preview and game loop.
- `src/dam.js`: supported dam definitions; imports the Aji IV village dataset.
- `src/simulation.js`: reservoir balance, gate decisions, flood and casualty state.
- `src/ui.js` / `index.html`: dam picker, controls, settlement panel and results.
- `src/scene.js`: Cesium terrain, cameras and village markers.
- `src/waterEffect.js`: illustrative discharge, inundation and shelter visuals.
- `src/precipitationTimeSeries.js`: historical precipitation data.
- `src/catchment*.js`, `src/reservoir.js`: geographic layers.
- `src/weather.js`, `src/cloudSystem.js`, `src/lightning.js`: storm visuals.

The previous extractor used the wrong dam coordinates (70.6728 E, 22.4647 N),
selected a different area and fabricated population counts from polygon point
counts. It has been replaced by the reproducible HRSL aggregation above.
