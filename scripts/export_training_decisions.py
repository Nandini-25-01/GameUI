#!/usr/bin/env python3
"""Export all supplied event/setting combinations; no probabilities or safety score."""
import csv
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
from backend.engine import SCENARIOS, decision_table


def export(output):
    fields = ['flood', 'scenarioId', 'gateGroups', 'peakReleaseM3s', 'initialExposedPopulation',
              'peakExposedPopulation', 'everExposedPopulation', 'exposurePersonHours',
              'unknownPopulation', 'thresholdM']
    rows = [row for event in sorted({s['flood'] for s in SCENARIOS.values()}) for row in decision_table(event)]
    with output.open('w', newline='') as stream:
        writer = csv.DictWriter(stream, fieldnames=fields, extrasaction='ignore', lineterminator='\n')
        writer.writeheader(); writer.writerows(rows)
    print(f'Exported {len(rows)} hydraulic comparisons to {output}')


if __name__ == '__main__':
    export(Path(sys.argv[1]) if len(sys.argv) > 1 else ROOT / 'docs/training-decision-table.csv')
