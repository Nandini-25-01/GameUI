import numpy as np, pandas as pd
f=pd.read_csv('/home/bhanu/hbv/data/aji3_era5_1950_2026.csv',parse_dates=['date'])
dts=pd.DatetimeIndex(f.date)
wy=np.array([t.year if t.month>=6 else t.year-1 for t in dts])
z=np.load('/home/bhanu/hbv/outputs/aji3_scen76_hourly.npz',allow_pickle=True)
years=list(z['years']); DPY=int(z['days_per_year'])
# TRUE dates used by the generator
sidx=np.concatenate([np.where(wy==y)[0][:DPY] for y in years])
true=dts[sidx]
# WRONG dates my plot_simple.py assumed
wrong=pd.date_range('1950-06-01',periods=len(years)*DPY,freq='D')
A=float(z['area_km2']); cms=A*1e6/1000/86400
v=np.median(z['daily_control_ascal'],0)*cms
k=int(np.argmax(v))
print(f"peak value {v.max():,.0f} m3/s at index {k}")
print(f"  TRUE  date (real calendar from the forcing) : {true[k].date()}")
print(f"  WRONG date my plot 1 printed (365-day years): {wrong[k].date()}")
print(f"  drift at that point: {(true[k]-wrong[k]).days} days")
print(f"  drift by the end of the record: {(true[-1]-wrong[-1]).days} days")
print(f"\nDays dropped by taking only the first 365 of each water year:")
tot=sum((wy==y).sum() for y in years)
print(f"  water years span {tot:,} real days; generator used {len(years)*DPY:,} "
      f"-> {tot-len(years)*DPY} days omitted (the 366th of each leap water year)")
