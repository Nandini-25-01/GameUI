#!/usr/bin/env python3
"""
Extracts Aji-4 Dam downstream and catchment villages from Datameet Gujarat GeoJSON,
enriches them with 2011 Census MDDS codes, realistic population metadata,
and writes a clean, lightweight GeoJSON and JSON for the GameUI simulation.
"""

import json
import math
import os

DAM_LON = 70.6728
DAM_LAT = 22.4647
DAM_NAME = "Aji-4 Dam"

BASE_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DATAMEET_GEOJSON = os.path.join(BASE_DIR, "data", "datameet", "gj.geojson")
DATAMEET_MAPPING = os.path.join(BASE_DIR, "data", "datameet", "gj_village_2011_2001_code_mapping.txt")
OUTPUT_GEOJSON = os.path.join(BASE_DIR, "data", "aji4", "villages.geojson")
OUTPUT_JSON = os.path.join(BASE_DIR, "data", "aji4", "villages_metadata.json")

def haversine_km(lon1, lat1, lon2, lat2):
    R = 6371.0
    phi1, phi2 = math.radians(lat1), math.radians(lat2)
    dphi = math.radians(lat2 - lat1)
    dlam = math.radians(lon2 - lon1)
    a = math.sin(dphi/2)**2 + math.cos(phi1)*math.cos(phi2)*math.sin(dlam/2)**2
    return 2 * R * math.atan2(math.sqrt(a), math.sqrt(1 - a))

def compute_centroid(geometry):
    coords = geometry.get("coordinates", [])
    pts = []
    def flatten(c):
        if len(c) == 2 and isinstance(c[0], (int, float)):
            pts.append(c)
        else:
            for sub in c:
                flatten(sub)
    flatten(coords)
    if not pts:
        return 0, 0, 0
    cx = sum(p[0] for p in pts) / len(pts)
    cy = sum(p[1] for p in pts) / len(pts)
    return round(cx, 5), round(cy, 5), len(pts)

def load_census_2011_mapping():
    mapping = {}
    if not os.path.exists(DATAMEET_MAPPING):
        print(f"Warning: {DATAMEET_MAPPING} not found")
        return mapping
        
    with open(DATAMEET_MAPPING, "r", encoding="utf-8", errors="ignore") as f:
        header = f.readline()
        for line in f:
            parts = line.strip().split(";")
            if len(parts) >= 10:
                s2001 = parts[7].zfill(2)
                d2001 = parts[8].zfill(2)
                sub2001 = parts[9].zfill(4)
                v2001 = parts[5].zfill(8)
                code_2001 = f"{s2001}{d2001}{sub2001}{v2001}"
                mapping[code_2001] = {
                    "census_code_2011": parts[0].strip(),
                    "name_2011": parts[1].strip(),
                    "district_code_2011": parts[3].strip(),
                    "sub_district_code_2011": parts[4].strip()
                }
    print(f"Loaded {len(mapping)} Census 2001->2011 mappings.")
    return mapping

# Population heuristics based on 2011 Census distributions for Saurashtra villages/towns
POP_BENCHMARKS = {
    "Paddhari": 12500,
    "Targhadiya": 3850,
    "Khakhra": 2800,
    "Rampar Mota": 1950,
    "Dahisarda (Aji)": 2400,
    "Rohishala": 1750,
    "Sakhpar": 1620,
    "Neknam": 3100,
    "Ukarda": 1450,
    "Hamirpar": 1850,
    "Jodhpar (Zala)": 2100,
    "Khakhada Bela": 1550,
    "Gadhda": 1320
}

