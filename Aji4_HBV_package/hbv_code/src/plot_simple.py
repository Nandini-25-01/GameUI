#!/usr/bin/env python3
"""Three simple plots per dam. Deliberately plain: one message each, big text,
almost no annotation."""
import argparse
import numpy as np, pandas as pd
import matplotlib; matplotlib.use('Agg')
import matplotlib.pyplot as plt

BLUE, ORANGE, GREY = '#2a78d6', '#eb6834', '#6f6e69'
INK, INK2, MUTED, SURF = '#0b0b0b', '#52514e', '#b0afaa', '#fcfcfb'
OUT = '/home/bhanu/hbv/outputs'
plt.rcParams.update({
    'figure.facecolor': SURF, 'axes.facecolor': SURF, 'font.size': 13,
    'axes.labelsize': 13, 'axes.titlesize': 14.5, 'axes.edgecolor': MUTED,
    'axes.linewidth': 0.9, 'xtick.color': INK2, 'ytick.color': INK2,
    'text.color': INK, 'axes.labelcolor': INK, 'legend.frameon': False,
    'grid.color': MUTED, 'grid.linewidth': 0.6, 'grid.alpha': 0.45})

ap = argparse.ArgumentParser()
ap.add_argument('--dam', default='aji3')
ap.add_argument('--name', default='Aji-3')
a = ap.parse_args()

z = np.load(f'{OUT}/{a.dam}_scen76_hourly.npz', allow_pickle=True)
b = np.load(f'{OUT}/{a.dam}_bootstrap_76yr.npz', allow_pickle=True)
A = float(z['area_km2']); DPY = int(z['days_per_year'])
years = list(z['years']); NY = len(years)
cms_d = A * 1e6 / 1000 / 86400
cms_h = A * 1e6 / 1000 / 3600
Y = 1990; yi = years.index(Y)


def tidy(ax):
    ax.spines['top'].set_visible(False); ax.spines['right'].set_visible(False)
    ax.grid(True, axis='y'); ax.set_axisbelow(True)


# ============ PLOT 1: the inflow hydrograph ============
sim = np.median(z['daily_control_ascal'], 0) * cms_d       # 76 yr, daily
# Real calendar dates, rebuilt from the forcing. A fixed 365-day year drifts
# against the real calendar by one day per leap year -- 19 days by 2026 -- so
# the peak date came out 11 days early before this was fixed.
_f = pd.read_csv(f'/home/bhanu/hbv/data/{a.dam}_era5_1950_2026.csv', parse_dates=['date'])
_d = pd.DatetimeIndex(_f.date)
_wy = np.array([t.year if t.month >= 6 else t.year - 1 for t in _d])
dts = _d[np.concatenate([np.where(_wy == y)[0][:DPY] for y in years])]
fig, ax = plt.subplots(2, 1, figsize=(13.5, 8.0))
fig.subplots_adjust(hspace=0.42, top=0.86, bottom=0.09, left=0.09, right=0.97)

ax[0].plot(dts, sim, color=BLUE, lw=0.6)
ax[0].set_ylabel('inflow  (m$^3$/s)')
ax[0].set_title('Modelled inflow, every day for 76 years', loc='left', pad=10)
k = int(np.argmax(sim))
ax[0].annotate(f'biggest day: {sim[k]:,.0f} m$^3$/s\n{dts[k].strftime("%d %b %Y")}',
               xy=(dts[k], sim[k]), xytext=(dts[k] - pd.Timedelta(days=5200), sim[k] * 0.80),
               color=BLUE, fontsize=12,
               arrowprops=dict(arrowstyle='->', color=BLUE, lw=1.0))
tidy(ax[0])

one = sim[yi * DPY:(yi + 1) * DPY]
ax[1].fill_between(np.arange(DPY), 0, one, color=BLUE, alpha=0.25, lw=0)
ax[1].plot(np.arange(DPY), one, color=BLUE, lw=1.6)
ax[1].set_ylabel('inflow  (m$^3$/s)')
ax[1].set_xlim(0, DPY)
ax[1].set_xticks([0, 31, 61, 92, 122, 153, 184, 214, 245, 275, 306, 337])
ax[1].set_xticklabels(['Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec',
                       'Jan', 'Feb', 'Mar', 'Apr', 'May'])
ax[1].set_title('One year close up (1990) — all the water arrives in the monsoon',
                loc='left', pad=10)
tidy(ax[1])
fig.suptitle(f'{a.name}   ·   catchment {A:,.0f} km²   ·   50-member calibrated model',
             x=0.09, ha='left', fontsize=16, y=0.965)
fig.savefig(f'{OUT}/{a.dam}_p1_hydrograph.png', dpi=160, facecolor=SURF)
print(f'wrote {a.dam}_p1_hydrograph.png   76-yr max {sim.max():,.0f} m3/s')

# ============ PLOT 2: heavy monsoon vs normal, side by side ============
S, E = 60 * 24, 135 * 24
def hr(tag):
    v = z[f'zoom{Y}_{tag}'][:, S:E]
    return np.median(v, 0) * cms_h
