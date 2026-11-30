import numpy as np
print("Why do the two dams respond so differently to the same storm on the same day?\n")
for dam, name in (('aji3','Aji-3'), ('aji4','Aji-4')):
    b = np.load(f'/home/bhanu/hbv/outputs/{dam}_bootstrap_76yr.npz', allow_pickle=True)
    z = np.load(f'/home/bhanu/hbv/outputs/{dam}_scen76_sameday_hourly.npz', allow_pickle=True)
    A = float(z['area_km2']); DPY=int(z['days_per_year'])
    years=list(z['years']); yi=years.index(1990)
    SD=int(z['burst_storm_day'][sorted(z['burst_years'].tolist()).index(1990)])
    pc = z['precip_d_control'][yi*DPY:(yi+1)*DPY]
    print(f"{name}  ({A:,.0f} km2)")
    print(f"   calibrated FC   median {np.median(b['param_FC']):7.1f} mm   "
          f"[p10 {np.percentile(b['param_FC'],10):.0f}, p90 {np.percentile(b['param_FC'],90):.0f}]")
    print(f"   calibrated BETA median {np.median(b['param_BETA']):7.2f}      "
          f"[p10 {np.percentile(b['param_BETA'],10):.2f}, p90 {np.percentile(b['param_BETA'],90):.2f}]")
    print(f"   calibrated K0   median {np.median(b['param_K0']):7.3f}  "
          f"K1 {np.median(b['param_K1']):.3f}  K2 {np.median(b['param_K2']):.3f}")
    print(f"   rain in the 30 days BEFORE the storm: {pc[SD-30:SD].sum():6.1f} mm")
    print(f"   rain on the storm day itself        : {pc[SD]:6.1f} mm (before the storm was inserted)")
    print(f"   1990 season rain to that point      : {pc[:SD].sum():6.1f} mm")
    print()
