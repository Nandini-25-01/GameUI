import numpy as np, pandas as pd
CU=35.3147
OFF={('aji3',2003):17.34,('aji3',2005):134.68,('aji3',2006):298.64,
     ('aji3',2007):5602.72,('aji3',2008):159.34,
     ('aji4',2004):243.92,('aji4',2005):2641.83,('aji4',2006):2019.35,
     ('aji4',2007):3800.27,('aji4',2008):1285.00}
ODATE={('aji3',2003):'18/08',('aji3',2005):'05/08',('aji3',2006):'17/08',
       ('aji3',2007):'08/08',('aji3',2008):'19/09',
       ('aji4',2004):'31/07',('aji4',2005):'17/09',('aji4',2006):'04/07',
       ('aji4',2007):'08/08',('aji4',2008):'17/09'}
for dam,name in (('aji3','Aji-3'),('aji4','Aji-4')):
    b=np.load(f'/home/bhanu/hbv/outputs/{dam}_bootstrap_76yr.npz',allow_pickle=True)
    A=float(b['area_km2']); cms=A*1e6/1000/86400
    d=pd.DatetimeIndex([pd.Timestamp(str(x)) for x in b['dates']])
    med=b['median']*cms; sim=b['sim']*cms
    print(f"\n{name}  ({A:,.0f} km2)   OUR MODELLED ANNUAL MAXIMUM INFLOW")
    print(f"{'year':>5s} {'our max (cusecs)':>18s} {'our max (m3/s)':>15s} {'our date':>10s} "
          f"{'50 runs, cusecs':>24s} | {'official (cusecs)':>18s}")
    for yr in (2003,2004,2005,2006,2007,2008):
        k=(d.year==yr)
        if k.sum()==0: continue
        s=med[k]; dd=d[k]
        j=int(np.argmax(s))
        mm=sim[:,k].max(1)
        off=OFF.get((dam,yr))
        offs=f"{off:,.2f}  ({ODATE[(dam,yr)]})" if off else "not listed"
        print(f"{yr:5d} {s.max()*CU:18,.0f} {s.max():15,.0f} {dd[j].strftime('%d/%m'):>10s} "
              f"{np.percentile(mm,10)*CU:10,.0f} - {np.percentile(mm,90)*CU:<10,.0f} | {offs:>18s}")
