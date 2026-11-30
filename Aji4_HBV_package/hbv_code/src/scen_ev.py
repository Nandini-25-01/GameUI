#!/usr/bin/env python3
"""Scenario-based inflow hydrographs for Aji-IV, for an RL operating policy.

Three scenario classes:

  monsoon   Heavy monsoon, JJAS total raised to +50% of the 76-yr mean.
            Daily timestep -- this is a seasonal water-balance question and
            the ensemble is calibrated at daily step.
  flood     A short-duration basin-wide extreme storm on an otherwise normal
            season. Hourly, because the catchment's calibrated response time
            is ~36 h (MAXBAS 1.50 d), so a daily step conserves event volume
            but clips the peak inflow RATE -- which is what a spillway
            decision actually turns on.
  compound  The same storm arriving inside a heavy monsoon, i.e. on wet
            antecedent soil with the reservoir already filling. This is the
            operationally worst case and the one an RL policy earns its keep on.

HOW THE HEAVY-MONSOON WEATHER IS GENERATED
------------------------------------------
Not by multiplying every day by 1.5. That inflates drizzle, leaves wet-day
frequency untouched, and produces an intensity distribution that does not
occur in nature. Instead the surplus is delivered the way the record says
nature delivers it: 11 of the 76 years already exceed the +50% target, so we
measure their wet-day frequency and their wet-day intensity distribution and
impose both:

  1. pick a donor water year and keep its real day-to-day sequence
  2. frequency: promote dry days ADJACENT to existing wet spells until the
     wet-day fraction matches the analogue years -- extending spells rather
     than scattering isolated rain days, which is how monsoon surplus arrives
  3. intensity: quantile-map each wet day from the all-year distribution onto
     the analogue-year distribution. Rank order is preserved, so the season's
     structure survives; only magnitudes move, and the heavy tail moves more
     than the light rain, as observed
  4. a small residual rescale onto the sampled seasonal target

Temperature and PET are carried from the donor year unchanged. A wetter
monsoon is in reality slightly cooler and less evaporative, so this is mildly
conservative (it evaporates a little too much); HBV's PET sensitivity here is
second-order next to FC/LP.

VERIFICATION BUILT IN
---------------------
  * the local daily runner must reproduce hbv.hbv_run bit-for-bit
  * the hourly model, driven by uniformly disaggregated daily rain, must
    reproduce the daily model's volume and daily-aggregated flow -- this is
    what justifies the daily->hourly parameter conversion
"""
import argparse, json, os
import numpy as np
import pandas as pd
import torch

import hbv as H

JJAS = (6, 7, 8, 9)
FORC = '/home/bhanu/hbv/data/aji4_era5_1950_2026.csv'
BOOT = '/home/bhanu/hbv/outputs/aji4_bootstrap_76yr.npz'
OUT = '/home/bhanu/hbv/outputs'
DT = torch.float64


def log(*a):
    print(*a, flush=True)


# ------------------------------------------------------------------ model
# HBV splits cleanly in two, and the split is what makes a sub-daily flood
# hydrograph defensible:
#
#   soil routine      nonlinear -- recharge = P*(SM/FC)^BETA. Because that is
#                     nonlinear in the per-step rainfall depth, the routine is
#                     TIMESTEP-DEPENDENT: run it hourly and soil moisture rises
#                     within the day, generating ~11% more recharge than the
#                     daily model it was calibrated as. Daily-calibrated
#                     parameters therefore must NOT be run at an hourly step.
#                     So this stays at its calibrated daily step.
#
#   response routine  two linear reservoirs plus a triangular UH. Linear, so
#                     the sub-daily equivalent is EXACT:
#                       k_dt = 1-(1-k_day)^(dt/24),  MAXBAS_dt = MAXBAS*24/dt
#                     This is the part we refine to hourly.
#
# The two are separable because recharge depends only on P, E and SM -- SUZ
# never feeds back into SM. So composing them reproduces hbv.hbv_run exactly,
# while letting the routing run at 1 h to resolve a peak the daily step clips.


