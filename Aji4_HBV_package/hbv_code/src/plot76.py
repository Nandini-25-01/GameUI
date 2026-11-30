#!/usr/bin/env python3
"""Two figures for the 76-year hourly scenario records.

Colour follows the entity, as in the earlier figure: grey = reference (the
existing calibrated run and the historical-weather control), blue = heavy
monsoon 1-in-5, orange = cloudburst 1-in-10. Linestyle separates the two grey
references. Every series is direct-labelled or in a legend.
"""
import numpy as np, pandas as pd
import matplotlib; matplotlib.use('Agg')
import matplotlib.pyplot as plt

BLUE, ORANGE = '#2a78d6', '#eb6834'
INK, INK2, MUTED, GREY = '#0b0b0b', '#52514e', '#8a8983', '#6f6e69'
SURF = '#fcfcfb'
OUT = '/home/bhanu/hbv/outputs'
plt.rcParams.update({
    'figure.facecolor': SURF, 'axes.facecolor': SURF, 'font.size': 9,
    'axes.labelsize': 9.5, 'axes.titlesize': 10.5, 'axes.edgecolor': MUTED,
    'axes.linewidth': 0.7, 'xtick.color': INK2, 'ytick.color': INK2,
    'text.color': INK, 'axes.labelcolor': INK, 'legend.frameon': False,
    'grid.color': MUTED, 'grid.linewidth': 0.5, 'grid.alpha': 0.25})


def tidy(ax, axis='y'):
    ax.spines['top'].set_visible(False); ax.spines['right'].set_visible(False)
    ax.grid(True, axis=axis); ax.set_axisbelow(True)


z = np.load(f'{OUT}/aji4_scen76_hourly.npz', allow_pickle=True)
A = float(z['area_km2']); DPY = int(z['days_per_year'])
years = z['years']; NY = len(years)
mon_y, brs_y = set(z['monsoon_years'].tolist()), set(z['burst_years'].tolist())
zm, zb = int(z['zoom_mon']), int(z['zoom_brs'])
cms_d = A * 1e6 / 1000 / 86400
cms_h = A * 1e6 / 1000 / 3600

f = pd.read_csv('/home/bhanu/hbv/data/aji4_era5_1950_2026.csv', parse_dates=['date'])
dts = pd.DatetimeIndex(f.date)
wy = np.array([d.year if d.month >= 6 else d.year - 1 for d in dts])
sidx = np.concatenate([np.where(wy == y)[0][:DPY] for y in years])
sdates = dts[sidx]


def ann_depth(tag):
    d = z[f'daily_{tag}']                       # (50, NY*DPY) mm/d
    return np.median(d, 0).reshape(NY, DPY).sum(1)


# ================= FIGURE 1: the two scenario records =================
fig, ax = plt.subplots(2, 2, figsize=(12.6, 8.0))
fig.subplots_adjust(hspace=0.42, wspace=0.22, top=0.815, bottom=0.085,
                    left=0.07, right=0.985)
ctl = ann_depth('control_capped')

for row, (tag, col, lab, mark, every) in enumerate([
        ('monsoon5_capped', BLUE, 'heavy monsoon (+50% JJAS) in every 5th year',
         mon_y, 5),
        ('burst10_capped', ORANGE, f'cloudburst ({float(z["burst_depth_mm"]):.0f} mm '
         f'areal, T={int(z["burst_T"])} yr) in every 10th year', brs_y, 10)]):
    a0 = ax[row, 0]
    v = ann_depth(tag)
    a0.plot(years, ctl, color=GREY, lw=1.2, ls='-', label='historical weather (control)')
    a0.plot(years, v, color=col, lw=1.7, label='scenario')
    sel = np.array([y in mark for y in years])
    a0.plot(years[sel], v[sel], 'o', color=col, ms=5.5,
            markerfacecolor=SURF, markeredgewidth=1.6,
            label=f'the {int(sel.sum())} imposed years')
    a0.set_ylabel('annual runoff  (mm)')
    a0.set_xlabel('water year')
    a0.set_xlim(1949, 2026)
    a0.set_title(f'{"AC"[row]}   {lab}', loc='left', pad=8)
    a0.legend(loc='upper left', fontsize=8, ncol=1)
    a0.text(0.985, 0.04,
            f'mean {v.mean():.0f} vs {ctl.mean():.0f} mm/yr  '
            f'({100*(v.mean()/ctl.mean()-1):+.1f}%)',
            transform=a0.transAxes, ha='right', fontsize=8.5, color=col)
    tidy(a0)

