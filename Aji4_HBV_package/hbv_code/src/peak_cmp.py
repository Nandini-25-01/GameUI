#!/usr/bin/env python3
"""Reported NWRWS 'maximum inflow' vs our modelled annual peak, for the six
events whose reported date matches our model's biggest day within 7 days."""
import numpy as np, pandas as pd
import matplotlib; matplotlib.use('Agg')
import matplotlib.pyplot as plt

CU = 35.3147
BLUE, GREY = '#2a78d6', '#52514e'
INK, INK2, MUTED, SURF = '#0b0b0b', '#52514e', '#b0afaa', '#fcfcfb'
OUT = '/home/bhanu/hbv/outputs'
plt.rcParams.update({
    'figure.facecolor': SURF, 'axes.facecolor': SURF, 'font.size': 12,
    'axes.labelsize': 12.5, 'axes.titlesize': 14, 'axes.edgecolor': MUTED,
    'axes.linewidth': 0.9, 'xtick.color': INK2, 'ytick.color': INK2,
    'text.color': INK, 'axes.labelcolor': INK, 'legend.frameon': False,
    'grid.color': MUTED, 'grid.linewidth': 0.6, 'grid.alpha': 0.45})

EV = [('aji3','Aji-3',2006, 298.64,'17 Aug','16 Aug',1),
      ('aji3','Aji-3',2007,5602.72,'08 Aug','08 Aug',0),
      ('aji3','Aji-3',2008, 159.34,'19 Sep','16 Sep',3),
      ('aji4','Aji-4',2004, 243.92,'31 Jul','07 Aug',7),
      ('aji4','Aji-4',2007,3800.27,'08 Aug','09 Aug',1),
      ('aji4','Aji-4',2008,1285.00,'17 Sep','16 Sep',1)]

M = {}
for dam in ('aji3','aji4'):
    b = np.load(f'{OUT}/{dam}_bootstrap_76yr.npz', allow_pickle=True)
    A = float(b['area_km2']); cms = A*1e6/1000/86400
    d = pd.DatetimeIndex([pd.Timestamp(str(x)) for x in b['dates']])
    M[dam] = dict(A=A, d=d, sim=b['sim']*cms, med=b['median']*cms)

rows = []
for dam,name,yr,cus,rdate,mdate,gap in EV:
    m = M[dam]; k = (m['d'].year == yr)
    pk = m['sim'][:, k].max(1)                 # each member's annual peak
    rows.append(dict(name=name, yr=yr, gap=gap, rdate=rdate, mdate=mdate,
                     rep=cus/CU, rep_cs=cus,
                     med=float(np.median(pk)),
                     lo=float(np.percentile(pk,10)), hi=float(np.percentile(pk,90))))
r = pd.DataFrame(rows)
r['ratio'] = r['med']/r['rep']
print(r[['name','yr','gap','rep','med','lo','hi','ratio']].to_string(index=False,
      float_format=lambda v: f'{v:,.1f}'))

fig, ax = plt.subplots(figsize=(12.8, 7.0))
fig.subplots_adjust(top=0.795, bottom=0.185, left=0.175, right=0.955)
y = np.arange(len(r))[::-1]
for i, (_, q) in enumerate(r.iterrows()):
    yy = y[i]
    ax.plot([q['rep'], q['med']], [yy, yy], color=MUTED, lw=1.2, zorder=1)
    ax.plot([q['lo'], q['hi']], [yy, yy], color=BLUE, lw=6, alpha=0.28,
            solid_capstyle='butt', zorder=2)
    ax.plot(q['rep'], yy, 'o', color=GREY, ms=11, zorder=3)
    ax.plot(q['med'], yy, 'o', color=BLUE, ms=11, zorder=3)
    ax.text(q['hi']*1.28, yy, f"×{q['ratio']:,.0f}", va='center',
            fontsize=12, color=BLUE)
ax.set_yticks(y)
ax.set_yticklabels([f"{q['name']}  {q['yr']}\n{q['rdate']} vs {q['mdate']}"
                    for _, q in r.iterrows()], fontsize=11.5)
ax.set_xscale('log')
ax.set_xlim(2, 6000)
ax.set_xlabel('peak inflow  (m$^3$/s, log scale)')
ax.grid(True, axis='x'); ax.set_axisbelow(True)
ax.spines['top'].set_visible(False); ax.spines['right'].set_visible(False)
ax.plot([], [], 'o', color=GREY, ms=11, label='NWRWS reported "maximum inflow"')
ax.plot([], [], 'o', color=BLUE, ms=11, label='our modelled annual peak (median of 50 runs)')
ax.plot([], [], lw=6, color=BLUE, alpha=0.28, label='our 50 runs, p10–p90')
h, l = ax.get_legend_handles_labels()
fig.legend(h, l, loc='lower center', ncol=3, fontsize=11, bbox_to_anchor=(0.56, 0.005))
fig.suptitle('The six events where the reported date matches our model within 7 days',
             x=0.175, ha='left', fontsize=15, y=0.955)
fig.text(0.175, 0.895,
         'The dates agree, so these are real floods, correctly dated. The magnitudes do not — the mismatch runs from ×7 to ×270.\n'
         'A cusecs/cumecs mix-up would be a fixed ×35 every time, so this cannot be a unit error.',
         fontsize=11.5, color=INK2, ha='left', va='top')
fig.savefig(f'{OUT}/nwrws_peak_comparison.png', dpi=165, facecolor=SURF)
print('\nwrote nwrws_peak_comparison.png')
print(f"ratio range: {r['ratio'].min():.0f}x to {r['ratio'].max():.0f}x  "
      f"(a unit error would be a constant 35x)")
