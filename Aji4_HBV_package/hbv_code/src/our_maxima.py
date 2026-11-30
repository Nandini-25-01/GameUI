import numpy as np, pandas as pd
CU = 35.3147
for dam,name in (('aji3','Aji-3'),('aji4','Aji-4')):
    b=np.load(f'/home/bhanu/hbv/outputs/{dam}_bootstrap_76yr.npz',allow_pickle=True)
    z=np.load(f'/home/bhanu/hbv/outputs/{dam}_scen76_hourly.npz',allow_pickle=True)
    A=float(b['area_km2'])
    cms_d=A*1e6/1000/86400; cms_h=A*1e6/1000/3600
    d=pd.DatetimeIndex([pd.Timestamp(str(x)) for x in b['dates']])
    print(f"\n{'='*74}\n{name}   catchment {A:,.0f} km2\n{'='*74}")

    # --- calibrated daily run, historical weather
    med=b['median']*cms_d; sim=b['sim']*cms_d
    k=int(np.argmax(med))
    print(f"1. HISTORICAL weather, daily, as calibrated")
    print(f"     biggest day (median member) {med.max():8,.0f} m3/s  on {d[k].date()}")
    mx=sim.max(1)
    print(f"     across the 50 members       {np.percentile(mx,10):8,.0f} - "
          f"{np.percentile(mx,90):,.0f} m3/s   (median {np.median(mx):,.0f})")
    print(f"     highest any member reaches  {mx.max():8,.0f} m3/s")

    # --- hourly pipeline, historical + capped
    for tag,lab in (('control_ascal','as calibrated'),('control_capped','SM-capped (physical)')):
        v=np.median(z[f'daily_{tag}'],0)*cms_d
        print(f"2. HISTORICAL weather, hourly pipeline, {lab}")
        print(f"     biggest DAY {v.max():8,.0f} m3/s")
    # hourly instantaneous from the zoom year only (full hourly not stored)
    for tag,lab in (('monsoon5_capped','+50% monsoon'),('burst10_capped','cloudburst')):
        h=z[f'zoom1990_{tag}']*cms_h
        print(f"3. SCENARIO {lab}, hourly, 1990 (the one year stored hourly)")
        print(f"     biggest HOUR (median member) {np.median(h,0).max():8,.0f} m3/s")
        print(f"     across the 50 members        {np.percentile(h.max(1),10):8,.0f} - "
              f"{np.percentile(h.max(1),90):,.0f} m3/s")

    print(f"-- for comparison --")
    w=pd.read_csv('/home/bhanu/hbv/data/aji_1234_inflow_wide.csv')
    col={'aji3':'Aji-III','aji4':'Aji-IV'}[dam]
    obs=pd.to_numeric(w[col],errors='coerce')
    print(f"     WRD observed max 2019-2026  {obs.max()/CU:8,.0f} m3/s "
          f"({obs.max():,.0f} cusecs)")
    if dam=='aji3':
        print(f"     NWRWS 'max observed flood'  {8302.87:8,.0f} m3/s (stated in cumecs)")
    print(f"     our 76-yr max in cusecs     {med.max()*CU:8,.0f} cusecs")
