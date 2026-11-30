import numpy as np
z = np.load('/home/bhanu/hbv/outputs/aji4_scen76_hourly.npz', allow_pickle=True)
DPY = int(z['days_per_year']); years = list(z['years'])
bys = z['burst_years'].tolist(); sd = z['burst_storm_day']
pc, pb = z['precip_d_control'], z['precip_d_burst10']
d = float(z['burst_depth_mm'])
print(f"design cloudburst depth {d:.1f} mm; storm REPLACES the day's rainfall\n")
lost = 0
for i, y in enumerate(bys):
    yi = years.index(y); j = yi * DPY + int(sd[i])
    print(f"  {y}  day {int(sd[i]):3d}: control {pc[j]:7.2f} mm -> scenario {pb[j]:7.2f} mm"
          + ("   *** WATER REMOVED ***" if pc[j] > pb[j] + 1e-6 else ""))
    if pc[j] > pb[j] + 1e-6:
        lost += 1
print(f"\n{lost} of {len(bys)} storm days had MORE rain before the storm was inserted.")
print("Also check the pooled annual maxima of daily rainfall:")
print(f"  control  1-day max {pc.max():.1f} mm   burst10 1-day max {pb.max():.1f} mm")
