#!/usr/bin/env python3
"""Verification figure for the Aji-IV scenario set.

Colour follows the entity throughout: blue = heavy monsoon, orange = flash
flood on a normal season, aqua = the compound case. Structural uncertainty
(the SM<=FC cap) is carried by LINESTYLE, not by a fourth hue, so no panel
needs a colour whose meaning shifts. Every series is direct-labelled -- aqua
sits below 3:1 on this surface, so the relief rule applies.
"""
import json
import numpy as np
import pandas as pd
import matplotlib
matplotlib.use('Agg')
import matplotlib.pyplot as plt

BLUE, ORANGE, AQUA = '#2a78d6', '#eb6834', '#1baf7a'
INK, INK2, MUTED = '#0b0b0b', '#52514e', '#8a8983'
SURF = '#fcfcfb'
OUT = '/home/bhanu/hbv/outputs'

plt.rcParams.update({
    'figure.facecolor': SURF, 'axes.facecolor': SURF,
    'font.size': 9, 'axes.labelsize': 9.5, 'axes.titlesize': 10.5,
    'axes.edgecolor': MUTED, 'axes.linewidth': 0.7,
    'xtick.color': INK2, 'ytick.color': INK2, 'text.color': INK,
    'axes.labelcolor': INK, 'legend.frameon': False,
    'grid.color': MUTED, 'grid.linewidth': 0.5, 'grid.alpha': 0.25,
})


def tidy(ax):
    ax.spines['top'].set_visible(False)
    ax.spines['right'].set_visible(False)
    ax.grid(True, axis='y')
    ax.set_axisbelow(True)


A = None
fig, axes = plt.subplots(2, 2, figsize=(12.4, 8.2))
fig.subplots_adjust(hspace=0.40, wspace=0.26, top=0.855, bottom=0.09,
                    left=0.075, right=0.985)

# ---------------- A: heavy monsoon, daily, water year ----------------
z = np.load(f'{OUT}/aji4_scen_monsoon_daily.npz', allow_pickle=True)
A = float(z['area_km2'])
q = z['inflow_mm']                                  # (real, member, 365)
cms_d = A * 1e6 / 1000.0 / 86400.0
flat = q.reshape(-1, q.shape[-1]) * cms_d
med = np.median(flat, 0)
lo, hi = np.percentile(flat, 10, axis=0), np.percentile(flat, 90, axis=0)
x = np.arange(365)
ax = axes[0, 0]
ax.fill_between(x, lo, hi, color=BLUE, alpha=0.18, linewidth=0)
ax.plot(x, med, color=BLUE, lw=1.8)
ax.set_xlim(0, 364)
ax.set_xticks([0, 31, 61, 92, 122, 153, 184, 214, 245, 275, 306, 337])
ax.set_xticklabels(['Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec',
                    'Jan', 'Feb', 'Mar', 'Apr', 'May'])
ax.set_ylabel('inflow  (m$^3$/s)')
ax.set_title('A   Heavy monsoon, +50% JJAS — daily', loc='left', pad=8)
k = int(np.argmax(med))
pk_ep = np.median(q.reshape(-1, q.shape[-1]).max(1)) * cms_d
ax.annotate(f'peak of the median hydrograph: {med[k]:.0f} m$^3$/s',
            xy=(k, med[k]), xytext=(k + 30, med[k] * 1.9),
            color=BLUE, fontsize=8.5,
            arrowprops=dict(arrowstyle='-', color=BLUE, lw=0.7))
ax.text(0.985, 0.95,
        '100 weather × 50 parameter members; band = p10–p90\n\n'
        f'median PER-EPISODE peak: {pk_ep:,.0f} m$^3$/s\n'
        'far above the curve because each episode peaks on a\n'
        'different day — the median hydrograph is smeared.\n'
        'Use per-episode statistics for RL, not this envelope.',
        transform=ax.transAxes, ha='right', va='top', fontsize=8, color=INK2)
tidy(ax)

# ---------------- B: hourly flood vs compound, T=100, Tc=24 ----------
cms_h = A * 1e6 / 1000.0 / 3600.0
ax = axes[0, 1]
for cls, col, lab in (('flood', ORANGE, 'flash flood\non normal season'),
                      ('compound', AQUA, 'compound: storm inside\na heavy monsoon')):
    zz = np.load(f'{OUT}/aji4_scen_{cls}_T100_tc24_hourly.npz', allow_pickle=True)
    v = zz['inflow_mm_h_sm_capped'].reshape(-1, zz['inflow_mm_h_sm_capped'].shape[-1]) * cms_h
    m = np.median(v, 0)
    ax.fill_between(np.arange(len(m)), np.percentile(v, 10, axis=0),
                    np.percentile(v, 90, axis=0), color=col, alpha=0.15, linewidth=0)
    ax.plot(np.arange(len(m)), m, color=col, lw=1.8, label=lab)
    j = int(np.argmax(m))
    dx, dy = ((40, 0.62) if cls == 'flood' else (70, 1.20))
    ax.annotate(lab, xy=(j, m[j]), xytext=(j + dx, m[j] * dy),
                color=col, fontsize=8.5, va='center',
                arrowprops=dict(arrowstyle='-', color=col, lw=0.7))
