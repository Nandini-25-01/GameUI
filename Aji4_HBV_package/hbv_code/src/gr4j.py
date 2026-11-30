#!/usr/bin/env python3
"""Differentiable GR4J for Aji-IV.

GR4J (Perrin, Michel & Andreassian, 2003) has four parameters against HBV's
fourteen, which matters here: 1,185 observed days left our HBV runs with
several parameters pinned to their bounds, a sign the data could not constrain
them.

The parameter worth watching is X2, the groundwater exchange coefficient. It
is signed, so the catchment may GAIN water from outside its own boundary --
something HBV cannot represent, since HBV must close the balance internally.
Aji-IV sits downstream in the Aji cascade and 32.5% of its inflow volume
arrives on days with under 1 mm of rain, so a positive X2 would be the
structurally honest way to represent that, and its fitted value estimates how
much.

Written to match the reference formulation in the airGR package, and
differentiable so the same multi-start GPU calibration used for HBV applies.
"""
import argparse, json, time
import numpy as np
import torch

D = "/home/bhanu/hbv/data/aji4_lumped_era5.npz"
OUT = "/home/bhanu/hbv/outputs"
PARAM_NAMES = ["X1", "X2", "X3", "X4"]
RANGES = {
    "X1": (10.0, 3000.0),    # production store capacity, mm
    "X2": (-8.0, 8.0),       # groundwater exchange, mm/d -- SIGNED
    "X3": (10.0, 1000.0),    # routing store capacity, mm
    "X4": (0.5, 10.0),       # unit hydrograph time base, days
}
UH_LEN = 24


def bound(raw):
    s = torch.sigmoid(raw)
    p = {}
    for i, nm in enumerate(PARAM_NAMES):
        lo, hi = RANGES[nm]
        p[nm] = lo + (hi - lo) * s[:, i]
    return p


def _sh1(t, x4):
    """SH1 ordinate: cumulative S-curve for the first unit hydrograph."""
    r = torch.clamp(t / x4, min=0.0)
    return torch.where(r >= 1.0, torch.ones_like(r), r.pow(2.5))


def _sh2(t, x4):
    """SH2: the second unit hydrograph runs over 2*X4."""
    r = torch.clamp(t / x4, min=0.0)
    a = 0.5 * torch.clamp(r, max=1.0).pow(2.5)
    mid = 1.0 - 0.5 * torch.clamp(2.0 - r, min=0.0).pow(2.5)
    return torch.where(r <= 1.0, a, torch.where(r < 2.0, mid, torch.ones_like(r)))


def unit_hydrographs(x4, n=UH_LEN):
    """Ordinates as differences of the S-curves, as in the reference code."""
    t = torch.arange(n + 1, dtype=x4.dtype, device=x4.device).unsqueeze(0)
    x4b = x4.unsqueeze(1)
    uh1 = _sh1(t[:, 1:], x4b) - _sh1(t[:, :-1], x4b)
    t2 = torch.arange(2 * n + 1, dtype=x4.dtype, device=x4.device).unsqueeze(0)
    uh2 = _sh2(t2[:, 1:], x4b) - _sh2(t2[:, :-1], x4b)
    return uh1, uh2


