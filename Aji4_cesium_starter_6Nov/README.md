# Aji-4 dam flood scenarios for the CesiumJS game

30 flood scenarios for the valley below Aji-4 dam (Gujarat, India), computed with HEC-RAS 2D, the hydraulic flood
model of the project. Each scenario is one flood arriving at the reservoir (10 floods, from a small monsoon flood to
the probable maximum flood, PMF) with one gate setting (3, 2 or 1 gate group open). For each scenario you get the
water depth over 90 hours, every 30 minutes, as pictures ready to drape on a Cesium globe, plus the numbers behind
them.

## Quick start

1. Unzip the package.
2. In the package folder start any static web server, e.g. `python -m http.server 8000` (browsers block loading
   files straight from disk).
3. Open <http://localhost:8000/example/>, pick a scenario, and the timeline plays the flood (1 second = 1 hour).

`example/index.html` is a complete small example: CesiumJS 1.120 from a CDN, an OpenStreetMap base map, no Cesium ion
token needed. Copy from it freely.

## What is in the package

```
scenarios.json          everything the code needs: list of scenarios, file names, map corners, time step, colours
legend.png              colour legend of the water depth
mesh_cells.geojson      the 15,990 cells of the flood model (longitude/latitude) with their ground level
model_area.geojson      edge of the simulated area (no water is computed outside it)
dam.geojson             dam location
example/index.html      working Cesium example
scenarios/<id>/         one folder per scenario, e.g. V028_3gates
    frames/frame_000.png ... frame_180.png    water depth every 30 min, hours 0-90
    max_depth.png         deepest water of hours 10-90 (the worst moment at every spot)
    hydrograph.csv        hour, reservoir inflow, dam release, flooded area
    depth_cm.bin          water depth of every cell at every step (raw data)
```

## The scenarios

Scenario folder = flood + gate setting, e.g. `R004_3gates`, `R004_2gates`, `R004_1gate`.

| Flood | What it is | Peak inflow (m3/s) | Largest flooded area, km2: 3 gates | 2 gates | 1 gate |
|---|---|---|---|---|---|
| `S053` | small monsoon flood (HBV 10-year), the smallest of the set | 977 | 19.9 | 19.6 | 18.9 |
| `S156` | HBV 10-year flood | 1,900 | 25.8 | 25.4 | 24.4 |
| `S303` | HBV 50-year flood | 3,392 | 31.3 | 30.9 | 29.7 |
| `R049` | two storm bursts | 5,034 | 35.7 | 35.4 | 34.2 |
| `R026` | long high plateau (trapezoid shape) | 7,777 | 42.8 | 42.8 | 43.0 |
| `R037` | three peaks | 9,474 | 44.6 | 44.4 | 44.1 |
| `V043` | probable maximum flood (PMF) shape at about half size | 12,525 | 48.1 | 47.9 | 45.9 |
| `R004` | sharp single peak | 16,160 | 53.6 | 53.6 | 60.1 |
| `R086` | historical PMF shape of an Alberta reservoir (McGregor Lake) | 19,524 | 52.8 | 52.5 | 46.8 |
| `V028` | the probable maximum flood (PMF) itself, peak moved to hour 60 | 26,059 | 60.5 | 57.9 | 71.3 |

Peak release, peak hours and more are in `scenarios.json`. With only one gate group open, the biggest floods overtop
the dam and water also pours over the dam crest, which is why `V028_1gate` and `R004_1gate` flood more land than with
three gates open.

## Time

- Frame `i` shows hour `i x 0.5`; hour 0 is the start of the simulation; 181 frames cover hours 0-90.
- **Start the game at hour 10 (frame 20).** Hours 0-8 show a burst of water that comes from how the simulation
  starts (full reservoir, open gates, dry valley); it is not part of the flood. Some of that water stays in low spots
  for the whole run, so about 14-16 km2 already looks wet before the flood arrives.
- To use the Cesium clock, give hour 0 any date, e.g. `2026-07-01T00:00:00Z`; the example plays 1 hour per second.

## Placing the pictures on the globe

- Every frame (and `max_depth.png`) is 1304 x 1466 pixels on a
  longitude/latitude grid (EPSG:4326, WGS84), north up, 0.0001 degree per pixel (about 10 x 11 m).
- All pictures cover the same rectangle: west 70.3935, south 22.665, east 70.5239, north 22.8116
  (degrees; also `rectangle_degrees` in `scenarios.json`).
- In Cesium: `Cesium.Rectangle.fromDegrees(west, south, east, north)` with an `ImageMaterialProperty` whose image is a
  `CallbackProperty` that returns the frame of the current clock time (see `example/index.html`).
- Colours (transparent = dry, i.e. under 10 cm of water, or outside the simulated area):

| Water depth | Colour |
|---|---|
| 0.1-0.5 m | `#c6dbef` |
| 0.5-1 m | `#9ecae1` |
| 1-2 m | `#6baed6` |
| 2-3 m | `#3182bd` |
| over 3 m | `#08519c` |

## hydrograph.csv

One row per frame: `hour`, `reservoir_inflow_m3s` (the flood arriving at the reservoir, the input of the simulation),
`dam_release_m3s` (water flowing out of the dam into the valley, from HEC-RAS) and `flooded_area_km2` (the coloured
area of that frame).

## depth_cm.bin (raw data, for your own drawing)

- 181 x 15,990 unsigned 16-bit integers, little-endian: water depth in centimetres. The value for
  frame `t` and cell `c` is at index `t * 15990 + c`.
- JavaScript: `const depth = new Uint16Array(await (await fetch(url)).arrayBuffer()); const cm = depth[t * 15990 + c];`
- Cell `c` is the feature with `properties.cell == c` in `mesh_cells.geojson` (its outline and `ground_m`, the lowest
  ground in the cell).
- For 3D water: water surface = `ground_m + depth`, in metres above mean sea level. Cesium heights are above the
  WGS84 ellipsoid, so add the local geoid height before placing water at absolute heights. Draping the pictures on the
  ground avoids this.

## Good to know

1. These are HEC-RAS 2D results (the project's reference hydraulic model), computed in advance. A new inflow needs a
   new simulation (or, later, the project's fast HydroGraphNet model).
2. The burst of hours 0-8 is not part of the floods (see Time).
3. Where water is shallow it looks patchy: small dry spots are slightly higher ground in the 30 m terrain model. The
   flood model itself works on 80 m square cells.
4. The simulated area ends at the outline in `model_area.geojson` (it is cut at the coast); nothing is computed outside.
5. The example uses OpenStreetMap tiles for testing only; for the game use your own base map and terrain (e.g. a
   Cesium ion account).

## Credits

HEC-RAS model, terrain and the probable maximum flood: the Aji-4 project hydrologist. Simulations and this package:
Bhanu Shandilya, Plaksha University.
