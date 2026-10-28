# Aji IV: published dam parameters and mapped road topology

This change covers the dam-data baseline and road-network foundation. It does
not introduce inundation maps, evacuation routing, shelters, or new casualty
formulas. Existing flood and casualty formulas remain game placeholders.

## Published dam data

The active configuration is `data/aji4/dam_parameters.json`, with an identical
public copy at `public/data/aji4/dam_parameters.json`. Each published field has a
source identifier in `fieldSources`.

| Field | Configured value | Evidence |
| --- | ---: | --- |
| Full reservoir level (FRL) | 20.40 m | Gujarat flood table, PDF page 46 / printed page 18 |
| Spillway crest level | 14.30 m | Same table |
| Top of dam | 24.90 m | Same table; distinct from spillway crest |
| Design maximum water level | 20.40 m | Same table |
| Gates | 57 | Same table |
| Gate width × height | 9.14 × 6.10 m | Same table |
| Spillway length | 658 m | Same table |
| Published maximum discharge | 18,354 m³/s | Same table, consistent with CWC register |
| Design gross storage | 39.83 million m³ | Gujarat WRD report, 21 July 2025, PDF page 17 |
| Design live storage | 37.49 million m³ | Same state report |
| Height above lowest foundation | 21.9 m | CWC register, Gujarat row 9, printed page 53 |
| Dam length | 658 m | Same CWC row |
| Type and purpose | Composite; irrigation | Same CWC row |

Primary sources:

