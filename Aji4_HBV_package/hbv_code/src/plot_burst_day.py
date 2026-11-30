#!/usr/bin/env python3
"""The cloudburst day (20 June 1990), hour by hour.

Same three-panel comparison as the monsoon figure, but on a single storm.
A slim rainfall strip sits on top because the whole point of this figure is
the LAG: the rain stops by lunchtime and the inflow peaks after midnight.

Shown with the physical SM<=FC cap. As calibrated the model absorbs this storm
into unphysical soil storage and yields 0.8 m3/s, which is why that variant is
quoted but not plotted.
"""
import numpy as np, pandas as pd
import matplotlib; matplotlib.use('Agg')
import matplotlib.pyplot as plt

ORANGE, GREY = '#eb6834', '#6f6e69'
INK, INK2, MUTED, SURF = '#0b0b0b', '#52514e', '#9a9994', '#fcfcfb'
OUT = '/home/bhanu/hbv/outputs'
plt.rcParams.update({
    'figure.facecolor': SURF, 'axes.facecolor': SURF, 'font.size': 10.5,
    'axes.labelsize': 10.5, 'axes.titlesize': 12, 'axes.edgecolor': MUTED,
    'axes.linewidth': 0.8, 'xtick.color': INK2, 'ytick.color': INK2,
    'text.color': INK, 'axes.labelcolor': INK, 'legend.frameon': False,
    'grid.color': MUTED, 'grid.linewidth': 0.5, 'grid.alpha': 0.30})

z = np.load(f'{OUT}/aji4_scen76_hourly.npz', allow_pickle=True)
A = float(z['area_km2']); cms = A * 1e6 / 1000 / 3600
DPY = int(z['days_per_year']); years = list(z['years']); yi = years.index(1990)
SD = int(z['burst_storm_day'][sorted(z['burst_years'].tolist()).index(1990)])
D0 = pd.Timestamp('1990-06-01') + pd.Timedelta(days=SD)
s, e = SD * 24, (SD + 2) * 24                      # the storm day + the next day
x = np.arange(e - s)

rain = z['precip_h_burst10_zoom'][s:e]
rain_c = np.repeat(z['precip_d_control'][yi*DPY:(yi+1)*DPY][SD:SD+2], 24) / 24.0

def get(tag):
    v = z[f'zoom1990_{tag}'][:, s:e]
    return (np.median(v, 0) * cms, np.percentile(v, 10, 0) * cms,
            np.percentile(v, 90, 0) * cms)

bm, blo, bhi = get('burst10_capped')
nm, nlo, nhi = get('control_capped')
ba, _, _ = get('burst10_ascal')
ymax = bhi.max() * 1.12

fig = plt.figure(figsize=(12.8, 11.4))
gs = fig.add_gridspec(4, 1, height_ratios=[0.52, 1, 1, 1], hspace=0.30,
                      top=0.845, bottom=0.075, left=0.095, right=0.975)
axes = [fig.add_subplot(gs[i]) for i in range(4)]

TICK = np.arange(0, 49, 6)
LBL = [(D0 + pd.Timedelta(hours=int(t))).strftime('%H:%M') for t in TICK]

def deco(a, ttl, ylab, ylim=True):
    a.spines['top'].set_visible(False); a.spines['right'].set_visible(False)
    a.grid(True, axis='y'); a.set_axisbelow(True)
    a.set_ylabel(ylab)
    a.set_title(ttl, loc='left', pad=8)
    a.set_xlim(0, 48)
    a.set_xticks(TICK)
    a.set_xticklabels(LBL if a is axes[3] else [], fontsize=9.5)
    a.axvline(24, color=MUTED, lw=0.9, ls=':')
    if ylim:
        a.set_ylim(0, ymax)

# ---- rainfall strip
a = axes[0]
a.bar(x + 0.5, rain, width=0.9, color=ORANGE)
deco(a, 'the storm itself — hourly rainfall over the catchment',
     'rain\n(mm per hour)', ylim=False)
a.set_ylim(0, rain.max() * 1.35)
a.text(0.985, 0.92,
       f'196 mm in one day, most of it in about 6 hours\n'
       f'biggest hour {rain.max():.1f} mm, at {(D0+pd.Timedelta(hours=int(np.argmax(rain)))).strftime("%H:%M")}',
       transform=a.transAxes, ha='right', va='top', fontsize=9.8, color=ORANGE)
