# Python-backed Aji 4 training game

## Start locally

Use Python 3.11 or newer with NumPy/Shapely wheels available for your platform.
From the repository root:

```sh
python3 -m venv .venv-game
.venv-game/bin/pip install -r backend/requirements.txt
npm ci
.venv-game/bin/python scripts/dev_game.py
```

Wait for `Game ready`, then open http://127.0.0.1:5173/ and choose Aji 4 → Start run.
The command stays running until you press Ctrl+C. The Python API runs
at http://127.0.0.1:8000 with interactive docs at http://127.0.0.1:8000/docs.
Alternatively start `python -m uvicorn backend.app:app --host 127.0.0.1 --port 8000`
and `npm run dev` in separate terminals. The prepared environment used during
implementation is `/tmp/aji4-training-env`, which is temporary.

Use a **single Uvicorn worker**: runs are held in memory, capped at 100, with
inactive runs removed on creation after two hours. Restarting the API loses runs;
start a new run if it reports 404. No database, authentication or public hosting
is configured. Production needs the Python service behind `/api/v1`, the built
static frontend/assets, and shared persistent state before scaling workers.
Vite dev and preview proxy `/api/v1` to localhost:8000. A static deployment alone
cannot run this game service. The build retains the approximately 180 MB static
hydraulic assets at `/api/aji4/`; these are not a live hydraulic solver.

## Aji 4 landscape preview

Select an HBV design storm to see its hourly inflow curve and predicted peak.
Place rain on the catchment map to animate the drainage route to the gate.
For design storms, the supplied rainfall and inflow series are basin-wide and
the map selection determines the illustrated route. With **Custom rain cell**,
the selected area's catchment overlap, rain intensity and duration drive a
50-member HBV ensemble. The chart shows its median and 10th–90th percentiles.
The animation compresses the storm to 21 seconds. Peak timing on the chart is
in model hours. **Start run** opens the saved hydraulic exercise independently
of the preview selection.

## Gameplay / storyline

1. Briefing: start an unseen challenge or select a named practice event. The playable initial hour is 10,
   following the package recommendation to omit the startup burst. Residual
   startup water is still present and may already expose population.
2. Observe: the model stays at hour 10 for a 60-second decision window. The map
   illustrates how runoff reaches the dam. Use **Inflow** to return to that view.
   Inspect the saved-case inflow outlook at the top of Settings and turn the knob
   on the left. The dial
   snaps to Setting 1, 2 or 3 (keyboard arrows/Home/End also work). These select
   the supplied one-, two-, or three-group model runs, not physical opening
   percentages of Aji IV's 57 gates. The exact physical group mapping still
   requires confirmation. Gate choice is no longer a separate Settings dropdown.
3. Decide: Execute locks the knob immediately for the whole reference scenario.
   Changing flood event requires a new run. Arbitrary mid-event switching,
   zero-group operation and gate-head calculations are not modelled.
4. Consequences: hours 10–90 play in 30 seconds, from a single Python clock.
   Pause freezes it. The map, release, inflow and exposure use the same 30-minute
   reference frame; no temporal interpolation is claimed.
5. Debrief: one estimated peak-exposure total and a village table at the same
   model time. Detailed comparisons stay in the API rather than the final window.
   Replay repeats the exercise; New challenge draws a new seed. This is not a
   casualty count or a combined reservoir-safety/evacuation score.

Challenge identities stay hidden in the interface until review; practice events
remain named. The gate-group explanation is a permanent **Gate settings** note.
Actual hydraulic charts reveal only the observations reached in the run.
Village impacts appear after the
decision as neutral telemetry cards. They count estimated residents in flooded
cells, not deaths. The inflow outlook is operator information; the
reference HEC-RAS scenario still determines the result.

Aji 4 bypasses the old JavaScript flood/death/reservoir equations. Generated
shelters, evacuation lines and village flood cylinders are not initialized in
this mode. Reservoir level/storage and fatalities are unavailable, not zeros.
Other dam scenarios retain the legacy game engine.

## Main APIs

