import glob, numpy as np
A = 1785.3
print("=== CLASS 1: heavy monsoon, daily ===")
z = np.load('/home/bhanu/hbv/outputs/aji4_scen_monsoon_daily.npz', allow_pickle=True)
q = z['inflow_mm']
print(f"  inflow_mm {q.shape}  = {q.shape[0]}x{q.shape[1]} = {q.shape[0]*q.shape[1]:,} "
      f"episodes x {q.shape[2]} days")
pk = q.max(2).ravel() * A*1e6/1000/86400
vol = q.sum(2).ravel()/1000*A
print(f"  per-episode peak  m3/s : median {np.median(pk):8.0f}  p5 {np.percentile(pk,5):7.0f}  p95 {np.percentile(pk,95):8.0f}")
print(f"  seasonal volume   MCM  : median {np.median(vol):8.1f}  p5 {np.percentile(vol,5):7.1f}  p95 {np.percentile(vol,95):8.1f}")
print(f"  finite: {100*np.isfinite(q).mean():.1f}%   negative: {int((q<0).sum())}")

print("\n=== CLASSES 2 & 3: flash flood + compound, hourly ===")
fs = sorted(glob.glob('/home/bhanu/hbv/outputs/aji4_scen_*_T*_tc*_hourly.npz'))
print(f"  {len(fs)} files")
tot = 0
for f in fs:
    z = np.load(f, allow_pickle=True)
    v = z['inflow_mm_h_sm_capped']
    tot += v.shape[0]*v.shape[1]
print(f"  each: {v.shape} = {v.shape[0]*v.shape[1]:,} episodes x {v.shape[2]} hours")
print(f"  total flood episodes across all files: {tot:,}")

z = np.load('/home/bhanu/hbv/outputs/aji4_scen_compound_T100_tc24_hourly.npz', allow_pickle=True)
v = z['inflow_mm_h_sm_capped']
h = v.reshape(-1, v.shape[-1]) * A*1e6/1000/3600
print(f"\n  sample -- compound, T=100yr, Tc=24h (storm {float(z['storm_depth_mm']):.0f} mm):")
print(f"    peak m3/s: median {np.median(h.max(1)):.0f}  p95 {np.percentile(h.max(1),95):.0f}")
print(f"    first 24 h of the median hydrograph from hour 110 (storm at 120):")
m = np.median(h,0)
print("      " + " ".join(f"{x:6.0f}" for x in m[110:134]))
print(f"    rises from {m[118]:.0f} to peak {m.max():.0f} m3/s at hour {int(np.argmax(m))}")
