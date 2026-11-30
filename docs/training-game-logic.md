# Reproducible training with uncertainty

## What the operator does

1. Open Aji 4. Challenge mode chooses an unseen saved flood. The event name stays
   hidden in the interface until the debrief; practice events remain selectable.
2. Read the observed inflow and the saved-case outlook. Shading is the range of
   selected case hydrographs; the line is their pointwise median. Peak magnitude
   and timing cards show the ranges of individual case peaks.
3. Choose one of three model gate-group settings and Execute. The choice stays
   fixed for this saved hydraulic run. Actual hydrographs reveal only observations
   up to the current model hour, then show the full event in the debrief.
4. Review one peak-exposure total and its village distribution. The village rows
   use the same model frame as the headline peak, not separate village peaks.
   The final window includes no scenario comparisons or explanatory paragraphs.
   Replay repeats the event and outlook; New challenge draws a new seed. Drawing
   the same event again is possible because the library has only ten families.

## Reproducibility

`POST /api/v1/runs` with `{ "seed": 42 }` creates a challenge. Without a seed the
server generates an unsigned 32-bit seed. Event selection hashes
`aji4-challenge-v1:<seed>` and indexes the sorted event IDs. Gate choice does not
affect the draw. Given the same library, seed, mode, actions and time increments,
hydraulic outcomes are reproducible. Weather decoration is not part of this claim.
An explicit `flood` creates practice mode. Replay practice with both flood and seed.

Blind mode is a learning aid, not examination security: the browser needs the
scenario ID to load public hydraulic assets, so developer tools can reveal it.

## Selecting cases without future information

For each library event, compare its unscaled reservoir-inflow observations from
model hour 0 through decision hour 10 against the exercise's observed prefix.
Rank by prefix RMSE, retain the three closest, and retain every tie at the cutoff.
Selection never uses future inflow, peak, gate setting, flood depths or outcomes.
This deliberately transparent selection rule is a training design choice, not a
calibrated statistical forecast. At hour 10 several supplied inflows are identical.

Every selected case uses its own complete supplied HEC-RAS run and initial
conditions. We do not scale a hydrograph and reuse an unrelated inundation map,
splice runs together, or generate random depths. The actual selected event is
among the library candidates; this is not held-out predictive validation.

The range is **not** a probability interval. Case counts, medians and ties are
not event frequencies, return periods or estimates of expected real-world risk.
The original held-out prototype remains available via `/hydrograph/predict`;
its evaluation does not validate the saved-case outlook used in training rounds.

## Decision table and review

Each event has three rows, one per supported fixed-gate setting. The table uses
hours 10–90 and a 0.1 m training exposure threshold, not a fatality threshold.

* Peak exposure: maximum simultaneous population in covered wet population cells.
  The compact final table uses each village's exposure at that global peak frame.
  Whole-person display rounding is allocated across villages so rows add up to
  the rounded total. Full-precision calculations remain unchanged.
* Ever exposed: sum the population of each covered cell that is wet at least once;
  do not add people repeatedly across frames.
* Exposure person-hours: left-sample exposure times the 0.5-hour intervals. The
  final sample adds no time. This is a duration measure, not additional people.
* First village exposure: first sampled hour a populated, covered cell crosses
  the threshold; it is not exact arrival time between samples.
* Maximum depth: maximum at mapped population-cell centres, not an estimate for
  every location in the village.
* Unknown population: residents outside the hydraulic mesh. Never treat them as
  safe, dry or zero. Initial exposure is reported and cannot all be attributed to
  the player's choice.

For each setting the stress test reports minimum/maximum peak exposure across
the cases selected at decision time, and its largest excess over the lowest
exposure setting **within each case**. All settings use the same cases; ties
remain ties. These are downstream exposure comparisons. There is no combined
safety score, optimal dam-operation recommendation or luck-adjusted certification.
Reservoir safety, storage–elevation curves, evacuation and fatalities stay outside
this implementation. There is no additional physical gate mapping or mid-run
gate-operation capability.

`GET /api/v1/training/decision-table` returns all 30 rows, with village detail.
Detailed comparisons remain in the API; the final window only shows the total
and village table. Generate the compact CSV from the same calculations:

```sh
python scripts/export_training_decisions.py
```

## Research informing the design

These references motivate the architecture; their parameters and validation do
not transfer automatically to Aji 4. No stochastic MPC solver has been implemented.

* [Ficchi et al. (2016), deterministic and ensemble reservoir control](https://research-information.bris.ac.uk/ws/files/71666157/WRENG_1776_Revised_Optimal_operation_multi_reservoir_Seine_River_basin_deterministic_ensemble_forecasts.pdf).
* [Cestari et al. (2023), scenario-based reservoir MPC](https://arxiv.org/abs/2309.00373).
* [USACE HEC-WAT deterministic and flood-risk simulations](https://www.hec.usace.army.mil/confluence/watdocs/watug/simulations).
* [den Haan et al. (2020), Virtual River learning through model feedback](https://doi.org/10.1016/j.envsoft.2020.104855).

A larger calibrated library, validated forecast-error representation, approved
operating rules and missing reservoir inputs are needed before making operational
safety recommendations or attaching real-world probabilities to these exercises.