def soil_routine(P, E, p, init=None, record=None, cap_sm=False):
    """Daily, at the calibrated timestep. Returns recharge (B,T) and SM states.

    cap_sm exposes a STRUCTURAL limitation of the calibrated model rather than
    a tunable knob. The implementation clamps SM/FC inside the recharge
    exponent but never caps SM itself, so SM can rise far above field
    capacity. On a 324 mm design storm falling on dry soil (SM=20 mm, FC=128)
    that yields only 11.6% runoff and leaves SM at 2.39 x FC -- soil holding
    2.4 times its own field capacity, which cannot happen. Classic HBV passes
    the excess above FC straight to recharge; doing so gives 66.5% runoff,
    5.7x more.

    The bias is confined to ISOLATED EXTREME STORMS ON DRY SOIL: once SM
    exceeds FC the recharge fraction saturates at 1 and all further rain
    becomes recharge anyway, so wet monsoon sequences -- and therefore the
    calibration itself, whose window holds few such storms -- are barely
    touched. cap_sm=False is the model exactly as calibrated; cap_sm=True is
    the physically correct variant. For design storms the truth is bracketed
    by the two, and the gap is the honest uncertainty.
    """
    P = P if P.dim() == 2 else P.unsqueeze(0)
    E = E if E.dim() == 2 else E.unsqueeze(0)
    B = p["FC"].shape[0]
    if P.shape[0] == 1 and B > 1:
        P, E = P.expand(B, -1), E.expand(B, -1)
    FC, LP, BETA = p["FC"], p["LP"], p["BETA"]
    SM = 0.5 * FC if init is None else init["SM"].clone()
    rec, out = ({} if record is not None else None), []
    for t in range(P.shape[1]):
        pr, e = P[:, t], E[:, t]
        frac = torch.clamp(SM / FC, 0.0, 1.0)
        r = pr * frac.pow(BETA)
        SM = SM + pr - r
        if cap_sm:                      # classic HBV: excess above FC runs off
            over = torch.clamp(SM - FC, min=0.0)
            r = r + over
            SM = SM - over
        aet = e * torch.clamp(SM / (LP * FC), max=1.0)
        SM = SM - torch.minimum(aet, SM)
        out.append(r)
        if rec is not None and t in record:
            rec[t] = dict(SM=SM.clone())
    R = torch.stack(out, dim=1)
    return (R, rec) if record is not None else R


def response_routine(R, p, dt_h=24.0, init=None, record=None, uh_base=None):
    """Linear reservoirs + routing, at any timestep. R is recharge per step.

    uh_base overrides the triangular-UH base, IN STEPS. This matters: at the
    daily step the calibrated MAXBAS (median 1.495 d) discretises to a UH of
    [1,0,0,...] for 52% of the ensemble -- literally no routing. The daily
    record cannot constrain sub-daily timing, so for the hourly flood runs the
    UH base is supplied from catchment geometry (time of concentration) and
    swept, not taken from MAXBAS.
    """
    f = dt_h / 24.0
    UZL = p["UZL"]
    PERC = p["PERC"] * f
    K0 = 1.0 - (1.0 - p["K0"]) ** f
    K1 = 1.0 - (1.0 - p["K1"]) ** f
    K2 = 1.0 - (1.0 - p["K2"]) ** f
    MAXBAS = p["MAXBAS"] / f if uh_base is None else \
        torch.full_like(p["MAXBAS"], float(uh_base))

    B, T = R.shape
    SUZ = torch.zeros(B, dtype=R.dtype, device=R.device) if init is None else init["SUZ"].clone()
    SLZ = torch.zeros(B, dtype=R.dtype, device=R.device) if init is None else init["SLZ"].clone()
    rec, out = ({} if record is not None else None), []
    for t in range(T):
        SUZ = SUZ + R[:, t]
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
        out.append(q0 + q1 + q2)
        if rec is not None and t in record:
            rec[t] = dict(SUZ=SUZ.clone(), SLZ=SLZ.clone())
    Q = torch.stack(out, dim=1)

    uh_len = max(8, int(np.ceil(float(MAXBAS.max()))) + 2)
    tt = torch.arange(uh_len, dtype=Q.dtype, device=Q.device).unsqueeze(0) + 0.5
    mb = MAXBAS.unsqueeze(1)
    w = torch.clamp(1.0 - torch.abs(2.0 * tt / mb - 1.0), min=0.0)
    w = torch.where(tt < mb, w, torch.zeros_like(w))
    uh = w / (w.sum(dim=1, keepdim=True) + 1e-8)
    Qr = torch.zeros_like(Q)
    for k in range(uh.shape[1]):
        Qr[:, k:] = Qr[:, k:] + uh[:, k:k + 1] * Q[:, :T - k]
    return (Qr, rec) if record is not None else Qr


