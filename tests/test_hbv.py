import unittest

from fastapi.testclient import TestClient

from backend.aji4_drainage import DRAINAGE_FILE
from backend.app import app
from backend.hbv import DEFAULT_EVENT, catalogue, supports_custom_storms


class HBVTests(unittest.TestCase):
    client = TestClient(app)
    location = {'longitude': 70.68, 'latitude': 22.49}

    @unittest.skipUnless(DRAINAGE_FILE.is_file(), 'Aji IV drainage grid is absent')
    def test_runoff_map_returns_a_route_without_an_inflow_forecast(self):
        response = self.client.post('/api/v1/runoff-path', json=self.location)
        self.assertEqual(response.status_code, 200)
        self.assertEqual(set(response.json()), {'runoffPath'})
        self.assertGreater(len(response.json()['runoffPath']), 20)
        outside = self.client.post('/api/v1/runoff-path', json={'longitude': 0, 'latitude': 0})
        self.assertEqual(outside.json(), {'runoffPath': None})

    @unittest.skipUnless(catalogue(), 'Optional Aji IV HBV package is absent')
    def test_design_preview_preserves_the_package_curve_when_rain_is_placed(self):
        catalogue_response = self.client.get('/api/v1/hbv/scenarios').json()
        self.assertEqual(len(catalogue_response['events']), 8)
        path = f'/api/v1/hbv/scenarios/{catalogue_response["defaultEvent"]}'
        preview = self.client.get(path).json()
        placed = self.client.post(f'{path}/preview', json=self.location).json()
        self.assertEqual(preview['id'], DEFAULT_EVENT)
        self.assertAlmostEqual(preview['peakM3s'], 2938.2)
        self.assertEqual(preview['points'], placed['points'])
        self.assertGreater(len(placed['runoffPath']), 20)
        self.assertGreater(preview['hoursToPeak'], 0)

    @unittest.skipUnless(supports_custom_storms(), 'Optional HBV calibration archive is absent')
    def test_custom_preview_uses_the_calibrated_ensemble(self):
        storm = {**self.location, 'intensityMmHr': 62}
        result = self.client.post('/api/v1/hbv/from-rainfall', json=storm).json()
        self.assertGreater(result['peakM3s'], 0)
        self.assertTrue(all(p['p10M3s'] <= p['inflowM3s'] <= p['p90M3s'] for p in result['points']))
        self.assertGreater(len(result['runoffPath']), 1)
        zero = self.client.post('/api/v1/hbv/from-rainfall', json={**storm, 'intensityMmHr': 0}).json()
        self.assertEqual(zero['peakM3s'], 0)
        self.assertIsNone(zero['runoffPath'])

    @unittest.skipUnless(catalogue(), 'Optional Aji IV HBV package is absent')
    def test_preview_requests_do_not_change_training_runs(self):
        def run(mode):
            response = self.client.post('/api/v1/runs', json={'seed': 42, **mode})
            self.assertEqual(response.status_code, 200)
            return response.json()['state'], response.json()['forecast']

        modes = ({}, {'flood': 'S303'})
        original = [run(mode) for mode in modes]
        preview = self.client.post(f'/api/v1/hbv/scenarios/{DEFAULT_EVENT}/preview', json=self.location)
        self.assertEqual(preview.status_code, 200)
        self.assertEqual(original, [run(mode) for mode in modes])
        self.assertEqual(self.client.post('/api/v1/runs', json={'hbvEvent': DEFAULT_EVENT}).status_code, 422)


if __name__ == '__main__':
    unittest.main()
