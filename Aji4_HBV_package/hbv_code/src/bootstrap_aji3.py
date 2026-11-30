#!/usr/bin/env python3
"""76-year Aji-III inflow ensemble via bootstrap calibration.

The first attempt took the 50 best parameter sets from one multi-start
calibration. That failed: with 1,500 Adam iterations all 2,048 starts fell into
the same corner of parameter space, so the "ensemble" was fifty copies of one
answer -- spread on annual total rounded to 0.0%. Diversity there came only
from incomplete optimisation, which is not uncertainty.

Here each member is calibrated on its own bootstrap resample of the observed
days, so members differ because they saw different data. That is genuine
parametric uncertainty and it survives full convergence.

Resampling is by WATER YEAR rather than by individual day. Daily flows are
strongly autocorrelated, so resampling days would break the monsoon sequences
the model is being asked to reproduce and would understate uncertainty.
"""
import argparse, json, sys, time
import numpy as np
import pandas as pd
import torch

sys.path.insert(0, "/home/bhanu/hbv/src")
from hbv import bound, hbv_run, PARAM_NAMES

D = "/home/bhanu/hbv/data"
OUT = "/home/bhanu/hbv/outputs"
CUSEC_M3S, MM_PER_M3S_DAY = 0.0283168, 86.4
AREA = 1385.2


def nse(sim, obs):
    m = np.isfinite(obs)
    if m.sum() < 30:
        return float("nan")
    s, o = sim[m], obs[m]
    d = ((o - o.mean()) ** 2).sum()
    return float("nan") if d <= 0 else float(1 - ((s - o) ** 2).sum() / d)


