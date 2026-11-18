# GameUI

Dam-operation game built with Vite and Cesium.

```sh
npm ci
npm run dev
```

Build with `npm run build`. Check population integration with
`node --test tests/population.test.js`.

For Aji IV, the Floodplain panel and Cesium globe show a calculated flood
estimate. The browser blends the raw water depths for each model cell from
the surrounding supplied inflow and gate runs. It also blends their inflow
and release time series. The 30 runs are source data, not a
scenario selector. The model timeline starts at hour 10 to skip the startup
burst, then advances one model hour per second of game time. Scrubbing the
Floodplain slider pauses that link; **Follow run** restores it.

The game's gate percentage maps approximately to 1–3 open gate groups:
33% or less uses the one-group run; 33–100% blends adjacent group runs.
Inflows between supplied peaks blend adjacent events. Inflows beyond the
supplied peak range use the closest boundary run and are marked as outside
the range. A closed gate or inflow below 75% of the smallest event hides the
estimate because there is no suitable supplied run. The flood mesh is at
80 m resolution, so the calculated image is coarser than the saved PNGs and
cannot show small dry patches inside wet cells.

The preview calculates an estimated peak time by blending the surrounding
supplied inflow hydrographs. This is not a live forecast or an input to the
game's casualty score. Interpolation is a game estimate, not a new HEC-RAS
simulation: the source events have different hydrograph shapes, and the game's
short decision period does not match the model's fixed 90-hour runs. Village dots
scale with their population, while red rings and labels show fatalities from
the game simulation. The main Cesium map stays a 3D globe at wide zoom. When
the camera is within 30 km of the ground, its **2D map / 3D terrain** button
appears in the preview or game controls. It switches the whole map between an
overhead 2D view and an angled 3D terrain view around the current local area.
The 2D view cannot zoom out to globe scale. The Floodplain side panel remains a separate 2D summary
of the same calculated inundation layer.

The source package in `Aji4_cesium_starter_6Nov` contains all 30 timed runs
and raw cell depths. The build exposes a static mock API (also served by Vite):

```text
/api/aji4/scenarios.json
/api/aji4/hydrographs/{scenarioId}.json
/api/aji4/inflow-projections/{scenarioId}.json
/api/aji4/mesh_cells.geojson
/api/aji4/depth/{scenarioId}.bin
```

The production build includes the raw depth bins and mesh (about 180 MB).
The original PNG frames remain in the source package, while the game draws
its calculated estimate from the cell depths without running HEC-RAS.

See [Aji IV population data and code map](docs/population-data.md) for village
selection, Meta / CIESIN estimates, attribution, limitations and reproduction.

See [Aji IV dam parameters and road topology](docs/aji4-dam-and-roads.md) for
official parameter sources, unresolved capacity differences, model assumptions,
road data downloads and topology checks.

See [map controls and impact visualisation](docs/map-and-impact.md) for the
2D/3D switch, population marker scaling and simulation impact charts.