ax.axvline(5 * 24, color=MUTED, lw=0.7, ls=':')
ax.text(5 * 24 + 4, ax.get_ylim()[1] * 0.42, 'storm', rotation=90,
        fontsize=8, color=INK2, va='top')
ax.set_xlabel('hours from start of 15-day window')
ax.set_ylabel('inflow  (m$^3$/s)')
ax.set_title('B   100-yr storm (324 mm), $T_c$ = 24 h — hourly', loc='left', pad=8)
tidy(ax)

# ---------------- C: peak vs return period, cap bracket --------------
ax = axes[1, 0]
Ts = [10, 25, 50, 100]
for cls, col, lab in (('flood', ORANGE, 'flash flood'),
                      ('compound', AQUA, 'compound')):
    r = json.load(open(f'{OUT}/aji4_scen_{cls}_summary.json'))
    for variant, ls, vlab in (('capped', '-', 'SM ≤ FC (physical)'),
                              ('ascal', '--', 'as calibrated')):
        y = [r[f'T{T}_tc24_{variant}']['peak_hourly_cms'] for T in Ts]
        ax.plot(Ts, y, color=col, lw=1.8, ls=ls, marker='o', ms=4.5,
                markerfacecolor=SURF, markeredgewidth=1.4)
        va = 'bottom' if cls == 'compound' else 'top'
        off = 1.10 if cls == 'compound' else 0.90
        ax.annotate(f'{lab} — {vlab}', xy=(Ts[-1], y[-1]),
                    xytext=(Ts[-1] * 1.04, y[-1] * off), color=col,
                    fontsize=8, va=va, ha='left')
ax.set_xscale('log'); ax.set_yscale('log')
ax.set_xticks(Ts); ax.set_xticklabels([str(t) for t in Ts])
ax.set_xlim(9, 620)
ax.set_xlabel('return period  (years)')
ax.set_ylabel('median peak inflow  (m$^3$/s)')
ax.set_title('C   The structural bracket dominates the return period',
             loc='left', pad=8)
ax.text(0.38, 0.05, 'the gap between solid and dashed is a\n'
                    'model-structure limitation, not tunable —\n'
                    'it is the honest uncertainty, and it is\n'
                    'larger than the 10→100-yr return period',
        transform=ax.transAxes, fontsize=8, color=INK2, va='bottom')
tidy(ax)

# ---------------- D: generator validation, Q-Q ------------------------
ax = axes[1, 1]
f = pd.read_csv('/home/bhanu/hbv/data/aji4_era5_1950_2026.csv', parse_dates=['date'])
d = pd.DatetimeIndex(f.date); P = f.prcp_mm.to_numpy(float)
ism = np.isin(d.month, [6, 7, 8, 9])
tot = pd.Series(P[ism]).groupby(d.year[ism]).sum().loc[1950:2025]
an = tot.index[tot >= 1.5 * tot.mean()]
obs = P[ism & np.isin(d.year, an)]; obs = obs[obs >= 1.0]
gen = z['precip_mm'][:, 0:365]
gm = np.tile(np.isin(d.month[:365] if False else
                     np.array([pd.Timestamp('2000-06-01') + pd.Timedelta(days=i)
                               for i in range(365)]).astype('datetime64[ns]'),
                     0), 1)
gdates = pd.date_range('2000-06-01', periods=365, freq='D')
gj = np.isin(gdates.month, [6, 7, 8, 9])
gv = gen[:, gj].ravel(); gv = gv[gv >= 1.0]
qs = np.linspace(1, 99.5, 60)
ax.plot([0, 260], [0, 260], color=MUTED, lw=0.8, ls=':')
ax.plot(np.percentile(obs, qs), np.percentile(gv, qs), color=BLUE,
        lw=0, marker='o', ms=4.2, alpha=0.85)
ax.set_xlabel('observed wet-day rainfall in the 11 analogue years  (mm)')
ax.set_ylabel('generated wet-day\nrainfall  (mm)')
ax.set_title('D   Generated intensity matches the wet years up to ~p99',
             loc='left', pad=8)
ax.text(0.03, 0.95, 'quantiles 1–99.5%; dotted line is 1:1.\n'
        'The top point sits below the line: the generator\n'
        'under-reproduces the very heaviest wet days, because\n'
        'the rescale is capped at 1.15× the observed record max.\n'
        'Extremes are supplied by the design storms instead\n'
        '(panels B and C), not by this generator.',
        transform=ax.transAxes, fontsize=8, color=INK2, va='top')
tidy(ax)

fig.suptitle('Aji-IV scenario inflow hydrographs for reservoir-operation RL   ·   '
             '1,785 km²  ·  50-member calibrated HBV ensemble',
             x=0.075, ha='left', fontsize=12.5, y=0.965)
fig.text(0.075, 0.930, 'Weather generated by resampling the 76-year ERA5-Land record and imposing the '
         'frequency and intensity of the 11 observed +50% monsoons;\ndesign storms from a Gumbel fit '
         'to annual maxima. Colour marks the scenario; linestyle marks model-structure uncertainty.',
         fontsize=8.7, color=INK2, ha='left', va='top')
fig.savefig(f'{OUT}/aji4_scenarios.png', dpi=170, facecolor=SURF)
print('wrote', f'{OUT}/aji4_scenarios.png')