def kge(sim, obs):
    m = np.isfinite(obs)
    s, o = sim[m], obs[m]
    if len(s) < 30 or o.std() == 0 or s.std() == 0:
        return float("nan")
    r = np.corrcoef(s, o)[0, 1]
    return float(1 - np.sqrt((r-1)**2 + (s.std()/o.std()-1)**2 + (s.mean()/o.mean()-1)**2))


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--members", type=int, default=50)
    ap.add_argument("--iters", type=int, default=1200)
    ap.add_argument("--warmup", type=int, default=1095)
    ap.add_argument("--lr", type=float, default=0.05)
    ap.add_argument("--seed", type=int, default=0)
    a = ap.parse_args()
    dev = "cuda" if torch.cuda.is_available() else "cpu"
    torch.manual_seed(a.seed)
    rng = np.random.default_rng(a.seed)

    f = pd.read_csv(f"{D}/aji3_era5_1950_2026.csv", parse_dates=["date"])
    w = pd.read_csv(f"{D}/aji_1234_inflow_wide.csv", parse_dates=["date"])
    w = w[~w.date.duplicated(keep="first")].set_index("date")
    q = (pd.to_numeric(w["Aji-III"], errors="coerce").reindex(f.date).to_numpy(float)
         * CUSEC_M3S * MM_PER_M3S_DAY / AREA)
    P, E = f.prcp_mm.to_numpy(float), f.pet_mm.to_numpy(float)
    ok = np.isfinite(q)
    i0 = int(np.argmax(ok))
    i1 = int(np.searchsorted(f.date.values, np.datetime64("2023-05-31")))
    w0 = max(0, i0 - a.warmup)

    # water years available for resampling inside the calibration window
    wy = (f.date.dt.year + (f.date.dt.month >= 6)).to_numpy()
    cal = np.zeros(len(f), bool); cal[i0:i1] = True
    cal &= ok
    years = np.unique(wy[cal])
    print(f"Aji-III bootstrap ensemble | {a.members} members | device {dev}", flush=True)
    print(f"  calibration water years available: {list(years)} "
          f"({int(cal.sum())} observed days)", flush=True)

    Pc = torch.tensor(P[w0:i1], dtype=torch.float64, device=dev)
    Ec = torch.tensor(E[w0:i1], dtype=torch.float64, device=dev)
    Qc = torch.tensor(np.nan_to_num(q[w0:i1]), dtype=torch.float64, device=dev)
    base_mask = np.isfinite(q[w0:i1]).copy()
    base_mask[: i0 - w0] = False
    wy_win = wy[w0:i1]

    # one weight vector per member: how many times each water year was drawn
    W = np.zeros((a.members, i1 - w0))
    for m in range(a.members):
        draw = rng.choice(years, size=len(years), replace=True)
        cnt = {y: int((draw == y).sum()) for y in years}
        W[m] = np.array([cnt.get(y, 0) for y in wy_win]) * base_mask
    Wt = torch.tensor(W, dtype=torch.float64, device=dev)
    kept = (W > 0).any(axis=0).sum()
    print(f"  bootstrap weights built; each member sees "
          f"{np.mean([(W[m] > 0).sum() for m in range(a.members)]):.0f} days on "
          f"average of {int(base_mask.sum())}", flush=True)

    raw = torch.randn(a.members, 9, dtype=torch.float64, device=dev, requires_grad=True)
    opt = torch.optim.Adam([raw], lr=a.lr)
    Qb = Qc.unsqueeze(0).expand(a.members, -1)
    t0 = time.time()
    for it in range(1, a.iters + 1):
        opt.zero_grad()
        sim = hbv_run(Pc, Ec, bound(raw))
        n = Wt.sum(1).clamp(min=1)
        om = (Qb * Wt).sum(1) / n
        num = ((sim - Qb) ** 2 * Wt).sum(1)
        den = ((Qb - om.unsqueeze(1)) ** 2 * Wt).sum(1).clamp(min=1e-6)
        loss = num / den
        loss.sum().backward()
        torch.nn.utils.clip_grad_norm_([raw], 5.0)
        opt.step()
        if it % 200 == 0 or it == 1:
            print(f"  iter {it:5d}  member NSE {1-float(loss.max().detach()):.4f}"
                  f"..{1-float(loss.min().detach()):.4f}  "
                  f"({time.time()-t0:.0f}s)", flush=True)

    with torch.no_grad():
        members = bound(raw.detach())
        sim = hbv_run(torch.tensor(P, dtype=torch.float64, device=dev),
                      torch.tensor(E, dtype=torch.float64, device=dev),
                      members).cpu().numpy()
    med = np.median(sim, axis=0)
    pv = {k: v.cpu().numpy() for k, v in members.items()}

    print("\nparameter spread across members:")
    print("  %-9s %11s %11s %11s" % ("PARAM", "min", "max", "rel spread"))
    for k in PARAM_NAMES:
        v = pv[k]
        rel = 100 * (v.max() - v.min()) / abs(v.mean()) if abs(v.mean()) > 1e-9 else 0
        print(f"  {k:<9} {v.min():11.4f} {v.max():11.4f} {rel:10.2f}%")

    vn = [nse(sim[k, i1:], q[i1:]) for k in range(a.members)]
    print(f"\n  validation NSE across members: {np.nanmin(vn):.4f}..{np.nanmax(vn):.4f}")
    print(f"  ensemble median  val NSE {nse(med[i1:], q[i1:]):.4f}  "
          f"val KGE {kge(med[i1:], q[i1:]):.4f}  "
          f"bias {100*(med[ok].mean()/np.nanmean(q[ok])-1):+.1f}%")

    tot = sim.sum(1)
    print(f"  spread on 76-yr total: {100*tot.std()/tot.mean():.1f}% of the mean "
          f"({tot.min()/76.6:.0f}..{tot.max()/76.6:.0f} mm/yr)")

    wyf = f.date.dt.year + (f.date.dt.month >= 6)
    ann = pd.DataFrame({"wy": wyf, "sim": med}).groupby("wy").sim.sum()
    ann = ann[(ann.index >= 1951) & (ann.index <= 2025)]
    q10 = pd.DataFrame({"wy": wyf, "s": np.percentile(sim, 10, axis=0)}).groupby("wy").s.sum()
    q90 = pd.DataFrame({"wy": wyf, "s": np.percentile(sim, 90, axis=0)}).groupby("wy").s.sum()
    print(f"\n  76-yr median inflow {ann.mean():.0f} mm/yr "
          f"(observed window {np.nanmean(q[ok])*365.25:.0f})")
    print("  driest  water years: " + ", ".join(f"{i}={v:.0f}" for i, v in ann.nsmallest(5).items()))
    print("  wettest water years: " + ", ".join(f"{i}={v:.0f}" for i, v in ann.nlargest(5).items()))
    print(f"  10th-90th percentile band on annual total, median year: "
          f"{q10.reindex(ann.index).median():.0f}..{q90.reindex(ann.index).median():.0f} mm")

    np.savez_compressed(f"{OUT}/aji3_bootstrap_76yr.npz",
                        sim=sim.astype(np.float32), median=med.astype(np.float32),
                        obs=q, precip=P, pet=E,
                        dates=f.date.dt.strftime("%Y-%m-%d").to_numpy(),
                        area_km2=AREA, i_cal0=i0, i_cal1=i1,
                        **{f"param_{k}": v for k, v in pv.items()})
    json.dump({"dam": "Aji-III", "method": "bootstrap by water year",
               "members": a.members, "years": 76.6,
               "val_nse_range": [float(np.nanmin(vn)), float(np.nanmax(vn))],
               "val_nse_median_member": float(nse(med[i1:], q[i1:])),
               "val_kge_median_member": float(kge(med[i1:], q[i1:])),
               "spread_pct_76yr_total": float(100 * tot.std() / tot.mean()),
               "params": {k: [float(x) for x in v] for k, v in pv.items()}},
              open(f"{OUT}/aji3_bootstrap_76yr.json", "w"), indent=2)
    print(f"\nsaved -> {OUT}/aji3_bootstrap_76yr.npz")


if __name__ == "__main__":
    main()
