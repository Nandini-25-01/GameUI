import numpy as np
z = np.load('/home/bhanu/hbv/outputs/aji4_scen76_hourly.npz', allow_pickle=True)
A = float(z['area_km2']); cms = A*1e6/1000/3600
SD = int(z['burst_storm_day'][sorted(z['burst_years'].tolist()).index(1990)])
s, e = SD*24, (SD+3)*24
v = z['zoom1990_burst10_capped'][:, s:e] * cms          # (50, 72)
med = np.median(v, 0)
rain = z['precip_h_burst10_zoom'][s:e]

print("Is the flat top real, or an artifact of taking the median across members?\n")
pk_t = v.argmax(1); pk_v = v.max(1)
print(f"  peak TIME across the 50 members : min h{pk_t.min()}, median h{int(np.median(pk_t))}, max h{pk_t.max()}")
print(f"     -> spread of only {pk_t.max()-pk_t.min()} h, so members peak at nearly the SAME hour")
print(f"  peak VALUE across members       : median {np.median(pk_v):.0f}, p10 {np.percentile(pk_v,10):.0f}, p90 {np.percentile(pk_v,90):.0f} m3/s")
print(f"  peak of the median curve        : {med.max():.0f} m3/s")
print(f"  median of the member peaks      : {np.median(pk_v):.0f} m3/s")
print(f"     -> these two agree to {abs(med.max()-np.median(pk_v))/np.median(pk_v)*100:.1f}%, "
      f"so the median curve is NOT smearing the peak\n")

def width(y, frac=0.9):
    k = np.where(y >= frac*y.max())[0]
    return k.max()-k.min()+1
print("How broad is the response?")
print(f"  rainfall: {width(rain,0.5)} h above half its peak, "
      f"{(rain>=0.1*rain.max()).sum()} h above 10%")
print(f"  inflow  : {width(med,0.5)} h above half its peak, "
      f"{(med>=0.1*med.max()).sum()} h above 10%")
print(f"  inflow stays within 10% of its peak for {width(med,0.9)} h  <- the flat top")
print("\nA few individual members (peak value, peak hour, hours within 10% of own peak):")
for i in list(np.argsort(pk_v))[::12]:
    print(f"    member {i:2d}: {pk_v[i]:7.0f} m3/s at h{pk_t[i]:2d}, flat-topped for {width(v[i],0.9):2d} h")
print(f"\nMAXBAS/Tc used for routing: {float(z['tc_hours']):.0f} h triangular unit hydrograph")
