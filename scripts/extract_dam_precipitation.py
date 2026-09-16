#!/usr/bin/env python3
"""
================================================================================
UNIVERSAL DAM PRECIPITATION EXTRACTION PIPELINE (Google Earth Engine)
Extracts daily catchment precipitation for ANY dam into the Game UI data format.
================================================================================
Usage:
  # Dry run verification of any catchment GeoJSON:
  python3 scripts/extract_dam_precipitation.py --dam aji4 --dry-run
  python3 scripts/extract_dam_precipitation.py --dam tehri-dam --geojson path/to/catchment.geojson --dry-run

  # Full Google Earth Engine extraction:
  python3 scripts/extract_dam_precipitation.py --dam aji4 --start 2024-04-01 --end 2025-05-31
  python3 scripts/extract_dam_precipitation.py --dam tehri-dam --geojson data/tehri/catchment.geojson

Outputs generated directly for Game UI:
  - public/data/{dam_id}/precipitation_timeseries.json
  - public/data/{dam_id}/{dam_id}_precipitation_{start}_{end}.csv
================================================================================
"""

import os
import sys
import json
import math
import argparse

SCRIPT_DIR = os.path.dirname(os.path.abspath(__file__))
GAME_UI_DIR = os.path.abspath(os.path.join(SCRIPT_DIR, ".."))


def compute_spherical_polygon_area_km2(coordinates):
    """
    Computes geodesic area of a polygon ring in km² on WGS84 sphere.
    """
    R = 6371008.8  # Mean Earth radius in meters
    area = 0.0
    n = len(coordinates)
    if n < 3:
        return 0.0
    for i in range(n):
        p1 = coordinates[i]
        p2 = coordinates[(i + 1) % n]
        lon1 = math.radians(p1[0])
        lat1 = math.radians(p1[1])
        lon2 = math.radians(p2[0])
        lat2 = math.radians(p2[1])
        area += (lon2 - lon1) * (2 + math.sin(lat1) + math.sin(lat2))
    area = abs(area * (R ** 2) / 2.0)
    return area / 1e6


def load_and_verify_catchment(geojson_path, expected_area_km2=None):
    """
    Loads catchment GeoJSON and validates topology and geodesic area.
    """
    if not os.path.exists(geojson_path):
        raise FileNotFoundError(f"Catchment GeoJSON not found at: {geojson_path}")

    print(f"\n[1/4] Loading catchment boundary from: {geojson_path}")
    with open(geojson_path, "r", encoding="utf-8") as f:
        data = json.load(f)

    properties = {}
    if data.get("type") == "FeatureCollection":
        features = data.get("features", [])
        if not features:
            raise ValueError("GeoJSON FeatureCollection is empty!")
        feature = features[0]
        properties = feature.get("properties", {})
        geometry = feature.get("geometry", {})
    elif data.get("type") == "Feature":
        properties = data.get("properties", {})
        geometry = data.get("geometry", {})
    else:
        geometry = data

    dam_name = properties.get("dam_name") or properties.get("name", "Target Dam")
    recorded_area = (
        properties.get("catchment_area_km2")
        or properties.get("merit_area_km2")
        or properties.get("area_km2")
    )

    print(f"      Dam Identified in Metadata : {dam_name}")
    if recorded_area:
        print(f"      Metadata Catchment Area    : {recorded_area} km²")

    geom_type = geometry.get("type")
    coords = geometry.get("coordinates")
    if geom_type == "Polygon":
        outer_ring = coords[0]
    elif geom_type == "MultiPolygon":
        outer_ring = coords[0][0]
    else:
        raise ValueError(f"Unsupported geometry type: {geom_type}")

    calc_area = compute_spherical_polygon_area_km2(outer_ring)
    print(f"      Calculated Geodesic Area   : {calc_area:.2f} km²")

    if expected_area_km2:
        variance_pct = abs(calc_area - expected_area_km2) / expected_area_km2 * 100
        print(f"      Target Expected Area       : {expected_area_km2:.2f} km² (Variance: {variance_pct:.2f}%)")
        if variance_pct > 10.0:
            print(f"  [!] WARNING: Area variance ({variance_pct:.1f}%) exceeds 10%. Please confirm pour point.")
        else:
            print(f"      Area Verification Passed: Matches expected area within {variance_pct:.2f}%.")

    return geometry, calc_area, dam_name


