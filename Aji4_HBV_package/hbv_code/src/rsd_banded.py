#!/usr/bin/env python3
"""Ranjit Sagar with elevation-banded snow, on GPU.

The lumped run reached only NSE 0.139 on validation. The reason is visible in
the DEM: the catchment spans 464 to 6,128 m, a 5,664 m range, which at a
standard lapse rate is a ~37 C spread. ERA5-Land gives one catchment-mean
temperature, notionally at the 2,755 m mean elevation, so a lumped model has
the whole basin freezing or thawing on the same day. In reality the snowline
migrates through that range and melt is generated only above it.

This splits the catchment into 10 equal-area elevation bands, offsets each
band's temperature from the catchment mean by a calibrated lapse rate, scales
precipitation with a calibrated orographic gradient, and runs HBV on all bands
at once (hydroDL2 takes an ngrid dimension, so bands cost nothing extra).
Band runoff is then area-weighted to the outlet.

Lapse rate and precipitation gradient are learned rather than fixed, since
both are genuinely uncertain here and both sit in the gradient path.

Requires venv13 (torch 2.14+cu130) -- the GB10 is sm_121 and the CUDA 12.8
build's nvrtc rejects that architecture when PyTorch's jiterator compiles.
"""
import argparse, json, time
import numpy as np
import pandas as pd
import torch
import torch.nn as nn
from hydrodl2 import load_model

