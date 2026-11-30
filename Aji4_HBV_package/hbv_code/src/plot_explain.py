#!/usr/bin/env python3
"""Plain-language picture of how the scenarios are made.

Same palette as the other figures so colour keeps its meaning: grey = the real
historical year, blue = heavy monsoon, orange = cloudburst.
"""
import numpy as np, pandas as pd
import matplotlib; matplotlib.use('Agg')
import matplotlib.pyplot as plt

BLUE, ORANGE = '#2a78d6', '#eb6834'
INK, INK2, MUTED, GREY = '#0b0b0b', '#52514e', '#9a9994', '#6f6e69'
SURF = '#fcfcfb'
OUT = '/home/bhanu/hbv/outputs'
plt.rcParams.update({
    'figure.facecolor': SURF, 'axes.facecolor': SURF, 'font.size': 10.5,
    'axes.labelsize': 11, 'axes.titlesize': 12, 'axes.edgecolor': MUTED,
    'axes.linewidth': 0.8, 'xtick.color': INK2, 'ytick.color': INK2,
    'text.color': INK, 'axes.labelcolor': INK, 'legend.frameon': False,
    'grid.color': MUTED, 'grid.linewidth': 0.5, 'grid.alpha': 0.30})


def tidy(ax):
    ax.spines['top'].set_visible(False); ax.spines['right'].set_visible(False)
    ax.grid(True, axis='y'); ax.set_axisbelow(True)


z = np.load(f'{OUT}/aji4_scen76_hourly.npz', allow_pickle=True)
years = list(z['years']); DPY = int(z['days_per_year'])
Y = 1990
yi = years.index(Y)
ctl = z['precip_d_control'][yi*DPY:(yi+1)*DPY]
mon = z['precip_d_monsoon5'][yi*DPY:(yi+1)*DPY]
NJ = 122                                    # Jun+Jul+Aug+Sep
c, m = ctl[:NJ], mon[:NJ]

fig = plt.figure(figsize=(13.6, 9.2))
gs = fig.add_gridspec(2, 2, height_ratios=[1.15, 1.0], hspace=0.42,
                      wspace=0.24, top=0.855, bottom=0.075, left=0.075,
                      right=0.975)

# ---------------- A: same year, turned up ----------------
ax = fig.add_subplot(gs[0, :])
x = np.arange(NJ)
ax.bar(x, m, width=0.82, color=BLUE, label=f'after — made into a heavy monsoon')
ax.bar(x, c, width=0.82, color=GREY, label=f'before — what {Y} really did')
new = (c < 1.0) & (m >= 1.0)
ax.plot(x[new], np.full(new.sum(), -4.5), '^', color=BLUE, ms=6, clip_on=False)
ax.set_xlim(-1, NJ)
ax.set_xticks([0, 30, 61, 92, 121])
ax.set_xticklabels(['1 Jun', '1 Jul', '1 Aug', '1 Sep', '30 Sep'])
ax.set_ylabel('rainfall in a day  (mm)')
ax.set_title(f'A   I take the year that is already in the slot and turn it up — '
             f'I do not paste in a different, wetter year',
             loc='left', pad=10)
ax.legend(loc='upper left', fontsize=10)
ax.text(0.995, 0.95,
        f'{Y} really had {c.sum():.0f} mm over the monsoon\n'
        f'after turning it up: {m.sum():.0f} mm\n\n'
        f'rainy days: {int((c>=1).sum())}  →  {int((m>=1).sum())}\n'
        f'the {int(new.sum())} blue triangles are days that were dry\n'
        f'and became rainy — each one sits next to a day\nthat was already rainy, '
        f'so rain falls in longer runs',
        transform=ax.transAxes, ha='right', va='top', fontsize=9.6, color=INK2)
ax.annotate('the wet and dry days stay exactly where they were',
            xy=(33, 20), xytext=(0.30, 0.46),
            textcoords='axes fraction', fontsize=9.8, color=BLUE,
            arrowprops=dict(arrowstyle='->', color=BLUE, lw=0.9))
tidy(ax)

