#!/usr/bin/env python3
"""Lumped Aji-I dataset -- the headwater test.

Aji-I is 144 km2 and sits at the top of the Aji chain, so unlike Aji-IV it
receives no upstream releases. If its water balance closes where Aji-IV's does
not, the difference is routing through the cascade. If it shows the same
over-production of runoff from ERA5 rainfall, the problem is the forcing or
the reported inflow, not the cascade.
"""
import numpy as np, pandas as pd

D = "/home/bhanu/hbv/data"
CUSEC_M3S, MM_PER_M3S_DAY = 0.0283168, 86.4
AREA = 143.8      # km2, from the delineated catchment polygon

f = pd.read_csv(f"{D}/aji1_era5_1981_2026.csv", parse_dates=["date"])
w = pd.read_csv(f"{D}/aji_1234_inflow_wide.csv", parse_dates=["date"])
w = w[~w.date.duplicated(keep="first")].set_index("date")
q = (pd.to_numeric(w["Aji-I"], errors="coerce").reindex(f.date).to_numpy(float)
     * CUSEC_M3S * MM_PER_M3S_DAY / AREA)

ok = np.isfinite(q)
i0 = int(np.argmax(ok))
i1 = int(np.searchsorted(f.date.values, np.datetime64("2023-05-31")))
P, E = f.prcp_mm.to_numpy(float), f.pet_mm.to_numpy(float)

print(f"Aji-I  area {AREA} km2   forcing {f.date.min().date()} -> {f.date.max().date()}"
      f"  {len(f)} days")
print(f"  precip {P.mean()*365.25:.0f} mm/yr   pet {E.mean()*365.25:.0f} mm/yr"
      f"   aridity {E.mean()/P.mean():.2f}")
print(f"  observed inflow {int(ok.sum())} days, mean {np.nanmean(q):.4f} mm/d,"
      f" max {np.nanmax(q):.1f}, zeros {100*np.mean(q[ok]==0):.1f}%")
print(f"  runoff coefficient over observed window: "
      f"{np.nanmean(q)/P[ok].mean():.3f}")
for lbl, a, b in (("warm-up", 0, i0), ("calibrate", i0, i1), ("validate", i1, len(f))):
    s = q[a:b]; v = np.isfinite(s)
    print(f"  {lbl:10s} {b-a:6d} d, {int(v.sum()):5d} observed ({100*v.mean():5.1f}%)")

np.savez_compressed(f"{D}/aji1_lumped_era5.npz", precip=P, pet=E, q_mm=q,
                    area_km2=AREA, i_cal0=i0, i_cal1=i1,
                    dates=np.array([d.strftime("%Y-%m-%d") for d in f.date]))
print(f"\nwrote {D}/aji1_lumped_era5.npz")
