"""Run with python3 -m unittest discover -s tests -p 'test_road_topology.py'."""
import importlib.util
import json
from pathlib import Path
import unittest

ROOT = Path(__file__).resolve().parents[1]
spec = importlib.util.spec_from_file_location('roads', ROOT/'scripts/extract_aji4_roads.py')
roads = importlib.util.module_from_spec(spec)
spec.loader.exec_module(roads)


class RoadTopologyTests(unittest.TestCase):
    def test_real_edges_are_original_osm_connections(self):
        raw = json.loads((ROOT/'data/aji4/roads/osm_raw.json').read_text())
        graph, features, summary = roads.build(raw)
        ways = {str(e['id']): e for e in raw['elements'] if e['type'] == 'way'}
        nodes = {n['id'] for n in graph['nodes']}
        self.assertGreater(summary['edgeCount'], 0)
        for e in graph['edges']:
            self.assertIn(e['from'], nodes); self.assertIn(e['to'], nodes)
            sequence = list(map(str, ways[e['wayId']]['nodes']))
            self.assertIn((e['from'], e['to']), list(zip(sequence, sequence[1:])))
            self.assertGreater(e['lengthM'], 0)
        self.assertEqual(len({a['componentId'] for a in summary['villageAnchors']}), 1)
        self.assertTrue(all(not a['accessVerified'] for a in summary['villageAnchors']))

    def test_crossing_lines_are_not_joined_without_shared_osm_nodes(self):
        raw = {'elements': [
            {'type':'node','id':1,'lon':70.45,'lat':22.70},
            {'type':'node','id':2,'lon':70.47,'lat':22.72},
            {'type':'node','id':3,'lon':70.45,'lat':22.72},
            {'type':'node','id':4,'lon':70.47,'lat':22.70},
            {'type':'way','id':10,'nodes':[1,2],'tags':{'highway':'residential','bridge':'yes','oneway':'-1'}},
            {'type':'way','id':20,'nodes':[3,4],'tags':{'highway':'residential'}},
            {'type':'relation','id':30,'tags':{'type':'restriction','restriction':'no_left_turn'},
             'members':[{'type':'way','ref':10,'role':'from'},{'type':'node','ref':99,'role':'via'},{'type':'way','ref':20,'role':'to'}]}
        ]}
        graph, _, summary = roads.build(raw)
        self.assertEqual(summary['componentCount'], 2)
        self.assertEqual(summary['nodeCount'], 4)
        self.assertEqual(graph['edges'][0]['motorDirection'], 'reverse')
        self.assertEqual(graph['edges'][0]['footDirection'], 'both')
        self.assertFalse(graph['turnRestrictions'][0]['referencesComplete'])

    def test_incomplete_downloads_fail_instead_of_building_partial_graphs(self):
        with self.assertRaises(ValueError): roads.build({'remark':'runtime error: timeout', 'elements':[]})
        with self.assertRaises(ValueError):
            roads.build({'elements':[{'type':'way','id':10,'nodes':[1,2],'tags':{'highway':'residential'}}]})

    def test_saved_graph_and_public_copy_match(self):
        original = json.loads((ROOT/'data/aji4/roads/graph.json').read_text())
        served = json.loads((ROOT/'public/data/aji4/roads_graph.json').read_text())
        self.assertEqual(original, served)
        self.assertEqual(original['provenance']['osmBaseTimestamp'],
                         json.loads((ROOT/'data/aji4/roads/osm_raw.json').read_text())['osm3s']['timestamp_osm_base'])


if __name__ == '__main__': unittest.main()
