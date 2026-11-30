#!/usr/bin/env python3
"""Hydrographs and skill scores for every dam with a generated record.

One row per dam. Left: the full generated record as annual totals with the
ensemble band where one exists, so the long-run context and the position of the
observed years are both visible. Right: daily flow over the observed period
against the observation, which is the only window where skill can be measured.

Scores are printed per panel. Note that only Ranjit Sagar has a genuine
three-way split -- its ten-year record supports one. The Aji dams have four
usable water years, so they carry calibration and validation only, and their
validation figure was also used to compare models, which makes it a selection
set rather than an untouched test.
"""
import glob, json, os
import numpy as np
import pandas as pd
import matplotlib; matplotlib.use("Agg")
import matplotlib.pyplot as plt

OUT = "/home/bhanu/hbv/outputs"
BAND, MED, OBS = "#9EC5DE", "#1B5E8C", "#C4544A"
INK, GREY, GRID = "#152226", "#5B7178", "#E3EBEB"
plt.rcParams.update({
    "font.family": "DejaVu Sans", "font.size": 8.5,
    "axes.edgecolor": "#B6C7C4", "axes.linewidth": 0.7,
    "axes.labelcolor": INK, "text.color": INK,
    "xtick.color": GREY, "ytick.color": GREY,
    "xtick.labelsize": 7.5, "ytick.labelsize": 7.5,
    "axes.grid": True, "grid.color": GRID, "grid.linewidth": 0.55,
    "figure.dpi": 135, "savefig.dpi": 135, "savefig.bbox": "tight",
})


def nse(s, o):
    m = np.isfinite(s) & np.isfinite(o)
    if m.sum() < 30: return np.nan
    a, b = s[m], o[m]
    d = ((b - b.mean()) ** 2).sum()
    return np.nan if d <= 0 else 1 - ((a - b) ** 2).sum() / d


def kge(s, o):
    m = np.isfinite(s) & np.isfinite(o)
    a, b = s[m], o[m]
    if len(a) < 30 or b.std() == 0 or a.std() == 0: return np.nan
    r = np.corrcoef(a, b)[0, 1]
    return 1 - np.sqrt((r-1)**2 + (a.std()/b.std()-1)**2 + (a.mean()/b.mean()-1)**2)


DAMS = [
    ("Aji-III", "aji3_bootstrap_76yr.npz", 1385.2, None),
    ("Aji-IV",  "aji4_bootstrap_76yr.npz", 1785.3, None),
    ("Ranjit Sagar", "rsd_banded.npz",     6090.0, "three-way"),
]

rows = []
for name, fn, area, split in DAMS:
    p = f"{OUT}/{fn}"
    if not os.path.exists(p):
        print(f"skip {name}: {fn} missing"); continue
    z = np.load(p, allow_pickle=True)
    sim, obs = z["sim"], z["obs"]
    d = pd.to_datetime([str(x) for x in z["dates"]])
    lo, med, hi = (np.nanpercentile(sim, q, axis=0) for q in (10, 50, 90))
    if split == "three-way":
        i_a, i_b = int(z["i_train"]), int(z["i_val"])
        wins = [("cal", int(z["i_cal0"]), i_a), ("val", i_a, i_b), ("test", i_b, len(d))]
    else:
        i_b = int(z["i_cal1"])
        wins = [("cal", int(z["i_cal0"]), i_b), ("val", i_b, len(d))]
    sc = {k: (nse(med[a:b], obs[a:b]), kge(med[a:b], obs[a:b])) for k, a, b in wins}
    rows.append(dict(name=name, area=area, d=d, sim=sim, obs=obs, lo=lo, med=med,
                     hi=hi, wins=wins, sc=sc))

n = len(rows)
fig = plt.figure(figsize=(14.2, 3.1 * n))
gs = fig.add_gridspec(n, 2, width_ratios=[1.35, 1.0], hspace=0.62, wspace=0.16)

for i, r in enumerate(rows):
    d, obs, med, lo, hi = r["d"], r["obs"], r["med"], r["lo"], r["hi"]
    wy = d.year + (d.month >= 6)
    A = pd.DataFrame({"wy": wy, "lo": lo, "med": med, "hi": hi, "obs": obs})
    g = A.groupby("wy").sum(min_count=1)
    cnt = A.groupby("wy").obs.count()
    gobs = A.dropna(subset=["obs"]).groupby("wy").obs.sum()
    gobs = gobs[gobs.index.isin(cnt[cnt > 300].index)]
    y0 = int(d.year.min()) + 4          # drop warm-up years
    g = g[(g.index >= y0) & (g.index <= 2025)]

    # ---- annual totals over the whole record
    ax = fig.add_subplot(gs[i, 0])
    ax.fill_between(g.index, g.lo, g.hi, color=BAND, alpha=0.55, lw=0, zorder=2)
    ax.plot(g.index, g.med, color=MED, lw=1.2, zorder=3, label="ensemble median")
    if len(gobs):
        ax.plot(gobs.index, gobs.values, "o-", color=OBS, ms=4, lw=1.4,
                zorder=4, label="observed")
    ax.axhline(g.med.median(), color=GREY, ls="--", lw=0.8, zorder=1)
    ax.set_ylabel("annual inflow (mm)")
    sub = "  ·  ".join(f"{k} NSE {v[0]:.3f} / KGE {v[1]:.3f}"
                       for k, v in r["sc"].items())
    ax.text(0, 1.16, f"{r['name']}  ({r['area']:.0f} km²)", transform=ax.transAxes,
            fontsize=11.5, fontweight="bold", va="bottom")
    ax.text(0, 1.03, sub, transform=ax.transAxes, fontsize=8, color=INK, va="bottom")
    ax.text(1.0, 1.03, f"{len(g)} water years · median {g.med.median():.0f} mm/yr",
            transform=ax.transAxes, fontsize=7.5, color=GREY, va="bottom", ha="right")
    if i == 0:
        ax.legend(frameon=False, fontsize=7.5, loc="upper left", ncol=2)

    # ---- daily over the observed period
    ax = fig.add_subplot(gs[i, 1])
    m = np.isfinite(obs)
    lo_i, hi_i = int(np.argmax(m)), len(d) - int(np.argmax(m[::-1]))
    sl = slice(max(0, lo_i - 60), hi_i)
    ax.fill_between(d[sl], lo[sl], hi[sl], color=BAND, alpha=0.6, lw=0, zorder=2)
    ax.plot(d[sl], med[sl], color=MED, lw=0.75, zorder=3)
    ax.plot(d[sl], obs[sl], color=OBS, lw=0.75, alpha=0.85, zorder=4)
    for k, a, b in r["wins"][1:]:
        ax.axvline(d[a], color=INK, ls="--", lw=0.9, zorder=5)
        ax.text(d[a], ax.get_ylim()[1] * 0.88, f" {k}", fontsize=7, color=INK)
    ax.set_yscale("symlog", linthresh=0.1)
    ax.set_ylabel("daily inflow (mm/d)")
    ax.text(0, 1.03, "observed period, daily", transform=ax.transAxes,
            fontsize=9.5, fontweight="bold", va="bottom")

fig.savefig(f"{OUT}/all_dams_hydrographs.png")
print(f"wrote {OUT}/all_dams_hydrographs.png  ({n} dams)")
for r in rows:
    print(f"  {r['name']:<14} " + "  ".join(
        f"{k}: NSE {v[0]:6.3f} KGE {v[1]:6.3f}" for k, v in r["sc"].items()))
