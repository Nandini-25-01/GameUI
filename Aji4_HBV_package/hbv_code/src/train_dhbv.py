#!/usr/bin/env python3
"""dHBV: an LSTM learns Aji-IV's HBV parameters instead of calibrating them.

On a single basin the usual dPL framing degenerates -- one catchment has one
attribute vector, so a network mapping attributes to parameters can only ever
emit the single vector that direct calibration already finds. What is not
degenerate is letting the parameters vary in time: the network reads the
forcing history and emits parameters per day, so the catchment is allowed to
behave differently when wet than when dry. That is the dHBV1.1p "dynamic
parameterisation" idea, and it is the only version of dHBV that says anything
new about one basin.

Response and routing parameters stay static by default. Our earlier work on
these dams found fixed routing beat re-deriving it daily, which matches the
parsimony result in the differentiable-hydrology literature.
"""
import argparse, json, sys, time
import numpy as np
import torch
import torch.nn as nn

sys.path.insert(0, "/home/bhanu/hbv/src")
from hbv import bound, triangular_uh, PARAM_NAMES

D = "/home/bhanu/hbv/data/aji4_lumped.npz"   # default; --data overrides
OUT = "/home/bhanu/hbv/outputs"
DYNAMIC = ["FC", "LP", "BETA"]          # soil parameters may vary with wetness


def hbv_dynamic(P, E, pdyn, pstat):
    """P, E: (B, T). pdyn: dict of (B, T). pstat: dict of (B,)."""
    B, T = P.shape
    g = lambda nm, t: pdyn[nm][:, t] if nm in pdyn else pstat[nm]
    FCs = pstat["FC"] if "FC" not in pdyn else pdyn["FC"][:, 0]
    SM, SUZ, SLZ = 0.5 * FCs, torch.zeros_like(FCs), torch.zeros_like(FCs)
    out = []
    for t in range(T):
        FC, LP, BETA = g("FC", t), g("LP", t), g("BETA", t)
        PERC, UZL = g("PERC", t), g("UZL", t)
        K0, K1, K2 = g("K0", t), g("K1", t), g("K2", t)
        p, e = P[:, t], E[:, t]
        frac = torch.clamp(SM / FC, 0.0, 1.0)
        rech = p * frac.pow(BETA)
        SM = SM + p - rech
        aet = torch.minimum(e * torch.clamp(SM / (LP * FC), max=1.0), SM)
        SM = SM - aet
        SUZ = SUZ + rech
        perc = PERC * (1.0 - torch.exp(-SUZ / (PERC + 1e-6)))
        SUZ, SLZ = SUZ - perc, SLZ + perc
        q0 = K0 * torch.clamp(SUZ - UZL, min=0.0)
        q1 = K1 * SUZ
        sc = torch.clamp(SUZ / (q0 + q1 + 1e-8), max=1.0)
        q0, q1 = q0 * sc, q1 * sc
        SUZ = SUZ - q0 - q1
        q2 = K2 * SLZ
        SLZ = SLZ - q2
        out.append(q0 + q1 + q2)
    Q = torch.stack(out, 1)
    uh = triangular_uh(pstat["MAXBAS"])
    Qr = torch.zeros_like(Q)
    for k in range(uh.shape[1]):
        Qr[:, k:] = Qr[:, k:] + uh[:, k:k + 1] * Q[:, :T - k]
    return Qr


class DHBV(nn.Module):
    def __init__(self, hidden=64, dynamic=DYNAMIC):
        super().__init__()
        self.dynamic = dynamic
        self.lstm = nn.LSTM(4, hidden, batch_first=True)
        self.head = nn.Linear(hidden, len(dynamic))
        nn.init.normal_(self.head.weight, std=0.01)
        nn.init.zeros_(self.head.bias)
        self.static_raw = nn.Parameter(torch.randn(1, 9) * 0.1)

    def forward(self, x):
        h, _ = self.lstm(x)                       # (1, T, hidden)
        d = self.head(h)                          # (1, T, n_dyn)
        pstat = bound(self.static_raw)
        s = torch.sigmoid(d)
        pdyn = {}
        from hbv import RANGES
        for i, nm in enumerate(self.dynamic):
            lo, hi = RANGES[nm]
            pdyn[nm] = lo + (hi - lo) * s[:, :, i]
        return pdyn, pstat


