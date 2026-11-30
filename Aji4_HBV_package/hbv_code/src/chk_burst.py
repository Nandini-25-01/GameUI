import numpy as np, pandas as pd
z = np.load('/home/bhanu/hbv/outputs/aji4_scen76_hourly.npz', allow_pickle=True)
A = float(z['area_km2']); cms = A*1e6/1000/3600
sd = int(z['burst_storm_day'][sorted(z['burst_years'].tolist()).index(1990)])
print(f"storm on day {sd} of the water year = "
      f"{(pd.Timestamp('1990-06-01')+pd.Timedelta(days=sd)).strftime('%-d %b %Y')}")
DPY = int(z['days_per_year']); years = list(z['years']); yi = years.index(1990)
pc = z['precip_d_control'][yi*DPY:(yi+1)*DPY]
pb = z['precip_d_burst10'][yi*DPY:(yi+1)*DPY]
print(f"rainfall that day: control {pc[sd]:.2f} mm  ->  cloudburst {pb[sd]:.1f} mm")
print(f"rainfall the 5 days around it (control): {np.round(pc[sd-2:sd+3],2)}")
ph = z['precip_h_burst10_zoom'][sd*24:(sd+1)*24]
print(f"\nhourly rainfall on the storm day (mm):")
print("  " + " ".join(f"{v:5.1f}" for v in ph))
print(f"  total {ph.sum():.1f} mm; biggest hour {ph.max():.1f} mm at hour {int(np.argmax(ph))}")
for tag in ('burst10_capped', 'burst10_ascal', 'control_capped', 'control_ascal'):
    v = np.median(z[f'zoom1990_{tag}'], 0) * cms
    w = v[sd*24:(sd+3)*24]
    j = int(np.argmax(w))
    print(f"{tag:16s} peak {w.max():8.1f} m3/s at hour {j} after the day starts "
          f"(= day {sd + j//24}, hour {j%24})")
