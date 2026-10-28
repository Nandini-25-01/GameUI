#!/usr/bin/env python3
"""Build a topology-preserving OSM road snapshot; no evacuation routes are inferred.

Offline: python3 scripts/extract_aji4_roads.py
Refresh: python3 scripts/extract_aji4_roads.py --download
"""
import argparse
from collections import Counter, defaultdict, deque
from datetime import datetime, timezone
import hashlib
import json
import math
from pathlib import Path
from urllib.parse import urlencode
from urllib.request import urlopen, Request

ROOT = Path(__file__).resolve().parents[1]
DIRECTORY = ROOT / 'data/aji4/roads'
ENDPOINT = 'https://overpass.kumi.systems/api/interpreter'
BBOX = [70.34, 22.65, 70.56, 22.84]  # west, south, east, north


def distance_m(a, b):
    lon1, lat1 = a; lon2, lat2 = b
    r1, r2 = math.radians(lat1), math.radians(lat2)
    v = math.sin((r2-r1)/2)**2 + math.cos(r1)*math.cos(r2)*math.sin(math.radians(lon2-lon1)/2)**2
    return round(6371000 * 2 * math.asin(min(1, math.sqrt(v))), 3)


def directions(tags):
    # Direction flags refer to the order of nodes in the OSM way. Access is
    # deliberately NOT inferred: the later router must apply mode/access policy.
    raw = tags.get('oneway')
    if raw is None and (tags.get('junction') == 'roundabout' or tags.get('highway') in ['motorway', 'motorway_link']):
        raw = 'yes'
    lookup = {'yes': 'forward', '1': 'forward', 'true': 'forward', '-1': 'reverse',
              'reverse': 'reverse', 'no': 'both', '0': 'both', 'false': 'both', None: 'both'}
    return lookup.get(raw, 'unknown'), lookup.get(tags.get('oneway:foot'), 'unknown')


def write(path, value):
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(value, separators=(',', ':'), ensure_ascii=False, allow_nan=False) + '\n')


def build(raw):
    if raw.get('remark'):
        raise ValueError('Overpass reported an error; refusing a potentially incomplete snapshot: ' + raw['remark'])
    nodes = {str(e['id']): e for e in raw['elements'] if e['type'] == 'node'}
    ways = [e for e in raw['elements'] if e['type'] == 'way' and 'highway' in e.get('tags', {})
            and e['tags'].get('area') != 'yes'
            and e['tags']['highway'] not in ['proposed', 'construction', 'abandoned', 'platform']]
    if not ways: raise ValueError('No road ways returned')
    graph_nodes, edges, features = {}, [], []
    adjacency = defaultdict(set)
    for way in ways:
        ids = [str(n) for n in way['nodes']]
        if any(n not in nodes for n in ids): raise ValueError(f"Incomplete nodes for way {way['id']}")
        tags = way['tags']
        motor_direction, foot_direction = directions(tags)
        coords = [[nodes[n]['lon'], nodes[n]['lat']] for n in ids]
        if len(coords) < 2: continue
        features.append({'type': 'Feature', 'geometry': {'type': 'LineString', 'coordinates': coords},
                         'properties': {'osmWayId': str(way['id']), **tags}})
        for n in ids:
            graph_nodes[n] = {'id': n, 'longitude': nodes[n]['lon'], 'latitude': nodes[n]['lat'],
                              'tags': nodes[n].get('tags', {})}
        for index, (a,b) in enumerate(zip(ids, ids[1:])):
            if a == b: continue
            length = distance_m([nodes[a]['lon'], nodes[a]['lat']], [nodes[b]['lon'], nodes[b]['lat']])
            edges.append({'id': f"{way['id']}:{index}", 'from': a, 'to': b,
                          'wayId': str(way['id']), 'lengthM': length, 'tags': tags,
                          'motorDirection': motor_direction, 'footDirection': foot_direction})
            adjacency[a].add(b); adjacency[b].add(a)
    # Connectivity uses shared OSM node IDs, never apparent line crossings.
    # In particular, crossing bridges and roads are not artificially joined.
    remaining = set(graph_nodes)
    components, membership = [], {}
    while remaining:
        start = min(remaining, key=int)
        queue, component = deque([start]), []
        remaining.remove(start)
        while queue:
            node = queue.popleft(); component.append(node)
            for other in sorted(adjacency[node], key=int):
                if other in remaining: remaining.remove(other); queue.append(other)
        component_id = len(components)
        components.append({'id': component_id, 'nodeCount': len(component)})
        membership.update({n: component_id for n in component})
    for n in graph_nodes: graph_nodes[n]['componentId'] = membership[n]
    way_ids = {str(w['id']) for w in ways}
    restrictions = []
    for e in raw['elements']:
        if e['type'] != 'relation' or e.get('tags', {}).get('type') != 'restriction': continue
        item = {'osmRelationId': str(e['id']), 'tags': e.get('tags', {}), 'members': e.get('members', [])}
        item['referencesComplete'] = all(str(m['ref']) in (way_ids if m['type']=='way' else graph_nodes)
                                         for m in item['members'] if m['type'] in ['node','way'])
        restrictions.append(item)
    villages = json.loads((ROOT/'data/aji4/villages_metadata.json').read_text())
    anchors = []
    for village in villages:
        p = village['coordinates']; point = [p['longitude'], p['latitude']]
        nearest = min(graph_nodes.values(), key=lambda n: distance_m(point, [n['longitude'], n['latitude']]))
        anchors.append({'villageId': village['id'], 'villageName': village['name'], 'nodeId': nearest['id'],
                        'distanceFromCentroidM': distance_m(point, [nearest['longitude'], nearest['latitude']]),
                        'componentId': nearest['componentId'], 'accessVerified': False})
    graph = {'schemaVersion': 1, 'nodes': list(graph_nodes.values()), 'edges': edges,
             'turnRestrictions': restrictions, 'components': components, 'villageAnchors': anchors,
             'routingStatus': 'Topology only; access policy, turn enforcement, shelters and flood constraints not implemented.'}
    summary = {'wayCount': len(features), 'nodeCount': len(graph_nodes), 'edgeCount': len(edges),
               'componentCount': len(components), 'largestComponentNodeCount': max(c['nodeCount'] for c in components),
               'bridgeWayCount': sum(w['tags'].get('bridge', 'no') != 'no' for w in ways),
               'turnRestrictionCount': len(restrictions), 'roadClasses': dict(sorted(Counter(w['tags']['highway'] for w in ways).items())),
               'waysMissingSurface': sum('surface' not in w['tags'] for w in ways),
               'waysMissingMaxspeed': sum('maxspeed' not in w['tags'] for w in ways),
               'waysMissingWidth': sum('width' not in w['tags'] for w in ways), 'villageAnchors': anchors}
    return graph, {'type': 'FeatureCollection', 'features': features}, summary


