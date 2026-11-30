#!/usr/bin/env python3
"""Simple HBV: calibrate the nine parameters for Aji-IV by multi-start descent.

Classical HBV calibration is a global search over a rugged surface. Because
this HBV is differentiable, many random starts can be optimised simultaneously
as one batch on the GPU, which gives the coverage of a global search with the
convergence of gradient descent.

Calibration uses June 2019 - May 2023 and validation the remainder, split on
the water year (June-May) so a monsoon rise and its recession stay in the same
window. Observed days are masked; the record is 80-98% complete.
"""
import argparse, json, sys, time
import numpy as np
import torch

sys.path.insert(0, "/home/bhanu/hbv/src")
from hbv import bound, hbv_run, nse_loss, PARAM_NAMES

D = "/home/bhanu/hbv/data/aji4_lumped.npz"   # default; --data overrides
OUT = "/home/bhanu/hbv/outputs"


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
    return float(1 - np.sqrt((r - 1) ** 2 + (s.std() / o.std() - 1) ** 2
                             + (s.mean() / o.mean() - 1) ** 2))


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--data", default=D)
    ap.add_argument("--starts", type=int, default=512)
    ap.add_argument("--iters", type=int, default=1500)
    ap.add_argument("--warmup", type=int, default=1095)   # 3 years
    ap.add_argument("--lr", type=float, default=0.05)
    ap.add_argument("--seed", type=int, default=0)
    a = ap.parse_args()

    TAG = next(('_'+t for t in ('aji1','aji2','aji3') if t in a.data), '_era5' if 'era5' in a.data else '')
    dev = "cuda" if torch.cuda.is_available() else "cpu"
    torch.manual_seed(a.seed)
    z = np.load(a.data, allow_pickle=True)
    P, E, Q = z["precip"], z["pet"], z["q_mm"]
    i_cal0, i_cal1, n = int(z["i_cal0"]), int(z["i_cal1"]), len(P)
    dates = np.array([str(x) for x in z["dates"]])

    w0 = max(0, i_cal0 - a.warmup)
    Pc = torch.tensor(P[w0:i_cal1], dtype=torch.float64, device=dev)
    Ec = torch.tensor(E[w0:i_cal1], dtype=torch.float64, device=dev)
    Qc = torch.tensor(np.nan_to_num(Q[w0:i_cal1]), dtype=torch.float64, device=dev)
    Mc = torch.tensor(np.isfinite(Q[w0:i_cal1]), dtype=torch.bool, device=dev)
    Mc[: i_cal0 - w0] = False                 # never score the warm-up
    print(f"device {dev} | warm-up {i_cal0-w0} d | calibration window "
          f"{i_cal1-i_cal0} d, {int(Mc.sum())} observed", flush=True)

    raw = torch.randn(a.starts, 9, dtype=torch.float64,
                      device=dev, requires_grad=True)
    opt = torch.optim.Adam([raw], lr=a.lr)
    t0 = time.time()
    best = np.inf
    for it in range(1, a.iters + 1):
        opt.zero_grad()
        sim = hbv_run(Pc, Ec, bound(raw))
        loss = nse_loss(sim, Qc.unsqueeze(0).expand(a.starts, -1),
                        Mc.unsqueeze(0).expand(a.starts, -1))
        loss.sum().backward()
        torch.nn.utils.clip_grad_norm_([raw], 5.0)
        opt.step()
        b = float(loss.min())
        if b < best:
            best = b
        if it % 250 == 0 or it == 1:
            print(f"  iter {it:5d}  best NSE {1-b:.4f}  "
                  f"median NSE {1-float(loss.median()):.4f}  "
                  f"({time.time()-t0:.0f}s)", flush=True)

    with torch.no_grad():
        sim = hbv_run(Pc, Ec, bound(raw))
        loss = nse_loss(sim, Qc.unsqueeze(0).expand(a.starts, -1),
                        Mc.unsqueeze(0).expand(a.starts, -1))
        k = int(torch.argmin(loss))
        praw = raw[k:k + 1].detach()
        p = {nm: float(v) for nm, v in bound(praw).items()}

    # rerun the whole record with the winning parameters
    Pf = torch.tensor(P, dtype=torch.float64, device=dev)
    Ef = torch.tensor(E, dtype=torch.float64, device=dev)
    with torch.no_grad():
        full, st = hbv_run(Pf, Ef, bound(praw), return_states=True)
    sim_full = full[0].cpu().numpy()

    res = dict(params={nm: p[nm] for nm in PARAM_NAMES},
               nse_cal=nse(sim_full[i_cal0:i_cal1], Q[i_cal0:i_cal1]),
               nse_val=nse(sim_full[i_cal1:], Q[i_cal1:]),
               kge_cal=kge(sim_full[i_cal0:i_cal1], Q[i_cal0:i_cal1]),
               kge_val=kge(sim_full[i_cal1:], Q[i_cal1:]),
               starts=a.starts, iters=a.iters,
               mass_residual=float(st["residual"][0]))

    print("\n" + "=" * 62)
    print("CALIBRATED HBV PARAMETERS — Aji-IV")
    print("=" * 62)
    for nm in PARAM_NAMES:
        print(f"  {nm:8s} {p[nm]:10.4f}")
    print(f"\n  NSE  calibration {res['nse_cal']:.4f}   validation {res['nse_val']:.4f}")
    print(f"  KGE  calibration {res['kge_cal']:.4f}   validation {res['kge_val']:.4f}")
    print(f"  water-balance residual over 45 yr: {res['mass_residual']:.2e} mm")

    obs_m = np.isfinite(Q)
    print(f"\n  observed mean {np.nanmean(Q[obs_m]):.3f} mm/d   "
          f"simulated mean {sim_full[obs_m].mean():.3f} mm/d   "
          f"bias {100*(sim_full[obs_m].mean()/np.nanmean(Q[obs_m])-1):+.1f}%")
    print(f"  full-record simulated runoff {sim_full.mean()*365.25:.0f} mm/yr "
          f"from precip {P.mean()*365.25:.0f} mm/yr "
          f"(coefficient {sim_full.mean()/P.mean():.3f})")

    json.dump(res, open(f"{OUT}/hbv_simple_aji4{TAG}.json", "w"), indent=2)
    np.savez_compressed(f"{OUT}/hbv_simple_aji4{TAG}_sim.npz",
                        sim=sim_full, obs=Q, precip=P, pet=E, dates=dates,
                        i_cal0=i_cal0, i_cal1=i_cal1)
    print(f"\nsaved -> {OUT}/hbv_simple_aji4.json and _sim.npz")


if __name__ == "__main__":
    main()
