import numpy as np, pandas as pd
for dam,name in (('aji3','Aji-3'),('aji4','Aji-4')):
    z=np.load(f'/home/bhanu/hbv/outputs/{dam}_scen76_hourly.npz',allow_pickle=True)
    A=float(z['area_km2']); cms=A*1e6/1000/86400
    DPY=int(z['days_per_year']); years=list(z['years'])
    f=pd.read_csv(f'/home/bhanu/hbv/data/{dam}_era5_1950_2026.csv',parse_dates=['date'])
    d=pd.DatetimeIndex(f.date)
    wy=np.array([t.year if t.month>=6 else t.year-1 for t in d])
    dts=d[np.concatenate([np.where(wy==y)[0][:DPY] for y in years])]
    q=z['daily_control_capped']*cms          # (50 runs, n days)
    k=np.where(dts==pd.Timestamp('2007-08-09' if dam=='aji4' else '2007-08-09'))[0]
    if len(k)==0: continue
    col=q[:,k[0]]                             # the 50 runs on one day
    print(f"\n{name}, 9 August 2007 — what the 50 runs each produced (m3/s):")
    s=np.sort(col)
    print("  " + "  ".join(f"{v:,.0f}" for v in s[:8]) + "   ...   "
          + "  ".join(f"{v:,.0f}" for v in s[-8:]))
    print(f"  lowest {s.min():,.0f} | p10 {np.percentile(col,10):,.0f} | "
          f"MEDIAN {np.median(col):,.0f} | p90 {np.percentile(col,90):,.0f} | "
          f"highest {s.max():,.0f}")
    print(f"  the shaded band on the plot spans p10 to p90 = "
          f"{np.percentile(col,10):,.0f} to {np.percentile(col,90):,.0f}")
    print(f"  5 runs sit below the band, 5 above (10% each tail)")