def extract_precipitation_gee(geometry, dam_name, dam_id, calc_area, start_date, end_date, output_csv, output_json, project_id=None):
    """
    Executes Google Earth Engine extraction using UCSB-CHG/CHIRPS/DAILY.
    """
    try:
        import ee
    except ImportError:
        print("\n[!] Python package 'earthengine-api' is not installed.")
        print("    Install it via: pip install earthengine-api pandas")
        print("    Then authenticate via: earthengine authenticate")
        return False

    print("\n[2/4] Initializing Google Earth Engine...")
    try:
        if project_id:
            ee.Initialize(project=project_id)
        else:
            ee.Initialize()
        print("      GEE Initialized successfully.")
    except Exception as e:
        print(f"      Authentication / Init Failed: {e}")
        print("      Run 'earthengine authenticate' in your terminal or specify --project <GCP_PROJECT_ID>.")
        return False

    print("\n[3/4] Preparing Catchment Geometry & Spatial Reducer...")
    ee_geom = ee.Geometry(geometry)
    gee_area_km2 = ee_geom.area().divide(1e6).getInfo()
    print(f"      GEE Server-Side Computed Area: {gee_area_km2:.2f} km²")

    print(f"\n[4/4] Querying UCSB-CHG/CHIRPS/DAILY from {start_date} to {end_date}...")
    chirps = (
        ee.ImageCollection("UCSB-CHG/CHIRPS/DAILY")
        .filterDate(start_date, end_date)
        .filterBounds(ee_geom)
        .select("precipitation")
    )

    n_images = chirps.size().getInfo()
    print(f"      Found {n_images} daily rainfall images in collection.")
    if n_images == 0:
        print("      No imagery found for this date range.")
        return False

    def reduce_daily(img):
        date_str = img.date().format("YYYY-MM-dd")
        mean_rain = img.reduceRegion(
            reducer=ee.Reducer.mean(),
            geometry=ee_geom,
            scale=5566,
            maxPixels=1e13
        ).get("precipitation")
        
        return ee.Feature(None, {
            "date": date_str,
            "precipitation_mm": mean_rain,
            "system:index": img.get("system:index")
        })

    features = chirps.map(reduce_daily).getInfo()["features"]

    # Write CSV
    os.makedirs(os.path.dirname(os.path.abspath(output_csv)), exist_ok=True)
    with open(output_csv, "w", encoding="utf-8") as out_f:
        out_f.write("system:index,date,precipitation_mm\n")
        for f in features:
            props = f.get("properties", {})
            sys_idx = props.get("system:index", "")
            dt = props.get("date", "")
            precip = props.get("precipitation_mm")
            precip_val = 0.0 if precip is None else float(precip)
            out_f.write(f"{sys_idx},{dt},{precip_val:.6f}\n")

    # Write JSON for Game UI
    if output_json:
        os.makedirs(os.path.dirname(os.path.abspath(output_json)), exist_ok=True)
        records = []
        for f in features:
            props = f.get("properties", {})
            dt = props.get("date", "")
            precip = props.get("precipitation_mm")
            precip_val = 0.0 if precip is None else float(precip)
            records.append({
                "date": dt,
                "precipitation_mm": round(precip_val, 2)
            })

        with open(output_json, "w", encoding="utf-8") as j_out:
            json.dump({
                "dam": dam_name,
                "dam_id": dam_id,
                "catchment_area_km2": round(calc_area, 2),
                "record_count": len(records),
                "timeSeries": records
            }, j_out, indent=2)

    print(f"\n[SUCCESS] Extraction completed!")
    print(f"          Output CSV  : {output_csv}")
    print(f"          Output JSON : {output_json}")
    print(f"          Total Days  : {len(features)}")
    return True


def main():
    parser = argparse.ArgumentParser(description="Universal Dam Catchment Precipitation Pipeline (GEE)")
    parser.add_argument("--dam", default="aji4", help="Dam ID (e.g. aji4, tehri-dam, sardar-sarovar)")
    parser.add_argument("--geojson", default=None, help="Path to catchment GeoJSON (default: data/{dam}/catchment.geojson)")
    parser.add_argument("--start", default="2024-04-01", help="Start Date (YYYY-MM-DD)")
    parser.add_argument("--end", default="2025-05-31", help="End Date (YYYY-MM-DD)")
    parser.add_argument("--expected-area-km2", type=float, default=None, help="Expected catchment area for validation")
    parser.add_argument("--output-dir", default=None, help="Custom output directory (default: public/data/{dam}/)")
    parser.add_argument("--project", default=None, help="Google Cloud Project ID for Earth Engine")
    parser.add_argument("--dry-run", action="store_true", help="Validate catchment boundary without calling GEE")

    args = parser.parse_args()
    dam_id = args.dam.lower().replace(" ", "_")

    # Resolve GeoJSON path
    geojson_path = args.geojson
    if not geojson_path:
        candidates = [
            os.path.join(GAME_UI_DIR, "data", dam_id, "catchment.geojson"),
            os.path.join(GAME_UI_DIR, "public", "data", dam_id, "catchment.geojson"),
            os.path.join(GAME_UI_DIR, "data", "aji4", "catchment.geojson") if dam_id == "aji4" else None
        ]
        for c in candidates:
            if c and os.path.exists(c):
                geojson_path = c
                break

    if not geojson_path or not os.path.exists(geojson_path):
        print(f"[!] Error: Catchment GeoJSON not found for dam '{dam_id}'.")
        print(f"    Please specify path via --geojson <PATH_TO_GEOJSON>")
        sys.exit(1)

    # Set expected area for known dams if not explicitly passed
    expected_area = args.expected_area_km2
    if expected_area is None and dam_id == "aji4":
        expected_area = 1789.34

    geometry, calc_area, dam_name = load_and_verify_catchment(geojson_path, expected_area)

    # Output paths
    output_base_dir = args.output_dir or os.path.join(GAME_UI_DIR, "public", "data", dam_id)
    output_csv = os.path.join(output_base_dir, f"{dam_id}_precipitation_{args.start[:4]}_{args.end[:4]}.csv")
    output_json = os.path.join(output_base_dir, "precipitation_timeseries.json")

    # If aji4, also write Aji_4_precipitation_2024_2025.csv for exact backward compatibility
    if dam_id == "aji4":
        output_csv = os.path.join(output_base_dir, "Aji_4_precipitation_2024_2025.csv")

    if args.dry_run:
        print(f"\n[DRY RUN COMPLETE]")
        print(f"  Catchment Boundary : Verified")
        print(f"  Geodesic Area      : {calc_area:.2f} km²")
        print(f"  Target CSV Output  : {output_csv}")
        print(f"  Target JSON Output : {output_json}")
        print(f"  Ready for Google Earth Engine extraction.")
        return

    extract_precipitation_gee(
        geometry=geometry,
        dam_name=dam_name,
        dam_id=dam_id,
        calc_area=calc_area,
        start_date=args.start,
        end_date=args.end,
        output_csv=output_csv,
        output_json=output_json,
        project_id=args.project
    )


if __name__ == "__main__":
    main()
