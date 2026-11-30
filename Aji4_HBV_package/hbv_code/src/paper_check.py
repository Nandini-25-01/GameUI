import numpy as np, pandas as pd
# --- Table 2 of the paper, zone by zone
Z=[('Rajkot',704.96,268.51,664967000),('Gondal',675.22,227.12,104929000),
   ('Dhrol',643.24,272.61,244785000),('Paddhari',584.32,240.21,527841000),
   ('Lodhika',570.98,192.86,213670000),('Jodia',543.17,220.80,225328000),
   ('Mitana',516.425,180.27,150887000)]
A=np.array([z[3] for z in Z])/1e6
P=np.array([z[1] for z in Z]); R=np.array([z[2] for z in Z])
print("PAPER, Table 2 — Aji River basin zones")
print(f"  total area {A.sum():,.0f} km2  ({len(Z)} zones)")
print(f"  area-weighted rainfall {np.average(P,weights=A):.2f} mm   "
      f"(paper states 622.68)")
print(f"  area-weighted runoff   {np.average(R,weights=A):.2f} mm   "
      f"(paper states 241.07)")
cp = 241.07/622.68
print(f"  => runoff coefficient  {cp:.3f}")
print(f"  per-zone coefficients: {', '.join(f'{r/p:.2f}' for p,r in zip(P,R))}")
print(f"     range {min(r/p for p,r in zip(P,R)):.3f} - {max(r/p for p,r in zip(P,R)):.3f}")

print("\nOUR MODEL — same quantity")
for dam,name in (('aji3','Aji-3'),('aji4','Aji-4')):
    b=np.load(f'/home/bhanu/hbv/outputs/{dam}_bootstrap_76yr.npz',allow_pickle=True)
    Ad=float(b['area_km2'])
    d=pd.DatetimeIndex([pd.Timestamp(str(x)) for x in b['dates']])
    med=b['median']; pr=b['precip']; obs=b['obs']
    n=len(d)/365.25
    ok=np.isfinite(obs)
    print(f"  {name} ({Ad:,.0f} km2)")
    print(f"     76-yr  rainfall {pr.sum()/n:7.1f} mm/yr   modelled runoff "
          f"{med.sum()/n:7.1f} mm/yr  => coeff {med.sum()/pr.sum():.3f}")
    if ok.sum()>0:
        no=ok.sum()/365.25
        print(f"     observed window ({ok.sum():,} d): rainfall {pr[ok].sum()/no:7.1f} "
              f"mm/yr   OBSERVED runoff {np.nansum(obs[ok])/no:7.1f} mm/yr  "
              f"=> coeff {np.nansum(obs[ok])/pr[ok].sum():.3f}")
    print(f"     vs paper {cp:.3f}:  model {med.sum()/pr.sum()/cp:.2f}x, "
          f"observed {(np.nansum(obs[ok])/pr[ok].sum())/cp:.2f}x")
