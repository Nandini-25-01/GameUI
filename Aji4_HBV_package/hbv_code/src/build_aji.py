#!/usr/bin/env python3
"""Build a lumped dataset for any Aji dam from ERA5-Land forcing + WRD inflow.

Areas come from the SRTM catchment polygons, each of which was independently
corroborated by MERIT to within ~5%.
"""
import sys
import numpy as np, pandas as pd

D = "/home/bhanu/hbv/data"
CUSEC_M3S, MM_PER_M3S_DAY = 0.0283168, 86.4
AREA = {"aji1": 143.8, "aji2": 449.0, "aji3": 1385.2, "aji4": 1785.3}
COL = {"aji1": "Aji-I", "aji2": "Aji-II", "aji3": "Aji-III", "aji4": "Aji-IV"}

tag = sys.argv[1]
a = AREA[tag]
f = pd.read_csv(f"{D}/{tag}_era5_1981_2026.csv", parse_dates=["date"])
w = pd.read_csv(f"{D}/aji_1234_inflow_wide.csv", parse_dates=["date"])
w = w[~w.date.duplicated(keep="first")].set_index("date")
q = (pd.to_numeric(w[COL[tag]], errors="coerce").reindex(f.date).to_numpy(float)
     * CUSEC_M3S * MM_PER_M3S_DAY / a)
P, E = f.prcp_mm.to_numpy(float), f.pet_mm.to_numpy(float)
ok = np.isfinite(q)
i0 = int(np.argmax(ok))
i1 = int(np.searchsorted(f.date.values, np.datetime64("2023-05-31")))

print(f"{COL[tag]}  area {a} km2   {len(f)} days   "
      f"precip {P.mean()*365.25:.0f} mm/yr  pet {E.mean()*365.25:.0f} mm/yr")
print(f"  observed {int(ok.sum())} d, mean {np.nanmean(q):.4f} mm/d, "
      f"max {np.nanmax(q):.1f}, zeros {100*np.mean(q[ok]==0):.1f}%, "
      f"runoff coefficient {np.nanmean(q)/P[ok].mean():.3f}")
print(f"  calibrate {i1-i0} d ({int(np.isfinite(q[i0:i1]).sum())} obs)   "
      f"validate {len(f)-i1} d ({int(np.isfinite(q[i1:]).sum())} obs)")
np.savez_compressed(f"{D}/{tag}_lumped_era5.npz", precip=P, pet=E, q_mm=q,
                    area_km2=a, i_cal0=i0, i_cal1=i1,
                    dates=np.array([d.strftime("%Y-%m-%d") for d in f.date]))
