#!/usr/bin/env python3
"""Ranjit Sagar: calibrate snow-enabled HBV and generate a long inflow ensemble.

RSD differs from every Gujarat dam in this project in one decisive way: its
catchment sits at 32.6N in the Himalaya, 6,090 km2, and its hydrograph is
driven by snow accumulation and melt as much as by monsoon rain. My own HBV
drops the snow routine entirely -- correct for Saurashtra, wrong here -- so
this uses hydroDL2's HBV 1.1p, whose TT, CFMAX, CFR and CWH parameters model
snowpack, melt, refreezing and liquid water holding.

Members are calibrated on bootstrap resamples of whole water years, so the
ensemble spread reflects genuine parametric uncertainty rather than incomplete
optimisation -- the failure mode that collapsed the first Aji-III attempt.
"""
import argparse, json, sys, time
import numpy as np
import pandas as pd
import torch
import torch.nn as nn
from hydrodl2 import load_model

D = "/home/bhanu/hbv/data"
OUT = "/home/bhanu/hbv/outputs"
AREA = 6090.0          # km2, delineated catchment
M3S_TO_MMDAY = 86.4    # m3/s -> mm/day for a 1 km2 catchment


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
    ap.add_argument("--members", type=int, default=40)
    ap.add_argument("--iters", type=int, default=1500)
    ap.add_argument("--nmul", type=int, default=4)
    ap.add_argument("--warmup", type=int, default=1095)
    ap.add_argument("--lr", type=float, default=0.02)
    ap.add_argument("--seed", type=int, default=0)
    a = ap.parse_args()
    dev = "cpu"                      # nvrtc rejects this GPU for hydroDL2
    torch.manual_seed(a.seed)
    rng = np.random.default_rng(a.seed)

    f = pd.read_csv(f"{D}/rsd_era5_1950_2026.csv", parse_dates=["date"])
    o = pd.read_csv(f"{D}/rsd_inflow_comparison.csv", parse_dates=["date"])
    o = o[~o.date.duplicated(keep="first")].set_index("date")
    q = (pd.to_numeric(o["obs_cumecs"], errors="coerce").reindex(f.date)
         .to_numpy(float) * M3S_TO_MMDAY / AREA)
    P = f.prcp_mm.to_numpy(float)
    T = f.tmean_c.to_numpy(float)
    E = f.pet_mm.to_numpy(float)
    ok = np.isfinite(q)
    i0 = int(np.argmax(ok))
    # observed record is 2011-2020; hold back the last three years
    i1 = int(np.searchsorted(f.date.values, np.datetime64("2018-01-01")))
    w0 = max(0, i0 - a.warmup)
    print(f"Ranjit Sagar | {AREA:.0f} km2 | {len(f)} days "
          f"{f.date.min().date()}..{f.date.max().date()} "
          f"({(f.date.max()-f.date.min()).days/365.25:.1f} yr)", flush=True)
    print(f"  precip {P.mean()*365.25:.0f} mm/yr  pet {E.mean()*365.25:.0f} mm/yr  "
          f"tmean {T.mean():.1f}C  days below 0C: {(T<0).sum()} "
          f"({100*(T<0).mean():.1f}%)", flush=True)
    print(f"  observed {int(ok.sum())} d  mean {np.nanmean(q):.3f} mm/d  "
          f"runoff coefficient {np.nanmean(q)/P[ok].mean():.3f}", flush=True)
    print(f"  calibration {int(np.isfinite(q[i0:i1]).sum())} obs | "
          f"validation {int(np.isfinite(q[i1:]).sum())} obs", flush=True)

    X = np.stack([P, T, E], axis=-1)[:, None, :]          # (T, 1, 3) prcp,tmean,pet
    Xt = torch.tensor(X[w0:i1], dtype=torch.float32, device=dev)
    Xf = torch.tensor(X, dtype=torch.float32, device=dev)

    model = load_model("HBV_1_1p")(device=dev)
    model.nmul, model.warmup, model.routing = a.nmul, a.warmup, True
    model.initialize, model.dynamic_params = False, []
    n_out = len(model.parameter_bounds) * a.nmul + len(model.routing_parameter_bounds)
    print(f"  HBV 1.1p with snow routine: {len(model.parameter_bounds)} params "
          f"x {a.nmul} components + {len(model.routing_parameter_bounds)} routing "
          f"= {n_out} outputs", flush=True)

    # bootstrap weights by water year (June-May)
    wy = (f.date.dt.year + (f.date.dt.month >= 6)).to_numpy()
    cal = np.zeros(len(f), bool); cal[i0:i1] = True; cal &= ok
    years = np.unique(wy[cal])
    base = np.isfinite(q[w0:i1]).copy(); base[: i0 - w0] = False
    wyw = wy[w0:i1]
    W = np.zeros((a.members, i1 - w0))
    for m in range(a.members):
        draw = rng.choice(years, size=len(years), replace=True)
        cnt = {y: int((draw == y).sum()) for y in years}
        W[m] = np.array([cnt.get(y, 0) for y in wyw]) * base
    Wt = torch.tensor(W, dtype=torch.float32, device=dev)
    print(f"  bootstrap over {len(years)} water years "
          f"({years.min()}-{years.max()}), {a.members} members", flush=True)

    raw = nn.Parameter(torch.randn(1, a.members, n_out, device=dev) * 0.1)
    opt = torch.optim.Adam([raw], lr=a.lr)
    Q = torch.tensor(np.nan_to_num(q[w0:i1]), dtype=torch.float32, device=dev)
    Tn = Xt.shape[0]
    t0 = time.time()
    for it in range(1, a.iters + 1):
        opt.zero_grad()
        prm = raw.expand(Tn, a.members, n_out)
        out = model({"x_phy": Xt.expand(Tn, a.members, 3)}, prm)
        sim = out["streamflow"].squeeze(-1)                # (T-warmup, members)
        ob = Q[a.warmup:].unsqueeze(1)
        wt = Wt[:, a.warmup:].T
        n = wt.sum(0).clamp(min=1)
        om = (ob * wt).sum(0) / n
        loss = (((sim - ob) ** 2 * wt).sum(0)
                / (((ob - om) ** 2 * wt).sum(0) + 1e-6))
        loss.sum().backward()
        torch.nn.utils.clip_grad_norm_([raw], 5.0)
        opt.step()
        if it % 100 == 0 or it == 1:
            print(f"  iter {it:5d}  member NSE "
                  f"{1-float(loss.max().detach()):.4f}..{1-float(loss.min().detach()):.4f}"
                  f"  ({time.time()-t0:.0f}s)", flush=True)

    with torch.no_grad():
        Tf = Xf.shape[0]
        out = model({"x_phy": Xf.expand(Tf, a.members, 3)},
                    raw.expand(Tf, a.members, n_out))
        full = out["streamflow"].squeeze(-1).cpu().numpy().T   # (members, T')
    pad = len(f) - full.shape[1]
    sim = np.concatenate([np.full((a.members, pad), np.nan), full], axis=1)
    med = np.nanmedian(sim, axis=0)

    vn = [nse(sim[k, i1:], q[i1:]) for k in range(a.members)]
    res = dict(dam="Ranjit Sagar", area_km2=AREA, members=a.members,
               years=float((f.date.max()-f.date.min()).days/365.25),
               val_nse_range=[float(np.nanmin(vn)), float(np.nanmax(vn))],
               val_nse_median=float(nse(med[i1:], q[i1:])),
               val_kge_median=float(kge(med[i1:], q[i1:])),
               cal_nse_median=float(nse(med[i0:i1], q[i0:i1])),
               cal_kge_median=float(kge(med[i0:i1], q[i0:i1])),
               bias_pct=float(100*(np.nanmean(med[ok])/np.nanmean(q[ok])-1)))
    print("\n" + "=" * 64)
    print("RANJIT SAGAR — snow-enabled HBV ensemble")
    print("=" * 64)
    print(f"  member validation NSE {res['val_nse_range'][0]:.4f}..{res['val_nse_range'][1]:.4f}")
    print(f"  ensemble median: cal NSE {res['cal_nse_median']:.4f} "
          f"val NSE {res['val_nse_median']:.4f}")
    print(f"                   cal KGE {res['cal_kge_median']:.4f} "
          f"val KGE {res['val_kge_median']:.4f}")
    print(f"  bias {res['bias_pct']:+.1f}%")

    wyf = f.date.dt.year + (f.date.dt.month >= 6)
    ann = pd.DataFrame({"wy": wyf, "s": med}).groupby("wy").s.sum()
    ann = ann[(ann.index >= 1951) & (ann.index <= 2025)]
    tot = np.nansum(sim, axis=1)
    print(f"\n  long-run median inflow {ann.median():.0f} mm/yr "
          f"(observed window {np.nanmean(q[ok])*365.25:.0f})")
    print(f"  ensemble spread on total: {100*np.nanstd(tot)/np.nanmean(tot):.1f}%")
    print("  driest  water years: " + ", ".join(f"{i}={v:.0f}" for i, v in ann.nsmallest(5).items()))
    print("  wettest water years: " + ", ".join(f"{i}={v:.0f}" for i, v in ann.nlargest(5).items()))

    np.savez_compressed(f"{OUT}/rsd_ensemble.npz",
                        sim=sim.astype(np.float32), median=med.astype(np.float32),
                        obs=q, precip=P, tmean=T, pet=E,
                        dates=f.date.dt.strftime("%Y-%m-%d").to_numpy(),
                        area_km2=AREA, i_cal0=i0, i_cal1=i1)
    json.dump(res, open(f"{OUT}/rsd_ensemble.json", "w"), indent=2)
    print(f"\nsaved -> {OUT}/rsd_ensemble.npz")


if __name__ == "__main__":
    main()
