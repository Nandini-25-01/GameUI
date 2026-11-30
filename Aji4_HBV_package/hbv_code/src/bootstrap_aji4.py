#!/usr/bin/env python3
"""76-year Aji-IV inflow ensemble by bootstrap calibration.

Mirrors the Aji-III generator so the two dams are directly comparable: same
HBV, same bootstrap-by-water-year scheme, same split, same forcing product
over the same 1950-2026 window.

Aji-IV scored the highest single validation NSE of the four Aji dams (0.795)
but its KGE fell out of sample (0.714 -> 0.599), which marks that NSE as
inflated by a validation window carrying 1.82x the variance of calibration.
Aji-III's KGE held flat. So this is run for completeness and comparison, not
because Aji-IV is the more trustworthy basin -- and its storage reconciliation
is worse (6.5x against Aji-III's 4.0).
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
AREA = 1785.3


def nse(sim, obs):
    m = np.isfinite(obs) & np.isfinite(sim)
    if m.sum() < 30:
        return float("nan")
    s, o = sim[m], obs[m]
    d = ((o - o.mean()) ** 2).sum()
    return float("nan") if d <= 0 else float(1 - ((s - o) ** 2).sum() / d)


def kge(sim, obs):
    m = np.isfinite(obs) & np.isfinite(sim)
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

    f = pd.read_csv(f"{D}/aji4_era5_1950_2026.csv", parse_dates=["date"])
    w = pd.read_csv(f"{D}/aji_1234_inflow_wide.csv", parse_dates=["date"])
    w = w[~w.date.duplicated(keep="first")].set_index("date")
    q = (pd.to_numeric(w["Aji-IV"], errors="coerce").reindex(f.date).to_numpy(float)
         * CUSEC_M3S * MM_PER_M3S_DAY / AREA)
    P, E = f.prcp_mm.to_numpy(float), f.pet_mm.to_numpy(float)
    ok = np.isfinite(q)
    i0 = int(np.argmax(ok))
    i1 = int(np.searchsorted(f.date.values, np.datetime64("2023-05-31")))
    w0 = max(0, i0 - a.warmup)
    print(f"Aji-IV | {AREA:.0f} km2 | {len(f)} days "
          f"{f.date.min().date()}..{f.date.max().date()} "
          f"({(f.date.max()-f.date.min()).days/365.25:.1f} yr) | {dev}", flush=True)
    print(f"  precip {P.mean()*365.25:.0f} mm/yr  pet {E.mean()*365.25:.0f} mm/yr", flush=True)
    print(f"  observed {int(ok.sum())} d  mean {np.nanmean(q):.4f} mm/d  "
          f"runoff coefficient {np.nanmean(q)/P[ok].mean():.3f}", flush=True)

    Pc = torch.tensor(P[w0:i1], dtype=torch.float64, device=dev)
    Ec = torch.tensor(E[w0:i1], dtype=torch.float64, device=dev)
    Qc = torch.tensor(np.nan_to_num(q[w0:i1]), dtype=torch.float64, device=dev)
    base = np.isfinite(q[w0:i1]).copy(); base[: i0 - w0] = False
    wy = (f.date.dt.year + (f.date.dt.month >= 6)).to_numpy()
    years = np.unique(wy[w0:i1][base])
    W = np.zeros((a.members, i1 - w0))
    for m in range(a.members):
        draw = rng.choice(years, size=len(years), replace=True)
        cnt = {y: int((draw == y).sum()) for y in years}
        W[m] = np.array([cnt.get(y, 0) for y in wy[w0:i1]]) * base
    Wt = torch.tensor(W, dtype=torch.float64, device=dev)
    print(f"  bootstrap over {len(years)} water years {years.min()}-{years.max()}, "
          f"{a.members} members", flush=True)

    raw = torch.randn(a.members, 9, dtype=torch.float64, device=dev, requires_grad=True)
    opt = torch.optim.Adam([raw], lr=a.lr)
    Qb = Qc.unsqueeze(0).expand(a.members, -1)
    t0 = time.time()
    for it in range(1, a.iters + 1):
        opt.zero_grad()
        sim = hbv_run(Pc, Ec, bound(raw))
        n = Wt.sum(1).clamp(min=1)
        om = (Qb * Wt).sum(1) / n
        loss = (((sim - Qb) ** 2 * Wt).sum(1)
                / (((Qb - om.unsqueeze(1)) ** 2 * Wt).sum(1) + 1e-6))
        loss.sum().backward()
        torch.nn.utils.clip_grad_norm_([raw], 5.0)
        opt.step()
        if it % 200 == 0 or it == 1:
            print(f"  iter {it:5d}  member NSE {1-float(loss.max().detach()):.4f}.."
                  f"{1-float(loss.min().detach()):.4f}  ({time.time()-t0:.0f}s)", flush=True)

    with torch.no_grad():
        members = bound(raw.detach())
        sim = hbv_run(torch.tensor(P, dtype=torch.float64, device=dev),
                      torch.tensor(E, dtype=torch.float64, device=dev),
                      members).cpu().numpy()
    med = np.median(sim, axis=0)
    pv = {k: v.cpu().numpy() for k, v in members.items()}

    print("\nparameter spread across members:")
    for k in PARAM_NAMES:
        v = pv[k]
        rel = 100 * (v.max() - v.min()) / abs(v.mean()) if abs(v.mean()) > 1e-9 else 0
        print(f"  {k:<9} {v.min():10.4f} {v.max():10.4f} {rel:8.2f}%")

    vn = [nse(sim[k, i1:], q[i1:]) for k in range(a.members)]
    tot = sim.sum(1)
    res = dict(dam="Aji-IV", area_km2=AREA, members=a.members, years=76.6,
               method="bootstrap by water year",
               val_nse_range=[float(np.nanmin(vn)), float(np.nanmax(vn))],
               val_nse_median=float(nse(med[i1:], q[i1:])),
               val_kge_median=float(kge(med[i1:], q[i1:])),
               cal_nse_median=float(nse(med[i0:i1], q[i0:i1])),
               cal_kge_median=float(kge(med[i0:i1], q[i0:i1])),
               bias_pct=float(100*(med[ok].mean()/np.nanmean(q[ok])-1)),
               spread_pct=float(100*tot.std()/tot.mean()))
    print(f"\n  member validation NSE {res['val_nse_range'][0]:.4f}..{res['val_nse_range'][1]:.4f}")
    print(f"  ensemble median: cal NSE {res['cal_nse_median']:.4f} "
          f"val NSE {res['val_nse_median']:.4f}")
    print(f"                   cal KGE {res['cal_kge_median']:.4f} "
          f"val KGE {res['val_kge_median']:.4f}")
    print(f"  bias {res['bias_pct']:+.1f}%   spread on 76-yr total {res['spread_pct']:.1f}%")

    ann = pd.DataFrame({"wy": wy, "s": med}).groupby("wy").s.sum()
    ann = ann[(ann.index >= 1954) & (ann.index <= 2025)]
    print(f"\n  76-yr median {ann.median():.0f} mm/yr "
          f"(observed window {np.nanmean(q[ok])*365.25:.0f})")
    print("  driest:  " + ", ".join(f"{i}={v:.0f}" for i, v in ann.nsmallest(5).items()))
    print("  wettest: " + ", ".join(f"{i}={v:.0f}" for i, v in ann.nlargest(5).items()))

    np.savez_compressed(f"{OUT}/aji4_bootstrap_76yr.npz",
                        sim=sim.astype(np.float32), median=med.astype(np.float32),
                        obs=q, precip=P, pet=E, area_km2=AREA,
                        dates=f.date.dt.strftime("%Y-%m-%d").to_numpy(),
                        i_cal0=i0, i_cal1=i1,
                        **{f"param_{k}": v for k, v in pv.items()})
    json.dump({**res, "params": {k: [float(x) for x in v] for k, v in pv.items()}},
              open(f"{OUT}/aji4_bootstrap_76yr.json", "w"), indent=2)
    print(f"\nsaved -> {OUT}/aji4_bootstrap_76yr.npz")


if __name__ == "__main__":
    main()
