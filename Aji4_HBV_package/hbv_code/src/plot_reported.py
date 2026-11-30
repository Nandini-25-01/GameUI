#!/usr/bin/env python3
"""Our modelled inflow zoomed to 2003-2008, with the NWRWS reported peaks marked.

The reported values are plotted in m3/s. The NWRWS table labels that column
"In Cusecs", but it is demonstrably cumecs: the Aji-4 salient-features page
gives the same 2005 event as 93,296 "cumecs", and 93,296/35.3147 = 2,641.85,
matching the table's 2,641.83 to five significant figures.
"""
import numpy as np, pandas as pd
import matplotlib; matplotlib.use('Agg')
import matplotlib.pyplot as plt

BLUE, RED = '#2a78d6', '#e34948'
INK, INK2, MUTED, SURF = '#0b0b0b', '#52514e', '#b0afaa', '#fcfcfb'
OUT='/home/bhanu/hbv/outputs'
plt.rcParams.update({
    'figure.facecolor': SURF, 'axes.facecolor': SURF, 'font.size': 11.5,
    'axes.labelsize': 12, 'axes.titlesize': 13.5, 'axes.edgecolor': MUTED,
    'axes.linewidth': 0.9, 'xtick.color': INK2, 'ytick.color': INK2,
    'text.color': INK, 'axes.labelcolor': INK, 'legend.frameon': False,
    'grid.color': MUTED, 'grid.linewidth': 0.6, 'grid.alpha': 0.40})

REP={'aji3':[('2003-08-18',17.34),('2005-08-05',134.68),('2006-08-17',298.64),
             ('2007-08-08',5602.72),('2008-09-19',159.34)],
     'aji4':[('2004-07-31',243.92),('2005-09-17',2641.83),('2006-07-04',2019.35),
             ('2007-08-08',3800.27),('2008-09-17',1285.00)]}
Y0,Y1='2003-01-01','2008-12-31'

fig, ax = plt.subplots(2,1, figsize=(14.0, 8.6), sharex=True)
fig.subplots_adjust(hspace=0.26, top=0.80, bottom=0.085, left=0.075, right=0.975)

for i,(dam,name) in enumerate((('aji3','Aji-3'),('aji4','Aji-4'))):
    z=np.load(f'{OUT}/{dam}_scen76_hourly.npz',allow_pickle=True)
    A=float(z['area_km2']); cms=A*1e6/1000/86400
    DPY=int(z['days_per_year']); years=list(z['years'])
    f=pd.read_csv(f'/home/bhanu/hbv/data/{dam}_era5_1950_2026.csv',parse_dates=['date'])
    d=pd.DatetimeIndex(f.date)
    wy=np.array([t.year if t.month>=6 else t.year-1 for t in d])
    dts=d[np.concatenate([np.where(wy==y)[0][:DPY] for y in years])]
    q=z['daily_control_capped']*cms
    med=np.median(q,0); lo=np.percentile(q,10,0); hi=np.percentile(q,90,0)
    m=(dts>=Y0)&(dts<=Y1)
    a=ax[i]
    a.fill_between(dts[m], lo[m], hi[m], color=BLUE, alpha=0.18, lw=0,
                   label='our model, 50 runs (p10–p90)')
    a.plot(dts[m], med[m], color=BLUE, lw=1.3, label='our model, middle estimate')
    for ds,v in REP[dam]:
        t=pd.Timestamp(ds)
        a.plot([t,t],[0,v], color=RED, lw=1.1, alpha=0.55, zorder=3)
        a.plot(t, v, 'o', color=RED, ms=9, zorder=4)
        a.annotate(f'{v:,.0f}', xy=(t,v), xytext=(0,11), textcoords='offset points',
                   ha='center', fontsize=10.5, color=RED)
    a.plot([],[],'o',color=RED,ms=9,label='NWRWS reported peak (m$^3$/s)')
    a.set_ylabel('inflow  (m$^3$/s)')
    a.set_title(f'{"AB"[i]}   {name}   ·   {A:,.0f} km²', loc='left', pad=8)
    a.set_ylim(0, max(hi[m].max(), max(v for _,v in REP[dam]))*1.22)
    a.spines['top'].set_visible(False); a.spines['right'].set_visible(False)
    a.grid(True, axis='y'); a.set_axisbelow(True)
    if i==0: a.legend(loc='upper left', fontsize=10.5, ncol=1)
ax[1].set_xlabel('2003 – 2008  (only the years NWRWS reports a peak for)')

fig.suptitle('Our modelled inflow against the NWRWS reported peaks, 2003–2008',
             x=0.075, ha='left', fontsize=15.5, y=0.955)
fig.text(0.075, 0.895,
  'Model shown with the SM≤FC cap (the new default). Reported values plotted in m³/s: the NWRWS table is labelled "In Cusecs" but is\n'
  'demonstrably cumecs — its Aji-4 2005 entry (2,641.83) equals the 93,296 "cumecs" on the Aji-4 salient-features page divided by 35.31.\n'
  'Note the 2007 event is dated 08 August at both dams, and our model peaks on 08–09 August — the timing is independently confirmed.',
  fontsize=10.4, color=INK2, ha='left', va='top')
fig.savefig(f'{OUT}/aji_reported_peaks_2003_2008.png', dpi=165, facecolor=SURF)
print('wrote aji_reported_peaks_2003_2008.png')

for dam,name in (('aji3','Aji-3'),('aji4','Aji-4')):
    z=np.load(f'{OUT}/{dam}_scen76_hourly.npz',allow_pickle=True)
    A=float(z['area_km2']); cms=A*1e6/1000/86400
    DPY=int(z['days_per_year']); years=list(z['years'])
    f=pd.read_csv(f'/home/bhanu/hbv/data/{dam}_era5_1950_2026.csv',parse_dates=['date'])
    d=pd.DatetimeIndex(f.date)
    wy=np.array([t.year if t.month>=6 else t.year-1 for t in d])
    dts=d[np.concatenate([np.where(wy==y)[0][:DPY] for y in years])]
    med=np.median(z['daily_control_capped'],0)*cms
    print(f"\n{name} — capped model vs reported, per year")
    for ds,v in REP[dam]:
        t=pd.Timestamp(ds); yr=t.year
        k=(dts.year==yr)
        s=med[k]; dd=dts[k]; j=int(np.argmax(s))
        print(f"  {yr}: reported {v:8,.1f} on {t.strftime('%d %b')} | "
              f"model peak {s.max():7,.0f} on {dd[j].strftime('%d %b')} "
              f"(gap {abs((dd[j]-t).days):3d} d) | model/reported {s.max()/v:6.2f}x")
