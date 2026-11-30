import numpy as np, pandas as pd
GUM={'aji3':{2:0,5:0},'aji4':{}}
REP={'aji3':[(2003,17.34),(2005,134.68),(2006,298.64),(2007,5602.72),(2008,159.34)],
     'aji4':[(2004,243.92),(2005,2641.83),(2006,2019.35),(2007,3800.27),(2008,1285.00)]}
for dam,name in (('aji3','Aji-3'),('aji4','Aji-4')):
    f=pd.read_csv(f'/home/bhanu/hbv/data/{dam}_era5_1950_2026.csv',parse_dates=['date'])
    d=pd.DatetimeIndex(f.date); P=f.prcp_mm.to_numpy(float)
    am=pd.Series(P).groupby(d.year).max().loc[1950:2025]
    beta=am.std()*np.sqrt(6)/np.pi; mu=am.mean()-0.5772*beta
    rl={T: mu-beta*np.log(-np.log(1-1/T)) for T in (2,5,10,25,50,100)}
    print(f"\n{name}: ERA5 return levels (mm/day) "
          + "  ".join(f"T{T}={v:.0f}" for T,v in rl.items()))
    print(f"  {'year':>5s}{'ERA5 max day':>14s}{'its return period':>20s}"
          f"{'reported peak':>15s}")
    for yr,v in REP[dam]:
        k=(d.year==yr); pm=P[k].max(); dm=d[k][int(np.argmax(P[k]))]
        # invert Gumbel for that depth
        z=(pm-mu)/beta; T=1/(1-np.exp(-np.exp(-z))) if z>-5 else 1.0
        print(f"  {yr:5d}{pm:11.1f} mm  {dm.strftime('%d %b'):>7s}"
              f"{T:12.1f} yr{v:14,.0f} m3/s")
    print(f"  record ERA5 day 1950-2026: {P.max():.1f} mm ({d[int(np.argmax(P))].date()})")
print("""
So: to produce a 3,800 m3/s peak our model needs roughly a 100-year storm
(324 mm). ERA5's biggest day in 2007 is about a 5-year storm. If the reported
peak is real, ERA5 under-caught that storm substantially -- which is a
DIFFERENT problem from the soil-moisture cap, and is a well-documented
reanalysis weakness for convective monsoon extremes. Note it does not conflict
with the earlier finding that ERA5 matches the 40-year MEAN rainfall to 1%:
means and extremes are different statistics.""")
