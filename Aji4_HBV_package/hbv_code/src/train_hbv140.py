#!/usr/bin/env python3
"""Regional dHBV across the 140 Gujarat dams, on hydroDL2's HBV 1.1p.

This is the setup dPL was designed for and the single-basin Aji-IV run could
not be: with 140 catchments, a network mapping catchment attributes to HBV
parameters has something real to learn. On one basin that mapping is
degenerate -- one attribute vector, one parameter vector -- which is why the
Aji-IV version had to make soil parameters wobble daily instead.

The split is spatial (98 train / 21 val / 21 test), so validation and test
basins are never seen during training. That makes this a prediction-in-
ungauged-basins test, the same protocol as the dPL-HYMOD work on this data,
so the two are directly comparable.

Static input is AlphaEarth-64. The 190-column block also carries CAMELS-IND
attributes, but those are absent for Gujarat dams and only present as padding.
"""
import argparse, json, sys, time
import numpy as np
import pandas as pd
import torch
import torch.nn as nn
from hydrodl2 import load_model

D = "/home/bhanu/hbv140"
OUT = "/home/bhanu/hbv/outputs"
N_AE = 64


def nse_np(sim, obs):
    m = np.isfinite(obs) & np.isfinite(sim)
    if m.sum() < 30:
        return np.nan
    s, o = sim[m], obs[m]
    d = ((o - o.mean()) ** 2).sum()
    return np.nan if d <= 0 else 1 - ((s - o) ** 2).sum() / d


