#!/usr/bin/env python3
"""Lumped Aji-IV dataset for HBV calibration.

The distributed forcing covers 1981-2026 (16,648 days) while observed inflow
begins only in June 2019. That asymmetry is the point: HBV is calibrated on
the observed window, then run over the whole record to produce a long
hydrograph, which is what the scenario work needs.

Forcing is averaged over the 175 catchment cells because HBV here is lumped.
Inflow arrives in cusecs and is converted to catchment depth so the water
balance closes in mm.
"""
import numpy as np
import pandas as pd

D = "/home/bhanu/hbv/data"
CUSEC_M3S = 0.0283168          # 1 cusec in m3/s
MM_PER_M3S_DAY = 86.4          # m3/s -> mm/day for a 1 km2 catchment

z = np.load(f"{D}/aji4_forcing.npz", allow_pickle=True)
g = np.load(f"{D}/Aji-IV.npz", allow_pickle=True)
area = float(g["catchment_area_km2"])

dates = pd.to_datetime([str(d) for d in z["dates"]], format="%Y%m%d")
precip = z["precip"].mean(axis=0).astype(np.float64)   # cells -> lumped
pet = z["pet"].mean(axis=0).astype(np.float64)
print(f"forcing {dates[0].date()} -> {dates[-1].date()}  {len(dates)} days")
print(f"catchment area {area:.1f} km2, lumped from {z['precip'].shape[0]} cells")
print(f"  precip mm/d: mean {precip.mean():.3f}  max {precip.max():.1f}  "
      f"annual {precip.mean()*365.25:.0f} mm")
print(f"  pet    mm/d: mean {pet.mean():.3f}  annual {pet.mean()*365.25:.0f} mm")

inf = pd.read_csv(f"{D}/Aji-IV_inflow.csv")
inf["date"] = pd.to_datetime(inf["date"])
inf = inf[~inf.date.duplicated(keep="first")].set_index("date")
q_cusec = pd.to_numeric(inf["inflow_cusec"], errors="coerce").reindex(dates)
q_mm = (q_cusec.to_numpy(float) * CUSEC_M3S * MM_PER_M3S_DAY / area)

ok = np.isfinite(q_mm)
print(f"\nobserved inflow: {ok.sum()} days ({100*ok.mean():.1f}% of record)")
print(f"  first {dates[ok][0].date()}  last {dates[ok][-1].date()}")
print(f"  mean {np.nanmean(q_mm):.4f} mm/d  max {np.nanmax(q_mm):.2f}  "
      f"zero on {100*np.mean(q_mm[ok] == 0):.1f}% of observed days")
print(f"  annual runoff {np.nanmean(q_mm)*365.25:.0f} mm/yr vs precip "
      f"{precip.mean()*365.25:.0f} mm/yr  -> runoff coefficient "
      f"{np.nanmean(q_mm)/precip.mean():.3f}")

# Split by water year (June-May) because the monsoon defines the hydrological
# year here; a January cut would put a rising and falling limb in two windows.
cal_end = pd.Timestamp("2023-05-31")
i_cal0 = int(np.argmax(ok))                      # first observed day
i_cal1 = int(np.searchsorted(dates, cal_end))
n = len(dates)
for lbl, a, b in (("spin-up  1981-2019", 0, i_cal0),
                  ("calibrate 2019-2023", i_cal0, i_cal1),
                  ("validate  2023-2026", i_cal1, n)):
    seg = q_mm[a:b]
    v = np.isfinite(seg)
    print(f"  {lbl:22s} {b-a:6d} days, {int(v.sum()):5d} observed "
          f"({100*v.mean():5.1f}%)  mean {np.nanmean(seg) if v.any() else float('nan'):.4f} mm/d")

np.savez_compressed("/home/bhanu/hbv/data/aji4_lumped.npz",
                    precip=precip, pet=pet, q_mm=q_mm, area_km2=area,
                    dates=np.array([d.strftime("%Y-%m-%d") for d in dates]),
                    i_cal0=i_cal0, i_cal1=i_cal1)
print("\nwrote /home/bhanu/hbv/data/aji4_lumped.npz")
