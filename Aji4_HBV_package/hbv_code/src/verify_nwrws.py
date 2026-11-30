import numpy as np, pandas as pd
CU = 35.3147   # cusecs per m3/s
T = [('aji3','Aji-3',2003,17.34,'2003-08-18'),('aji3','Aji-3',2005,134.68,'2005-08-05'),
     ('aji3','Aji-3',2006,298.64,'2006-08-17'),('aji3','Aji-3',2007,5602.72,'2007-08-08'),
     ('aji3','Aji-3',2008,159.34,'2008-09-19'),
     ('aji4','Aji-4',2004,243.92,'2004-07-31'),('aji4','Aji-4',2005,2641.83,'2005-09-17'),
     ('aji4','Aji-4',2006,2019.35,'2006-07-04'),('aji4','Aji-4',2007,3800.27,'2007-08-08'),
     ('aji4','Aji-4',2008,1285.00,'2008-09-17')]
M = {}
for dam in ('aji3','aji4'):
    b = np.load(f'/home/bhanu/hbv/outputs/{dam}_bootstrap_76yr.npz', allow_pickle=True)
    A = float(b['area_km2']); cms = A*1e6/1000/86400
    d = pd.DatetimeIndex([pd.Timestamp(str(x)) for x in b['dates']])
    M[dam] = dict(A=A, d=d,
                  med=pd.Series(b['median']*cms, index=d),
                  lo=pd.Series(np.percentile(b['sim'],10,0)*cms, index=d),
                  hi=pd.Series(np.percentile(b['sim'],90,0)*cms, index=d),
                  P=pd.Series(b['precip'], index=d))

print("REPORTED value vs OUR MODEL, on the exact reported date")
print(f"{'dam':6s} {'date':11s} {'reported':>18s} {'model that day':>15s} "
      f"{'model p10-p90':>18s} {'rain that day':>14s}")
for dam,name,yr,cus,dt in T:
    m = M[dam]; t = pd.Timestamp(dt)
    if t not in m['med'].index:
        print(f"{name:6s} {dt:11s}  date outside model record"); continue
    print(f"{name:6s} {dt:11s} {cus:9.2f} cs ={cus/CU:6.1f} "
          f"{m['med'][t]:12.1f} m3/s {m['lo'][t]:8.1f}-{m['hi'][t]:<8.1f} "
          f"{m['P'][t]:9.1f} mm")

print("\nDoes OUR model's yearly biggest day fall on the reported peak date?")
for dam,name,yr,cus,dt in T:
    m = M[dam]; t = pd.Timestamp(dt)
    yrmask = (m['med'].index.year == yr)
    s = m['med'][yrmask]
    if len(s) == 0: continue
    k = s.idxmax()
    rain = m['P'][yrmask]
    kr = rain.idxmax()
    print(f"  {name} {yr}: reported {t.strftime('%d %b')} | model max "
          f"{k.strftime('%d %b')} = {s.max():7.1f} m3/s | biggest rain "
          f"{kr.strftime('%d %b')} = {rain.max():5.1f} mm | "
          f"gap {abs((k-t).days):3d} d")

print("\nWhat the reported numbers imply as a runoff rate:")
for dam,name,yr,cus,dt in T[:1]+T[3:4]+T[5:6]+T[8:9]:
    A = M[dam]['A']
    print(f"  {name} {yr}: {cus:8.2f} cusecs = {cus/CU:6.2f} m3/s over {A:,.0f} km2 "
          f"= {cus/CU/A*1000:.4f} litres per second per km2")
