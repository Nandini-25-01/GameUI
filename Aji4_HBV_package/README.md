# Aji-IV dam (Gujarat) – HBV inflow package

Hourly inflow to Aji-IV reservoir from a calibrated HBV rainfall-runoff model (50-member
ensemble), plus observed inflow for checking, plus the 8 flood scenarios used to drive HEC-RAS.
The scenario scripts were written to feed an RL dam-operating policy, which is also what a dam game needs.
Intended as the inflow/forcing source for the Cesium JS visualisation and the dam game/API.

## What is in here
| Path | What it is |
|---|---|
| `data/aji4_calibrated_hbv_hourly_1950-2026.csv` | Hourly simulated inflow, 1950-01-02 to 2026-08-25 (~672k rows). Columns: `datetime`, `median_mm_per_hr`, `median_m3s`, `p10_*`, `p90_*` (ensemble median and 10th/90th percentile). |
| `data/aji4_hbv_50member_nse.csv` | Calibration / validation NSE of each of the 50 ensemble members. |
| `data/aji4_observed_inflow_2019-2026.csv` | Observed DAILY inflow/outflow, Aji-IV, in **cusecs** (1 cusec = 0.0283168 m3/s). Source: Gujarat WRD daily dam reports. |
| `data/*.png` | Observed-vs-HBV plot and a diagram of how the hourly series was made. |
| `scenarios/*.csv` | 8 design-flood hydrographs (flood and compound, T = 10/25/50/100 yr, 100 h each), column `lateral_inflow_m3s`. `manifest.csv` lists peak, volume, storm rain; `precip/` holds matching rainfall. |
| `scenarios/aji4_scen_flood_summary.json` | Summary stats per return period / time of concentration. |
| `hbv_code/src/hbv.py` | The differentiable HBV model (no snow routine; 9 params FC, LP, BETA, PERC, UZL, K0, K1, K2, MAXBAS). `scen_aji4.py` generates the monsoon / flood / compound scenarios; `scen76_aji4.py` the 76-yr runs; `build_aji4*.py` the forcing. |
| `hbv_code/data/` | Aji-IV forcing (ERA5 1950-2026), static catchment data, observed inflow used for calibration. |
| `hbv_code/outputs/` | Plots and summary JSONs for Aji-IV. |
| `ensembles_npz/` | Raw ensemble outputs (237 MB): `aji4_scen_{flood,compound}_T{10,25,50,100}_tc{12,24,36}_hourly.npz` (50 realisations x 360 h, keys incl. `inflow_mm_h_sm_capped`, `precip_mm_h`, `area_km2`), `aji4_scen_monsoon_daily.npz`, `aji4_scen76*_hourly.npz` (76 water years from 1 June, 365-day blocks), and `aji4_bootstrap_76yr.npz` (calibrated ensemble). Not needed for a browser: serve JSON via the API instead. |
| `examples/inflow_cesium.js` | Tiny loader that turns the CSV into a lookup by Cesium `JulianDate`. |

## Units and conventions
- Catchment area **1785.3 km2**. 1 mm/h over the catchment = 495.9 m3/s (m3s columns already converted).
- Timestamps are naive hourly times; treat as local (IST) unless the model owner says otherwise.
- Scenario CSV timestamps (`2008-09-01 ...`) are placeholders needed by HEC-RAS; only the
  relative hours matter. Starting inflow is ~0, so a game can loop or splice them.
- Quick check: daily-mean HBV median vs observed inflow, 2019-2026, correlation r ~ 0.88
  (2,629 days; this overlaps the calibration period, so it is not an independent test).

## Caveats – read before using in the game
1. The model code and raw ensembles ARE included (`hbv_code/`, `ensembles_npz/`, copied 30 Nov 2026
   from the DGX Spark `~/hbv`, now at 10.1.45.78). Scripts hardcode `/home/bhanu/hbv/...` paths,
   so edit those before re-running. Re-running needs Python + PyTorch + numpy.
2. `hbv.py` never caps soil moisture at field capacity, so **extreme-storm runoff is biased low**
   (up to ~13x in some cases). The `_sm_capped` variants on the Spark are the corrected ones;
   the `_ascal` stats in the summary JSON are as-calibrated. Treat extreme peaks as
   scenario values, not forecasts.
3. Per-member NSE varies a lot (some members calibrate poorly); use the median/p10/p90 bands,
   not a single member, for anything user-facing.
4. Simulated hourly data are model output, not measurements. Observed data are daily only.

## Suggested API shape (for whoever builds it)
- `GET /inflow?start=&end=&stat=median|p10|p90` -> `[{t, m3s}]`
- `GET /scenarios` -> manifest rows; `GET /scenarios/{id}` -> hourly `[{h, m3s}]`
- `GET /observed?start=&end=` -> daily cusecs and m3/s
Serve JSON (not the 37 MB CSV) to the browser; slice by date range server-side.
