#!/usr/bin/env python3
"""One year (1990), hourly: heavy monsoon, the normal year, and the two overlaid.

All three panels share the same y-scale so the difference is read directly off
the page rather than inferred from axis labels. Model as calibrated.
"""
import numpy as np
import pandas as pd
import matplotlib; matplotlib.use('Agg')
import matplotlib.pyplot as plt

BLUE, GREY, INK, INK2, MUTED = '#2a78d6', '#6f6e69', '#0b0b0b', '#52514e', '#9a9994'
SURF = '#fcfcfb'
OUT = '/home/bhanu/hbv/outputs'
plt.rcParams.update({
    'figure.facecolor': SURF, 'axes.facecolor': SURF, 'font.size': 10.5,
    'axes.labelsize': 11, 'axes.titlesize': 12, 'axes.edgecolor': MUTED,
    'axes.linewidth': 0.8, 'xtick.color': INK2, 'ytick.color': INK2,
    'text.color': INK, 'axes.labelcolor': INK, 'legend.frameon': False,
    'grid.color': MUTED, 'grid.linewidth': 0.5, 'grid.alpha': 0.30})

z = np.load(f'{OUT}/aji4_scen76_hourly.npz', allow_pickle=True)
A = float(z['area_km2']); cms = A * 1e6 / 1000 / 3600
D0, D1 = 68, 128        # 8 Aug -> 7 Oct: the only part of 1990 with real inflow
s, e = D0 * 24, D1 * 24

def get(tag):
    full = z[f'zoom1990_{tag}_ascal']
    v = full[:, s:e]
    return (np.median(v, 0) * cms, np.percentile(v, 10, 0) * cms,
            np.percentile(v, 90, 0) * cms, np.median(full.sum(1)) / 1000 * A)

hm, hlo, hhi, hvol = get('monsoon5')
nm, nlo, nhi, nvol = get('control')
x = np.arange(len(hm))
ymax = max(hhi.max(), nhi.max()) * 1.10

fig, ax = plt.subplots(3, 1, figsize=(13.0, 11.0), sharex=True, sharey=True)
fig.subplots_adjust(hspace=0.34, top=0.835, bottom=0.075, left=0.085, right=0.975)

TICK = np.arange(0, D1 - D0 + 1, 7)
LBL = [(pd.Timestamp('1990-06-01') + pd.Timedelta(days=int(D0 + t))).strftime('%-d %b')
       for t in TICK]

def deco(a, ttl):
    a.spines['top'].set_visible(False); a.spines['right'].set_visible(False)
    a.grid(True, axis='y'); a.set_axisbelow(True)
    a.set_ylabel('inflow  (m$^3$/s)')
    a.set_title(ttl, loc='left', pad=9)
    a.set_xlim(0, len(x)); a.set_ylim(0, ymax)
    a.set_xticks(TICK * 24); a.set_xticklabels(LBL)

# ---- 1: heavy monsoon
a = ax[0]
a.fill_between(x, hlo, hhi, color=BLUE, alpha=0.16, lw=0)
a.plot(x, hm, color=BLUE, lw=1.3)
deco(a, '1   1990 made into a HEAVY MONSOON  (+50% season rainfall)')
a.annotate(f'peak {hm.max():,.0f} m$^3$/s', xy=(int(np.argmax(hm)), hm.max()),
           xytext=(0.40, 0.93), textcoords='axes fraction', color=BLUE,
           fontsize=11, arrowprops=dict(arrowstyle='->', color=BLUE, lw=1.0))
a.text(0.985, 0.95, f'season rainfall 865 mm\ntotal inflow {hvol:,.0f} MCM',
       transform=a.transAxes, ha='right', va='top', fontsize=10.5, color=BLUE)

# ---- 2: the real year
a = ax[1]
a.fill_between(x, nlo, nhi, color=GREY, alpha=0.20, lw=0)
a.plot(x, nm, color=GREY, lw=1.3)
deco(a, '2   1990 as it really was  (normal year, calibrated model)')
a.annotate(f'peak {nm.max():,.0f} m$^3$/s', xy=(int(np.argmax(nm)), nm.max()),
           xytext=(0.40, 0.40), textcoords='axes fraction', color=INK2,
           fontsize=11, arrowprops=dict(arrowstyle='->', color=INK2, lw=1.0))
a.text(0.985, 0.95, f'season rainfall 495 mm\ntotal inflow {nvol:,.0f} MCM',
       transform=a.transAxes, ha='right', va='top', fontsize=10.5, color=INK2)

# ---- 3: overlay
a = ax[2]
a.fill_between(x, nm, hm, where=hm >= nm, color=BLUE, alpha=0.13, lw=0,
               label='the extra water the heavy monsoon adds')
a.plot(x, nm, color=GREY, lw=1.8, label='normal 1990')
a.plot(x, hm, color=BLUE, lw=1.3, label='heavy monsoon 1990')
deco(a, '3   The two on top of each other')
a.legend(loc='upper left', fontsize=10.5)
a.text(0.985, 0.95,
       f'peak   {nm.max():,.0f}  →  {hm.max():,.0f} m$^3$/s   '
       f'(×{hm.max()/nm.max():.1f})\n'
       f'volume {nvol:,.0f}  →  {hvol:,.0f} MCM   (×{hvol/nvol:.1f})',
       transform=a.transAxes, ha='right', va='top', fontsize=10.5, color=INK)
a.set_xlabel(f'1990, 8 Aug – 7 Oct — plotted HOURLY ({len(x):,} hourly values, one point per hour)')

fig.suptitle('Aji-IV, one year (1990), hourly inflow — heavy monsoon vs the real year',
             x=0.085, ha='left', fontsize=15, y=0.965)
fig.text(0.085, 0.930,
         'Same year, same pattern of wet and dry days — only the amount of rain differs.\n'
         'Line = median of the 50 calibrated parameter members, band = their p10–p90 range. All three panels share one vertical scale.\n'
         'Zoomed to 8 Aug – 7 Oct: 1990 produced almost no inflow before mid-August. Quoted totals are for the whole season.',
         fontsize=10.2, color=INK2, ha='left', va='top')
fig.savefig(f'{OUT}/aji4_1990_hourly.png', dpi=165, facecolor=SURF)
print('wrote aji4_1990_hourly.png')
print(f'normal : peak {nm.max():.0f} m3/s, volume {nvol:.1f} MCM')
print(f'heavy  : peak {hm.max():.0f} m3/s, volume {hvol:.1f} MCM')