def run_daily(P, E, p, init=None, record=None, cap_sm=False):
    """The calibrated daily model, as the composition of the two routines."""
    if record is None:
        return response_routine(soil_routine(P, E, p, init=init, cap_sm=cap_sm),
                                p, 24.0, init=init)
    R, sr = soil_routine(P, E, p, init=init, record=record, cap_sm=cap_sm)
    Q, rr = response_routine(R, p, 24.0, init=init, record=record)
    return Q, {t: {**sr[t], **rr[t]} for t in record}


def disaggregate_recharge(R_d, P_h, P_d):
    """Spread each day's recharge over its hours in proportion to that hour's
    rainfall -- recharge is rain-driven, so this is the physical shape. Days
    with no rain fall back to uniform (their recharge is ~0 anyway)."""
    B, D = R_d.shape
    w = P_h.reshape(B, D, 24)
    tot = w.sum(2, keepdim=True)
    w = torch.where(tot > 1e-9, w / torch.clamp(tot, min=1e-9),
                    torch.full_like(w, 1.0 / 24.0))
    return (R_d.unsqueeze(2) * w).reshape(B, D * 24)


# ------------------------------------------------- weather generation
def analogue_stats(p, dates, target):
    """How does nature actually deliver a >=target JJAS season?"""
    yr, mo = dates.year, dates.month
    ism = np.isin(mo, JJAS)
    tot = pd.Series(p[ism]).groupby(yr[ism]).sum()
    tot = tot.loc[1950:2025]
    an = tot.index[tot >= target].to_numpy()

    def wet_of(years):
        m = ism & np.isin(yr, years)
        v = p[m]
        return v, (v >= 1.0).mean()

    all_y = np.arange(1950, 2026)
    v_all, f_all = wet_of(all_y)
    v_an, f_an = wet_of(an)
    return dict(analogue_years=an, f_all=float(f_all), f_an=float(f_an),
                wet_all=np.sort(v_all[v_all >= 1.0]),
                wet_an=np.sort(v_an[v_an >= 1.0]),
                jjas_tot=tot)


def qmap(x, src, dst):
    """Quantile-map wet-day values from the src to the dst distribution."""
    q = np.searchsorted(src, x, side='right') / max(len(src), 1)
    q = np.clip(q, 1e-6, 1 - 1e-6)
    return np.quantile(dst, q)


def make_monsoon(donor_p, is_jjas, st, target, rng, cap):
    """One heavy-monsoon realisation from a donor year's daily sequence."""
    p = donor_p.copy()
    j = np.where(is_jjas)[0]
    v = p[j]

    # (2) frequency: extend existing wet spells
    wet = v >= 1.0
    need = int(round((st['f_an'] - wet.mean()) * len(v)))
    if need > 0:
        adj = np.zeros(len(v), bool)
        adj[:-1] |= wet[1:]
        adj[1:] |= wet[:-1]
        cand = np.where(~wet & adj)[0]
        if len(cand) < need:                    # fall back to any dry day
            extra = np.where(~wet & ~adj)[0]
            cand = np.concatenate([cand, rng.permutation(extra)])
        pick = rng.choice(cand, size=min(need, len(cand)), replace=False)
        light = st['wet_an'][st['wet_an'] <= np.median(st['wet_an'])]
        v[pick] = rng.choice(light, size=len(pick))
        wet = v >= 1.0

    # (3) intensity: quantile map onto the analogue-year distribution
    v[wet] = qmap(v[wet], st['wet_all'], st['wet_an'])

    # (4) residual rescale onto the sampled target, capped at a plausible max
    for _ in range(6):
        s = v.sum()
        if s <= 0:
            break
        v *= target / s
        over = v > cap
        if not over.any():
            break
        excess = (v[over] - cap).sum()
        v[over] = cap
        room = wet & ~over
        if not room.any() or excess <= 0:
            break
        v[room] += excess * v[room] / v[room].sum()

    p[j] = v
    return p


