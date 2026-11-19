# Spatial population integration

The Aji IV Settlements panel has a **Show population distribution** toggle.
It renders the positive native Meta/CIESIN HRSL cells within Morana, Tarana,
Madhapar and Balambha. Brighter cells represent more estimated residents.
Click a cell for its estimated population and identifier. Village-name markers
and their population-sized dots remain available. Other dams do not reuse this
Aji IV population layer.

## Data and reproduction

- Input: `data/aji4/population/meta_hrsl_aji4.tif`, HRSL v1.5.2.
- Boundaries: `data/aji4/villages.geojson` (DataMeet).
- Browser/integration output: `public/data/aji4/population-grid.geojson`.
- Reproduce: `python scripts/export_population_grid.py` after installing
  `scripts/requirements-population.txt` in a Python environment.

The output preserves floating-point people-per-cell estimates, exact native
cell footprints, WGS84 centre coordinates, village IDs, stable crop row/column
IDs and source provenance. It does not scatter dots randomly or round individual
cells. Each village sum reproduces the existing estimate; rounding once gives
the existing displayed total. The population reference year is unspecified.

Cells are assigned by centre-in-polygon, matching the original extraction.
Full squares at village edges can extend beyond the polygon. Only positive
populated cells are exported: gaps are not proof of zero population. This is
four-village coverage, not the entire downstream floodplain. Data attribution:
Meta/CIESIN CC BY 4.0; village-boundary-derived database ODbL 1.0. See
`docs/population-data.md` and embedded provenance for source links.

## Future flood and evacuation connection

`src/populationExposure.js` exports `assessPopulationExposure(grid, options)`.
It is a pure integration hook, not an API endpoint or a live flood model.

Supply matching outputs from the same scenario time:

```js
const exposure = assessPopulationExposure(grid, {
  seconds: scenarioSeconds,
  thresholdM: agreedExposureThresholdMetres,
  depthByCell,      // { [cellId]: sampled depth in metres }
  evacuatedByCell  // { [cellId]: residents already evacuated successfully }
});
```

A future hydraulic adapter must transform coordinates into its raster CRS,
check timestamps, units and coverage, then sample depth at each native cell
centre. A missing or invalid depth becomes unknown; it is never assumed dry.
The threshold is a required scenario configuration, not an asserted human-safety
limit. Sampling a centre approximates exposure within a 30 m cell. Fractional
flooding would require an explicitly different area-overlap method; avoid
bilinear resampling of population counts, which does not conserve totals.

The route engine should use each populated cell as an origin with an estimated
number of residents. Connect origins to reachable road nodes with a maximum
connector distance and access checks; nearest road alone does not prove access.
Use verified shelters, capacities, departures, travel times and time-varying road
closures. `evacuatedByCell` must count successful departures to safety by the
specified time, without double-counting people. Unknown evacuation data remains
unknown; it is not automatically zero. Only explicitly supplied zero means
nobody has evacuated.

The output provides per-cell and per-village exposure and remaining exposed
population. Aggregate exposure fields sum known cells only: always report them
alongside `unknownHazardPopulation` and `unknownEvacuationExposedPopulation`.
These aggregates are incomplete when either unknown category is positive.

`fatalities` remains `null`: exposed or stranded residents are not automatically
dead. A separately agreed consequence model must use hazard severity, timing,
evacuation and vulnerability. Aji 4 now bypasses the legacy casualty formula. The Python service consumes
this grid for hydraulic-cell exposure; see `docs/python-game-api.md`. Other dam
scenarios keep their legacy formulas. No existing inundation files, hydrographs,
new API, storage curves or assumed evacuation routes are used by this feature.
