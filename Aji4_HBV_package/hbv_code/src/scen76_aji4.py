#!/usr/bin/env python3
"""76-year CONTINUOUS HOURLY inflow records for Aji-IV, two scenarios.

  monsoon5   a heavy monsoon (+50% JJAS) in every 5th water year -- 16 of 76.
             The observed record already delivers such a season ~1 in 7 years
             (11 of 76), so this raises the frequency to 1 in 5.
  burst10    a cloudburst in every 10th water year -- 8 of 76. Magnitude is the
             10-YEAR Gumbel areal depth (196 mm), which is the choice that is
             self-consistent with a 10-year recurrence, concentrated into ~6 h
             so the hourly intensity is cloudburst-like.
  control    historical weather, same hourly pipeline. This exists so the
             overlay against the existing calibrated daily run does not confuse
             a change in WEATHER with the change from daily to hourly routing.

Structure follows the established decomposition: the nonlinear soil routine
runs at its calibrated DAILY step, recharge is disaggregated to hourly in
proportion to hourly rainfall, and only the linear response + routing runs at
1 h with the UH base set from catchment geometry (Tc). Every run is done both
as calibrated and with the physical SM<=FC cap.

Sub-daily rainfall SHAPE is stochastic-synthetic (Huff-type profiles): ERA5-Land
here is daily, so hourly structure is assumed, not observed. Daily totals are
conserved exactly.
"""
import argparse, json, os
import numpy as np
import pandas as pd
import torch

import hbv as H
from scen_aji4 import (soil_routine, response_routine, analogue_stats,
                       make_monsoon, huff_hourly, JJAS, OUT)

DT = torch.float64
F32 = torch.float32


def log(*a):
    print(*a, flush=True)


SHAPE_SEED = 987654321


def disagg_precip(daily, storm_day_idx=None, storm_kind='cloudburst', day0=0):
    """Daily -> hourly, conserving each day's total exactly.

    Ordinary wet days get a Huff-type profile (Saurashtra monsoon rain is
    convective and afternoon-weighted); a designated storm day gets the
    concentrated cloudburst profile.

    The profile for a given calendar day is drawn from a generator seeded on
    that day's GLOBAL index, so every scenario record gets the SAME sub-daily
    shape on the same day. Without this the three records draw different shapes
    from a shared stream and the comparison between them mixes the scenario
    with sub-daily sampling noise -- which showed up as the cloudburst record
    having a 0.96x LOWER extreme than its own control.
    """
    D = len(daily)
    out = np.zeros((D, 24))
    h = np.arange(24) + 0.5
    for d in np.where(daily > 0.0)[0]:
        rr = np.random.default_rng(SHAPE_SEED + day0 + int(d))
        if storm_day_idx is not None and d == storm_day_idx:
            out[d] = huff_hourly(daily[d], storm_kind, rr)
        else:
            c, w = rr.uniform(10, 20), rr.uniform(2.5, 6.0)
            pr = np.exp(-0.5 * ((h - c) / w) ** 2) + 0.02 * rr.random(24)
            out[d] = daily[d] * pr / pr.sum()
    return out.reshape(-1)