def gr4j_run(P, E, params, return_diag=False):
    """P, E: (T,) or (B, T) mm/day. Returns routed discharge (B, T) mm/day."""
    Pt = P if P.dim() == 2 else P.unsqueeze(0)
    Et = E if E.dim() == 2 else E.unsqueeze(0)
    X1, X2, X3, X4 = (params[k] for k in PARAM_NAMES)
    B = X1.shape[0]
    if Pt.shape[0] == 1 and B > 1:
        Pt, Et = Pt.expand(B, -1), Et.expand(B, -1)
    T = Pt.shape[1]

    uh1, uh2 = unit_hydrographs(X4)
    S = 0.6 * X1                      # production store, standard init
    R = 0.7 * X3                      # routing store
    q9 = torch.zeros(B, uh1.shape[1], dtype=Pt.dtype, device=Pt.device)
    q1 = torch.zeros(B, uh2.shape[1], dtype=Pt.dtype, device=Pt.device)

    out, exch = [], []
    for t in range(T):
        p, e = Pt[:, t], Et[:, t]
        pn = torch.clamp(p - e, min=0.0)
        en = torch.clamp(e - p, min=0.0)

        # net rainfall filling the production store
        sr = torch.clamp(S / X1, 0.0, 1.0)
        tw = torch.tanh(torch.clamp(pn / X1, max=13.0))
        ps = X1 * (1 - sr.pow(2)) * tw / (1 + sr * tw)
        # evaporation drawn from the production store
        twe = torch.tanh(torch.clamp(en / X1, max=13.0))
        es = S * (2 - sr) * twe / (1 + (1 - sr) * twe)
        S = torch.clamp(S + ps - es, min=1e-8)

        # percolation
        perc = S * (1.0 - (1.0 + (S / (2.25 * X1)).pow(4)).pow(-0.25))
        S = S - perc
        pr = perc + (pn - ps)

        # split 90/10 between the two unit hydrographs
        q9 = torch.roll(q9, -1, dims=1); q9[:, -1] = 0.0
        q1 = torch.roll(q1, -1, dims=1); q1[:, -1] = 0.0
        q9 = q9 + 0.9 * pr.unsqueeze(1) * uh1
        q1 = q1 + 0.1 * pr.unsqueeze(1) * uh2

        # groundwater exchange -- signed, so the catchment may gain water
        F = X2 * (R / X3).pow(3.5)
        R = torch.clamp(R + q9[:, 0] + F, min=1e-8)
        qr = R * (1.0 - (1.0 + (R / X3).pow(4)).pow(-0.25))
        R = R - qr
        qd = torch.clamp(q1[:, 0] + F, min=0.0)

        out.append(qr + qd)
        exch.append(F)

    Q = torch.stack(out, 1)
    if return_diag:
        return Q, dict(exchange=torch.stack(exch, 1), S=S, R=R)
    return Q


def nse_loss(sim, obs, mask):
    o = torch.where(mask, obs, torch.zeros_like(obs))
    s = torch.where(mask, sim, torch.zeros_like(sim))
    n = mask.sum(dim=1).clamp(min=1)
    om = (o.sum(dim=1) / n).unsqueeze(1)
    num = ((s - o) ** 2 * mask).sum(dim=1)
    den = ((o - om) ** 2 * mask).sum(dim=1).clamp(min=1e-6)
    return num / den


