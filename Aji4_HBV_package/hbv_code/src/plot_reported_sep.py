#!/usr/bin/env python3
"""One figure per dam: modelled inflow 2003-2008 with the NWRWS reported peaks
marked on their exact dates, plus our own annual peak for direct comparison."""
import numpy as np, pandas as pd
import matplotlib; matplotlib.use('Agg')
import matplotlib.pyplot as plt

BLUE, RED = '#2a78d6', '#e34948'
INK, INK2, MUTED, SURF = '#0b0b0b', '#52514e', '#b0afaa', '#fcfcfb'
OUT='/home/bhanu/hbv/outputs'
plt.rcParams.update({
    'figure.facecolor': SURF, 'axes.facecolor': SURF, 'font.size': 12.5,
    'axes.labelsize': 13, 'axes.titlesize': 14, 'axes.edgecolor': MUTED,
    'axes.linewidth': 0.9, 'xtick.color': INK2, 'ytick.color': INK2,
    'text.color': INK, 'axes.labelcolor': INK, 'legend.frameon': False,
    'grid.color': MUTED, 'grid.linewidth': 0.6, 'grid.alpha': 0.40})

REP={'aji3':[('2003-08-18',17.34),('2005-08-05',134.68),('2006-08-17',298.64),
             ('2007-08-08',5602.72),('2008-09-19',159.34)],
     'aji4':[('2004-07-31',243.92),('2005-09-17',2641.83),('2006-07-04',2019.35),
             ('2007-08-08',3800.27),('2008-09-17',1285.00)]}
Y0,Y1=pd.Timestamp('2003-01-01'),pd.Timestamp('2008-12-31')

for dam,name in (('aji3','Aji-3'),('aji4','Aji-4')):
    z=np.load(f'{OUT}/{dam}_scen76_hourly.npz',allow_pickle=True)
    A=float(z['area_km2']); cms=A*1e6/1000/86400
    DPY=int(z['days_per_year']); years=list(z['years'])
    f=pd.read_csv(f'/home/bhanu/hbv/data/{dam}_era5_1950_2026.csv',parse_dates=['date'])
    d=pd.DatetimeIndex(f.date); P=f.prcp_mm.to_numpy(float)
    wy=np.array([t.year if t.month>=6 else t.year-1 for t in d])
    sel=np.concatenate([np.where(wy==y)[0][:DPY] for y in years])
    dts=d[sel]; Pd=P[sel]
    q=z['daily_control_capped']*cms
    med=np.median(q,0); lo=np.percentile(q,10,0); hi=np.percentile(q,90,0)
    m=(dts>=Y0)&(dts<=Y1)

    fig, ax = plt.subplots(figsize=(14.2, 6.6))
    fig.subplots_adjust(top=0.775, bottom=0.105, left=0.075, right=0.975)
    ax.plot(dts[m], med[m], color=BLUE, lw=1.4, label='our modelled inflow')

    # our own annual peak each year, for a like-for-like marker
    for yr in range(2003,2009):
        k=m&(dts.year==yr)
        if k.sum()==0: continue
        j=np.where(k)[0][int(np.argmax(med[k]))]
        ax.plot(dts[j], med[j], 'o', color=BLUE, ms=8, markerfacecolor=SURF,
                markeredgewidth=2, zorder=5)
    ax.plot([],[],'o',color=BLUE,ms=8,markerfacecolor=SURF,markeredgewidth=2,
            label='our annual peak')

    for ds,v in REP[dam]:
        t=pd.Timestamp(ds)
        ax.plot([t,t],[0,v], color=RED, lw=1.3, alpha=0.55, zorder=3)
        ax.plot(t, v, 'o', color=RED, ms=10, zorder=6)
        yr=t.year; k=m&(dts.year==yr)
        pk=med[k].max() if k.sum() else np.nan
        pm=Pd[k].max() if k.sum() else np.nan
        ax.annotate(f'{v:,.0f}', xy=(t,v), xytext=(0,12), textcoords='offset points',
                    ha='center', fontsize=12, color=RED)
        ax.text(t, 0.022, f'rain {pm:.0f} mm',
                transform=ax.get_xaxis_transform(), ha='center', va='bottom',
                fontsize=10, color=INK2)
    ax.plot([],[],'o',color=RED,ms=10,label='NWRWS reported peak')

    ax.set_xlim(Y0, Y1)
    ax.set_ylabel('inflow  (m$^3$/s)')
    ax.set_ylim(0, max(med[m].max(), max(v for _,v in REP[dam]))*1.20)
    ax.set_xlabel('2003 – 2008   (the only years NWRWS reports a peak for)')
    ax.spines['top'].set_visible(False); ax.spines['right'].set_visible(False)
    ax.grid(True, axis='y'); ax.set_axisbelow(True)
    ax.legend(loc='upper left', fontsize=11.5)

    fig.suptitle(f'{name} — our modelled inflow against the NWRWS reported peaks',
                 x=0.075, ha='left', fontsize=15.5, y=0.955)
    fig.text(0.075, 0.885,
      f'Catchment {A:,.0f} km². Model shown with the SM≤FC cap. Reported values plotted in m³/s — the NWRWS table is labelled\n'
      '"In Cusecs" but is demonstrably cumecs (its Aji-4 2005 entry equals the 93,296 "cumecs" on the salient-features page ÷ 35.31).\n'
      'The rainfall figure under each marker is the largest ERA5 day that year: 2007 had only a ~5-year storm in the forcing.',
      fontsize=10.6, color=INK2, ha='left', va='top')
    fig.savefig(f'{OUT}/{dam}_reported_peaks.png', dpi=165, facecolor=SURF)
    print(f'wrote {dam}_reported_peaks.png')
