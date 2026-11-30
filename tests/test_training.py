import unittest
from copy import deepcopy
from unittest.mock import patch

import numpy as np
from fastapi.testclient import TestClient
from backend import engine
from backend.app import app


class TrainingTests(unittest.TestCase):
    def test_seed_replay_and_gate_independence(self):
        first = engine.initial_exercise(seed=42, groups=1)
        replay = engine.initial_exercise(seed=42, groups=1)
        self.assertEqual(first, replay)
        self.assertEqual(first['flood'], engine.initial_exercise(seed=42, groups=3)['flood'])
        self.assertEqual(first['exerciseMode'], 'challenge')
        self.assertEqual(engine.initial_exercise('S303', seed=42)['exerciseMode'], 'practice')
        self.assertGreater(len({engine.exercise_event(i) for i in range(100)}), 5)
        for bad in (-1, True, 2**32, 1.5):
            with self.assertRaises(ValueError): engine.initial_exercise(seed=bad)
        for _ in range(12):
            first = engine.next_state(first, {}, 5)
            replay = engine.next_state(replay, {}, 5)
        for _ in range(6):
            first = engine.next_state(first, {}, 5)
            replay = engine.next_state(replay, {}, 5)
        self.assertEqual(engine.snapshot(first), engine.snapshot(replay))

    def test_analogue_selection_cannot_read_future_for_ranking(self):
        engine.exercise_outlook.cache_clear()
        baseline = deepcopy(engine.exercise_outlook('S303'))
        self.assertGreaterEqual(baseline['caseCount'], 3)
        self.assertEqual(baseline['prefixRmseM3s'], [0.0] * baseline['caseCount'])
        original = engine.hydrograph
        def changed(scenario_id):
            rows = deepcopy(original(scenario_id))
            for row in rows:
                if row['hour'] > engine.START:
                    row['reservoir_inflow_m3s'] += 100000 if scenario_id.startswith('S053') else 1
            return rows
        engine.exercise_outlook.cache_clear()
        try:
            with patch.object(engine, 'hydrograph', changed):
                result = engine.exercise_outlook('S303')
            self.assertEqual(result['caseIds'], baseline['caseIds'])
            self.assertEqual(result['prefixRmseM3s'], baseline['prefixRmseM3s'])
            self.assertNotEqual(result['peakRangeM3s'], baseline['peakRangeM3s'])
        finally:
            engine.exercise_outlook.cache_clear()

    def test_decision_table_matches_depths_without_counting_people_twice(self):
        scenario = 'S303_3gates'
        row = engine.comparison(scenario)
        cells = [p for p in engine.population_mapping() if p['meshCell'] >= 0]
        weights = np.array([p['population'] for p in cells])
        wet = engine.depths(scenario)[engine.frame_at(engine.START):, [p['meshCell'] for p in cells]] >= 10
        total = wet @ weights
        self.assertAlmostEqual(row['peakExposedPopulation'], float(total.max()))
        peak_index = int(total.argmax())
        self.assertEqual(row['peakExposureHour'], engine.START + peak_index * .5)
        self.assertAlmostEqual(sum(v['exposedAtPeakPopulation'] for v in row['villages']), row['peakExposedPopulation'])
        for village in row['villages']:
            mask = np.array([p['villageId'] == village['id'] for p in cells])
            self.assertAlmostEqual(village['exposedAtPeakPopulation'], float(wet[peak_index, mask] @ weights[mask]))
        self.assertAlmostEqual(row['everExposedPopulation'], float(weights[wet.any(axis=0)].sum()))
        self.assertLessEqual(row['everExposedPopulation'], sum(weights))
        self.assertAlmostEqual(row['exposurePersonHours'], float(total[:-1].sum() * .5))
        self.assertAlmostEqual(row['everExposedPopulation'], sum(v['everExposedPopulation'] for v in row['villages']))
        self.assertGreater(row['unknownPopulation'], 1100)
        self.assertGreaterEqual(row['everExposedPopulation'], row['peakExposedPopulation'] - 1e-6)
        for village in row['villages']:
            self.assertTrue(village['firstExposureHour'] is None or engine.START <= village['firstExposureHour'] <= engine.END)

    def test_stress_test_uses_same_cases_for_every_setting_and_no_probabilities(self):
        result = engine.library_review('S303')
        self.assertEqual([c['flood'] for c in result['cases']], engine.exercise_outlook('S303')['caseIds'])
        self.assertIsNone(result['probabilities'])
        self.assertIsNone(result['overallSafetyRating'])
        for setting in result['settings']:
            peaks = [case['settings'][setting['gateGroups'] - 1]['peakExposedPopulation'] for case in result['cases']]
            self.assertEqual(setting['minPeakExposedPopulation'], min(peaks))
            self.assertEqual(setting['maxPeakExposedPopulation'], max(peaks))
            self.assertGreaterEqual(setting['maxExcessExposedPopulation'], 0)

    def test_api_blind_round_replay_and_debrief_contract(self):
        with TestClient(app) as client:
            response = client.post('/api/v1/runs', json={'seed': 42})
            self.assertEqual(response.status_code, 200)
            run = response.json()
            self.assertNotIn('caseIds', run['forecast'])
            self.assertNotIn('decisionReview', run['state'])
            self.assertNotIn('comparison', run['state'])
            self.assertEqual(run['forecast']['kind'], 'library_outlook')
            replay = client.post('/api/v1/runs', json={'seed': 42}).json()
            self.assertEqual(run['state'], replay['state'])
            self.assertEqual(run['forecast'], replay['forecast'])
            version = 0
            for index in range(7):
                step = client.post(f"/api/v1/runs/{run['runId']}/step", json={
                    'expectedVersion': version, 'dtSeconds': 0 if index == 0 else 5,
                    'action': {'execute': True, 'gateGroups': 2} if index == 0 else {}})
                self.assertEqual(step.status_code, 200)
                state = step.json()['state']; version = state['version']
            self.assertEqual(state['phase'], 'DEBRIEF')
            self.assertEqual(len(state['comparison']), 3)
            self.assertGreaterEqual(state['decisionReview']['caseCount'], 3)
            self.assertIsNone(state['fatalities'])
            table = client.get('/api/v1/training/decision-table').json()
            self.assertEqual(len(table['rows']), 30)
            for body in ({'seed': -1}, {'seed': True}, {'seed': 2**32}, {'flood': 'unknown'}):
                self.assertEqual(client.post('/api/v1/runs', json=body).status_code, 422)


if __name__ == '__main__': unittest.main()