hm, nm = hr('monsoon5_ascal'), hr('control_ascal')
vol_h = np.median(z[f'zoom{Y}_monsoon5_ascal'].sum(1)) / 1000 * A
vol_n = np.median(z[f'zoom{Y}_control_ascal'].sum(1)) / 1000 * A
x = np.arange(E - S)
ym = max(hm.max(), nm.max()) * 1.15
TICK = np.arange(0, E - S + 1, 15 * 24)
LBL = [(pd.Timestamp('1990-06-01') + pd.Timedelta(days=int(60 + t / 24))).strftime('%d %b')
       for t in TICK]

fig, ax = plt.subplots(1, 2, figsize=(14.5, 5.6), sharey=True)
fig.subplots_adjust(wspace=0.09, top=0.78, bottom=0.16, left=0.075, right=0.98)
for i, (v, col, ttl, vol, rain) in enumerate([
        (hm, BLUE, 'WITH a 50% heavier monsoon', vol_h, '+50%'),
        (nm, GREY, 'the SAME year, as it really was', vol_n, 'normal')]):
    ax[i].fill_between(x, 0, v, color=col, alpha=0.22, lw=0)
    ax[i].plot(x, v, color=col, lw=1.8)
    ax[i].set_ylim(0, ym); ax[i].set_xlim(0, E - S)
    ax[i].set_xticks(TICK)
    ax[i].set_xticklabels(LBL[:-1] + [''] if i == 0 else LBL)
    ax[i].set_title(f'{"AB"[i]}   {ttl}', loc='left', pad=10, color=col)
    ax[i].text(0.97, 0.93, f'highest  {v.max():,.0f} m$^3$/s\ntotal    {vol:,.0f} MCM',
               transform=ax[i].transAxes, ha='right', va='top', fontsize=13, color=col)
    tidy(ax[i])
ax[0].set_ylabel('inflow  (m$^3$/s)')
fig.suptitle(f'{a.name} — the same year with and without a heavy monsoon   '
             f'(peak ×{hm.max()/nm.max():.1f}, water ×{vol_h/vol_n:.1f})',
             x=0.075, ha='left', fontsize=16, y=0.955)
fig.text(0.075, 0.885, 'Both panels: 1990, same days, same scale. Hourly.',
         fontsize=12.5, color=INK2, ha='left')
fig.savefig(f'{OUT}/{a.dam}_p2_monsoon.png', dpi=160, facecolor=SURF)
print(f'wrote {a.dam}_p2_monsoon.png   {nm.max():.0f} -> {hm.max():.0f} m3/s')

# ============ PLOT 3: cloudburst day vs normal, side by side ============
SD = int(z['burst_storm_day'][sorted(z['burst_years'].tolist()).index(Y)])
s2, e2 = SD * 24, (SD + 2) * 24
bm = np.median(z[f'zoom{Y}_burst10_capped'][:, s2:e2], 0) * cms_h
cn = np.median(z[f'zoom{Y}_control_capped'][:, s2:e2], 0) * cms_h
D0 = pd.Timestamp('1990-06-01') + pd.Timedelta(days=SD)
x2 = np.arange(48); ym2 = bm.max() * 1.25
T2 = np.arange(0, 49, 12)
L2 = [(D0 + pd.Timedelta(hours=int(t))).strftime('%d %b\n%H:%M') for t in T2]

fig, ax = plt.subplots(1, 2, figsize=(14.5, 5.6), sharey=True)
fig.subplots_adjust(wspace=0.09, top=0.78, bottom=0.19, left=0.075, right=0.98)
for i, (v, col, ttl) in enumerate([
        (bm, ORANGE, f'WITH a cloudburst ({float(z["burst_depth_mm"]):.0f} mm in one day)'),
        (cn, GREY, 'the SAME day, as it really was')]):
    ax[i].fill_between(x2, 0, v, color=col, alpha=0.22, lw=0)
    ax[i].plot(x2, v, color=col, lw=2.2)
    ax[i].set_ylim(0, ym2); ax[i].set_xlim(0, 47)
    ax[i].set_xticks(T2)
    ax[i].set_xticklabels(L2[:-1] + [''] if i == 0 else L2)
    ax[i].axvline(24, color=MUTED, lw=0.9, ls=':')
    ax[i].set_title(f'{"AB"[i]}   {ttl}', loc='left', pad=10, color=col)
    ax[i].text(0.97, 0.93, f'highest  {v.max():,.0f} m$^3$/s',
               transform=ax[i].transAxes, ha='right', va='top', fontsize=13, color=col)
    tidy(ax[i])
ax[0].set_ylabel('inflow  (m$^3$/s)')
fig.suptitle(f'{a.name} — one cloudburst day, hour by hour   '
             f'({D0.strftime("%d %B %Y")})', x=0.075, ha='left', fontsize=16, y=0.955)
fig.text(0.075, 0.885,
         'Both panels: same two days, same scale, one point per hour. '
         'The rain falls in the morning; the water reaches the dam after midnight.',
         fontsize=12.5, color=INK2, ha='left')
fig.savefig(f'{OUT}/{a.dam}_p3_cloudburst.png', dpi=160, facecolor=SURF)
print(f'wrote {a.dam}_p3_cloudburst.png   {cn.max():.2f} -> {bm.max():.0f} m3/s, storm day {SD}')
