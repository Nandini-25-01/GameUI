#!/usr/bin/env python3
"""Aji-IV on hydroDL2's HBV 1.1p -- the published Penn State physics.

This replaces my own HBV with the implementation behind Song et al. (2025,
WRR), which is peer reviewed and validated at CONUS scale inside the National
Water Model. Two things come out of that:

  1. A defensible parameter set for Aji-IV, produced by code I did not write.
  2. A check on my own implementation. Same basin, same forcing, same target,
     independent physics -- if the two disagree badly, mine was wrong.

Their HBV carries 14 parameters to my 9. The extra five are a snow routine
(TT, CFMAX, CFR, CWH), which is inert in Saurashtra but harmless, plus BETAET
and a capillary-rise term C that my version does not have at all. Routing is a
gamma unit hydrograph with two learned parameters rather than my triangular
MAXBAS.

Two configurations are run:
  static   parameters constant in time  -> comparable to my calibrated HBV
  dynamic  an LSTM emits them per day   -> comparable to my dHBV
"""
import argparse, json, sys, time
import numpy as np
import pandas as pd
import torch
import torch.nn as nn
from hydrodl2 import load_model

DATA = "/home/bhanu/hbv/data"
OUT = "/home/bhanu/hbv/outputs"
CUSEC_M3S, MM_PER_M3S_DAY = 0.0283168, 86.4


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


