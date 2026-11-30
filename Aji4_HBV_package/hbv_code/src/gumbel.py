import numpy as np, pandas as pd
f = pd.read_csv('/home/bhanu/hbv/data/aji4_era5_1950_2026.csv', parse_dates=['date'])
d = pd.DatetimeIndex(f.date); P = f.prcp_mm.to_numpy(float)
am = pd.Series(P).groupby(d.year).max().loc[1950:2025]      # 76 annual maxima
print(f"76 annual maxima: mean {am.mean():.1f} mm, spread (std dev) {am.std():.1f} mm")
print(f"  smallest {am.min():.1f}   largest {am.max():.1f} ({am.idxmax()})")
beta = am.std() * np.sqrt(6) / np.pi
mu = am.mean() - 0.5772 * beta
print(f"\nGumbel fit -> only two numbers: mu = {mu:.1f} mm, beta = {beta:.1f} mm")
print("  formula: amount(T) = mu - beta * ln(-ln(1 - 1/T))")
print("\n  T (years)   from the CURVE   just COUNTING (rank the 76 values)")
s = np.sort(am.values)[::-1]
for T in (2, 5, 10, 25, 50, 100):
    curve = mu - beta * np.log(-np.log(1 - 1/T))
    r = 76 / T                       # a T-year event is beaten 76/T times in 76 yr
    cnt = np.interp(r, np.arange(1, 77), s) if r >= 1 else np.nan
    cs = f"{cnt:8.1f}  (about the {r:.1f}th largest)" if r >= 1 else "     n/a  (beyond the record)"
    print(f"  {T:5d}      {curve:8.1f} mm     {cs}")