1. [Gujarat Flood Warning Arrangements – 2022](https://guj-nwrws.gujarat.gov.in/downloads/distmanplanfloodmemo202122.pdf#page=46).
   Downloaded as `data/aji4/sources/gujarat-flood-memorandum-2021-22.pdf`.
   The gate/level table and its column headers were visually inspected.
2. [Gujarat WRD storage report, 21 July 2025](https://wrd.guj.nic.in/dam/home_pdf.php?dt=MjAyNS0wNy0yMQ%3D%3D).
   Scheme 111, Jamnagar / Jodiya / Aji-IV, page 17. Official web text was available;
   direct PDF download failed. DGS and DLS mean design gross and live storage.
   The daily PGS entry of 3.41 MCM is an observation on that date, not capacity
   and not the starting state of this game.
3. [CWC National Register of Specified Dams 2025](https://dharma.cwc.gov.in/dharma/public/uploads/front_upload_file/174860534186541140.pdf).
   Gujarat row 9, GJ04MH0555, printed page 53. The official indexed table was
   accessible, but direct download failed.
4. [Older Gujarat flood memorandum, 2014–15](https://guj-nwrws.gujarat.gov.in/downloads/dist_man_plan_flood_memo_2014_15.pdf)
   was also downloaded for comparison and confirms FRL, spillway crest and gate
   dimensions. It is not the source of current operating rules.

**Unresolved source discrepancy:** the CWC 2025 row lists gross/live storage of
35.51/34.738 MCM, whereas the state WRD report lists 39.83/37.49 MCM. The game
explicitly selects the state-report pair and retains the alternative values and
an owner-confirmation flag. This does not resolve the engineering discrepancy.

The old 160 m height, 3,280 MCM capacity and 600 MW claim are removed from Aji IV's
card. The repository GIS catchment area of 1,789.34 km² is retained and labelled
as such; it has not been independently verified as an official catchment area.
The existing precise map pin is retained; rendering/camera heights are not dam
water-level measurements.

## Reservoir and gate response: what is still approximate

Published scalar parameters do not supply a complete reservoir operations model.
The configuration explicitly leaves these fields null:

- Official elevation–area–storage curve and confirmed vertical datum.
- Gate-opening/head/discharge rating table and gate operating rates.
- Minimum drawdown level, current operating rule curve, and canal-outlet model.

These should be requested from the Gujarat Water Resources Department / Aji-IV
operating office. Use its approved operation and maintenance manual, latest
capacity survey, gate rating charts, rule curves and survey benchmarks.

To keep the educational game running, the configuration contains separate
`simulationAssumptions`:

- The starting state is a **chosen 75% of live storage**, not a live observation.
- Dead storage is derived as gross minus live, 2.34 MCM.
- The temporary storage curve is linear between spillway-crest/dead-storage
  and FRL/gross-storage endpoints. Associating those endpoints is a **proxy**,
  not an official stage-storage relationship. Above-FRL extrapolation is also
  provisional. Equivalent constant surface area is derived from this line.
- Spillway crest is used as the gate-head reference; the legacy variable name
  `minPoolElevation` must not be interpreted as a verified minimum drawdown level.
- The existing gate fraction × design capacity × relative-head formula remains
  a proxy. Design maximum discharge is not a gate rating curve.
- Release is limited by available model storage; the old generic 1,200 MCM
  minimum-storage clamp is not applied to Aji IV.
- The HUD fill percentage is gross storage / state-report gross capacity.
  Full storage/FRL is distinct from the top of dam; 100% storage is not an
  automatic structural breach criterion.
- Restart retains the selected dam configuration.

No claim of calibrated hydraulics is made. Flood-depth and casualty modelling
remain deferred. A future inundation dataset is an output of a hydraulic model
using inflows/releases, terrain and other conditions; it is not itself the
source of reservoir inflow.

## Road snapshot and graph

Source: **© OpenStreetMap contributors**, ODbL 1.0, downloaded using the public
[Overpass API](https://wiki.openstreetmap.org/wiki/Overpass_API).
[Attribution and license](https://www.openstreetmap.org/copyright).

Query bounding box (west, south, east, north):
`[70.34, 22.65, 70.56, 22.84]`. It covers the dam, all four village polygons and
surrounding roads. Whole ways can extend beyond this box, deliberately retained
to avoid breaking their topology. This is a local study extract, not the entire
catchment or the full downstream evacuation area.

The downloaded snapshot reports **OSM base timestamp 24 July 2026, 11:04:51 UTC**.
That is the source's timestamp, even though it was downloaded on 28 October 2026.
It is not represented as live road-condition information.

The snapshot contains:

- 291 road ways, 3,874 road nodes, and 4,100 consecutive-node segments.
- 3 undirected connected components; the largest contains 3,836 nodes.
- Nearest nodes to all four administrative village centres in the same component.
- 16 ways tagged as bridges; 0 turn-restriction relations returned by this query.
  Absence of a mapped restriction does not establish unrestricted travel.
- 290 of 291 ways without surface tags; all 291 without width and maximum-speed tags.

A graph edge is made from each consecutive pair of OSM way nodes. Shared node
IDs define connectivity. Roads that merely cross in a drawing are not merged,
which avoids inventing junctions between a bridge and a road below it. Original
road, bridge, tunnel/layer, access and direction tags are preserved. Motor and
pedestrian direction flags are separate. Conditional restrictions, access
permissions, barriers and turn restrictions must be enforced by a later router.

Village anchors are the nearest road nodes to polygon centroids, at approximately
151 m (Morana), 125 m (Tarana), 281 m (Madhapar) and 174 m (Balambha). These are QA
references, not surveyed settlement entrances or verified walkable connections.
No road-to-centroid connector has been invented. The connected-component result
is undirected and does not establish a legal or feasible evacuation route.

| File | Purpose |
| --- | --- |
| `data/aji4/roads/query.overpassql` | Exact public query |
| `data/aji4/roads/osm_raw.json` | Unmodified downloaded OSM response |
| `data/aji4/roads/graph.json` | Nodes, segments, directions, raw tags, restrictions and components |
| `data/aji4/roads/summary.json` | Connectivity and missing-tag checks |
| `data/aji4/roads/provenance.json` | Source timestamp, endpoint, checksum, method and limitations |
| `public/data/aji4/roads.geojson` | Map-ready road lines and raw OSM tags |
| `public/data/aji4/roads_graph.json` | Public graph copy |
| `public/data/aji4/roads_summary.json` | Public summary copy |

Derived road data is distributed under ODbL 1.0 with OpenStreetMap attribution.
No road is labelled a safe evacuation route. Current physical access, bridge
conditions, widths, speeds, shelter access and eventual flood passability need
separate verification.

## View and reproduce

In the running game, choose Aji 4 and open **Settlements → Show road network**.
Main road classes are amber; other mapped roads are light cyan. This is mapped
road geometry, not predicted traffic or evacuation movement. The left-hand HUD
has expandable published parameter/source notes.

```sh
# Rebuild road topology from the saved snapshot, without network access:
python3 scripts/extract_aji4_roads.py
# Refresh from the public Overpass endpoint:
python3 scripts/extract_aji4_roads.py --download
# Verify the data and provisional reservoir implementation:
node --test tests/population.test.js tests/dam-parameters.test.js
python3 -m unittest discover -s tests -p test_road_topology.py
npm run build
# With the local Vite server running on port 5174 (or set PREVIEW_URL):
node scripts/check-aji4-foundation-ui.mjs
```

Next steps after this scope: obtain the missing dam curves; review road data and
actual settlement access; add time-dependent inundation; then implement shelter
selection, flood-aware routing and population outcomes.
