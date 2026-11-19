# GameUI

Dam-operation game built with Vite and Cesium.

```sh
npm ci
npm run dev
```

Build with `npm run build`. Check population integration with
`node --test tests/population.test.js`.

Aji IV now uses a Python next-state service with exact supplied HEC-RAS
scenarios, an experimental inflow forecast, population exposure and a
briefing → decision → consequences → debrief flow. The Python API must run
alongside Vite. See [Python game setup and API](docs/python-game-api.md) for
startup commands, endpoint contracts, forecast evaluation and remaining limits.
Other dams retain the legacy JavaScript engine.

See [Aji IV population data and code map](docs/population-data.md) for village
selection, Meta / CIESIN estimates, attribution, limitations and reproduction.

See [Aji IV dam parameters and road topology](docs/aji4-dam-and-roads.md) for
official parameter sources, unresolved capacity differences, model assumptions,
road data downloads and topology checks.

See [map controls and impact visualisation](docs/map-and-impact.md) for the
2D/3D switch, population marker scaling and simulation impact charts.

See [spatial population integration](docs/population-distribution.md) for the
native population-cell layer and future flood/evacuation calculation contract.
