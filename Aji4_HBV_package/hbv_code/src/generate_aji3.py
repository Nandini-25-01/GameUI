#!/usr/bin/env python3
"""76-year inflow ensemble for Aji-III, for scenario and RL work.

Aji-III is used because it is the only dam of the four that ranks well on all
three independent tests: runoff coefficient 0.419 (plausible), storage
reconciliation 4.0 (best of the surviving three), and -- decisively -- a KGE
that does NOT degrade out of sample (0.774 calibration, 0.776 validation).
Every other run in this project shows KGE falling out of sample, which marks
their NSE as inflated by a high-variance validation window.

An ensemble rather than a single series: the top N parameter sets from the
multi-start calibration are all run forward, so downstream work trains against
parameter uncertainty instead of one arbitrary calibration. For RL that matters
more than the central estimate, because a policy fitted to a single inflow
realisation learns that realisation's quirks.

What this produces is today's catchment under historical weather -- a
counterfactual for climate variability, not a reconstruction. The dam and the
upstream cascade did not exist for most of this period.
"""
import argparse, json, sys, time
import numpy as np
import pandas as pd
import torch

sys.path.insert(0, "/home/bhanu/hbv/src")
from hbv import bound, hbv_run, nse_loss, PARAM_NAMES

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
    ap.add_argument("--starts", type=int, default=2048)
    ap.add_argument("--iters", type=int, default=1500)
    ap.add_argument("--members", type=int, default=50)
    ap.add_argument("--warmup", type=int, default=1095)
    ap.add_argument("--lr", type=float, default=0.05)
    ap.add_argument("--seed", type=int, default=0)
    a = ap.parse_args()
    dev = "cuda" if torch.cuda.is_available() else "cpu"
    torch.manual_seed(a.seed)

    f = pd.read_csv(f"{D}/aji3_era5_1950_2026.csv", parse_dates=["date"])
    w = pd.read_csv(f"{D}/aji_1234_inflow_wide.csv", parse_dates=["date"])
    w = w[~w.date.duplicated(keep="first")].set_index("date")
    q = (pd.to_numeric(w["Aji-III"], errors="coerce").reindex(f.date).to_numpy(float)
         * CUSEC_M3S * MM_PER_M3S_DAY / AREA)
    P, E = f.prcp_mm.to_numpy(float), f.pet_mm.to_numpy(float)
    ok = np.isfinite(q)
    i0 = int(np.argmax(ok))
    i1 = int(np.searchsorted(f.date.values, np.datetime64("2023-05-31")))
    print(f"Aji-III | {len(f)} days {f.date.min().date()}..{f.date.max().date()} "
          f"({(f.date.max()-f.date.min()).days/365.25:.1f} yr) | device {dev}", flush=True)
    print(f"  observed {int(ok.sum())} d from {f.date[i0].date()}  |  "
          f"calibration {int(np.isfinite(q[i0:i1]).sum())} obs", flush=True)

    w0 = max(0, i0 - a.warmup)
    Pc = torch.tensor(P[w0:i1], dtype=torch.float64, device=dev)
    Ec = torch.tensor(E[w0:i1], dtype=torch.float64, device=dev)
    Qc = torch.tensor(np.nan_to_num(q[w0:i1]), dtype=torch.float64, device=dev)
    Mc = torch.tensor(np.isfinite(q[w0:i1]), dtype=torch.bool, device=dev)
    Mc[: i0 - w0] = False

    raw = torch.randn(a.starts, 9, dtype=torch.float64, device=dev, requires_grad=True)
    opt = torch.optim.Adam([raw], lr=a.lr)
    t0 = time.time()
    for it in range(1, a.iters + 1):
        opt.zero_grad()
        loss = nse_loss(hbv_run(Pc, Ec, bound(raw)),
                        Qc.unsqueeze(0).expand(a.starts, -1),
                        Mc.unsqueeze(0).expand(a.starts, -1))
        loss.sum().backward()
        torch.nn.utils.clip_grad_norm_([raw], 5.0)
        opt.step()
        if it % 250 == 0 or it == 1:
            print(f"  iter {it:5d}  best NSE {1-float(loss.min().detach()):.4f}  "
                  f"({time.time()-t0:.0f}s)", flush=True)

    # keep the N best distinct parameter sets as ensemble members
    with torch.no_grad():
        loss = nse_loss(hbv_run(Pc, Ec, bound(raw)),
                        Qc.unsqueeze(0).expand(a.starts, -1),
                        Mc.unsqueeze(0).expand(a.starts, -1))
        order = torch.argsort(loss)[: a.members]
        praw = raw[order].detach()
        members = bound(praw)
        Pf = torch.tensor(P, dtype=torch.float64, device=dev)
        Ef = torch.tensor(E, dtype=torch.float64, device=dev)
        sim = hbv_run(Pf, Ef, members).cpu().numpy()      # (members, T)

    cal_nse = (1 - loss[order]).cpu().numpy()
    print(f"\nensemble: {a.members} members, calibration NSE "
          f"{cal_nse.min():.4f}..{cal_nse.max():.4f}", flush=True)

    med = np.median(sim, axis=0)
    print(f"  member NSE on validation: "
          f"{np.nanmin([nse(sim[k, i1:], q[i1:]) for k in range(a.members)]):.4f}"
          f"..{np.nanmax([nse(sim[k, i1:], q[i1:]) for k in range(a.members)]):.4f}")
    print(f"  ensemble median  val NSE {nse(med[i1:], q[i1:]):.4f}  "
          f"val KGE {kge(med[i1:], q[i1:]):.4f}  "
          f"bias {100*(med[ok].mean()/np.nanmean(q[ok])-1):+.1f}%")

    # statistics that matter for scenarios and RL, not NSE
    d = f.date
    wy = d.dt.year + (d.dt.month >= 6)
    df = pd.DataFrame({"wy": wy, "sim": med, "P": P})
    ann = df.groupby("wy").agg(sim=("sim", "sum"), P=("P", "sum"))
    ann = ann[(ann.index >= 1951) & (ann.index <= 2025)]
    print(f"\n  76-yr generated inflow: mean {ann.sim.mean():.0f} mm/yr  "
          f"(observed-period mean {np.nanmean(q[ok])*365.25:.0f})")
    print(f"  driest  water years: " + ", ".join(
        f"{i}={v:.0f}" for i, v in ann.sim.nsmallest(5).items()))
    print(f"  wettest water years: " + ", ".join(
        f"{i}={v:.0f}" for i, v in ann.sim.nlargest(5).items()))
    print(f"  ensemble spread on annual total: "
          f"{100*np.std([np.sum(sim[k]) for k in range(a.members)])/np.sum(med):.1f}% "
          f"of the median")

    np.savez_compressed(f"{OUT}/aji3_ensemble_76yr.npz",
                        sim=sim.astype(np.float32), median=med.astype(np.float32),
                        obs=q, precip=P, pet=E,
                        dates=f.date.dt.strftime("%Y-%m-%d").to_numpy(),
                        params={k: v.cpu().numpy() for k, v in members.items()},
                        cal_nse=cal_nse, area_km2=AREA, i_cal0=i0, i_cal1=i1)
    json.dump({"dam": "Aji-III", "area_km2": AREA, "members": a.members,
               "years": float((f.date.max()-f.date.min()).days/365.25),
               "cal_nse_range": [float(cal_nse.min()), float(cal_nse.max())],
               "val_nse_median_member": float(nse(med[i1:], q[i1:])),
               "val_kge_median_member": float(kge(med[i1:], q[i1:])),
               "params": {k: [float(x) for x in v.cpu().numpy()]
                          for k, v in members.items()}},
              open(f"{OUT}/aji3_ensemble_76yr.json", "w"), indent=2)
    print(f"\nsaved -> {OUT}/aji3_ensemble_76yr.npz  ({a.members} x {len(f)} days)")


if __name__ == "__main__":
    main()
