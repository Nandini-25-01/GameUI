import unittest
from copy import deepcopy
from math import dist
from backend.engine import (SCENARIOS, START, END, depths, exposure, initial_state,
                            next_state, snapshot, forecast, hydrograph, population_mapping)
from backend.app import (Step, CreateRun, RainfallForecastRequest, create, step, get_run,
                         predict_from_rainfall)
from fastapi import HTTPException
from pydantic import ValidationError

class BackendTests(unittest.TestCase):
    def test_exact_depth_and_population_conservation(self):
        villages = exposure('S303_3gates', 120)
        for v in villages:
            self.assertAlmostEqual(v['coveredPopulation'] + v['unknownPopulation'], v['populationEstimate'], places=5)
            self.assertLessEqual(v['exposedPopulation'], v['coveredPopulation'])
            self.assertIsNone(v['casualties'])
        self.assertEqual(len(population_mapping()), 1212)
        self.assertGreater(sum(v['unknownPopulation'] for v in villages), 1100)
        v = villages[0]
        samples = [p for p in population_mapping() if p['villageId'] == v['id'] and p['meshCell'] >= 0]
        expected = sum(p['population'] for p in samples if depths('S303_3gates')[120,p['meshCell']] >= 10)
        self.assertAlmostEqual(v['exposedPopulation'], expected)

    def test_shared_clock_pause_actions_and_full_horizon(self):
        original = initial_state('S303')
        held = next_state(original, {}, 5)
        self.assertEqual(original['version'], 0)
        self.assertEqual(held['hour'], START)
        playing = next_state(held, {'gateGroups': 1, 'execute': True}, 0)
        paused = next_state(playing, {'paused': True}, 5)
        self.assertEqual(paused['hour'], START)
        playing = next_state(paused, {'paused': False}, 5)
        with self.assertRaises(ValueError): next_state(playing, {'gateGroups': 2}, 0)
        for _ in range(5): playing = next_state(playing, {}, 5)
        self.assertEqual(playing['hour'], END)
        view = snapshot(playing)
        self.assertEqual(view['frame'], 180)
        self.assertEqual(view['scenarioId'], 'S303_1gate')
        self.assertEqual(len(view['comparison']), 3)
        self.assertIsNone(view['fatalities'])
        expected = next(c for c in view['comparison'] if c['gateGroups'] == 1)
        self.assertAlmostEqual(view['peakExposedPopulation'], expected['peakExposedPopulation'])

    def test_version_conflicts_do_not_advance_twice(self):
        run = create(CreateRun(flood='S053'))
        request = Step(expectedVersion=0, dtSeconds=1)
        first = step(run['runId'], request)
        with self.assertRaises(HTTPException) as error: step(run['runId'], request)
        self.assertEqual(error.exception.status_code, 409)
        self.assertEqual(get_run(run['runId'])['state']['version'], first['state']['version'])

    def test_validation(self):
        for args in [{'expectedVersion': 0, 'dtSeconds': 9}, {'expectedVersion': -1},
                     {'expectedVersion': 0, 'action': {'gateGroups': 0}},
                     {'expectedVersion': 0, 'dtSeconds': float('nan')}]:
            with self.assertRaises(ValidationError): Step(**args)
        with self.assertRaises(ValueError): initial_state('made-up')

    def test_forecast_holds_entire_event_out(self):
        rows = hydrograph('S303_3gates')
        observed = [{'hour': r['hour'], 'inflowM3s': r['reservoir_inflow_m3s']} for r in rows if START <= r['hour'] <= 30]
        output = forecast(observed, exclude_flood='S303')
        self.assertEqual(output['trainingEvents'], 9)
        self.assertNotIn('S303', output['matchedTemplates'])
        self.assertTrue(all(p['hour'] > 30 and p['inflowM3s'] >= 0 for p in output['points']))
        self.assertEqual(output, forecast(deepcopy(observed), exclude_flood='S303'))
        changed = deepcopy(observed); changed[-1]['inflowM3s'] *= 3
        self.assertNotEqual(output['points'], forecast(changed, exclude_flood='S303')['points'])
        with self.assertRaises(ValueError): forecast([{'hour': 90, 'inflowM3s': 1}])
        with self.assertRaises(ValueError): forecast([observed[0], observed[0]])

    def test_rainfall_forecast_responds_to_intensity_duration_and_location(self):
        storm = {'longitude': 70.68, 'latitude': 22.49, 'intensityMmHr': 62}
        forecast = predict_from_rainfall(RainfallForecastRequest(**storm))
        stronger = predict_from_rainfall(RainfallForecastRequest(**{**storm, 'intensityMmHr': 124}))
        longer = predict_from_rainfall(RainfallForecastRequest(**storm, durationHours=6))
        farther = predict_from_rainfall(RainfallForecastRequest(**{**storm, 'longitude': 70.89, 'latitude': 22.25}))
        edge = predict_from_rainfall(RainfallForecastRequest(**{**storm, 'longitude': 70.52, 'latitude': 22.69}))
        self.assertAlmostEqual(stronger['peakM3s'], 2 * forecast['peakM3s'])
        self.assertGreater(longer['hoursToPeak'], forecast['hoursToPeak'])
        self.assertGreater(farther['hoursToPeak'], forecast['hoursToPeak'])
        self.assertLess(edge['catchmentOverlapKm2'], forecast['catchmentOverlapKm2'])
        self.assertLess(edge['peakM3s'], forecast['peakM3s'])

    def test_rainfall_forecast_peak_and_runoff_volume(self):
        result = predict_from_rainfall(RainfallForecastRequest(longitude=70.68, latitude=22.49, intensityMmHr=62))
        points = result['points']
        self.assertEqual(points[0], {'hour': 0, 'inflowM3s': 0})
        peak = max(points, key=lambda point: point['inflowM3s'])
        self.assertEqual(peak['hour'], result['hoursToPeak'])
        self.assertEqual(peak['inflowM3s'], result['peakM3s'])
        self.assertLess(points[-1]['inflowM3s'], result['peakM3s'] * .001)
        routed_volume = sum((b['hour'] - a['hour']) * 1800 * (a['inflowM3s'] + b['inflowM3s'])
                            for a, b in zip(points, points[1:]))
        self.assertAlmostEqual(routed_volume / result['runoffVolumeM3'], 1, places=2)

    def test_observation_path_follows_terrain_from_the_storm_to_the_gates(self):
        result = predict_from_rainfall(RainfallForecastRequest(longitude=70.68, latitude=22.49, intensityMmHr=62))
        path = result['runoffPath']
        self.assertGreater(len(path), 20)
        self.assertEqual(path[-1], (70.48465074, 22.71558032))
        self.assertLess(dist(path[0], (70.68, 22.49)), .03)
        self.assertGreater(sum(dist(a, b) for a, b in zip(path, path[1:])), 1.2 * dist(path[0], path[-1]))

    def test_no_runoff_and_invalid_rainfall_inputs(self):
        storm = {'longitude': 70.68, 'latitude': 22.49, 'intensityMmHr': 62}
        for inputs in ({'intensityMmHr': 0}, {'longitude': 71.2}):
            result = predict_from_rainfall(RainfallForecastRequest(**{**storm, **inputs}))
            self.assertIsNone(result['hoursToPeak'])
            self.assertIsNone(result['runoffPath'])
            self.assertEqual(result['runoffVolumeM3'], 0)
            self.assertTrue(all(p['inflowM3s'] == 0 for p in result['points']))
        for inputs in ({'latitude': 91}, {'intensityMmHr': -1}, {'intensityMmHr': float('inf')},
                       {'durationHours': 0}, {'radiusKm': 51}, {'unit': 'ft'}):
            with self.assertRaises(ValidationError):
                RainfallForecastRequest(**{**storm, **inputs})

if __name__ == '__main__': unittest.main()
