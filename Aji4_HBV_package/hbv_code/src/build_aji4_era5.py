#!/usr/bin/env python3
"""Rebuild the lumped Aji-IV dataset on ERA5-Land forcing.

The first build used CHIRPS precipitation (669 mm/yr) while the hydroDL2 runs
use ERA5-Land (632 mm/yr), a 5.9% difference that confounds any comparison
between my HBV and theirs. This puts both on identical forcing so the only
remaining difference is the implementation.

CHIRPS is not obviously the worse product -- it is finer resolution and its
annual total sits closer to the dam's own rain gauge -- but hydroDL2's HBV
requires a temperature series that CHIRPS does not carry, so ERA5-Land is the
one both can share.
"""
import numpy as np
import pandas as pd

D = "/home/bhanu/hbv/data"
CUSEC_M3S, MM_PER_M3S_DAY = 0.0283168, 86.4

f = pd.read_csv(f"{D}/aji4_era5_1981_2026.csv", parse_dates=["date"])
area = float(np.load(f"{D}/Aji-IV.npz", allow_pickle=True)["catchment_area_km2"])
precip = f.prcp_mm.to_numpy(float)
pet = f.pet_mm.to_numpy(float)
dates = f.date

inf = pd.read_csv(f"{D}/Aji-IV_inflow.csv")
inf["date"] = pd.to_datetime(inf["date"])
inf = inf[~inf.date.duplicated(keep="first")].set_index("date")
q_mm = (pd.to_numeric(inf["inflow_cusec"], errors="coerce").reindex(dates)
        .to_numpy(float) * CUSEC_M3S * MM_PER_M3S_DAY / area)

ok = np.isfinite(q_mm)
i_cal0 = int(np.argmax(ok))
i_cal1 = int(np.searchsorted(dates.values, np.datetime64("2023-05-31")))
n = len(dates)

print(f"ERA5-Land forcing {dates.iloc[0].date()} -> {dates.iloc[-1].date()}  {n} days")
print(f"  precip {precip.mean()*365.25:.0f} mm/yr   pet {pet.mean()*365.25:.0f} mm/yr")
print(f"  observed inflow {int(ok.sum())} days, mean {np.nanmean(q_mm):.4f} mm/d")
print(f"  runoff coefficient over observed window: "
      f"{np.nanmean(q_mm)/precip[ok].mean():.3f}")
for lbl, a, b in (("warm-up", 0, i_cal0), ("calibrate", i_cal0, i_cal1),
                  ("validate", i_cal1, n)):
    seg = q_mm[a:b]
    v = np.isfinite(seg)
    print(f"  {lbl:10s} {b-a:6d} d, {int(v.sum()):5d} observed ({100*v.mean():5.1f}%)")

np.savez_compressed(f"{D}/aji4_lumped_era5.npz",
                    precip=precip, pet=pet, q_mm=q_mm, area_km2=area,
                    dates=np.array([d.strftime("%Y-%m-%d") for d in dates]),
                    i_cal0=i_cal0, i_cal1=i_cal1)
print(f"\nwrote {D}/aji4_lumped_era5.npz")