| Method / path | Purpose |
| --- | --- |
| GET `/api/v1/health` | Service health and model status |
| GET `/api/v1/scenarios` | Ten flood families and supported gate groups |
| POST `/api/v1/hydrograph/predict` | Prefix-conditioned prototype inflow forecast |
| GET `/api/v1/hbv/scenarios` | HBV preview storm catalogue |
| GET `/api/v1/hbv/scenarios/{event_id}` | Hourly rainfall and inflow for a design storm |
| POST `/api/v1/hbv/scenarios/{event_id}/preview` | Design storm and runoff path from a map location |
| POST `/api/v1/hbv/from-rainfall` | Custom rain cell and ensemble inflow preview |
| POST `/api/v1/runoff-path` | Terrain-traced route from an Aji 4 rain cell to the dam |
| POST `/api/v1/inundation/evaluate` | Exact reference frame, depth asset and population exposure |
| POST `/api/v1/runs` | Create a seeded challenge or named practice run and saved-case outlook |
| GET `/api/v1/training/decision-table` | All 30 event/setting comparisons and village details |
| GET `/api/v1/runs/{id}` | Reconcile server state after a connection error |
| POST `/api/v1/runs/{id}/step` | Advance state with version checking |

Forecast request:

```json
{"observations":[{"hour":10,"inflowM3s":5},{"hour":10.5,"inflowM3s":7}]}
```

Inundation request:

```json
{"scenarioId":"S303_2gates","hour":60}
```

Challenge request: `{"seed":42,"gateGroups":3}`; omit seed to generate one.
Practice request: `{"flood":"S303","seed":42,"gateGroups":3}`. Step request:

```json
{"expectedVersion":0,"dtSeconds":0,"action":{"gateGroups":2,"execute":true}}
```

Time steps are 0–5 real seconds. Duplicate/stale state versions return 409 and do
not advance twice. The frontend serializes requests at approximately 2 Hz,
pauses on network failure, and uses **Reconnect** to fetch the committed state;
it does not retry a potentially committed transition blindly. Unsupported
scenarios/actions return 422. Extra fields and non-finite numbers are rejected.

`backend/engine.py:next_state` is a pure state transition. HTTP state is locked
while validating/updating a run. Exposure peaks consider every crossed model
frame, even if the frontend skips an intermediate frame. Client updates do not
supply scores, population totals or deaths.

## Hydrograph model and evaluation

`template-prefix-v1` fits a bounded amplitude scale (0.25–4) to each library
hydrograph using only the supplied observation prefix. It averages the three
best prefix fits with inverse-error weights. This is template regression, not a
trained rainfall–runoff neural network or a real weather forecast.

There are 10 flood families, not 30 independent inflows. The original
`run_forecast` evaluation holds the entire selected family out. The standalone
forecast API accepts observed prefixes independently.

Training rounds now use `saved-prefix-analogues-v1`: rank unscaled library
prefixes through decision hour 10, retain the three closest and every cutoff
tie, and display their future range and pointwise median. The chosen event can
be among these cases; this is not held-out prediction or a calibrated confidence
interval. Each hydraulic case keeps its own starting conditions. The selection
is frozen before play and the same cases are used for every gate setting in the
stress test. See [training-game-logic.md](training-game-logic.md) for the full
selection, reproducibility, metrics, limitations and research references.

The supplied reference hydrograph drives the actual outcome. No forecast curve
is converted into a new flood map or substituted for the true future.

`docs/forecast-evaluation.json` records leave-one-family-out tests at hours
10, 30 and 45, including peak flow/timing error and a persistence baseline.
Mean absolute errors across the ten held-out events (m³/s):

| Prefix ends at hour | Template model | Persistence | Model wins |
| --- | ---: | ---: | ---: |
| 10 | 2102 | 2858 | 8/10 |
| 30 | 3643 | 3645 | 7/10 |
| 45 | 4781 | 3668 | 5/10 |

The original prototype does **not** consistently outperform persistence. These
scores do not evaluate the saved-case training outlook. Do not present either
as a validated operational forecast. More independent paired rainfall/inflow
events are needed for a
general rainfall-driven forecast. No rainfall location or daily-total conversion
is used to generate the reference inflow. Existing rain visuals are scenario
context only.

## Population and remaining dependencies

Native HRSL cells are joined by centre to HEC-RAS mesh polygons. Exposure is
estimated residents in cells whose depth is at least 0.1 m (the package's display
threshold, not a human-safety limit). Per-village depth is the maximum among its
covered populated cells, not a uniform depth for the entire village.

About 1,163 estimated residents in Tarana/Balambha are outside the mesh and stay
unknown. Counts retain fractional estimates internally and round for display.
No partial-cell area exposure is claimed. `fatalities`, `evacuated`, and reservoir
level are null. Verified shelters, origin-road access, travel/mobilization,
time-dependent closures and a consequence model remain required. Exposure is
not deaths. This work adds no storage-elevation curve.

## Verify

```sh
python -m pip install httpx2
python -m unittest discover -s tests -p 'test_*.py'
node --test tests/*.test.js
python -m backend.evaluate_forecast
npm run build
```