# ---------------- B: how a rainy day gets bigger ----------------
ax = fig.add_subplot(gs[1, 0])
f = pd.read_csv('/home/bhanu/hbv/data/aji4_era5_1950_2026.csv', parse_dates=['date'])
d = pd.DatetimeIndex(f.date); P = f.prcp_mm.to_numpy(float)
ism = np.isin(d.month, [6, 7, 8, 9])
tot = pd.Series(P[ism]).groupby(d.year[ism]).sum().loc[1950:2025]
an = tot.index[tot >= 1.5*tot.mean()]
w_all = np.sort(P[ism][P[ism] >= 1.0])
w_an = np.sort(P[ism & np.isin(d.year, an)][P[ism & np.isin(d.year, an)] >= 1.0])
q = np.linspace(1, 99.5, 200)
ax.plot(q, np.percentile(w_all, q), color=GREY, lw=2.4,
        label='a normal year')
ax.plot(q, np.percentile(w_an, q), color=BLUE, lw=2.4,
        label='a genuinely wet year')
for qq in (50, 75, 90, 99):
    a0, a1 = np.percentile(w_all, qq), np.percentile(w_an, qq)
    ax.annotate('', xy=(qq, a1), xytext=(qq, a0),
                arrowprops=dict(arrowstyle='->', color=BLUE, lw=1.3))
    fmt = (lambda v: f'{v:.1f}') if a1 < 10 else (lambda v: f'{v:.0f}')
    ax.text(qq - 1.5, a1 * 1.10, f'{fmt(a0)} → {fmt(a1)} mm',
            fontsize=9.2, color=BLUE, ha='right')
ax.set_yscale('log')
ax.set_xlabel('how big this day is, out of 100 rainy days')
ax.set_ylabel('rainfall in a day  (mm)')
ax.set_title('B   Each rainy day keeps its rank\n      but takes that rank\'s size '
             'in a wet year', loc='left', pad=10)
ax.legend(loc='upper left', fontsize=10)
ax.text(0.03, 0.60, 'a middling day grows a little,\nthe biggest days grow a lot',
        transform=ax.transAxes, fontsize=9.6, color=INK2, va='top')
tidy(ax)

# ---------------- C: why 196 mm, not 377 mm ----------------
ax = fig.add_subplot(gs[1, 1])
vals = [196, 248, 286, 324, 377]
rp = ['once every\n10 years', 'once every\n25 years', 'once every\n50 years',
      'once every\n100 years', 'once every\n~200 years\n(biggest ever,\n1994)']
cols = [ORANGE] + [MUTED] * 3 + [GREY]
ax.bar(np.arange(5), vals, width=0.64, color=cols)
for i, v in enumerate(vals):
    ax.text(i, v + 11, f'{v} mm', ha='center', fontsize=10.6,
            color=ORANGE if i == 0 else INK2)
ax.set_xticks(np.arange(5))
ax.set_xticklabels(rp, fontsize=8.8, color=INK2)
ax.tick_params(axis='x', length=0)
ax.set_ylim(0, 430)
ax.set_ylabel('rainfall in one day  (mm)')
ax.set_title('C   For a cloudburst every 10 years I use the\n      '
             '10-year amount — not the biggest ever', loc='left', pad=10)
ax.text(0, 252, 'the one I used', ha='center', fontsize=10.2, color=ORANGE)
ax.text(0.015, 0.985,
        'a 377 mm day every 10 years would claim\n'
        'that 200-year storms happen every 10 years',
        transform=ax.transAxes, ha='left', va='top', fontsize=9.2, color=INK2)
tidy(ax)

fig.suptitle('How the two Aji-IV scenarios are actually made',
             x=0.075, ha='left', fontsize=15, y=0.965)
fig.text(0.075, 0.925,
         'The recipe is only: pick the slot (every 5th year, or every 10th), change that year\'s rainfall, '
         'then run it through the calibrated model 50 times.',
         fontsize=10.4, color=INK2, ha='left', va='top')
fig.savefig(f'{OUT}/aji4_how_it_works.png', dpi=170, facecolor=SURF)
print('wrote aji4_how_it_works.png')
print(f'{Y}: JJAS {c.sum():.0f} -> {m.sum():.0f} mm; rainy days '
      f'{int((c>=1).sum())} -> {int((m>=1).sum())}; {int(new.sum())} newly wet')