def _self_test():
    torch.manual_seed(0)
    B, T = 5, 900
    day = torch.arange(T).double()
    wet = (torch.sin(2 * 3.14159 * (day - 150) / 365.25) > 0.4).double()
    occ = (torch.rand(B, T).double() < 0.35 * wet + 0.02).double()
    P = occ * torch.distributions.Exponential(torch.tensor(0.06).double()).sample((B, T))
    E = (6.0 + 3.0 * torch.sin(2 * 3.14159 * day / 365.25)).unsqueeze(0).expand(B, T).double().clone()
    raw = torch.randn(B, 4, dtype=torch.float64, requires_grad=True)
    p = bound(raw)
    uh1, uh2 = unit_hydrographs(p["X4"])
    assert torch.allclose(uh1.sum(1), torch.ones(B, dtype=torch.float64), atol=1e-6), \
        f"UH1 does not sum to 1: {uh1.sum(1)}"
    assert torch.allclose(uh2.sum(1), torch.ones(B, dtype=torch.float64), atol=1e-6), \
        f"UH2 does not sum to 1: {uh2.sum(1)}"
    Q, dg = gr4j_run(P, E, p, return_diag=True)
    assert torch.isfinite(Q).all() and (Q >= 0).all(), "invalid discharge"
    print("X2 range     :", [f"{v:.2f}" for v in p["X2"].tolist()])
    print("mean exchange:", [f"{v:.3f}" for v in dg["exchange"].mean(1).tolist()], "mm/d")
    nse_loss(Q, torch.rand_like(Q), torch.ones_like(Q, dtype=torch.bool)).sum().backward()
    g = raw.grad.abs().sum(0)
    print("grad per param:", dict(zip(PARAM_NAMES, [f"{v:.2e}" for v in g.tolist()])))
    assert (g > 0).all(), f"no gradient to {[PARAM_NAMES[i] for i in torch.where(g==0)[0]]}"
    print("GR4J self-test passed")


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
    ap.add_argument("--starts", type=int, default=1024)
    ap.add_argument("--iters", type=int, default=3000)
    ap.add_argument("--warmup", type=int, default=1095)
    ap.add_argument("--lr", type=float, default=0.05)
    ap.add_argument("--data", default=D)
    ap.add_argument("--seed", type=int, default=0)
    a = ap.parse_args()
    dev = "cuda" if torch.cuda.is_available() else "cpu"
    torch.manual_seed(a.seed)

    z = np.load(a.data, allow_pickle=True)
    P, E, Q = z["precip"], z["pet"], z["q_mm"]
    i0, i1, n = int(z["i_cal0"]), int(z["i_cal1"]), len(P)
    w0 = max(0, i0 - a.warmup)
    Pc = torch.tensor(P[w0:i1], dtype=torch.float64, device=dev)
    Ec = torch.tensor(E[w0:i1], dtype=torch.float64, device=dev)
    Qc = torch.tensor(np.nan_to_num(Q[w0:i1]), dtype=torch.float64, device=dev)
    Mc = torch.tensor(np.isfinite(Q[w0:i1]), dtype=torch.bool, device=dev)
    Mc[: i0 - w0] = False
    print(f"device {dev} | GR4J 4 params | {a.starts} starts | "
          f"calibration {int(Mc.sum())} observed days", flush=True)

    raw = torch.randn(a.starts, 4, dtype=torch.float64, device=dev, requires_grad=True)
    opt = torch.optim.Adam([raw], lr=a.lr)
    t0 = time.time()
    for it in range(1, a.iters + 1):
        opt.zero_grad()
        sim = gr4j_run(Pc, Ec, bound(raw))
        loss = nse_loss(sim, Qc.unsqueeze(0).expand(a.starts, -1),
                        Mc.unsqueeze(0).expand(a.starts, -1))
        loss.sum().backward()
        torch.nn.utils.clip_grad_norm_([raw], 5.0)
        opt.step()
        if it % 250 == 0 or it == 1:
            print(f"  iter {it:5d}  best NSE {1-float(loss.min().detach()):.4f}  "
                  f"({time.time()-t0:.0f}s)", flush=True)

    with torch.no_grad():
        loss = nse_loss(gr4j_run(Pc, Ec, bound(raw)),
                        Qc.unsqueeze(0).expand(a.starts, -1),
                        Mc.unsqueeze(0).expand(a.starts, -1))
        k = int(torch.argmin(loss))
        praw = raw[k:k+1].detach()
        p = {nm: float(v) for nm, v in bound(praw).items()}
        full, dg = gr4j_run(torch.tensor(P, dtype=torch.float64, device=dev),
                            torch.tensor(E, dtype=torch.float64, device=dev),
                            bound(praw), return_diag=True)
    sim = full[0].cpu().numpy()
    exch = dg["exchange"][0].cpu().numpy()

    res = dict(params=p,
               nse_cal=nse(sim[i0:i1], Q[i0:i1]), nse_val=nse(sim[i1:], Q[i1:]),
               kge_cal=kge(sim[i0:i1], Q[i0:i1]), kge_val=kge(sim[i1:], Q[i1:]),
               mean_exchange_mm_d=float(exch.mean()),
               exchange_pct_of_flow=float(100 * exch.mean() / sim.mean()))
    ok = np.isfinite(Q)
    res["bias_pct"] = float(100 * (sim[ok].mean() / np.nanmean(Q[ok]) - 1))
    res["runoff_coef"] = float(sim.mean() / P.mean())

    print("\n" + "=" * 62)
    print("CALIBRATED GR4J — Aji-IV")
    print("=" * 62)
    for nm in PARAM_NAMES:
        print(f"  {nm:4s} {p[nm]:10.3f}")
    print(f"\n  NSE  calibration {res['nse_cal']:.4f}   validation {res['nse_val']:.4f}")
    print(f"  KGE  calibration {res['kge_cal']:.4f}   validation {res['kge_val']:.4f}")
    print(f"  bias {res['bias_pct']:+.1f}%   runoff coefficient {res['runoff_coef']:.3f}")
    print(f"\n  X2 groundwater exchange: {p['X2']:+.3f} mm/d")
    print(f"  realised mean exchange : {res['mean_exchange_mm_d']:+.4f} mm/d "
          f"= {res['exchange_pct_of_flow']:+.1f}% of simulated flow")
    print("  (positive means the catchment IMPORTS water it did not receive as rain)")
    TAG = [t for t in ("aji1","aji2","aji3","aji4") if t in a.data]
    TAG = TAG[0] if TAG else "aji4"
    json.dump(res, open(f"{OUT}/gr4j_{TAG}.json", "w"), indent=2)
    np.savez_compressed(f"{OUT}/gr4j_{TAG}_sim.npz", sim=sim, obs=Q,
                        exchange=exch, dates=z["dates"])
    print(f"\nsaved -> {OUT}/gr4j_aji4.json")


if __name__ == "__main__":
    if "--test" in __import__("sys").argv:
        _self_test()
    else:
        main()
