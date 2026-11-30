"""What does Aji-IV's rainfall actually look like? Sets the numbers that
'+50% monsoon' and 'cloudburst' have to be defined against."""
import json, numpy as np, pandas as pd

f = pd.read_csv('/home/bhanu/hbv/data/aji4_era5_1950_2026.csv', parse_dates=['date'])
print("forcing:", f.columns.tolist())
print(f"period  {f.date.min().date()} .. {f.date.max().date()}  ({len(f)} d, {len(f)/365.25:.1f} yr)")
f['yr'] = f.date.dt.year
f['mo'] = f.date.dt.month
p = f.set_index('date')['prcp_mm']

# ---- annual and monsoon totals ----
ann = p.groupby(p.index.year).sum()
jjas = p[p.index.month.isin([6, 7, 8, 9])].groupby(p[p.index.month.isin([6,7,8,9])].index.year).sum()
full = ann.loc[1950:2025]; fj = jjas.loc[1950:2025]
print(f"\nannual  mean {full.mean():7.1f} mm  sd {full.std():6.1f}  min {full.min():6.1f}  max {full.max():7.1f}")
print(f"JJAS    mean {fj.mean():7.1f} mm  sd {fj.std():6.1f}  min {fj.min():6.1f}  max {fj.max():7.1f}"
      f"   ({100*fj.mean()/full.mean():.0f}% of annual)")
print(f"\n'+50% monsoon' target JJAS total = {1.5*fj.mean():.0f} mm")
n_hist = int((fj >= 1.5*fj.mean()).sum())
print(f"  historical years at or above that: {n_hist} / {len(fj)}  "
      f"({100*n_hist/len(fj):.0f}%)  -> " +
      (", ".join(str(y) for y in fj.index[fj >= 1.5*fj.mean()]) if n_hist else "none"))
print(f"  that target sits at the {100*(fj < 1.5*fj.mean()).mean():.1f}th percentile of the record")

# ---- wet-day structure in JJAS (what a generator must reproduce) ----
mj = p[p.index.month.isin([6,7,8,9])]
wet = mj[mj >= 1.0]
print(f"\nJJAS daily structure: {100*len(wet)/len(mj):.1f}% wet days (>=1mm), "
      f"wet-day mean {wet.mean():.1f} mm, wet-day sd {wet.std():.1f}")
print("  wet-day intensity quantiles (mm):",
      " ".join(f"p{q}={np.percentile(wet,q):.1f}" for q in (50,75,90,95,99,99.9)))

# ---- daily extremes: is 'cloudburst' even in this record? ----
amax = p.groupby(p.index.year).max().loc[1950:2025]
print(f"\nannual max 1-day rainfall: mean {amax.mean():.1f}  max {amax.max():.1f} mm "
      f"({amax.idxmax()})")
print("  largest 10 daily totals in 76 years:")
for d, v in p.nlargest(10).items():
    print(f"    {d.date()}  {v:7.1f} mm")

# Gumbel fit on annual maxima -> return levels
mu = amax.mean() - 0.5772 * amax.std() * np.sqrt(6) / np.pi
beta = amax.std() * np.sqrt(6) / np.pi
print("  Gumbel return levels for 1-day rainfall (mm):")
for T in (2, 5, 10, 25, 50, 100, 200):
    print(f"    T={T:4d} yr : {mu - beta*np.log(-np.log(1-1/T)):7.1f}")
print(f"  IMD 'cloudburst' is >=100 mm/HOUR -- daily ERA5 max here is {p.max():.0f} mm/day,")
print(f"  so a cloudburst is far outside anything this daily record contains.")

# ---- the calibrated ensemble ----
b = json.load(open('/home/bhanu/hbv/outputs/aji4_bootstrap_76yr.json'))
print("\nbootstrap ensemble keys:", list(b.keys())[:12])
for k in ('n_members','cal_nse','cal_kge','val_nse','val_kge','area_km2','param_names'):
    if k in b: print(f"  {k}: {b[k]}")
z = np.load('/home/bhanu/hbv/outputs/aji4_bootstrap_76yr.npz', allow_pickle=True)
print("npz arrays:", {k: z[k].shape for k in z.files})
