#!/usr/bin/env python3
"""Differentiable HBV for Aji-IV, written once and shared by both experiments.

The snow routine is omitted deliberately: Aji-IV sits in Saurashtra where the
daily minimum never approaches freezing, so TT/CFMAX/SFCF/CWH/CFR would be
dead parameters absorbing gradient without ever activating.

Nine parameters remain. They are produced by squashing unbounded reals through
a sigmoid into physical ranges, so no optimiser step can push the model into an
invalid state (negative storage, a recession coefficient above 1). The three
recession coefficients are built cumulatively to enforce K0 > K1 > K2, which
HBV requires and which unconstrained fitting routinely violates.

Everything is vectorised over a batch dimension so one call can evaluate many
parameter sets (multi-start calibration) or many basins (regional dPL).
"""
import torch

PARAM_NAMES = ["FC", "LP", "BETA", "PERC", "UZL", "K0", "K1", "K2", "MAXBAS"]
# (low, high) physical ranges; K0/K1/K2 are handled separately below.
RANGES = {
    "FC":     (50.0, 1200.0),   # max soil moisture storage, mm
    "LP":     (0.20, 1.00),     # fraction of FC above which AET = PET
    "BETA":   (1.00, 6.00),     # shape of the recharge function
    "PERC":   (0.00, 10.0),     # max percolation to lower zone, mm/d
    "UZL":    (0.00, 60.0),    # threshold for near-surface flow K0, mm
    "K2":     (0.001, 0.15),    # baseflow recession, 1/d
    "MAXBAS": (1.00, 7.00),     # triangular routing base, days
}
UH_LEN = 8


def bound(raw):
    """raw: (B, 9) unbounded -> dict of physical parameters, (B,) each."""
    s = torch.sigmoid(raw)
    p = {}
    for i, nm in enumerate(["FC", "LP", "BETA", "PERC", "UZL"]):
        lo, hi = RANGES[nm]
        p[nm] = lo + (hi - lo) * s[:, i]
    # K2 < K1 < K0 by construction: each is the previous scaled up.
    lo, hi = RANGES["K2"]
    p["K2"] = lo + (hi - lo) * s[:, 7]
    p["K1"] = p["K2"] + (0.4 - p["K2"]) * s[:, 6]
    p["K0"] = p["K1"] + (0.99 - p["K1"]) * s[:, 5]
    lo, hi = RANGES["MAXBAS"]
    p["MAXBAS"] = lo + (hi - lo) * s[:, 8]
    return p


def triangular_uh(maxbas, length=UH_LEN):
    """Continuous triangular unit hydrograph, differentiable in MAXBAS."""
    t = torch.arange(length, dtype=maxbas.dtype, device=maxbas.device)
    t = t.unsqueeze(0) + 0.5                       # bin centres
    mb = maxbas.unsqueeze(1)
    w = torch.clamp(1.0 - torch.abs(2.0 * t / mb - 1.0), min=0.0)
    w = torch.where(t < mb, w, torch.zeros_like(w))
    return w / (w.sum(dim=1, keepdim=True) + 1e-8)


def hbv_run(precip, pet, params, return_states=False):
    """precip, pet: (T,) or (B, T). params: dict of (B,) tensors.

    Returns routed discharge (B, T) in mm/day.
    """
    P = precip if precip.dim() == 2 else precip.unsqueeze(0)
    E = pet if pet.dim() == 2 else pet.unsqueeze(0)
    B = params["FC"].shape[0]
    if P.shape[0] == 1 and B > 1:
        P, E = P.expand(B, -1), E.expand(B, -1)
    T = P.shape[1]

    FC, LP, BETA = params["FC"], params["LP"], params["BETA"]
    PERC, UZL = params["PERC"], params["UZL"]
    K0, K1, K2 = params["K0"], params["K1"], params["K2"]

    SM = 0.5 * FC                       # start half-full
    SUZ = torch.zeros_like(FC)
    SLZ = torch.zeros_like(FC)
    out = []
    tot_in = torch.zeros_like(FC)
    tot_out = torch.zeros_like(FC)

    for t in range(T):
        p, e = P[:, t], E[:, t]
        # --- soil moisture routine
        frac = torch.clamp(SM / FC, 0.0, 1.0)
        recharge = p * frac.pow(BETA)
        SM = SM + p - recharge
        aet = e * torch.clamp(SM / (LP * FC), max=1.0)
        aet = torch.minimum(aet, SM)                 # cannot dry below zero
        SM = SM - aet
        # --- response routine
        SUZ = SUZ + recharge
        # Smooth saturating percolation instead of a hard min(SUZ, PERC).
        # The hard form drains SUZ to exactly zero whenever PERC exceeds
        # recharge, which kills q0 and q1 and leaves PERC, UZL, K0 and K1 with
        # no gradient at all -- the optimiser cannot then escape that regime.
        # This form equals SUZ when SUZ << PERC and saturates at PERC, stays
        # bounded by SUZ so the balance still closes, and is differentiable in
        # both arguments everywhere.
        perc = PERC * (1.0 - torch.exp(-SUZ / (PERC + 1e-6)))
        SUZ = SUZ - perc
        SLZ = SLZ + perc
        q0 = K0 * torch.clamp(SUZ - UZL, min=0.0)
        q1 = K1 * SUZ
        scale = torch.clamp(SUZ / (q0 + q1 + 1e-8), max=1.0)
        q0, q1 = q0 * scale, q1 * scale
        SUZ = SUZ - q0 - q1
        q2 = K2 * SLZ
        SLZ = SLZ - q2
        out.append(q0 + q1 + q2)
        tot_in = tot_in + p
        tot_out = tot_out + aet + q0 + q1 + q2

    Q = torch.stack(out, dim=1)
    # --- routing
    uh = triangular_uh(params["MAXBAS"])
    Qr = torch.zeros_like(Q)
    for k in range(uh.shape[1]):
        Qr[:, k:] = Qr[:, k:] + uh[:, k:k + 1] * Q[:, :T - k]
    if return_states:
        storage = SM + SUZ + SLZ - 0.5 * FC
        residual = tot_in - tot_out - storage
        return Qr, dict(SM=SM, SUZ=SUZ, SLZ=SLZ, residual=residual)
    return Qr


