import numpy as np, pandas as pd
for dam,name in (('aji3','Aji-III'),('aji4','Aji-IV')):
    b=np.load(f'/home/bhanu/hbv/outputs/{dam}_bootstrap_76yr.npz',allow_pickle=True)
    z=np.load(f'/home/bhanu/hbv/outputs/{dam}_scen76_hourly.npz',allow_pickle=True)
    A=float(b['area_km2'])
    # --- OLD figure source: the pure daily calibrated run
    d=pd.DatetimeIndex([pd.Timestamp(str(x)) for x in b['dates']])
    wy=np.array([t.year if t.month>=6 else t.year-1 for t in d])
    med=b['median']
    ann_old=pd.Series(med).groupby(wy).sum()
    full=ann_old[[y for y in ann_old.index if (wy==y).sum()>=364]]
    # --- NEW figure source: daily-soil + hourly-routing control
    DPY=int(z['days_per_year']); NY=len(z['years'])
    new=np.median(z['daily_control_ascal'],0)
    ann_new=new.reshape(NY,DPY).sum(1)
    print(f"{name}  ({A:,.0f} km2)")
    print(f"  OLD panel (pure daily run, {len(full)} complete water years):")
    print(f"      MEDIAN annual {np.median(full):7.1f} mm/yr    MEAN annual {full.mean():7.1f} mm/yr")
    print(f"  NEW panel (daily soil + hourly routing, {NY} water years):")
    print(f"      MEDIAN annual {np.median(ann_new):7.1f} mm/yr    MEAN annual {ann_new.mean():7.1f} mm/yr")
    print(f"  skew check: mean/median = {full.mean()/np.median(full):.2f}  "
          f"(driven by a few very wet years)")
    cms=A*1e6/1000/86400
    print(f"  biggest single DAY, new panel: {new.max()*cms:,.0f} m3/s "
          f"({new.max():.1f} mm/d)")
    print()
