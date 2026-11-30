#!/usr/bin/env python3
"""Aji-3 vs Aji-4: the identical cloudburst, on the identical date.

Both dams get their own 10-year storm depth dropped on day-of-year 209
(28 July), so antecedent wetness is comparable and the only differences left
are catchment size and calibrated parameters.
"""
import numpy as np, pandas as pd
import matplotlib; matplotlib.use('Agg')
import matplotlib.pyplot as plt

ORANGE, GREY, BLUE = '#eb6834', '#6f6e69', '#2a78d6'
INK, INK2, MUTED, SURF = '#0b0b0b', '#52514e', '#b0afaa', '#fcfcfb'
OUT = '/home/bhanu/hbv/outputs'
plt.rcParams.update({
    'figure.facecolor': SURF, 'axes.facecolor': SURF, 'font.size': 13,
    'axes.labelsize': 13, 'axes.titlesize': 14.5, 'axes.edgecolor': MUTED,
    'axes.linewidth': 0.9, 'xtick.color': INK2, 'ytick.color': INK2,
    'text.color': INK, 'axes.labelcolor': INK, 'legend.frameon': False,
    'grid.color': MUTED, 'grid.linewidth': 0.6, 'grid.alpha': 0.45})

Y = 1990
D = {}
for dam, name in (('aji3', 'Aji-3'), ('aji4', 'Aji-4')):
    z = np.load(f'{OUT}/{dam}_scen76_sameday_hourly.npz', allow_pickle=True)
    A = float(z['area_km2']); cms = A * 1e6 / 1000 / 3600
    SD = int(z['burst_storm_day'][sorted(z['burst_years'].tolist()).index(Y)])
    s, e = SD * 24, (SD + 2) * 24
    v = z[f'zoom{Y}_burst10_capped'][:, s:e] * cms
    D[dam] = dict(
        name=name, A=A, SD=SD, depth=float(z['burst_depth_mm']),
        burst=np.median(v, 0), lo=np.percentile(v, 10, 0), hi=np.percentile(v, 90, 0),
        pk=v.max(1),
        real=np.median(z[f'zoom{Y}_control_capped'][:, s:e], 0) * cms,
        date=pd.Timestamp('1990-06-01') + pd.Timedelta(days=SD))

ym = max(d['hi'].max() for d in D.values()) * 1.12
x = np.arange(48)
D0 = D['aji3']['date']
T = np.arange(0, 49, 12)
L = [(D0 + pd.Timedelta(hours=int(t))).strftime('%d %b\n%H:%M') for t in T]

fig, ax = plt.subplots(1, 2, figsize=(15.0, 7.0), sharey=True)
fig.subplots_adjust(wspace=0.09, top=0.665, bottom=0.235, left=0.075, right=0.98)
for i, dam in enumerate(('aji3', 'aji4')):
    d = D[dam]
    ax[i].fill_between(x, d['lo'], d['hi'], color=ORANGE, alpha=0.20, lw=0,
                       label='range across the 50 parameter sets (p10–p90)')
    ax[i].plot(x, d['burst'], color=ORANGE, lw=2.3, label='middle estimate')
    ax[i].plot(x, d['real'], color=GREY, lw=2.0, label='the day as it really was')
    ax[i].set_ylim(0, ym); ax[i].set_xlim(0, 47)
    ax[i].set_xticks(T)
    ax[i].set_xticklabels(L[:-1] + [''] if i == 0 else L)
    ax[i].axvline(24, color=MUTED, lw=0.9, ls=':')
    ax[i].set_title(f'{"AB"[i]}   {d["name"]}   ·   {d["A"]:,.0f} km²   ·   '
                    f'{d["depth"]:.0f} mm storm', loc='left', pad=10)
    nlow = int((d['pk'] < 10).sum())
    ax[i].text(0.97, 0.94,
               f'middle estimate  {np.median(d["pk"]):,.0f} m$^3$/s\n'
               f'but the 50 runs give\n'
               f'{np.percentile(d["pk"],10):,.0f}  to  {np.percentile(d["pk"],90):,.0f} m$^3$/s\n\n'
               f'{nlow} of 50 give almost nothing',
               transform=ax[i].transAxes, ha='right', va='top',
               fontsize=12.2, color=INK2)
    ax[i].spines['top'].set_visible(False); ax[i].spines['right'].set_visible(False)
    ax[i].grid(True, axis='y'); ax[i].set_axisbelow(True)
ax[0].set_ylabel('inflow  (m$^3$/s)')
h, l = ax[0].get_legend_handles_labels()
fig.legend(h, l, loc='lower center', ncol=3, fontsize=12,
           bbox_to_anchor=(0.53, -0.005))

r3, r4 = D['aji3'], D['aji4']
fig.suptitle('The same cloudburst, the same date — and the two dams are NOT distinguishable',
             x=0.075, ha='left', fontsize=16.5, y=0.955)
w = (D['aji3']['pk'][:, None] / D['aji3']['A'] > D['aji4']['pk'][None, :] / D['aji4']['A']).mean()
fig.text(0.075, 0.885,
         f'Both storms forced onto {D0.strftime("%d %B")}, so antecedent wetness matches (40.3 vs 40.8 mm of rain in the previous 30 days).\n'
         f'The middle estimates differ a lot — but the shaded ranges almost completely overlap. Per km², Aji-3 spans 0.001–0.90 and Aji-4 0.001–0.89 m³/s,\n'
         f'and a random Aji-3 run beats a random Aji-4 run {100*w:.0f}% of the time (50% would mean identical).\n'
         f'For a single storm the model cannot tell these two dams apart. Do not read the gap between the orange lines as real.',
         fontsize=12.0, color=INK2, ha='left', va='top')
fig.savefig(f'{OUT}/aji34_sameday_cloudburst.png', dpi=160, facecolor=SURF)
print('wrote aji34_sameday_cloudburst.png')
for dam in ('aji3', 'aji4'):
    d = D[dam]
    print(f"  {d['name']}: storm day {d['SD']} ({d['date'].strftime('%d %b')}), "
          f"depth {d['depth']:.0f} mm, peak {d['burst'].max():7.1f} m3/s "
          f"({d['burst'].max()/d['A']:.3f} per km2), baseline {d['real'].max():6.2f} m3/s, "
          f"2-day volume {d['burst'].sum()*3600/1e6:6.1f} MCM")