def main():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument('--download', action='store_true')
    args = p.parse_args()
    raw_path = DIRECTORY/'osm_raw.json'
    query = (DIRECTORY/'query.overpassql').read_text()
    if args.download:
        request = Request(ENDPOINT+'?'+urlencode({'data':query}), headers={'User-Agent':'GameUI-Aji4-research/1.0'})
        with urlopen(request, timeout=120) as response: payload = response.read()
        raw = json.loads(payload)
        build(raw)  # Validate before replacing the previous raw snapshot.
        raw_path.write_bytes(payload)
    raw = json.loads(raw_path.read_text())
    graph, features, summary = build(raw)
    provenance = {'provider':'OpenStreetMap contributors', 'license':'ODbL-1.0',
                  'attributionUrl':'https://www.openstreetmap.org/copyright', 'endpoint':ENDPOINT,
                  'osmBaseTimestamp':raw.get('osm3s',{}).get('timestamp_osm_base'),
                  'queryBboxWsen':BBOX, 'queryFile':'data/aji4/roads/query.overpassql',
                  'rawSha256':hashlib.sha256(raw_path.read_bytes()).hexdigest(),
                  'querySha256':hashlib.sha256(query.encode()).hexdigest(),
                  'method':'Each consecutive pair of OSM way nodes becomes an edge with geodesic length. Connections are shared node IDs; no geometric crossing merges.',
                  'boundaryNote':'Ways are retained whole, including nodes outside the query box, to preserve topology. Routes outside this extract cannot be evaluated.',
                  'directionNote':'Motor and pedestrian direction flags are separate; raw access, conditional, barrier and restriction tags are retained. A routing engine must enforce them.',
                  'anchorNote':'Nearest road nodes to administrative centroids are QA references only; no walkable connector or settlement access is implied.',
                  'qualityNote':'OSM completeness, road condition, capacity and flood passability are not independently verified. No safe evacuation routes are claimed.'}
    previous = DIRECTORY/'provenance.json'
    if not args.download and previous.exists():
        prior=json.loads(previous.read_text())
        if prior.get('rawSha256')==provenance['rawSha256']: provenance['downloadedAtUtc']=prior.get('downloadedAtUtc')
    provenance.setdefault('downloadedAtUtc', datetime.now(timezone.utc).isoformat())
    features['provenance']=provenance
    graph['provenance']=provenance
    write(DIRECTORY/'graph.json', graph)
    write(DIRECTORY/'summary.json', summary)
    write(DIRECTORY/'provenance.json', provenance)
    write(ROOT/'public/data/aji4/roads.geojson', features)
    write(ROOT/'public/data/aji4/roads_graph.json', graph)
    write(ROOT/'public/data/aji4/roads_summary.json', summary)
    print(json.dumps(summary,indent=2))


if __name__ == '__main__': main()