# hourly zooms
yzoom = [zm, zb]
for row, (tag, col, y0, ttl) in enumerate([
        ('monsoon5_capped', BLUE, zm, f'hourly detail — imposed heavy monsoon, {zm}'),
        ('burst10_capped', ORANGE, zb, f'hourly detail — imposed cloudburst, {zb}')]):
    a1 = ax[row, 1]
    h = z[f'zoom{y0}_{tag}']                    # (50, DPY*24)
    m = np.median(h, 0) * cms_h
    lo, hi = np.percentile(h, 10, 0) * cms_h, np.percentile(h, 90, 0) * cms_h
    mc = np.median(z[f'zoom{y0}_' + tag.replace('capped', 'ascal')], 0) * cms_h
    if row == 0:
        s, e = 50 * 24, 130 * 24
        xl = 'day of water year (1 Jun = 0)'
        xt = np.arange(50, 131, 10); a1.set_xticks(xt * 24); a1.set_xticklabels(xt)
    else:
        sd = int(z['burst_storm_day'][sorted(brs_y).index(y0)])
        s, e = max(0, (sd - 2)) * 24, min(DPY, sd + 8) * 24
        xl = f'day of water year (storm on day {sd})'
        xt = np.arange(sd - 2, sd + 9, 2); a1.set_xticks(xt * 24); a1.set_xticklabels(xt)
    x = np.arange(s, e)
    a1.fill_between(x, lo[s:e], hi[s:e], color=col, alpha=0.16, lw=0)
    a1.plot(x, m[s:e], color=col, lw=1.6, label='SM ≤ FC (physical)')
    a1.plot(x, mc[s:e], color=col, lw=1.2, ls='--', alpha=0.75,
            label='as calibrated')
    if row == 1:
        a1.axvline(sd * 24, color=MUTED, lw=0.7, ls=':')
    j = s + int(np.argmax(m[s:e]))
    a1.annotate(f'peak {m[s:e].max():,.0f} m$^3$/s',
                xy=(j, m[s:e].max()), xytext=(j + (e - s) * 0.16, m[s:e].max() * 0.80),
                color=col, fontsize=8.5,
                arrowprops=dict(arrowstyle='-', color=col, lw=0.7))
    a1.annotate(f'as calibrated: {mc[s:e].max():,.0f}',
                xy=(s + int(np.argmax(mc[s:e])), mc[s:e].max()),
                xytext=(s + (e - s) * 0.52, m[s:e].max() * 0.34),
                color=col, fontsize=8, alpha=0.9,
                arrowprops=dict(arrowstyle='-', color=col, lw=0.6, alpha=0.7))
    a1.set_xlabel(xl); a1.set_ylabel('inflow  (m$^3$/s)')
    a1.set_title(f'{"BD"[row]}   {ttl}', loc='left', pad=8)
    a1.legend(loc='upper left', fontsize=7.8)
    a1.text(0.985, 0.95, 'median of 50 parameter members\nband = p10–p90 (physical variant)',
            transform=a1.transAxes, ha='right', va='top', fontsize=8, color=INK2)
    tidy(a1)

fig.suptitle('Aji-IV — 76-year continuous HOURLY inflow, two recurrence scenarios',
             x=0.07, ha='left', fontsize=12.5, y=0.965)
fig.text(0.07, 0.935,
         'Soil at its calibrated daily step; recharge disaggregated to hourly by rainfall; linear response routed at 1 h with $T_c$ = 24 h. '
         '665,760 hourly steps per run.\nSub-daily rainfall shape is synthetic (Huff-type), daily totals conserved exactly. Shown with the PHYSICAL '
         'SM ≤ FC cap: as calibrated (dashed) the model absorbs an\nisolated storm into unphysical soil storage and understates a cloudburst by ~70x.',
         fontsize=8.7, color=INK2, ha='left', va='top')
fig.savefig(f'{OUT}/aji4_scen76_records.png', dpi=170, facecolor=SURF)
print('wrote aji4_scen76_records.png')

# ================= FIGURE 2: overlay on the calibrated run =================
b = np.load('/home/bhanu/hbv/outputs/aji4_bootstrap_76yr.npz', allow_pickle=True)
cal = b['median']                              # daily mm/d
cal_dates = pd.DatetimeIndex([pd.Timestamp(str(x)) for x in b['dates']])
cal_wy = np.array([d.year if d.month >= 6 else d.year - 1 for d in cal_dates])

ctl_d = np.median(z['daily_control_ascal'], 0) * cms_d
mon_d = np.median(z['daily_monsoon5_ascal'], 0) * cms_d
brs_d = np.median(z['daily_burst10_ascal'], 0) * cms_d
cal_d = cal * cms_d

fig2, ax2 = plt.subplots(1, 3, figsize=(15.2, 5.1))
fig2.subplots_adjust(wspace=0.30, top=0.755, bottom=0.16, left=0.055, right=0.985)

# --- A: flow-duration curves, log-log so the wet end is legible
a = ax2[0]
for lab, col, ls, lw, v in [
        ('existing calibrated run (daily)', GREY, '-', 2.6, cal_d),
        ('historical weather, hourly (control)', INK, '--', 1.3, ctl_d),
        ('heavy monsoon 1-in-5', BLUE, '-', 1.5, mon_d),
        ('cloudburst 1-in-10', ORANGE, '-', 1.5, brs_d)]:
    sv = np.sort(v)[::-1]
    p = 100.0 * np.arange(1, len(sv) + 1) / len(sv)
    a.plot(p, np.maximum(sv, 1e-3), color=col, ls=ls, lw=lw, label=lab)
