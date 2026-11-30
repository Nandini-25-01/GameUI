import numpy as np, json
A=1785.3; cms=A*1e6/1000/3600
print("Effect of the SM cap on the flood scenarios, per statistic\n")
print(f"{'scenario':22s}{'median peak':>26s}{'p90 peak':>22s}{'max any member':>22s}")
print(f"{'':22s}{'ascal -> capped':>26s}{'ascal -> capped':>22s}{'ascal -> capped':>22s}")
for cls in ('flood','compound'):
    for T in (10,100):
        f=f'/home/bhanu/hbv/outputs/aji4_scen_{cls}_T{T}_tc24_hourly.npz'
        z=np.load(f,allow_pickle=True)
        a=z['inflow_mm_h_as_calibrated'].reshape(-1,360).max(1)*cms
        c=z['inflow_mm_h_sm_capped'].reshape(-1,360).max(1)*cms
        print(f"{cls+' T='+str(T):22s}"
              f"{np.median(a):8.0f} ->{np.median(c):8.0f} ({np.median(c)/np.median(a):4.1f}x)"
              f"{np.percentile(a,90):7.0f} ->{np.percentile(c,90):7.0f} "
              f"({np.percentile(c,90)/np.percentile(a,90):4.2f}x)"
              f"{a.max():7.0f} ->{c.max():7.0f} ({c.max()/a.max():4.2f}x)")

print("\nWHY the max falls while the median rises:")
z=np.load('/home/bhanu/hbv/outputs/aji4_scen_flood_T100_tc24_hourly.npz',allow_pickle=True)
a=z['inflow_mm_h_as_calibrated'].reshape(-1,360).max(1)*cms
c=z['inflow_mm_h_sm_capped'].reshape(-1,360).max(1)*cms
r=c/np.maximum(a,1e-9)
print(f"  per-episode ratio capped/ascal: {np.percentile(r,5):.2f} (p5) "
      f"{np.median(r):.2f} (median) {np.percentile(r,95):.1f} (p95)")
print(f"  episodes where capping RAISED the peak : {100*(r>1).mean():.0f}%")
print(f"  episodes where capping LOWERED it      : {100*(r<1).mean():.0f}%")
print("""
  The cap acts in two opposing places:
    on the storm day  -> excess above FC becomes runoff  => RAISES the peak
    during spin-up    -> SM is held at FC instead of drifting far above it,
                         so the storm lands on DRIER soil => LOWERS the peak
  For most episodes the first dominates (median x12). For the handful whose
  uncapped spin-up had piled SM far above FC, the second dominates, so the
  extreme tail comes down. Both are the cap working correctly -- the capped
  run is the physical one in every case.""")