class ParamNet(nn.Module):
    """Emits raw parameters for HBV. Static mode learns one vector; dynamic
    mode runs an LSTM over the forcing and emits a vector per day."""

    def __init__(self, n_out, mode="static", hidden=64):
        super().__init__()
        self.mode = mode
        if mode == "static":
            self.raw = nn.Parameter(torch.randn(1, 1, n_out) * 0.1)
        else:
            self.lstm = nn.LSTM(4, hidden, batch_first=True)
            self.head = nn.Linear(hidden, n_out)
            nn.init.normal_(self.head.weight, std=0.01)
            nn.init.zeros_(self.head.bias)

    def forward(self, x, T):
        if self.mode == "static":
            return self.raw.expand(T, 1, -1)
        h, _ = self.lstm(x)                       # (1, T, hidden)
        return self.head(h).permute(1, 0, 2)      # (T, 1, n_out)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--mode", choices=["static", "dynamic"], default="static")
    ap.add_argument("--nmul", type=int, default=4)      # parallel HBV components
    ap.add_argument("--epochs", type=int, default=2000)
    ap.add_argument("--warmup", type=int, default=1095)
    ap.add_argument("--lr", type=float, default=0.02)
    ap.add_argument("--seed", type=int, default=0)
    a = ap.parse_args()
    dev = "cuda" if torch.cuda.is_available() else "cpu"
    torch.manual_seed(a.seed)

    f = pd.read_csv(f"{DATA}/aji4_era5_1981_2026.csv", parse_dates=["date"])
    z = np.load(f"{DATA}/aji4_lumped.npz", allow_pickle=True)
    area = float(z["area_km2"])
    inf = pd.read_csv(f"{DATA}/Aji-IV_inflow.csv")
    inf["date"] = pd.to_datetime(inf["date"])
    inf = inf[~inf.date.duplicated(keep="first")].set_index("date")
    q = (pd.to_numeric(inf["inflow_cusec"], errors="coerce").reindex(f.date)
         .to_numpy(float) * CUSEC_M3S * MM_PER_M3S_DAY / area)

    obs_idx = np.where(np.isfinite(q))[0]
    i_cal0 = int(obs_idx[0])
    i_cal1 = int(np.searchsorted(f.date.values, np.datetime64("2023-05-31")))
    w0 = max(0, i_cal0 - a.warmup)
    print(f"device {dev} | mode {a.mode} | nmul {a.nmul} | "
          f"forcing {f.date.min().date()}..{f.date.max().date()} ({len(f)} d)",
          flush=True)

    # HBV 1.1p wants prcp, tmean, pet in that order, shaped (T, ngrid, nvar)
    X = np.stack([f.prcp_mm.to_numpy(), f.tmean_c.to_numpy(),
                  f.pet_mm.to_numpy()], axis=-1)[:, None, :]
    Xt = torch.tensor(X, dtype=torch.float32, device=dev)

    model = load_model("HBV_1_1p")(device=dev)
    model.nmul = a.nmul
    model.warmup = a.warmup
    model.routing = True
    model.initialize = False
    model.dynamic_params = ["parBETA", "parK0"] if a.mode == "dynamic" else []
    n_out = len(model.parameter_bounds) * a.nmul + len(model.routing_parameter_bounds)
    print(f"  HBV 1.1p: {len(model.parameter_bounds)} params x {a.nmul} components"
          f" + {len(model.routing_parameter_bounds)} routing = {n_out} NN outputs",
          flush=True)
    if a.mode == "dynamic":
        print(f"  time-varying: {model.dynamic_params}", flush=True)

    net = ParamNet(n_out, a.mode).to(dev)
    opt = torch.optim.Adam(net.parameters(), lr=a.lr)

    sl = slice(w0, i_cal1)
    Xc = Xt[sl]
    qc = torch.tensor(np.nan_to_num(q[sl]), dtype=torch.float32, device=dev)
    mc = torch.tensor(np.isfinite(q[sl]), dtype=torch.bool, device=dev)
    mc[: i_cal0 - w0] = False
    nn_in = None
    if a.mode == "dynamic":
        p, e = f.prcp_mm.to_numpy(), f.pet_mm.to_numpy()
        pa = np.convolve(p, np.ones(30) / 30, "same")
        ea = np.convolve(e, np.ones(30) / 30, "same")
        nn_all = torch.tensor(np.stack([p / 10, e / 10, pa / 10, ea / 10], -1),
                              dtype=torch.float32, device=dev)[None]
        nn_in = nn_all[:, sl]

    t0 = time.time()
    for ep in range(1, a.epochs + 1):
        opt.zero_grad()
        prm = net(nn_in, Xc.shape[0])
        out = model({"x_phy": Xc}, prm)
        sim = out["streamflow"].squeeze(-1).squeeze(-1)     # (T - warmup,)
        o = qc[a.warmup:]
        m = mc[a.warmup:]
        oo = torch.where(m, o, torch.zeros_like(o))
        ss = torch.where(m, sim, torch.zeros_like(sim))
        om = oo.sum() / m.sum().clamp(min=1)
        loss = ((ss - oo) ** 2 * m).sum() / (((oo - om) ** 2 * m).sum() + 1e-6)
        loss.backward()
        torch.nn.utils.clip_grad_norm_(net.parameters(), 5.0)
        opt.step()
        if ep % 200 == 0 or ep == 1:
            print(f"  epoch {ep:5d}  NSE {1-float(loss):.4f}  "
                  f"({time.time()-t0:.0f}s)", flush=True)

    with torch.no_grad():
        nn_full = nn_all if a.mode == "dynamic" else None
        prm = net(nn_full, Xt.shape[0])
        out = model({"x_phy": Xt}, prm)
        sim_full = out["streamflow"].squeeze(-1).squeeze(-1).cpu().numpy()
    pad = len(q) - len(sim_full)
    sim = np.concatenate([np.full(pad, np.nan), sim_full])

    res = dict(mode=a.mode, nmul=a.nmul,
               nse_cal=nse(sim[i_cal0:i_cal1], q[i_cal0:i_cal1]),
               nse_val=nse(sim[i_cal1:], q[i_cal1:]),
               kge_cal=kge(sim[i_cal0:i_cal1], q[i_cal0:i_cal1]),
               kge_val=kge(sim[i_cal1:], q[i_cal1:]))
    ok = np.isfinite(q) & np.isfinite(sim)
    res["bias_pct"] = float(100 * (sim[ok].mean() / q[ok].mean() - 1))
    res["runoff_coef"] = float(np.nanmean(sim) / f.prcp_mm.mean())

    print("\n" + "=" * 64)
    print(f"hydroDL2 HBV 1.1p — Aji-IV ({a.mode} parameters)")
    print("=" * 64)
    print(f"  NSE  calibration {res['nse_cal']:.4f}   validation {res['nse_val']:.4f}")
    print(f"  KGE  calibration {res['kge_cal']:.4f}   validation {res['kge_val']:.4f}")
    print(f"  bias {res['bias_pct']:+.1f}%   runoff coefficient {res['runoff_coef']:.3f}")
    json.dump(res, open(f"{OUT}/hydrodl2_{a.mode}.json", "w"), indent=2)
    np.savez_compressed(f"{OUT}/hydrodl2_{a.mode}_sim.npz", sim=sim, obs=q,
                        dates=f.date.dt.strftime("%Y-%m-%d").to_numpy())
    print(f"\nsaved -> {OUT}/hydrodl2_{a.mode}.json")


if __name__ == "__main__":
    main()
