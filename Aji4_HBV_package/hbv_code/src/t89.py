import numpy as np, pandas as pd
T9=[('Rajkot',0.2685,664.97),('Gondal',0.2271,104.93),('Dhrol',0.2726,244.79),
    ('Paddhari',0.2402,527.84),('Lodhika',0.1928,213.67),('Jodia',0.2208,225.33),
    ('Mitana',0.1802,150.89)]
T8=[('Excellent',50.50),('Good',1376.78),('Moderate',599.14),('Poor',90.67),
    ('Very Poor',15.32)]
vol=sum(r*a for _,r,a in T9); ar=sum(a for _,_,a in T9)
print("TABLE 9 — arithmetic check")
print(f"  sum(runoff_m x area_km2) = {vol:,.2f} MCM   paper states 514.07 MCM  "
      f"-> {'MATCHES' if abs(vol-514.07)<0.5 else 'MISMATCH'}")
print(f"  total area {ar:,.2f} km2")
print(f"  => basin-average runoff {vol/ar*1000:,.1f} mm/yr   (Table 2 says 241.07)")
print("  Table 9 runoff (m) is just Table 2 runoff (mm)/1000 — same data, "
      "expressed as volume. No new information about runoff depth.")
print(f"\nTABLE 8 — area check: sum {sum(a for _,a in T8):,.2f} km2  "
      f"(Table 2/9 total {ar:,.2f}) -> {'consistent' if abs(sum(a for _,a in T8)-ar)<1 else 'INCONSISTENT'}")
g=sum(a for n,a in T8 if n in ('Excellent','Good'))
print(f"  'Excellent'+'Good' recharge potential = {g:,.0f} km2 = {100*g/ar:.0f}% of the basin")

print("\nOUR MODEL — annual water volume, for direct comparison")
for dam,name in (('aji3','Aji-3'),('aji4','Aji-4')):
    b=np.load(f'/home/bhanu/hbv/outputs/{dam}_bootstrap_76yr.npz',allow_pickle=True)
    A=float(b['area_km2']); d=pd.DatetimeIndex([pd.Timestamp(str(x)) for x in b['dates']])
    n=len(d)/365.25; med=b['median']; pr=b['precip']; obs=b['obs']; ok=np.isfinite(obs)
    no=ok.sum()/365.25
    print(f"  {name} ({A:,.0f} km2)")
    print(f"     76-yr model : rain {pr.sum()/n:6.1f} mm -> runoff {med.sum()/n:6.1f} mm "
          f"= {med.sum()/n/1000*A:7.1f} MCM/yr")
    print(f"     observed win: rain {pr[ok].sum()/no:6.1f} mm -> runoff "
          f"{np.nansum(obs[ok])/no:6.1f} mm = {np.nansum(obs[ok])/no/1000*A:7.1f} MCM/yr")

print("\nRECONCILIATION — why the paper says 241 mm and our 76-yr model says ~198 mm")
b=np.load('/home/bhanu/hbv/outputs/aji4_bootstrap_76yr.npz',allow_pickle=True)
d=pd.DatetimeIndex([pd.Timestamp(str(x)) for x in b['dates']]); n=len(d)/365.25
P=b['precip'].sum()/n; R=b['median'].sum()/n
print(f"  the paper's rainfall input is {622.68:.1f} mm/yr; ours (ERA5) is {P:.1f} mm/yr "
      f"-> {100*(622.68/P-1):+.1f}%")
print(f"  our coefficient {R/P:.3f} applied to the paper's rainfall gives "
      f"{622.68*R/P:.0f} mm/yr vs their {241.07:.0f}  ({100*(622.68*R/P/241.07-1):+.0f}%)")
print(f"  runoff coefficient rises with wetness, so at 623 mm ours would exceed "
      f"{R/P:.3f} -> the gap closes further")
