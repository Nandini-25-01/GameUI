import json, numpy as np
z = np.load('/home/bhanu/hbv/outputs/aji4_bootstrap_76yr.npz', allow_pickle=True)
b = json.load(open('/home/bhanu/hbv/outputs/aji4_bootstrap_76yr.json'))
A = float(z['area_km2'])
print(f"Aji-IV  area {A:.1f} km2   members {b['members']}   {b['method']}")
print(f"  cal NSE {b['cal_nse_median']:.3f} / KGE {b['cal_kge_median']:.3f}   "
      f"val NSE {b['val_nse_median']:.3f} / KGE {b['val_kge_median']:.3f}")
print(f"  bias {b['bias_pct']}%   spread {b['spread_pct']}%")

print("\ncalibrated parameter ensemble (median [p10-p90]):")
for p in ('FC','LP','BETA','PERC','UZL','K0','K1','K2','MAXBAS'):
    v = z[f'param_{p}']
    print(f"  {p:7s} {np.median(v):8.3f}  [{np.percentile(v,10):7.3f} .. {np.percentile(v,90):7.3f}]")

mb = z['param_MAXBAS']
print(f"\nMAXBAS = triangular unit-hydrograph base, in DAYS.")
print(f"  median {np.median(mb):.2f} d  -> catchment response time ~{np.median(mb)*24:.0f} h")
print(f"  A daily timestep can only resolve a hydrograph whose rise is >~1 day.")

# simulated flow magnitudes
sim, dates = z['median'], z['dates']
print(f"\nsimulated inflow (76 yr, mm/d over {A:.0f} km2):")
for q in (50, 90, 99, 99.9, 100):
    v = np.nanpercentile(sim, q)
    print(f"  p{q:<5} {v:8.3f} mm/d = {v/1000*A*1e6/86400:9.1f} m3/s = {v/1000*A*1e6/1e6:8.2f} MCM/d")
print(f"  mean annual runoff {np.nansum(sim)/76.6:.1f} mm/yr "
      f"({np.nansum(sim)/76.6/574.1*100:.0f}% of the 574 mm/yr rainfall)")