def run_hourly_long(Rd_all, Ph_all, Pd_all, par, tc, zoom_years, years,
                    dev, nm, dpy=365):
    """Response routine at 1 h across all 76 years, chunked by water year with
    overlap-add for the unit hydrograph so nothing is lost at the seams.

    Returns daily-aggregated inflow (nm, n_days) and the hourly series for the
    requested zoom years only -- holding all 665,760 hours x 50 members would
    be needless memory.
    """
    f = 1.0 / 24.0
    UZL = par['UZL']
    PERC = par['PERC'] * f
    K0 = 1.0 - (1.0 - par['K0']) ** f
    K1 = 1.0 - (1.0 - par['K1']) ** f
    K2 = 1.0 - (1.0 - par['K2']) ** f

    # triangular UH of base tc hours, shared by all members
    L = int(np.ceil(tc)) + 2
    t = torch.arange(L, dtype=DT, device=dev) + 0.5
    w = torch.clamp(1.0 - torch.abs(2.0 * t / tc - 1.0), min=0.0)
    w = torch.where(t < tc, w, torch.zeros_like(w))
    uh = (w / w.sum()).to(DT)

    SUZ = torch.zeros(nm, dtype=DT, device=dev)
    SLZ = torch.zeros(nm, dtype=DT, device=dev)
    carry = torch.zeros(nm, L, dtype=DT, device=dev)     # UH tail across seams

    daily_out = np.zeros((nm, len(years) * dpy), np.float32)
    zoom = {}
    HPY = dpy * 24
    for yi, y in enumerate(years):
        h0, h1 = yi * HPY, (yi + 1) * HPY
        Rh = torch.tensor(Rd_all[:, yi * dpy:(yi + 1) * dpy], dtype=DT, device=dev)
        ph = torch.tensor(Ph_all[h0:h1], dtype=DT, device=dev)
        pd_ = torch.tensor(Pd_all[yi * dpy:(yi + 1) * dpy], dtype=DT, device=dev)
        # spread each day's recharge over its hours in proportion to rainfall
        wgt = ph.reshape(dpy, 24)
        tot = wgt.sum(1, keepdim=True)
        wgt = torch.where(tot > 1e-9, wgt / torch.clamp(tot, min=1e-9),
                          torch.full_like(wgt, 1.0 / 24.0))
        Rhh = (Rh.unsqueeze(2) * wgt.unsqueeze(0)).reshape(nm, HPY)

        q = torch.empty(nm, HPY, dtype=DT, device=dev)
        for i in range(HPY):
            SUZ = SUZ + Rhh[:, i]
            perc = PERC * (1.0 - torch.exp(-SUZ / (PERC + 1e-6)))
            SUZ = SUZ - perc
            SLZ = SLZ + perc
            q0 = K0 * torch.clamp(SUZ - UZL, min=0.0)
            q1 = K1 * SUZ
            sc = torch.clamp(SUZ / (q0 + q1 + 1e-8), max=1.0)
            q0, q1 = q0 * sc, q1 * sc
            SUZ = SUZ - q0 - q1
            q2 = K2 * SLZ
            SLZ = SLZ - q2
            q[:, i] = q0 + q1 + q2

        # route: convolve with uh, carrying the tail into the next year
        qr = torch.zeros(nm, HPY + L, dtype=DT, device=dev)
        for k in range(L):
            qr[:, k:k + HPY] += uh[k] * q
        qr[:, :L] += carry
        carry = qr[:, HPY:].clone()
        yr_h = qr[:, :HPY]

        daily_out[:, yi * dpy:(yi + 1) * dpy] = \
            yr_h.reshape(nm, dpy, 24).sum(2).cpu().numpy().astype(np.float32)
        if y in zoom_years:
            zoom[y] = yr_h.cpu().numpy().astype(np.float32)
        if yi % 20 == 0:
            log(f'      year {y} ({yi+1}/{len(years)})')
    return daily_out, zoom


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--monsoon-every', type=int, default=5)
    ap.add_argument('--burst-every', type=int, default=10)
    ap.add_argument('--burst-T', type=int, default=10,
                    help='return period whose Gumbel depth is used for the '
                         'cloudburst; 10 keeps magnitude consistent with a '
                         '1-in-10-year recurrence')
    ap.add_argument('--tc', type=float, default=24.0)
    ap.add_argument('--seed', type=int, default=0)
    ap.add_argument('--storm-doy', type=int, default=None,
                    help='force EVERY cloudburst onto this day-of-year (209 = 28 July, '
                         'the median timing of the 60 largest observed storms). Without '
                         'it each dam draws its own date from its own storm climatology, '
                         'which makes cross-dam comparison unfair because antecedent '
                         'wetness then differs between the dams.')
    ap.add_argument('--records', default='control,monsoon5,burst10',
                    help='which weather records to build; skipping monsoon5 saves a third '
                         'of the runtime when only the cloudburst has changed')
    ap.add_argument('--tag', default='',
                    help='suffix for the output file, so a re-run does not overwrite '
                         'an existing scenario set')
    ap.add_argument('--dam', default='aji4',
                    help="which dam: 'aji4' or 'aji3'. Selects the forcing, the "
                         "calibrated ensemble and the output file.")
    a = ap.parse_args()
    FORC = f'/home/bhanu/hbv/data/{a.dam}_era5_1950_2026.csv'
    BOOT = f'/home/bhanu/hbv/outputs/{a.dam}_bootstrap_76yr.npz'

    dev = 'cuda' if torch.cuda.is_available() else 'cpu'
    rng = np.random.default_rng(a.seed)
    log(f'device={dev}  Tc={a.tc:g} h')

    f = pd.read_csv(FORC, parse_dates=['date'])
    dates = pd.DatetimeIndex(f.date)
    P = f.prcp_mm.to_numpy(float); E = f.pet_mm.to_numpy(float)
    z = np.load(BOOT, allow_pickle=True)
    A = float(z['area_km2'])
    par = {k: torch.tensor(z[f'param_{k}'], dtype=DT, device=dev)
           for k in H.PARAM_NAMES}
    NM = par['FC'].shape[0]

    wy = np.array([d.year if d.month >= 6 else d.year - 1 for d in dates])
    years = [y for y in range(1950, 2026) if (wy == y).sum() >= 365]
    idx = {y: np.where(wy == y)[0][:365] for y in years}
    NY, DPY = len(years), 365
    log(f'{a.dam} {A:.0f} km2, {NM} members, {NY} water years x {DPY} d '
        f'= {NY*DPY*24:,} hourly steps per run')

    # heavy-monsoon target and the analogue-year statistics
    jm = np.isin(dates.month, JJAS)
    jt = pd.Series(P[jm]).groupby(dates.year[jm]).sum().loc[1950:2025]
    target = float(jt.mean()) * 1.5
    st = analogue_stats(P, dates, target)
    cap_mx = 1.15 * P.max()
    # Gumbel areal depth for the cloudburst
    am = pd.Series(P).groupby(dates.year).max().loc[1950:2025]
    mu = am.mean() - 0.5772 * am.std() * np.sqrt(6) / np.pi
    beta = am.std() * np.sqrt(6) / np.pi
    depth = float(mu - beta * np.log(-np.log(1 - 1 / a.burst_T)))
    big = pd.Series(P, index=dates).nlargest(60)
    doy = np.array([d.timetuple().tm_yday for d in big.index])
    log(f'heavy-monsoon target {target:.0f} mm JJAS (observed frequency '
        f'{len(st["analogue_years"])}/76 = 1 in {76/len(st["analogue_years"]):.1f}; '
        f'scenario imposes 1 in {a.monsoon_every})')
    log(f'cloudburst depth {depth:.0f} mm areal (T={a.burst_T} yr), 1 in '
        f'{a.burst_every} years')

    mon_years = [years[i] for i in range(0, NY, a.monsoon_every)]
    brs_years = [years[i] for i in range(0, NY, a.burst_every)]
    log(f'heavy-monsoon years ({len(mon_years)}): {mon_years}')
    log(f'cloudburst years    ({len(brs_years)}): {brs_years}')

    # ---------------- build the three daily + hourly weather records -------
    RECS = tuple(a.records.split(','))
    recs = {}
    for name in RECS:
        Pd = np.zeros(NY * DPY); Ed = np.zeros(NY * DPY)
        Ph = np.zeros(NY * DPY * 24)
        storms = {}
        for yi, y in enumerate(years):
            k = idx[y]
            seq, e = P[k].copy(), E[k]
            sd = None
            if name == 'monsoon5' and y in mon_years:
                ry = np.random.default_rng(a.seed + 1000 + y)   # per-year, reproducible
                seq = make_monsoon(seq, np.isin(dates.month[k], JJAS), st,
                                   target * np.exp(ry.normal(0, .05)),
                                   ry, cap_mx)
            if name == 'burst10' and y in brs_years:
                if a.storm_doy is not None:
                    d0 = int(a.storm_doy)
                else:
                    ry = np.random.default_rng(a.seed + 2000 + y)
                    d0 = int(np.clip(ry.choice(doy) + ry.integers(-5, 6), 160, 295))
                dd = np.array([d.timetuple().tm_yday for d in dates[k]])
                c = np.where(dd == d0)[0]
                sd = int(c[0]) if len(c) else 60
                seq[sd] = depth
                storms[y] = (sd, d0)
            Pd[yi*DPY:(yi+1)*DPY] = seq
            Ed[yi*DPY:(yi+1)*DPY] = e
            Ph[yi*DPY*24:(yi+1)*DPY*24] = disagg_precip(seq, sd, day0=yi*DPY)
        assert abs(Ph.reshape(-1, 24).sum(1) - Pd).max() < 1e-9, \
            'hourly disaggregation lost water'
        recs[name] = dict(Pd=Pd, Ed=Ed, Ph=Ph, storms=storms)
        log(f'{name:9s} annual rainfall {Pd.sum()/NY:7.1f} mm/yr  '
            f'1-day max {Pd.max():6.1f} mm  '
            f'(daily totals conserved by disaggregation)')

    # zoom windows: the wettest imposed monsoon, and one cloudburst year
    jjm = np.isin(dates.month[idx[years[0]]], JJAS)
    if 'monsoon5' in RECS:
        mj = {y: recs['monsoon5']['Pd'][yi*DPY:(yi+1)*DPY][jjm].sum()
              for yi, y in enumerate(years) if y in mon_years}
        zoom_mon = max(mj, key=mj.get)
    else:
        zoom_mon = 1990
    zoom_brs = brs_years[len(brs_years) // 2]
    log(f'zoom years: monsoon {zoom_mon}, cloudburst {zoom_brs}'
        + (f'  (storm forced to day-of-year {a.storm_doy})' if a.storm_doy else ''))

    # ---------------- run ----------------
    res = {}
    for name in RECS:
        r = recs[name]
        Pt = torch.tensor(r['Pd'], dtype=DT, device=dev)
        Et = torch.tensor(r['Ed'], dtype=DT, device=dev)
        for cp in (False, True):
            tag = f'{name}_{"capped" if cp else "ascal"}'
            log(f'  running {tag} ...')
            with torch.no_grad():
                Rd = soil_routine(Pt, Et, par, cap_sm=cp).cpu().numpy()
            zy = [zoom_mon, zoom_brs]
            d, zm = run_hourly_long(Rd, r['Ph'], r['Pd'], par, a.tc, zy,
                                    years, dev, NM)
            res[tag] = dict(daily=d, zoom=zm)
            ro = d.sum(1) / NY
            log(f'    mean annual runoff {np.median(ro):7.1f} mm/yr  '
                f'({100*np.median(ro)/(r["Pd"].sum()/NY):4.1f}% of rainfall)')

    # ---------------- save ----------------
    np.savez_compressed(
        f'{OUT}/{a.dam}_scen76{a.tag}_hourly.npz',
        **{f'daily_{k}': v['daily'] for k, v in res.items()},
        **{f'zoom{y}_{k}': v['zoom'][y] for k, v in res.items() for y in v['zoom']},
        precip_d_control=recs['control']['Pd'].astype(np.float32),
        **({'precip_d_monsoon5': recs['monsoon5']['Pd'].astype(np.float32)}
           if 'monsoon5' in RECS else {}),
        precip_d_burst10=recs['burst10']['Pd'].astype(np.float32),
        **({'precip_h_monsoon5_zoom': recs['monsoon5']['Ph'][
            years.index(zoom_mon)*DPY*24:(years.index(zoom_mon)+1)*DPY*24].astype(np.float32)}
           if 'monsoon5' in RECS else {}),
        precip_h_burst10_zoom=recs['burst10']['Ph'][
            years.index(zoom_brs)*DPY*24:(years.index(zoom_brs)+1)*DPY*24
        ].astype(np.float32),
        years=np.array(years), monsoon_years=np.array(mon_years),
        burst_years=np.array(brs_years), zoom_mon=zoom_mon, zoom_brs=zoom_brs,
        burst_depth_mm=depth, burst_T=a.burst_T, tc_hours=a.tc,
        area_km2=A, days_per_year=DPY,
        burst_storm_day=np.array([recs['burst10']['storms'][y][0]
                                  for y in brs_years]))
    log(f'\nwrote {OUT}/{a.dam}_scen76{a.tag}_hourly.npz')


if __name__ == '__main__':
    main()