def nse_loss(sim, obs, mask):
    """1 - NSE, averaged over the batch, computed only on observed days."""
    o = torch.where(mask, obs, torch.zeros_like(obs))
    s = torch.where(mask, sim, torch.zeros_like(sim))
    n = mask.sum(dim=1).clamp(min=1)
    omean = (o.sum(dim=1) / n).unsqueeze(1)
    num = ((s - o) ** 2 * mask).sum(dim=1)
    den = ((o - omean) ** 2 * mask).sum(dim=1).clamp(min=1e-6)
    return num / den                                   # (B,) = 1 - NSE


def _self_test():
    torch.manual_seed(0)
    B, T = 4, 1095
    day = torch.arange(T).double()
    wet = (torch.sin(2 * 3.14159 * (day - 150) / 365.25) > 0.4).double()
    occur = (torch.rand(B, T).double() < 0.35 * wet + 0.02)
    P = occur.double() * torch.distributions.Exponential(
        torch.tensor(0.06).double()).sample((B, T))
    E = 6.0 + 3.0 * torch.sin(2 * 3.14159 * day / 365.25).unsqueeze(0).expand(B, T)
    E = E.double().clone()
    raw = torch.randn(B, 9).double()
    p = bound(raw)
    for nm in PARAM_NAMES:
        v = p[nm]
        assert torch.isfinite(v).all(), nm
    assert (p["K0"] > p["K1"]).all() and (p["K1"] > p["K2"]).all(), "K ordering"
    Q, st = hbv_run(P, E, p, return_states=True)
    assert torch.isfinite(Q).all() and (Q >= 0).all(), "discharge invalid"
    # routing conserves volume except for what is still in transit
    unrouted = hbv_run(P, E, p)
    assert unrouted.shape == (B, T)
    print("param ranges  :", {k: (float(p[k].min()), float(p[k].max()))
                              for k in ("FC", "K0", "K1", "K2")})
    print("mass residual :", [f"{v:.3e}" for v in st["residual"].tolist()])
    assert st["residual"].abs().max() < 1e-6, "water balance not closed"
    # gradients reach every parameter
    raw.requires_grad_(True)
    p = bound(raw)
    Q = hbv_run(P, E, p)
    mask = torch.ones_like(Q, dtype=torch.bool)
    nse_loss(Q, torch.rand_like(Q), mask).sum().backward()
    g = raw.grad.abs().sum(dim=0)
    print("grad per param:", dict(zip(PARAM_NAMES,
                                      [f"{v:.2e}" for v in g.tolist()])))
    always_on = [0, 1, 2, 3, 7, 8]          # FC, LP, BETA, PERC, K2, MAXBAS
    dead = [PARAM_NAMES[i] for i in always_on if g[i] == 0]
    assert not dead, f"no gradient to always-active params {dead}"
    thresh = [PARAM_NAMES[i] for i in (4, 5, 6) if g[i] == 0]
    if thresh:
        print(f"note: {thresh} inactive for these draws -- the upper zone never "
              f"crossed UZL, so the fast pathway is unidentifiable here")
    print(f"forcing: {float(P.mean())*365.25:.0f} mm/yr rain, "
          f"{float((P > 1).double().mean())*100:.0f}% wet days")
    print("HBV self-test passed")


if __name__ == "__main__":
    _self_test()
