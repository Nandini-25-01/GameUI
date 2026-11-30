import glob, numpy as np, os
print("Do all flood files carry a complete SM-capped array?\n")
fs=sorted(glob.glob('/home/bhanu/hbv/outputs/aji4_scen_*_T*_tc*_hourly.npz'))
bad=0
for f in fs:
    z=np.load(f,allow_pickle=True)
    a=z['inflow_mm_h_as_calibrated']; c=z['inflow_mm_h_sm_capped']
    ok=(a.shape==c.shape) and np.isfinite(c).all() and (c>=0).all() and c.max()>a.max()
    if not ok: bad+=1
    print(f"  {os.path.basename(f):46s} {c.shape} finite={np.isfinite(c).all()} "
          f"capped/ascal peak = {c.max()/max(a.max(),1e-9):5.2f}x  {'OK' if ok else 'CHECK'}")
print(f"\n{len(fs)} files, {bad} problems")
m=np.load('/home/bhanu/hbv/outputs/aji4_scen_monsoon_daily.npz',allow_pickle=True)
print(f"\nmonsoon file keys: {[k for k in m.files if 'inflow' in k]}")
print(f"  as-calibrated {m['inflow_mm'].shape}  capped {m['inflow_mm_sm_capped'].shape}")
print(f"  seasonal volume median: {np.median(m['inflow_mm'].sum(2))/1000*float(m['area_km2']):.1f}"
      f" -> {np.median(m['inflow_mm_sm_capped'].sum(2))/1000*float(m['area_km2']):.1f} MCM")
