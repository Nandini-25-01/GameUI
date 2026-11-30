import numpy as np, pandas as pd
PAP=dict(area=2132.41, rain=622.68, runoff=241.07, vol=514.07,
         dep75_mcm=152.97, dep75_m=0.072, elev=(21,260), river_km=164)
print("PAPER (Ghritesh et al. 2024, IJECC 14(7):16-33)")
print(f"  basin {PAP['area']:,.2f} km2 | rainfall {PAP['rain']} mm | "
      f"runoff {PAP['runoff']} mm | volume {PAP['vol']} MCM")
print(f"  period 1981-2020 (40 yr), 7 rain gauges, Thiessen+IDW")
print(f"  runoff METHOD: SCS Curve Number  <- modelled, not measured")
print(f"  75% dependable runoff {PAP['dep75_mcm']} MCM = "
      f"{PAP['dep75_mcm']/PAP['area']*1000:.1f} mm  (paper says {PAP['dep75_m']*1000:.0f} mm)")
print(f"  => their 75%-dependable / mean = {PAP['dep75_mcm']/PAP['vol']:.3f}")

for dam,name in (('aji3','Aji-3'),('aji4','Aji-4')):
    b=np.load(f'/home/bhanu/hbv/outputs/{dam}_bootstrap_76yr.npz',allow_pickle=True)
    A=float(b['area_km2'])
    d=pd.DatetimeIndex([pd.Timestamp(str(x)) for x in b['dates']])
    wy=np.array([t.year if t.month>=6 else t.year-1 for t in d])
    med=b['median']; pr=b['precip']
    print(f"\n{'='*70}\n{name} ({A:,.0f} km2)  — OUR MODEL ON THE PAPER'S OWN PERIOD\n{'='*70}")
    for lab,lo,hi in (("full record 1950-2025",1950,2025),
                      ("paper's period 1981-2020",1981,2020)):
        m=(wy>=lo)&(wy<=hi)
        yrs=np.unique(wy[m]); yrs=[y for y in yrs if (wy==y).sum()>=364]
        aP=np.array([pr[wy==y].sum() for y in yrs])
        aR=np.array([med[wy==y].sum() for y in yrs])
        print(f"  {lab}  ({len(yrs)} water years)")
        print(f"      rainfall  mean {aP.mean():7.1f} mm/yr    "
              f"(paper {PAP['rain']:.1f} -> ours is {100*(aP.mean()/PAP['rain']-1):+.1f}%)")
        print(f"      runoff    mean {aR.mean():7.1f} mm/yr    "
              f"(paper {PAP['runoff']:.1f} -> ours is {100*(aR.mean()/PAP['runoff']-1):+.1f}%)")
        print(f"      coeff          {aR.sum()/aP.sum():7.3f}      "
              f"(paper {PAP['runoff']/PAP['rain']:.3f})")
        print(f"      volume    {aR.mean()/1000*A:7.1f} MCM/yr over our {A:,.0f} km2")
        print(f"      75% dependable (25th pct of years) {np.percentile(aR,25):6.1f} mm/yr"
              f"   ratio to mean {np.percentile(aR,25)/aR.mean():.3f} "
              f"(paper {PAP['dep75_mcm']/PAP['vol']:.3f})")
        if lo==1981:
            print(f"      scaled to the paper's 2,132 km2: "
                  f"{aR.mean()/1000*PAP['area']:7.1f} MCM/yr  (paper {PAP['vol']:.1f})")

z=np.load('/home/bhanu/hbv/data/Aji-IV.npz',allow_pickle=True)
e=z['elev']
print(f"\n{'='*70}\nTOPOGRAPHY CROSS-CHECK\n{'='*70}")
print(f"  paper elevation range      {PAP['elev'][0]} - {PAP['elev'][1]} m")
print(f"  our Aji-IV D8 network      {e.min():.0f} - {e.max():.0f} m")
print(f"  paper: slope 0-5% covers 98.26% of the basin -> very flat")
print(f"  our Kirpich slope 0.00214 m/m = 0.21%        -> consistent")
print(f"  paper river length 164 km; our longest flow path 90.7 km "
      f"(Aji-IV outlet, not the full basin to the sea)")