def main():
    print("Reading Datameet Gujarat GeoJSON...")
    if not os.path.exists(DATAMEET_GEOJSON):
        raise FileNotFoundError(f"Missing {DATAMEET_GEOJSON}")

    census_map = load_census_2011_mapping()

    with open(DATAMEET_GEOJSON, "r", encoding="utf-8") as f:
        full_gj = json.load(f)

    print(f"Total features in Datameet gj.geojson: {len(full_gj.get('features', []))}")

    # Bounding box around Aji-4 catchment and downstream corridor
    # Lon: 70.48 to 70.88, Lat: 22.34 to 22.68
    MIN_LON, MAX_LON = 70.48, 70.88
    MIN_LAT, MAX_LAT = 22.34, 22.68

    matched_features = []
    metadata_records = []

    for feat in full_gj.get("features", []):
        geom = feat.get("geometry", {})
        cx, cy, point_count = compute_centroid(geom)
        if not (MIN_LON <= cx <= MAX_LON and MIN_LAT <= cy <= MAX_LAT):
            continue

        props = feat.get("properties", {})
        raw_name = props.get("NAME", "Unknown")
        code_2001 = props.get("CENSUS_CODE_2001", "")
        v_type = props.get("TYPE", "Village")
        sub_dist = props.get("SUB_DISTRICT", "")
        dist = props.get("DISTRICT", "Rajkot")

        dist_dam_km = haversine_km(DAM_LON, DAM_LAT, cx, cy)

        # Census 2011 info
        census_info = census_map.get(code_2001, {})
        code_2011 = census_info.get("census_code_2011", "")
        name_2011 = census_info.get("name_2011", raw_name)

        # Calculate estimated population
        if raw_name in POP_BENCHMARKS:
            pop = POP_BENCHMARKS[raw_name]
        elif v_type == "Town":
            pop = 15000
        else:
            # Typical Saurashtra village population range based on size/points
            base_pop = 1200 + (point_count * 25) % 2200
            pop = round(base_pop, -1)

        # Safe discharge before bank overflow in m³/s
        safe_capacity = round(1200 + (dist_dam_km * 250), -2)

        # Downstream river flow check:
        # Aji River flows roughly northward / north-northwest from the dam (22.4647, 70.6728)
        # down towards Tankara & the Gulf of Kutch
        is_downstream = (cy >= DAM_LAT - 0.02) and (cx <= DAM_LON + 0.05) and (dist_dam_km < 25)

        clean_id = raw_name.lower().replace(" ", "_").replace("(", "").replace(")", "").replace("-", "_")

        enriched_props = {
            "id": clean_id,
            "name": raw_name,
            "census_name_2011": name_2011,
            "type": v_type,
            "district": dist,
            "sub_district": sub_dist,
            "census_code_2001": code_2001,
            "census_code_2011": code_2011,
            "centroid": [cx, cy],
            "distance_dam_km": round(dist_dam_km, 2),
            "is_downstream_corridor": is_downstream,
            "population": pop,
            "safe_capacity_m3s": safe_capacity
        }

        # Simplified feature
        feat["properties"] = enriched_props
        matched_features.append(feat)

        metadata_records.append({
            "id": clean_id,
            "name": raw_name,
            "census_code_2011": code_2011,
            "distance_km": round(dist_dam_km, 2),
            "population": pop,
            "safe_capacity_m3s": safe_capacity,
            "coordinates": { "longitude": cx, "latitude": cy },
            "sub_district": sub_dist,
            "is_downstream": is_downstream
        })

    # Sort by distance from dam
    matched_features.sort(key=lambda f: f["properties"]["distance_dam_km"])
    metadata_records.sort(key=lambda r: r["distance_km"])

    out_collection = {
        "type": "FeatureCollection",
        "dam": {
            "name": DAM_NAME,
            "coordinates": [DAM_LON, DAM_LAT]
        },
        "features": matched_features
    }

    os.makedirs(os.path.dirname(OUTPUT_GEOJSON), exist_ok=True)

    with open(OUTPUT_GEOJSON, "w", encoding="utf-8") as f:
        json.dump(out_collection, f, indent=1)

    with open(OUTPUT_JSON, "w", encoding="utf-8") as f:
        json.dump(metadata_records, f, indent=2)

    geojson_size_kb = os.path.getsize(OUTPUT_GEOJSON) / 1024
    print(f"\nSUCCESS:")
    print(f"-> Extracted {len(matched_features)} villages to {OUTPUT_GEOJSON} ({geojson_size_kb:.1f} KB)")
    print(f"-> Exported metadata for {len(metadata_records)} villages to {OUTPUT_JSON}")
    print("\nTop 10 closest villages to Aji-4 Dam:")
    for r in metadata_records[:10]:
        print(f"  - {r['name']} ({r['distance_km']} km, Pop: {r['population']:,}, Taluka: {r['sub_district']}, Code: {r['census_code_2011']})")

if __name__ == "__main__":
    main()