a.set_xscale('log'); a.set_yscale('log')
a.set_xlim(0.004, 30); a.set_ylim(5, 1.2e4)
a.set_xlabel('% of days flow is exceeded  (log)')
a.set_ylabel('inflow  (m$^3$/s)')
a.set_title('A   Flow-duration curves, wet end', loc='left', pad=8)
a.legend(loc='lower left', fontsize=7.6)
tidy(a); a.grid(True, axis='x')

# --- B: annual maxima, scenario vs control -- shows WHICH years move
a = ax2[1]
cm = ctl_d.reshape(NY, DPY).max(1)
lim = [cm.min() * 0.6, cm.max() * 1.7]
a.plot(lim, lim, color=MUTED, lw=0.8, ls=':')
for v, col, lab, mk in [(mon_d, BLUE, 'heavy monsoon 1-in-5', mon_y),
                        (brs_d, ORANGE, 'cloudburst 1-in-10', brs_y)]:
    vm = v.reshape(NY, DPY).max(1)
    sel = np.array([y in mk for y in years])
    a.plot(cm[~sel], vm[~sel], 'o', color=col, ms=3.4, alpha=0.35, lw=0)
    a.plot(cm[sel], vm[sel], 'o', color=col, ms=7.0, markerfacecolor=SURF,
           markeredgewidth=1.8, lw=0, label=f'{lab} — imposed years')
    med = np.median(vm[sel] / cm[sel])
    a.text(0.03, 0.985 if col == BLUE else 0.925,
           f'imposed years: ×{med:.2f} on the annual max',
           transform=a.transAxes, color=col, fontsize=8.0, va='top')
a.set_xscale('log'); a.set_yscale('log'); a.set_xlim(lim); a.set_ylim(lim)
a.set_xlabel('control annual max daily inflow  (m$^3$/s)')
a.set_ylabel('scenario annual max  (m$^3$/s)')
a.set_title('B   Only the imposed years move off the 1:1 line', loc='left', pad=8)
a.legend(loc='lower right', fontsize=7.6)
tidy(a); a.grid(True, axis='x')

# --- C: the 1990 season, with grey drawn thick so it stays visible
a = ax2[2]
yi = list(years).index(zb); sl = slice(yi * DPY, yi * DPY + 155)
wd = sdates[sl]
m = np.isin(cal_dates, wd)
a.plot(cal_dates[m], cal_d[m], color=GREY, lw=3.0, label='existing calibrated run (daily)',
       zorder=1, solid_capstyle='round')
a.plot(wd, ctl_d[sl], color=INK, lw=1.2, ls='--',
       label='historical weather, hourly (control)', zorder=2)
a.plot(wd, mon_d[sl], color=BLUE, lw=1.5, label='heavy monsoon 1-in-5', zorder=3)
a.plot(wd, brs_d[sl], color=ORANGE, lw=1.5, label='cloudburst 1-in-10', zorder=4)
a.set_ylabel('inflow  (m$^3$/s)')
a.set_xlabel(f'{zb} water year, Jun–Oct')
a.set_title(f'C   {zb} — a year both scenarios modify', loc='left', pad=8)
a.legend(loc='upper left', fontsize=7.6)
tidy(a)

fig2.suptitle('Aji-IV — the two 76-year scenarios overlaid on the existing calibrated inflow',
              x=0.055, ha='left', fontsize=12.5, y=0.955)
fig2.text(0.055, 0.885,
          'All four series are the model AS CALIBRATED, so differences are weather and routing step only — not model structure. '
          'Solid grey is the existing run; dashed\nblack is historical weather through the hourly pipeline. Their near-coincidence '
          f'is the validation: {np.median(z["daily_control_ascal"],0).sum()/NY:.1f} vs {cal.sum()/76.6:.1f} mm/yr, a '
          f'{abs(100*(np.median(z["daily_control_ascal"],0).sum()/NY)/(cal.sum()/76.6)-100):.1f}% difference.',
          fontsize=8.7, color=INK2, ha='left', va='top')
fig2.savefig(f'{OUT}/aji4_scen76_overlay.png', dpi=170, facecolor=SURF)
print('wrote aji4_scen76_overlay.png')

print('\n--- annual runoff, median member (mm/yr) ---')
print(f'  existing calibrated run (daily step)  {cal.sum()/76.6:7.1f}')
for tag in ('control_ascal', 'monsoon5_ascal', 'burst10_ascal',
            'control_capped', 'monsoon5_capped', 'burst10_capped'):
    print(f'  {tag:37s} {np.median(z[f"daily_{tag}"],0).sum()/NY:7.1f}')
print('\n--- FDC ratio, scenario / control (as calibrated) ---')
for lab, v in (('monsoon5', mon_d), ('burst10', brs_d)):
    sc = np.sort(v)[::-1]; sk = np.sort(ctl_d)[::-1]
    for q in (0.01, 0.1, 1.0, 5.0):
        i = max(int(q/100*len(sc)) - 1, 0)
        print(f'  {lab:9s} top {q:5.2f}% of days: {sc[i]:9.1f} vs {sk[i]:9.1f} m3/s'
              f'  ({sc[i]/sk[i]:5.2f}x)')