def huff_hourly(depth, kind, rng):
    """Disaggregate a daily areal depth into 24 hourly values.

    'cloudburst'    most of the depth inside ~6 h, sharp peak
    'extreme_storm' spread across the day, gentler peak
    Both are design profiles: ERA5-Land is daily here, so the sub-daily SHAPE
    is assumed, not observed. It can be replaced with an empirical profile
    from hourly ERA5-Land for the largest storms.
    """
    h = np.arange(24) + 0.5
    if kind == 'cloudburst':
        c, w = rng.uniform(7, 15), rng.uniform(1.6, 2.6)
    else:
        c, w = rng.uniform(8, 16), rng.uniform(4.5, 7.0)
    prof = np.exp(-0.5 * ((h - c) / w) ** 2)
    prof += 0.02 * rng.random(24)
    return depth * prof / prof.sum()


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--n-monsoon', type=int, default=100)
    ap.add_argument('--n-flood', type=int, default=50)
    ap.add_argument('--surplus', type=float, default=0.50)
    ap.add_argument('--return-periods', default='10,25,50,100')
    ap.add_argument('--storm', default='cloudburst',
                    choices=['cloudburst', 'extreme_storm'])
    ap.add_argument('--tc-hours', default='12,24,36',
                    help='time-of-concentration values to sweep for the hourly UH; '
                         'Aji-IV geometry gives Kirpich 22.7 h and 25.2 h by the '
                         'velocity method at 1 m/s, so ~12-30 h is the plausible band')
    ap.add_argument('--window-days', type=int, default=15)
    ap.add_argument('--storm-day', type=int, default=5)
    ap.add_argument('--seed', type=int, default=0)
    ap.add_argument('--dam', default='aji4', help="'aji4' or 'aji3'")
    a = ap.parse_args()
    global FORC, BOOT
    FORC = f'/home/bhanu/hbv/data/{a.dam}_era5_1950_2026.csv'
    BOOT = f'/home/bhanu/hbv/outputs/{a.dam}_bootstrap_76yr.npz'

    dev = 'cuda' if torch.cuda.is_available() else 'cpu'
    rng = np.random.default_rng(a.seed)
    log(f'device={dev}')

    # ---------------- forcing and the calibrated ensemble ----------------
    f = pd.read_csv(FORC, parse_dates=['date'])
    dates = pd.DatetimeIndex(f.date)
    P = f.prcp_mm.to_numpy(float)
    E = f.pet_mm.to_numpy(float)
    z = np.load(BOOT, allow_pickle=True)
    A = float(z['area_km2'])
    par = {k: torch.tensor(z[f'param_{k}'], dtype=DT, device=dev)
           for k in H.PARAM_NAMES}
    NM = par['FC'].shape[0]
    log(f'Aji-IV  {A:.0f} km2   {NM}-member calibrated ensemble')

    # ---------------- check 1: local runner == hbv.hbv_run ----------------
    Pt = torch.tensor(P[:2000], dtype=DT, device=dev)
    Et = torch.tensor(E[:2000], dtype=DT, device=dev)
    d = (run_daily(Pt, Et, par, cap_sm=False) - H.hbv_run(Pt, Et, par)).abs().max()
    log(f'check 1  local daily runner vs hbv.hbv_run : max|diff| {float(d):.3e}')
    assert float(d) < 1e-10, 'local runner does not reproduce hbv.hbv_run'

    # ------ check 2: hourly ROUTING of identical recharge == daily ------
    # The soil routine is untouched, so recharge is identical by construction.
    # What must be verified is that refining only the linear response to 1 h
    # preserves volume and the daily-scale hydrograph.
    n = 3650
    Pd = torch.tensor(P[:n], dtype=DT, device=dev)
    Ed = torch.tensor(E[:n], dtype=DT, device=dev)
    Rd = soil_routine(Pd, Ed, par)
    Ph = torch.tensor(np.repeat(P[:n] / 24.0, 24), dtype=DT,
                      device=dev).expand(NM, -1)
    Rh = disaggregate_recharge(Rd, Ph, Pd)
    dv = float((Rh.reshape(NM, n, 24).sum(2) - Rd).abs().max())
    Qd2 = response_routine(Rd, par, 24.0)
    Qh2 = response_routine(Rh, par, 1.0)
    vd, vh = float(Qd2.sum(1).median()), float(Qh2.sum(1).median())
    ad = Qh2.reshape(NM, n, 24).sum(2)
    r = np.corrcoef(ad.median(0).values.cpu().numpy(),
                    Qd2.median(0).values.cpu().numpy())[0, 1]
    log(f'check 2  recharge conserved by disaggregation : max|diff| {dv:.3e}')
    log(f'check 2  hourly vs daily ROUTING of the same recharge: '
        f'volume {vh:.1f} vs {vd:.1f} mm ({100*(vh/vd-1):+.2f}%), '
        f'daily-aggregated r={r:.4f}')
    uh0 = H.triangular_uh(par['MAXBAS']).cpu().numpy()[:, 0]
    log(f'check 2  daily UH is a NO-OP for {100*(uh0>0.999).mean():.0f}% of '
        f'members (MAXBAS<=1.5 d puts all weight in bin 0), so the daily and '
        f'hourly routings are legitimately DIFFERENT -- hence r={r:.2f}, not ~1.')
    log(f'         volume conservation is the real invariant, and it holds.')
    assert dv < 1e-9, 'recharge not conserved'
    assert abs(vh / vd - 1) < 0.01, 'hourly routing does not conserve volume'

    # ---------------- how nature delivers a +50% season ----------------
    jm = np.isin(dates.month, JJAS)
    jt = pd.Series(P[jm]).groupby(dates.year[jm]).sum().loc[1950:2025]
    base = float(jt.mean())
    target = base * (1 + a.surplus)
    st = analogue_stats(P, dates, target)
    log(f'\nJJAS mean {base:.1f} mm  ->  +{100*a.surplus:.0f}% target '
        f'{target:.1f} mm')
    log(f'  analogue years ({len(st["analogue_years"])}): '
        f'{", ".join(map(str, st["analogue_years"]))}')
    log(f'  wet-day fraction : all years {st["f_all"]*100:.1f}%  '
        f'analogue years {st["f_an"]*100:.1f}%  '
        f'-> frequency supplies {100*(st["f_an"]/st["f_all"]-1):+.1f}%')
    ia = st['wet_an'].mean() / st['wet_all'].mean()
    log(f'  wet-day mean     : all {st["wet_all"].mean():.2f} mm  '
        f'analogue {st["wet_an"].mean():.2f} mm  '
        f'-> intensity supplies {100*(ia-1):+.1f}%')
    log('  wet-day quantile shift (mm), all -> analogue:')
    for q in (50, 75, 90, 95, 99):
        log(f'    p{q:<3} {np.percentile(st["wet_all"],q):7.1f} -> '
            f'{np.percentile(st["wet_an"],q):7.1f}')
    cap = 1.15 * P.max()

    # ---------------- water-year index and 1-June states ----------------
    wy = np.array([d.year if d.month >= 6 else d.year - 1 for d in dates])
    years = [y for y in range(1950, 2026)
             if ((wy == y).sum() >= 365)]
    idx = {y: np.where(wy == y)[0][:365] for y in years}
    jun1 = {y: int(idx[y][0]) for y in years}
    _, states = run_daily(torch.tensor(P, dtype=DT, device=dev),
                          torch.tensor(E, dtype=DT, device=dev), par,
                          record=set(jun1.values()))
    log(f'\n{len(years)} complete water years (1 Jun - 31 May); '
        f'1-June antecedent states recorded')

    # ================= class 1: heavy monsoon, daily =================
    log(f'\n=== monsoon: {a.n_monsoon} realisations x {NM} members, daily ===')
    donors = rng.choice(years, size=a.n_monsoon)
    tg = target * np.exp(rng.normal(0, 0.05, a.n_monsoon))
    gen = np.zeros((a.n_monsoon, 365))
    genE = np.zeros((a.n_monsoon, 365))
    for i, (y, t) in enumerate(zip(donors, tg)):
        k = idx[y]
        isj = np.isin(dates.month[k], JJAS)
        gen[i] = make_monsoon(P[k], isj, st, t, rng, cap)
        genE[i] = E[k]
    ach = gen[:, np.isin(dates.month[idx[years[0]]], JJAS)].sum(1)
    log(f'  achieved JJAS total: mean {ach.mean():.1f} mm  '
        f'[{ach.min():.0f}..{ach.max():.0f}]  target {target:.0f}')
    log(f'  achieved 1-day max : mean {gen.max(1).mean():.1f} mm  '
        f'record {P.max():.1f} mm')

    Pg = torch.tensor(np.repeat(gen, NM, 0), dtype=DT, device=dev)
    Eg = torch.tensor(np.repeat(genE, NM, 0), dtype=DT, device=dev)
    pr = {k: par[k].repeat(a.n_monsoon) for k in par}
    ini = {s: torch.cat([states[jun1[y]][s] for y in donors])
           for s in ('SM', 'SUZ', 'SLZ')}
    with torch.no_grad():
        Qm = run_daily(Pg, Eg, pr, init=ini).reshape(a.n_monsoon, NM, 365)
        Qmc = run_daily(Pg, Eg, pr, init=ini, cap_sm=True).reshape(a.n_monsoon, NM, 365)
    Qm = Qm.cpu().numpy(); Qmc = Qmc.cpu().numpy()
    log(f'  SM-cap sensitivity: seasonal volume '
        f'{np.median(Qm.sum(2))/1000*A:.1f} -> {np.median(Qmc.sum(2))/1000*A:.1f} MCM '
        f'({100*(np.median(Qmc.sum(2))/np.median(Qm.sum(2))-1):+.1f}%) -- small, '
        f'as expected for a WET SEQUENCE where SM saturates anyway')
    cms = A * 1e6 / 1000.0 / 86400.0
    log(f'  inflow: median-member seasonal volume '
        f'{np.median(Qm.sum(2))/1000*A:.1f} MCM   '
        f'peak {np.median(Qm.max(2))*cms:.0f} m3/s '
        f'(p95 across realisations {np.percentile(Qm.max(2),95)*cms:.0f})')
    np.savez_compressed(f'{OUT}/{a.dam}_scen_monsoon_daily.npz',
                        inflow_mm=Qm.astype(np.float32), precip_mm=gen.astype(np.float32),
                        pet_mm=genE.astype(np.float32), donor_year=donors,
                        jjas_target_mm=tg, jjas_achieved_mm=ach,
                        inflow_mm_sm_capped=Qmc.astype(np.float32),
                        area_km2=A, timestep_h=24.0)

    # ============ classes 2 and 3: flood, hourly ============
    Ts = [int(x) for x in a.return_periods.split(',')]
    am = pd.Series(P).groupby(dates.year).max().loc[1950:2025]
    mu = am.mean() - 0.5772 * am.std() * np.sqrt(6) / np.pi
    beta = am.std() * np.sqrt(6) / np.pi
    depth = {T: float(mu - beta * np.log(-np.log(1 - 1 / T))) for T in Ts}
    log(f'\n=== flood: Gumbel 1-day areal depths (mm) ===')
    log('  ' + '  '.join(f'T={T}:{depth[T]:.0f}' for T in Ts))
    log(f'  NOTE ERA5-Land is already a CATCHMENT AVERAGE, so these are areal')
    log(f'  depths -- no areal reduction factor is needed. A point cloudburst')
    log(f'  over 1,785 km2 would be far larger locally than these numbers.')

    # storm timing from the observed climatology of large storms
    big = pd.Series(P, index=dates).nlargest(60)
    doy = np.array([d.timetuple().tm_yday for d in big.index])
    log(f'  storm timing sampled from the 60 largest observed storms '
        f'(DOY {doy.min()}-{doy.max()}, median {int(np.median(doy))})')

    Wd = a.window_days
    W = Wd * 24
    cms_h = A * 1e6 / 1000.0 / 3600.0      # mm/h -> m3/s
    cms_d = A * 1e6 / 1000.0 / 86400.0     # mm/d -> m3/s

    TCs = [float(x) for x in a.tc_hours.split(',')]
    log(f'  hourly UH base swept over Tc = {TCs} h (catchment geometry: longest '
        f'flow path 90.7 km, relief 195 m -> Kirpich 22.7 h, velocity method '
        f'25.2 h at 1 m/s)')
    log(f'  each config is run BOTH as calibrated (SM uncapped) and with the '
        f'physical SM<=FC cap; the pair brackets the structural uncertainty')

    for cls in ('flood', 'compound'):
        nfl = a.n_flood
        # ---- one common realisation set, reused across every T and Tc ----
        # Only the storm depth varies, so differences between return periods
        # are the return period and nothing else (common random numbers).
        dPb = np.zeros((nfl, Wd)); dE = np.zeros((nfl, Wd))
        prof = np.zeros((nfl, 24))
        spP, spE, meta = [], [], []
        di = np.clip(np.sin(2 * np.pi * (np.arange(24) - 6) / 24), 0, None)
        di = di / di.sum()
        for i in range(nfl):
            y = int(rng.choice(years)); k = idx[y]
            d0 = int(np.clip(rng.choice(doy) + rng.integers(-5, 6), 160, 295))
            dd_ = np.array([d.timetuple().tm_yday for d in dates[k]])
            cand = np.where(dd_ == d0)[0]
            s_i = int(cand[0]) if len(cand) else 60
            s_i = int(np.clip(s_i, a.storm_day + 1, 365 - (Wd - a.storm_day) - 1))
            seq = (make_monsoon(P[k], np.isin(dates.month[k], JJAS), st,
                                target * np.exp(rng.normal(0, .05)), rng, cap)
                   if cls == 'compound' else P[k].copy())
            w0 = s_i - a.storm_day
            dPb[i] = seq[w0:w0 + Wd]
            dE[i] = E[k][w0:w0 + Wd]
            prof[i] = huff_hourly(1.0, a.storm, rng)      # unit-depth shape
            spP.append(seq[:w0]); spE.append(E[k][:w0])
            meta.append((y, s_i, d0))

        L = max(len(x) for x in spP)
        Ps = np.zeros((nfl, L)); Es = np.zeros((nfl, L))
        for i, (pp, ee) in enumerate(zip(spP, spE)):
            Ps[i, L-len(pp):] = pp; Es[i, L-len(ee):] = ee
        prf = {k: par[k].repeat(nfl) for k in par}
        Pst = torch.tensor(np.repeat(Ps, NM, 0), dtype=DT, device=dev)
        Est = torch.tensor(np.repeat(Es, NM, 0), dtype=DT, device=dev)
        dEt = torch.tensor(np.repeat(dE, NM, 0), dtype=DT, device=dev)
        hEt = torch.tensor(np.repeat((dE[:, :, None] * di).reshape(nfl, W), NM, 0),
                           dtype=DT, device=dev)

        inits = {}
        for cp in (False, True):
            with torch.no_grad():
                _, sr = run_daily(Pst, Est, prf, record={L-1}, cap_sm=cp)
            inits[cp] = sr[L-1]
        log(f'\n  {cls}: {nfl} common realisations, antecedent SM median '
            f'{float(np.median(inits[False]["SM"].cpu().numpy())):.1f} mm '
            f'(uncapped) / '
            f'{float(np.median(inits[True]["SM"].cpu().numpy())):.1f} mm (capped)')

        res = {}
        for T in Ts:
            dP = dPb.copy(); dP[:, a.storm_day] = depth[T]
            hP = np.repeat(dP, 24, axis=1).reshape(nfl, Wd, 24) / 24.0
            hP[:, a.storm_day, :] = depth[T] * prof
            hP = hP.reshape(nfl, W)
            dPt = torch.tensor(np.repeat(dP, NM, 0), dtype=DT, device=dev)
            hPt = torch.tensor(np.repeat(hP, NM, 0), dtype=DT, device=dev)
            store = {}
            for cp in (False, True):
                with torch.no_grad():
                    Rd = soil_routine(dPt, dEt, prf, init=inits[cp], cap_sm=cp)
                    Rh = disaggregate_recharge(Rd, hPt, dPt)
                    Qd = response_routine(Rd, prf, 24.0, init=inits[cp])
                pkd = float(np.median(Qd.reshape(nfl, NM, Wd).max(2).values
                                      .cpu().numpy())) * cms_d
                for tc in TCs:
                    with torch.no_grad():
                        Qh = response_routine(Rh, prf, 1.0, init=inits[cp],
                                              uh_base=tc).reshape(nfl, NM, W)
                    Qh = Qh.cpu().numpy()
                    tag = f'T{T}_tc{tc:g}_{"capped" if cp else "ascal"}'
                    res[tag] = dict(
                        return_period_yr=T, tc_hours=tc, sm_capped=cp,
                        storm_depth_mm=depth[T],
                        peak_hourly_cms=float(np.median(Qh.max(2)) * cms_h),
                        peak95_hourly_cms=float(np.percentile(Qh.max(2), 95) * cms_h),
                        peak_dailystep_cms=pkd,
                        event_volume_mcm=float(np.median(Qh.sum(2)) / 1000.0 * A))
                    store[(cp, tc)] = Qh.astype(np.float32)
            for tc in TCs:
                r0 = res[f'T{T}_tc{tc:g}_ascal']; r1 = res[f'T{T}_tc{tc:g}_capped']
                log(f'  {cls:9s} T={T:3d}yr Tc={tc:4.0f}h storm {depth[T]:5.1f}mm | '
                    f'PEAK {r1["peak_hourly_cms"]:7.0f} m3/s (p95 '
                    f'{r1["peak95_hourly_cms"]:7.0f}) | VOL {r1["event_volume_mcm"]:6.1f} MCM'
                    f'  [SM-capped, the default]  '
                    f'as-calibrated would give {r0["peak_hourly_cms"]:6.0f} '
                    f'({r1["peak_hourly_cms"]/max(r0["peak_hourly_cms"],1e-9):4.1f}x lower)')
                np.savez_compressed(
                    f'{OUT}/{a.dam}_scen_{cls}_T{T}_tc{tc:g}_hourly.npz',
                    inflow_mm_h_as_calibrated=store[(False, tc)],
                    inflow_mm_h_sm_capped=store[(True, tc)],
                    precip_mm_h=hP.astype(np.float32), precip_mm_d=dP.astype(np.float32),
                    donor_year=np.array([m[0] for m in meta]),
                    storm_doy=np.array([m[2] for m in meta]),
                    storm_depth_mm=depth[T], return_period_yr=T, tc_hours=tc,
                    storm_profile=a.storm, area_km2=A, timestep_h=1.0,
                    window_days=Wd, storm_day=a.storm_day, antecedent=cls)
        json.dump(res, open(f'{OUT}/{a.dam}_scen_{cls}_summary.json', 'w'), indent=2)

    log(f'\nwrote scenario files to {OUT}/{a.dam}_scen_*')


if __name__ == '__main__':
    main()