D = "/home/bhanu/hbv/data"
OUT = "/home/bhanu/hbv/outputs"
AREA = 6090.0
M3S_TO_MMDAY = 86.4
MEAN_ELEV = 2755.0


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
    ap.add_argument("--iters", type=int, default=2500)
    ap.add_argument("--nmul", type=int, default=2)
    ap.add_argument("--warmup", type=int, default=1826)   # 5 yr: snow stores fill slowly
    ap.add_argument("--lr", type=float, default=0.02)
    ap.add_argument("--seed", type=int, default=0)
    a = ap.parse_args()
    dev = "cuda" if torch.cuda.is_available() else "cpu"
    torch.manual_seed(a.seed)
    rng = np.random.default_rng(a.seed)

    mids = np.load(f"{D}/rsd_band_mids.npy")
    fracs = np.load(f"{D}/rsd_band_fracs.npy")
    NB = len(mids)
    dz = (mids - MEAN_ELEV) / 1000.0                       # km offset from the mean

    f = pd.read_csv(f"{D}/rsd_era5_1950_2026.csv", parse_dates=["date"])
    o = pd.read_csv(f"{D}/rsd_inflow_comparison.csv", parse_dates=["date"])
    o = o[~o.date.duplicated(keep="first")].set_index("date")
    q = (pd.to_numeric(o["obs_cumecs"], errors="coerce").reindex(f.date)
         .to_numpy(float) * M3S_TO_MMDAY / AREA)
    P0 = f.prcp_mm.to_numpy(np.float32)
    T0 = f.tmean_c.to_numpy(np.float32)
    E0 = f.pet_mm.to_numpy(np.float32)
    ok = np.isfinite(q)
    i0 = int(np.argmax(ok))
    # three-way split: 10 years supports it, unlike the Aji dams
    i_tr = int(np.searchsorted(f.date.values, np.datetime64("2017-01-01")))
    i_va = int(np.searchsorted(f.date.values, np.datetime64("2019-01-01")))
    w0 = max(0, i0 - a.warmup)
    print(f"Ranjit Sagar banded | {NB} bands {mids.min():.0f}-{mids.max():.0f} m "
          f"| device {dev} | torch {torch.__version__}", flush=True)
    print(f"  elevation offsets from {MEAN_ELEV:.0f} m: "
          f"{dz.min():+.2f} to {dz.max():+.2f} km", flush=True)
    print(f"  train {int(np.isfinite(q[i0:i_tr]).sum())} | "
          f"val {int(np.isfinite(q[i_tr:i_va]).sum())} | "
          f"test {int(np.isfinite(q[i_va:]).sum())} observed days", flush=True)

    model = load_model("HBV_1_1p")(device=dev)
    model.nmul, model.warmup, model.routing = a.nmul, a.warmup, True
    model.initialize, model.dynamic_params = False, []
    NP = len(model.parameter_bounds) * a.nmul + len(model.routing_parameter_bounds)
    print(f"  HBV 1.1p snow-enabled: {NP} params x {a.members} members "
          f"x {NB} bands", flush=True)

    dzt = torch.tensor(dz, dtype=torch.float32, device=dev)
    frt = torch.tensor(fracs, dtype=torch.float32, device=dev)
    Pt = torch.tensor(P0, dtype=torch.float32, device=dev)
    Tt = torch.tensor(T0, dtype=torch.float32, device=dev)
    Et = torch.tensor(E0, dtype=torch.float32, device=dev)

    # bootstrap by water year over the training window
    wy = (f.date.dt.year + (f.date.dt.month >= 6)).to_numpy()
    base = np.isfinite(q[w0:i_tr]).copy(); base[: i0 - w0] = False
    years = np.unique(wy[w0:i_tr][base])
    W = np.zeros((a.members, i_tr - w0), np.float32)
    for m in range(a.members):
        draw = rng.choice(years, size=len(years), replace=True)
        cnt = {y: int((draw == y).sum()) for y in years}
        W[m] = np.array([cnt.get(y, 0) for y in wy[w0:i_tr]]) * base
    Wt = torch.tensor(W, device=dev)
    print(f"  bootstrap over {len(years)} water years {years.min()}-{years.max()}",
          flush=True)

    raw = nn.Parameter(torch.randn(1, a.members * NB, NP, device=dev) * 0.1)
    # lapse rate -3..-9 C/km and orographic gradient 0..0.6 per km, learned
    lapse_raw = nn.Parameter(torch.zeros(a.members, device=dev))
    pgrad_raw = nn.Parameter(torch.zeros(a.members, device=dev))
    opt = torch.optim.Adam([raw, lapse_raw, pgrad_raw], lr=a.lr)
    Qt = torch.tensor(np.nan_to_num(q), dtype=torch.float32, device=dev)

    def forward(lo, hi):
        n = hi - lo
        lapse = -3.0 - 6.0 * torch.sigmoid(lapse_raw)          # (members,)
        pgrad = 0.6 * torch.sigmoid(pgrad_raw)
        # (members, bands) band forcing from the catchment mean
        Tb = Tt[lo:hi].view(n, 1, 1) + (lapse.view(1, -1, 1) * dzt.view(1, 1, -1))
        Pb = Pt[lo:hi].view(n, 1, 1) * (1.0 + pgrad.view(1, -1, 1) * dzt.view(1, 1, -1)).clamp(min=0.1)
        Eb = Et[lo:hi].view(n, 1, 1).expand(n, a.members, NB)
        x = torch.stack([Pb.expand(n, a.members, NB), Tb.expand(n, a.members, NB), Eb],
                        dim=-1).reshape(n, a.members * NB, 3)
        out = model({"x_phy": x}, raw.expand(n, a.members * NB, NP))
        sf = out["streamflow"].squeeze(-1)                     # (n-warmup, members*bands)
        sf = sf.view(-1, a.members, NB)
        return (sf * frt.view(1, 1, NB)).sum(-1)               # area-weighted (T, members)

    t0 = time.time()
    for it in range(1, a.iters + 1):
        opt.zero_grad()
        sim = forward(w0, i_tr)
        ob = Qt[w0 + a.warmup:i_tr].unsqueeze(1)
        wt = Wt[:, a.warmup:].T
        n = wt.sum(0).clamp(min=1)
        om = (ob * wt).sum(0) / n
        loss = ((sim - ob) ** 2 * wt).sum(0) / (((ob - om) ** 2 * wt).sum(0) + 1e-6)
        loss.sum().backward()
        torch.nn.utils.clip_grad_norm_([raw, lapse_raw, pgrad_raw], 5.0)
        opt.step()
        if it % 250 == 0 or it == 1:
            with torch.no_grad():
                lp = (-3.0 - 6.0 * torch.sigmoid(lapse_raw)).mean()
                pg = (0.6 * torch.sigmoid(pgrad_raw)).mean()
            print(f"  iter {it:5d}  NSE {1-float(loss.max().detach()):.4f}.."
                  f"{1-float(loss.min().detach()):.4f}  lapse {float(lp):.2f} C/km"
                  f"  pgrad {float(pg):.3f}/km  ({time.time()-t0:.0f}s)", flush=True)

    with torch.no_grad():
        full = forward(0, len(f)).cpu().numpy().T              # (members, T')
        lapse = float((-3.0 - 6.0 * torch.sigmoid(lapse_raw)).mean())
        pgrad = float((0.6 * torch.sigmoid(pgrad_raw)).mean())
    pad = len(f) - full.shape[1]
    sim = np.concatenate([np.full((a.members, pad), np.nan), full], axis=1)
    med = np.nanmedian(sim, axis=0)

    res = dict(dam="Ranjit Sagar", bands=NB, area_km2=AREA, members=a.members,
               lapse_C_per_km=lapse, precip_grad_per_km=pgrad,
               train_nse=float(nse(med[i0:i_tr], q[i0:i_tr])),
               val_nse=float(nse(med[i_tr:i_va], q[i_tr:i_va])),
               test_nse=float(nse(med[i_va:], q[i_va:])),
               train_kge=float(kge(med[i0:i_tr], q[i0:i_tr])),
               val_kge=float(kge(med[i_tr:i_va], q[i_tr:i_va])),
               test_kge=float(kge(med[i_va:], q[i_va:])),
               bias_pct=float(100*(np.nanmean(med[ok])/np.nanmean(q[ok])-1)))
    print("\n" + "=" * 66)
    print(f"RANJIT SAGAR — {NB} elevation bands, snow-enabled HBV")
    print("=" * 66)
    print(f"  learned lapse rate      {lapse:+.2f} C/km")
    print(f"  learned precip gradient {pgrad:+.3f} per km")
    print(f"\n  {'window':<12}{'NSE':>9}{'KGE':>9}")
    for k in ("train", "val", "test"):
        print(f"  {k:<12}{res[k+'_nse']:>9.4f}{res[k+'_kge']:>9.4f}")
    print(f"  bias {res['bias_pct']:+.1f}%")

    wyf = f.date.dt.year + (f.date.dt.month >= 6)
    ann = pd.DataFrame({"wy": wyf, "s": med}).groupby("wy").s.sum()
    ann = ann[(ann.index >= 1956) & (ann.index <= 2025)]      # drop warm-up years
    print(f"\n  long-run median {ann.median():.0f} mm/yr "
          f"(observed window {np.nanmean(q[ok])*365.25:.0f})")
    print("  driest:  " + ", ".join(f"{i}={v:.0f}" for i, v in ann.nsmallest(4).items()))
    print("  wettest: " + ", ".join(f"{i}={v:.0f}" for i, v in ann.nlargest(4).items()))

    np.savez_compressed(f"{OUT}/rsd_banded.npz", sim=sim.astype(np.float32),
                        median=med.astype(np.float32), obs=q, precip=P0,
                        tmean=T0, pet=E0, band_mids=mids, band_fracs=fracs,
                        dates=f.date.dt.strftime("%Y-%m-%d").to_numpy(),
                        i_cal0=i0, i_train=i_tr, i_val=i_va, area_km2=AREA)
    json.dump(res, open(f"{OUT}/rsd_banded.json", "w"), indent=2)
    print(f"\nsaved -> {OUT}/rsd_banded.npz")


if __name__ == "__main__":
    main()
