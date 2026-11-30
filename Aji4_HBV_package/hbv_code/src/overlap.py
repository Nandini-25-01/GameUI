import numpy as np
print("Is the Aji-3 vs Aji-4 difference bigger than the model's own uncertainty?\n")
res={}
for dam,name in (('aji3','Aji-3'),('aji4','Aji-4')):
    z=np.load(f'/home/bhanu/hbv/outputs/{dam}_scen76_sameday_hourly.npz',allow_pickle=True)
    A=float(z['area_km2']); cms=A*1e6/1000/3600
    SD=int(z['burst_storm_day'][sorted(z['burst_years'].tolist()).index(1990)])
    v=z[f'zoom1990_burst10_capped'][:,SD*24:(SD+2)*24]*cms      # (50 members, 48 h)
    pk=v.max(1)                                                # each member's peak
    res[dam]=(name,A,pk)
    print(f"{name}: peak inflow across the 50 calibrated members (m3/s)")
    print(f"   median {np.median(pk):8.1f}   p10 {np.percentile(pk,10):8.1f}   "
          f"p90 {np.percentile(pk,90):8.1f}   min {pk.min():6.1f}  max {pk.max():8.1f}")
    print(f"   per km2: median {np.median(pk)/A:.3f}  p10 {np.percentile(pk,10)/A:.3f}  "
          f"p90 {np.percentile(pk,90)/A:.3f}")
n3,A3,p3=res['aji3']; n4,A4,p4=res['aji4']
lo=max(np.percentile(p3,10)/A3,np.percentile(p4,10)/A4)
hi=min(np.percentile(p3,90)/A3,np.percentile(p4,90)/A4)
print(f"\nSpecific-discharge p10-p90 bands:")
print(f"   Aji-3 {np.percentile(p3,10)/A3:.3f} - {np.percentile(p3,90)/A3:.3f} m3/s per km2")
print(f"   Aji-4 {np.percentile(p4,10)/A4:.3f} - {np.percentile(p4,90)/A4:.3f} m3/s per km2")
print(f"   overlap: {'YES, ' if hi>lo else 'NO'}"
      + (f"{lo:.3f} - {hi:.3f}" if hi>lo else ""))
# how often does a random Aji-3 member out-produce a random Aji-4 member?
w=(p3[:,None]/A3 > p4[None,:]/A4).mean()
print(f"\n   P(a random Aji-3 member gives a higher specific peak than a random "
      f"Aji-4 member) = {100*w:.0f}%")
print(f"   (50% would mean the two dams are indistinguishable)")