a.text(24.4, rain.max() * 1.18, 'midnight', fontsize=9, color=INK2)

# ---- 1 cloudburst
a = axes[1]
a.fill_between(x, blo, bhi, color=ORANGE, alpha=0.16, lw=0)
a.plot(x, bm, color=ORANGE, lw=2.0)
deco(a, '1   With the cloudburst', 'inflow  (m$^3$/s)')
j = int(np.argmax(bm))
a.annotate(f'peak {bm.max():.0f} m$^3$/s at '
           f'{(D0+pd.Timedelta(hours=j)).strftime("%H:%M")} on 21 Jun',
           xy=(j, bm.max()), xytext=(0.52, 0.72), textcoords='axes fraction',
           color=ORANGE, fontsize=11,
           arrowprops=dict(arrowstyle='->', color=ORANGE, lw=1.0))
a.annotate('', xy=(j, bm.max()*0.42), xytext=(int(np.argmax(rain)), bm.max()*0.42),
           arrowprops=dict(arrowstyle='<->', color=INK2, lw=1.0))
a.text((j + int(np.argmax(rain)))/2, bm.max()*0.46,
       f'{j - int(np.argmax(rain))} hours', ha='center', fontsize=9.8, color=INK2)
a.text(0.985, 0.95, 'the catchment needs about a day to\nconcentrate, so the peak lands\nafter the rain has stopped',
       transform=a.transAxes, ha='right', va='top', fontsize=9.8, color=INK2)

# ---- 2 the real day
a = axes[2]
a.fill_between(x, nlo, nhi, color=GREY, alpha=0.25, lw=0)
a.plot(x, nm, color=GREY, lw=2.0)
deco(a, '2   The same day as it really was  (20 June 1990)', 'inflow  (m$^3$/s)')
a.text(0.5, 0.55,
       f'0.4 mm of rain fell that day.\nMid-June is pre-monsoon here — the catchment was dry\n'
       f'and the inflow was {nm.max():.1f} m$^3$/s: a flat line on this scale.',
       transform=a.transAxes, ha='center', va='center', fontsize=11, color=INK2)

# ---- 3 overlay
a = axes[3]
a.fill_between(x, nm, bm, color=ORANGE, alpha=0.13, lw=0,
               label='all of this is the cloudburst')
a.plot(x, nm, color=GREY, lw=2.2, label='the real 20 June 1990')
a.plot(x, bm, color=ORANGE, lw=2.0, label='with the cloudburst')
deco(a, '3   The two on top of each other', 'inflow  (m$^3$/s)')
a.legend(loc='upper left', fontsize=10.5)
a.text(0.985, 0.95,
       f'peak   {nm.max():.1f}  →  {bm.max():.0f} m$^3$/s\n'
       f'2-day volume   {nm.sum()*3600/1e6:.2f}  →  {bm.sum()*3600/1e6:.1f} MCM',
       transform=a.transAxes, ha='right', va='top', fontsize=10.5, color=INK)
a.set_xlabel(f'{D0.strftime("%-d %B %Y")} 00:00 → 22 June 00:00  —  '
             f'48 hourly values (the storm is inside the first day)')

fig.suptitle('Aji-IV — the cloudburst day, hour by hour  (20 June 1990)',
             x=0.095, ha='left', fontsize=15, y=0.962)
fig.text(0.095, 0.925,
         'A 196 mm cloudburst — the amount beaten about once every 10 years — dropped onto a real, ordinary June day. '
         'Panels 1–3 share one vertical scale.\nShown with the physical soil-moisture cap; run exactly as calibrated the '
         f'model absorbs the storm into unphysical soil storage and gives only {ba.max():.1f} m³/s.\n'
         'Two days are plotted, not one, because the storm falls inside 20 June but the inflow peak does not arrive until after midnight.',
         fontsize=10.0, color=INK2, ha='left', va='top')
fig.savefig(f'{OUT}/aji4_burst_day_hourly.png', dpi=165, facecolor=SURF)
print('wrote aji4_burst_day_hourly.png')
print(f'rain peak hour {int(np.argmax(rain))}, inflow peak hour {j}, lag {j-int(np.argmax(rain))} h')
print(f'cloudburst peak {bm.max():.1f} m3/s | normal {nm.max():.2f} | as-calibrated {ba.max():.2f}')