def nse(sim, obs):
    m = np.isfinite(obs)
    if m.sum() < 30:
        return float("nan")
    s, o = sim[m], obs[m]
    d = ((o - o.mean()) ** 2).sum()
    return float("nan") if d <= 0 else float(1 - ((s - o) ** 2).sum() / d)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--data", default=D)
    ap.add_argument("--epochs", type=int, default=400)
    ap.add_argument("--warmup", type=int, default=1095)
    ap.add_argument("--lr", type=float, default=0.01)
    ap.add_argument("--hidden", type=int, default=64)
    ap.add_argument("--seed", type=int, default=0)
    a = ap.parse_args()
    TAG = '_era5' if 'era5' in a.data else ''
    dev = "cuda" if torch.cuda.is_available() else "cpu"
    torch.manual_seed(a.seed)

    z = np.load(a.data, allow_pickle=True)
    P, E, Q = z["precip"], z["pet"], z["q_mm"]
    i_cal0, i_cal1, n = int(z["i_cal0"]), int(z["i_cal1"]), len(P)
    w0 = max(0, i_cal0 - a.warmup)

    def prep(lo, hi):
        p = torch.tensor(P[lo:hi], dtype=torch.float32, device=dev)[None]
        e = torch.tensor(E[lo:hi], dtype=torch.float32, device=dev)[None]
        # network inputs: forcing plus 30-day antecedent context
        pa = torch.tensor(np.convolve(P[lo:hi], np.ones(30) / 30, "same"),
                          dtype=torch.float32, device=dev)[None]
        ea = torch.tensor(np.convolve(E[lo:hi], np.ones(30) / 30, "same"),
                          dtype=torch.float32, device=dev)[None]
        x = torch.stack([p / 10.0, e / 10.0, pa / 10.0, ea / 10.0], -1)
        return p, e, x

    Pc, Ec, Xc = prep(w0, i_cal1)
    obs = torch.tensor(np.nan_to_num(Q[w0:i_cal1]), dtype=torch.float32, device=dev)[None]
    msk = torch.tensor(np.isfinite(Q[w0:i_cal1]), dtype=torch.bool, device=dev)[None]
    msk[:, : i_cal0 - w0] = False

    model = DHBV(a.hidden).to(dev)
    opt = torch.optim.Adam(model.parameters(), lr=a.lr)
    print(f"device {dev} | dynamic params {DYNAMIC} | "
          f"{sum(p.numel() for p in model.parameters()):,} weights", flush=True)
    t0 = time.time()
    for ep in range(1, a.epochs + 1):
        opt.zero_grad()
        pdyn, pstat = model(Xc)
        sim = hbv_dynamic(Pc, Ec, pdyn, pstat)
        o = torch.where(msk, obs, torch.zeros_like(obs))
        s = torch.where(msk, sim, torch.zeros_like(sim))
        nn_ = msk.sum().clamp(min=1)
        om = (o.sum() / nn_)
        loss = ((s - o) ** 2 * msk).sum() / (((o - om) ** 2 * msk).sum() + 1e-6)
        loss.backward()
        torch.nn.utils.clip_grad_norm_(model.parameters(), 5.0)
        opt.step()
        if ep % 50 == 0 or ep == 1:
            print(f"  epoch {ep:4d}  NSE {1-float(loss):.4f}  "
                  f"({time.time()-t0:.0f}s)", flush=True)

    Pf, Ef, Xf = prep(0, n)
    with torch.no_grad():
        pdyn, pstat = model(Xf)
        sim_full = hbv_dynamic(Pf, Ef, pdyn, pstat)[0].cpu().numpy()
    res = dict(nse_cal=nse(sim_full[i_cal0:i_cal1], Q[i_cal0:i_cal1]),
               nse_val=nse(sim_full[i_cal1:], Q[i_cal1:]),
               static={k: float(v) for k, v in pstat.items()},
               dynamic_ranges={k: [float(v.min()), float(v.mean()), float(v.max())]
                               for k, v in pdyn.items()},
               dynamic_params=DYNAMIC, epochs=a.epochs)
    print("\n" + "=" * 62)
    print("dHBV — Aji-IV")
    print("=" * 62)
    print("  static parameters:")
    for nm in PARAM_NAMES:
        if nm not in DYNAMIC:
            print(f"    {nm:8s} {res['static'][nm]:10.4f}")
    print("  time-varying parameters (min / mean / max over 45 yr):")
    for nm, v in res["dynamic_ranges"].items():
        print(f"    {nm:8s} {v[0]:9.3f} {v[1]:9.3f} {v[2]:9.3f}")
    print(f"\n  NSE calibration {res['nse_cal']:.4f}   validation {res['nse_val']:.4f}")
    ok = np.isfinite(Q)
    print(f"  bias {100*(sim_full[ok].mean()/np.nanmean(Q[ok])-1):+.1f}%   "
          f"runoff coefficient {sim_full.mean()/P.mean():.3f}")
    json.dump(res, open(f"{OUT}/dhbv_aji4{TAG}.json", "w"), indent=2)
    np.savez_compressed(f"{OUT}/dhbv_aji4{TAG}_sim.npz", sim=sim_full, obs=Q,
                        dates=z["dates"], i_cal0=i_cal0, i_cal1=i_cal1)
    print(f"\nsaved -> {OUT}/dhbv_aji4.json")


if __name__ == "__main__":
    main()