class ParamNet(nn.Module):
    """LSTM over forcing, conditioned on static attributes, emitting HBV
    parameters. This is the delta-HBV 1.0 arrangement: attributes are repeated
    at every timestep and concatenated to the forcing."""

    def __init__(self, n_dyn, n_static, n_out, hidden=128):
        super().__init__()
        self.lstm = nn.LSTM(n_dyn + n_static, hidden, batch_first=True)
        self.head = nn.Linear(hidden, n_out)
        nn.init.normal_(self.head.weight, std=0.01)
        nn.init.zeros_(self.head.bias)

    def forward(self, xd, xs):
        B, T, _ = xd.shape
        x = torch.cat([xd, xs.unsqueeze(1).expand(B, T, -1)], dim=-1)
        h, _ = self.lstm(x)
        return self.head(h).permute(1, 0, 2)      # (T, B, n_out)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--epochs", type=int, default=300)
    ap.add_argument("--nmul", type=int, default=4)
    ap.add_argument("--warmup", type=int, default=365)
    ap.add_argument("--hidden", type=int, default=128)
    ap.add_argument("--lr", type=float, default=0.005)
    ap.add_argument("--dynamic", default="")      # e.g. "parBETA,parK0"
    ap.add_argument("--seed", type=int, default=0)
    a = ap.parse_args()
    dev = "cpu"                                   # nvrtc rejects this GPU arch
    torch.manual_seed(a.seed)

    x = np.load(f"{D}/data_combined_dpl/x_raw.npy")
    y = np.load(f"{D}/data_combined_dpl/y_mm.npy")[:, :, 0]
    c = np.load(f"{D}/data_combined_dpl/c.npy")
    dams = json.load(open(f"{D}/data_combined_dpl/dams.json"))
    gj = [i for i, d in enumerate(dams) if not d.startswith("CI_")]
    names = [dams[i] for i in gj]
    x, y, c = x[gj], y[gj], c[gj][:, :N_AE]

    sp = {r["dam"]: r["split"] for r in
          pd.read_csv(f"{D}/Gujarat_Dams_Inflow/train_val_test_split.csv")
          .to_dict("records")}
    idx = {s: [k for k, n in enumerate(names) if sp.get(n) == s]
           for s in ("train", "val", "test")}
    print(f"device {dev} | {len(names)} dams | "
          f"train {len(idx['train'])} val {len(idx['val'])} test {len(idx['test'])}"
          f" | {x.shape[1]} days", flush=True)

    # HBV 1.1p wants prcp, tmean, pet. x_raw is precip,tmax,tmin,pet,rh,wind.
    tmean = 0.5 * (x[:, :, 1] + x[:, :, 2])
    phy = np.stack([x[:, :, 0], tmean, x[:, :, 3]], axis=-1)      # (B, T, 3)

    # normalise network inputs on TRAINING dams only
    tr = idx["train"]
    xm, xs_ = x[tr].reshape(-1, x.shape[-1]).mean(0), x[tr].reshape(-1, x.shape[-1]).std(0) + 1e-8
    cm, cs = c[tr].mean(0), c[tr].std(0) + 1e-8
    xd = torch.tensor((x - xm) / xs_, dtype=torch.float32, device=dev)
    xstat = torch.tensor((c - cm) / cs, dtype=torch.float32, device=dev)
    Xphy = torch.tensor(phy, dtype=torch.float32, device=dev).permute(1, 0, 2)
    Y = torch.tensor(np.nan_to_num(y), dtype=torch.float32, device=dev)
    M = torch.tensor(np.isfinite(y), dtype=torch.bool, device=dev)
    M[:, :a.warmup] = False

    model = load_model("HBV_1_1p")(device=dev)
    model.nmul, model.warmup, model.routing = a.nmul, a.warmup, True
    model.initialize = False
    model.dynamic_params = [s for s in a.dynamic.split(",") if s]
    n_out = len(model.parameter_bounds) * a.nmul + len(model.routing_parameter_bounds)
    print(f"  HBV 1.1p: {len(model.parameter_bounds)} params x {a.nmul}"
          f" + {len(model.routing_parameter_bounds)} routing = {n_out} outputs"
          f" | dynamic {model.dynamic_params or 'none'}", flush=True)

    net = ParamNet(x.shape[-1], N_AE, n_out, a.hidden).to(dev)
    opt = torch.optim.Adam(net.parameters(), lr=a.lr)
    # per-basin std for the normalised NSE loss, from training dams
    std = torch.tensor(np.nanstd(y[:, a.warmup:], axis=1).clip(min=1e-3),
                       dtype=torch.float32, device=dev)

    def run(basins):
        prm = net(xd[basins], xstat[basins])
        out = model({"x_phy": Xphy[:, basins, :]}, prm)
        return out["streamflow"].squeeze(-1)               # (T-warmup, B)

    best = dict(val=-np.inf, epoch=-1, state=None)
    t0 = time.time()
    for ep in range(1, a.epochs + 1):
        opt.zero_grad()
        sim = run(tr)
        o = Y[tr][:, a.warmup:].T
        m = M[tr][:, a.warmup:].T
        r = ((sim - o) ** 2 * m).sum(0) / (std[tr] ** 2 + 0.1)
        loss = (r / m.sum(0).clamp(min=1)).mean()
        loss.backward()
        torch.nn.utils.clip_grad_norm_(net.parameters(), 5.0)
        opt.step()
        if ep % 10 == 0 or ep == 1:
            with torch.no_grad():
                s_tr = run(tr).cpu().numpy()
                s_va = run(idx['val']).cpu().numpy()
            med = np.nanmedian([nse_np(s_tr[:, k], y[b, a.warmup:])
                                for k, b in enumerate(tr)])
            vmed = np.nanmedian([nse_np(s_va[:, k], y[b, a.warmup:])
                                 for k, b in enumerate(idx['val'])])
            star = ''
            if np.isfinite(vmed) and vmed > best['val']:
                best.update(val=float(vmed), epoch=ep,
                            state={k: v.detach().clone()
                                   for k, v in net.state_dict().items()})
                star = '  <- best'
            print(f"  epoch {ep:4d}  loss {float(loss):.4f}  "
                  f"train {med:.4f}  val {vmed:.4f}  "
                  f"({time.time()-t0:.0f}s){star}", flush=True)

    if best['state'] is not None:
        net.load_state_dict(best['state'])
        print(f"\nrestored epoch {best['epoch']} "
              f"(val median NSE {best['val']:.4f})", flush=True)

    res = {}
    with torch.no_grad():
        for s in ("train", "val", "test"):
            b = idx[s]
            sim = run(b).cpu().numpy()
            v = np.array([nse_np(sim[:, k], y[bb, a.warmup:])
                          for k, bb in enumerate(b)])
            res[s] = dict(median=float(np.nanmedian(v)), mean=float(np.nanmean(v)),
                          pct_pos=float(100 * np.nanmean(v > 0)), n=len(b))
            res[f"{s}_per_basin"] = {names[bb]: float(v[k])
                                     for k, bb in enumerate(b)}
    print("\n" + "=" * 62)
    print(f"REGIONAL dHBV — 140 Gujarat dams (spatial holdout)")
    print("=" * 62)
    for s in ("train", "val", "test"):
        r = res[s]
        print(f"  {s:6s} n={r['n']:3d}  median NSE {r['median']:7.4f}  "
              f"mean {r['mean']:8.4f}  pct>0 {r['pct_pos']:5.1f}%")
    res["best_epoch"] = best["epoch"]
    tag = ("dyn" if model.dynamic_params else "static") + "_best"
    json.dump(res, open(f"{OUT}/hbv140_{tag}.json", "w"), indent=2)
    print(f"\nsaved -> {OUT}/hbv140_{tag}.json")


if __name__ == "__main__":
    main()
