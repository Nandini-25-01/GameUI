"""Event-wise holdout; never split the same flood across train/test gate settings."""
import json
from .engine import SCENARIOS, START, hydrograph, forecast

def evaluate():
    results = []
    for flood in sorted({s['flood'] for s in SCENARIOS.values()}):
        scenario = next(s for s in SCENARIOS.values() if s['flood'] == flood)
        rows = hydrograph(scenario['id'])
        for cutoff in (10, 30, 45):
            observed = [{'hour': r['hour'], 'inflowM3s': r['reservoir_inflow_m3s']}
                        for r in rows if START <= r['hour'] <= cutoff]
            predicted = forecast(observed, exclude_flood=flood)
            truth = [r for r in rows if r['hour'] > cutoff]
            mae = sum(abs(p['inflowM3s'] - r['reservoir_inflow_m3s']) for p, r in zip(predicted['points'], truth)) / len(truth)
            baseline = sum(abs(observed[-1]['inflowM3s'] - r['reservoir_inflow_m3s']) for r in truth) / len(truth)
            peak = max(truth, key=lambda r: r['reservoir_inflow_m3s'])
            results.append({'heldOutFlood': flood, 'asOfHour': cutoff, 'maeM3s': round(mae, 2),
                'persistenceMaeM3s': round(baseline, 2),
                'peakErrorM3s': round(abs(predicted['peakM3s'] - peak['reservoir_inflow_m3s']), 2),
                'peakTimingErrorHours': abs(predicted['peakHour'] - peak['hour'])})
    return {'method': 'Leave one whole flood family out; 9 independent training events per fold', 'results': results}

if __name__ == '__main__':
    print(json.dumps(evaluate(), indent=2))
