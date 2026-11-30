import glob, os, numpy as np
OUT='/home/bhanu/hbv/outputs'
LIVE={'aji4':34.74,'aji3':None}
for dam,name in (('aji3','Aji-3'),('aji4','Aji-4')):
    fs=sorted(glob.glob(f'{OUT}/{dam}_scen_*_T*_tc24_hourly.npz'))
    if not fs: print(f"{name}: no files"); continue
    print(f"\n{'='*82}\n{name} — flood scenarios, SM-CAPPED (the default), Tc = 24 h\n{'='*82}")
    lv=LIVE[dam]
    hdr=f"{'scenario':10s}{'T':>4s}{'storm':>8s} | {'peak m3/s (p10-p90)':>27s} | {'volume':>10s}"
    print(hdr + (f"{'x live':>8s}" if lv else "") + f" | {'as-cal':>7s}")
    rows=[]
    for f in fs:
        z=np.load(f,allow_pickle=True); A=float(z['area_km2']); cms=A*1e6/1000/3600
        c=z['inflow_mm_h_sm_capped'].reshape(-1,360)
        a=z['inflow_mm_h_as_calibrated'].reshape(-1,360)
        pk=c.max(1)*cms
        rows.append((str(z['antecedent']),int(z['return_period_yr']),float(z['storm_depth_mm']),
                     np.median(pk),np.percentile(pk,10),np.percentile(pk,90),
                     np.median(c.sum(1))/1000*A, np.median(a.max(1)*cms)))
    for cls,T,st,p,lo,hi,v,ac in sorted(rows):
        line=(f"{cls:10s}{T:4d}{st:7.0f}mm | {p:8.0f} ({lo:6.0f}-{hi:7.0f}) | {v:7.1f} MCM")
        if lv: line += f"{v/lv:7.1f}x"
        print(line + f" | {ac:7.0f}")
    print(f"  area {A:,.0f} km2" + (f", live storage {lv} MCM" if lv else
          ", live storage not yet confirmed"))
