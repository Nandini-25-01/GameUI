import numpy as np, pandas as pd
CU=35.3147
ROW=[('aji3',2003,  17.34),('aji3',2005, 134.68),('aji3',2006, 298.64),
     ('aji3',2007,5602.72),('aji3',2008, 159.34),
     ('aji4',2004, 243.92),('aji4',2005,2641.83),('aji4',2006,2019.35),
     ('aji4',2007,3800.27),('aji4',2008,1285.00)]
M={}
for dam in ('aji3','aji4'):
    b=np.load(f'/home/bhanu/hbv/outputs/{dam}_bootstrap_76yr.npz',allow_pickle=True)
    A=float(b['area_km2']); cms=A*1e6/1000/86400
    d=pd.DatetimeIndex([pd.Timestamp(str(x)) for x in b['dates']])
    M[dam]=dict(A=A,d=d,sim=b['sim']*cms,P=pd.Series(b['precip'],index=d))
DES={'aji3':8302.87,'aji4':np.nan}   # stated "maximum observed flood", cumecs

print("If the column is CUSECS (as labelled) vs CUMECS (mislabelled):\n")
print(f"{'dam':6s}{'yr':>5s}{'value':>9s} | {'as cusecs':>20s} | {'as cumecs':>20s} | "
      f"{'our model peak':>14s} {'yr rain':>8s}")
print(f"{'':6s}{'':>5s}{'':>9s} | {'m3/s':>9s}{'per km2':>11s} | {'m3/s':>9s}{'per km2':>11s} |")
for dam,yr,v in ROW:
    m=M[dam]; A=m['A']; k=(m['d'].year==yr)
    pk=float(np.median(m['sim'][:,k].max(1)))
    rain=float(m['P'][k].sum())
    print(f"{dam:6s}{yr:5d}{v:9.2f} | {v/CU:9.1f}{v/CU/A:11.4f} | {v:9.1f}{v/A:11.3f} | "
          f"{pk:12.0f}  {rain:7.0f}mm")

print("\nPlausibility test — specific peak discharge, m3/s per km2")
print("  a monsoon catchment of this size should peak somewhere near 0.1 - 6")
cs=[v/CU/M[d]['A'] for d,y,v in ROW]; cm=[v/M[d]['A'] for d,y,v in ROW]
print(f"  reading as CUSECS: {min(cs):.4f} to {max(cs):.4f}   <- all far too small")
print(f"  reading as CUMECS: {min(cm):.4f} to {max(cm):.4f}   <- spans dry year to major flood")
print(f"  Aji-3 stated 'maximum observed flood' = {DES['aji3']:.0f} cumecs "
      f"= {DES['aji3']/M['aji3']['A']:.2f} per km2")
print(f"  Aji-3 2007 as cumecs = {5602.72/M['aji3']['A']:.2f} per km2 "
      f"= {100*5602.72/DES['aji3']:.0f}% of that stated maximum  <- coherent")

print("\nOur model vs the CUMECS reading (ratio model/reported):")
rs=[]
for dam,yr,v in ROW:
    m=M[dam]; k=(m['d'].year==yr); pk=float(np.median(m['sim'][:,k].max(1)))
    rs.append(pk/v); print(f"  {dam} {yr}: {pk/v:6.2f}x")
print(f"  spread {min(rs):.2f}x to {max(rs):.2f}x  (median {np.median(rs):.2f}x)")
