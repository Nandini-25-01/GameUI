#!/usr/bin/env python3
"""Plot the 76-year Aji-III inflow ensemble.

Three panels because the series spans four orders of magnitude and 76 years:
annual totals carry the drought/flood structure an RL policy learns from, the
daily view shows what the model does against the only years with observations,
and the flow-duration curve shows whether the generated distribution is right
where it matters -- which NSE does not tell you.
"""
import numpy as np, pandas as pd
import matplotlib; matplotlib.use("Agg")
import matplotlib.pyplot as plt

OUT = "/home/bhanu/hbv/outputs"
BAND, MED, OBS = "#9EC5DE", "#1B5E8C", "#C4544A"
INK, GREY, GRID = "#152226", "#5B7178", "#E3EBEB"
plt.rcParams.update({
    "font.family": "DejaVu Sans", "font.size": 9,
    "axes.edgecolor": "#B6C7C4", "axes.linewidth": 0.7,
    "axes.labelcolor": INK, "text.color": INK,
    "xtick.color": GREY, "ytick.color": GREY,
    "axes.grid": True, "grid.color": GRID, "grid.linewidth": 0.6,
    "figure.dpi": 140, "savefig.dpi": 140, "savefig.bbox": "tight",
})

z = np.load(f"{OUT}/aji3_bootstrap_76yr.npz", allow_pickle=True)
sim, obs = z["sim"], z["obs"]
d = pd.to_datetime([str(x) for x in z["dates"]])
i1 = int(z["i_cal1"])
lo, med, hi = (np.percentile(sim, p, axis=0) for p in (10, 50, 90))

fig = plt.figure(figsize=(13.2, 9.0))
gs = fig.add_gridspec(3, 1, height_ratios=[1.0, 1.0, 0.85], hspace=0.42)

# ---- annual totals, whole record
ax = fig.add_subplot(gs[0])
wy = d.year + (d.month >= 6)
A = pd.DataFrame({"wy": wy, "lo": lo, "med": med, "hi": hi, "obs": obs})
g = A.groupby("wy").sum(min_count=1)
gobs = A.dropna(subset=["obs"]).groupby("wy").obs.sum()
gobs = gobs[gobs.index.isin(A.groupby("wy").obs.count()[lambda s: s > 300].index)]
g = g[(g.index >= 1951) & (g.index <= 2025)]
ax.fill_between(g.index, g.lo, g.hi, color=BAND, alpha=0.55, lw=0,
                label="ensemble 10th–90th percentile", zorder=2)
ax.plot(g.index, g.med, color=MED, lw=1.4, label="ensemble median", zorder=3)
ax.plot(gobs.index, gobs.values, "o-", color=OBS, ms=5, lw=1.6,
        label="observed (WRD)", zorder=4)
ax.axhline(g.med.median(), color=GREY, ls="--", lw=0.9, zorder=1)
ax.text(1951.5, g.med.median() * 1.08, f"76-yr median {g.med.median():.0f} mm/yr",
        fontsize=8, color=GREY)
for y in g.med.nsmallest(5).index:
    ax.plot(y, g.med[y], "v", color="#8A5A12", ms=6, zorder=5)
ax.set_ylabel("annual inflow (mm)")
ax.set_xlim(1950, 2026)
ax.text(0, 1.06, "Aji-III inflow, 76 water years", transform=ax.transAxes,
        fontsize=13, fontweight="bold", va="bottom")
ax.text(0, 1.005, "50-member bootstrap ensemble · triangles mark the five driest years",
        transform=ax.transAxes, fontsize=8.5, color=GREY, va="bottom")
ax.legend(frameon=False, fontsize=8.5, loc="upper left", ncol=3)

# ---- daily, observed period only
ax = fig.add_subplot(gs[1])
m = d >= pd.Timestamp("2019-06-01")
ax.fill_between(d[m], lo[m], hi[m], color=BAND, alpha=0.6, lw=0, zorder=2)
ax.plot(d[m], med[m], color=MED, lw=0.9, label="ensemble median", zorder=3)
ax.plot(d[m], obs[m], color=OBS, lw=0.9, alpha=0.85, label="observed", zorder=4)
ax.axvline(d[i1], color=INK, ls="--", lw=1.0, zorder=5)
ax.text(d[i1], ax.get_ylim()[1] * 0.92, "  calibration | validation",
        fontsize=8, color=INK)
ax.set_ylabel("daily inflow (mm/d)")
ax.set_yscale("symlog", linthresh=0.1)
ax.text(0, 1.05, "Daily, against the only years with observations",
        transform=ax.transAxes, fontsize=11.5, fontweight="bold", va="bottom")
ax.legend(frameon=False, fontsize=8.5, loc="upper right")

# ---- flow duration curve
ax = fig.add_subplot(gs[2])
ex = np.linspace(0.05, 99.95, 400)
for k in range(sim.shape[0]):
    ax.plot(ex, np.percentile(sim[k], 100 - ex), color=BAND, lw=0.5,
            alpha=0.35, zorder=2)
ax.plot(ex, np.percentile(med, 100 - ex), color=MED, lw=1.8,
        label="ensemble median", zorder=3)
o = obs[np.isfinite(obs)]
ax.plot(ex, np.percentile(o, 100 - ex), color=OBS, lw=1.8,
        label="observed (2019–2026)", zorder=4)
ax.set_yscale("symlog", linthresh=0.01)
ax.set_xlabel("percent of time flow is exceeded")
ax.set_ylabel("inflow (mm/d)")
ax.text(0, 1.05, "Flow-duration curve", transform=ax.transAxes,
        fontsize=11.5, fontweight="bold", va="bottom")
ax.text(0, 1.005, "does the generated distribution match, across the whole range",
        transform=ax.transAxes, fontsize=8.5, color=GREY, va="bottom")
ax.legend(frameon=False, fontsize=8.5, loc="upper right")

fig.savefig(f"{OUT}/aji3_hydrograph_76yr.png")
print(f"wrote {OUT}/aji3_hydrograph_76yr.png")
print(f"  annual median {g.med.median():.0f} mm/yr | "
      f"driest {g.med.min():.0f} ({g.med.idxmin()}) | "
      f"wettest {g.med.max():.0f} ({g.med.idxmax()})")
print(f"  observed years plotted: {len(gobs)}")
