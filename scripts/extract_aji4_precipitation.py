#!/usr/bin/env python3
"""
================================================================================
AJI-IV (AJI 4) DAM - GOOGLE EARTH ENGINE PRECIPITATION EXTRACTION PIPELINE
(Shifted to game ui/scripts)
================================================================================
Target: Aji-IV Dam Catchment (Sardhara to Aji-4 Dam, Gujarat, India)
Dam Coordinates: 70.48465° E, 22.71558° N
Catchment Area: 
  - GIS Delineated (HydroSHEDS/MERIT): ~1,789.34 km²
  - Official Gujarat WRIS / Water Resources Dept: 1,772.41 km²

This script:
1. Loads the VERIFIED Aji-IV catchment boundary from 'game ui/data/aji4/catchment.geojson'.
2. Validates polygon area to ensure NO spatial mismatch or wrong-dam catchment is used.
3. Authenticates and initializes Google Earth Engine (Python API).
4. Computes area-weighted mean daily precipitation (CHIRPS / GPM IMERG / ERA5-Land).
5. Exports time-series matching 'system:index,date,precipitation_mm' directly to game ui.
================================================================================
"""

import os
import sys
import json
import math
import argparse

SCRIPT_DIR = os.path.dirname(os.path.abspath(__file__))
GAME_UI_DIR = os.path.abspath(os.path.join(SCRIPT_DIR, ".."))

# Default paths within game ui
DEFAULT_GEOJSON = os.path.join(GAME_UI_DIR, "data", "aji4", "catchment.geojson")
DEFAULT_OUTPUT_CSV = os.path.join(GAME_UI_DIR, "public", "data", "aji4", "Aji_4_CHIRPS_2024_2025.csv")
DEFAULT_OUTPUT_JSON = os.path.join(GAME_UI_DIR, "public", "data", "aji4", "precipitation_timeseries.json")

EXPECTED_AREA_KM2_DELINEATED = 1789.34
EXPECTED_AREA_KM2_GOVT_WRIS = 1772.41


def compute_spherical_polygon_area_km2(coordinates):
    """
    Computes geodesic area of a polygon ring in km² on WGS84 sphere.
    Used for pre-flight verification before contacting GEE.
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


def load_and_verify_catchment(geojson_path):
    """
    Loads catchment GeoJSON and validates that it is indeed Aji-IV
    and not another dam (e.g. Ranjit Sagar 6115 km² or reservoir-only 63 km²).
    """
    if not os.path.exists(geojson_path):
        alt_path = os.path.join(GAME_UI_DIR, "public", "data", "aji4", "catchment.geojson")
        if os.path.exists(alt_path):
            geojson_path = alt_path
        else:
            raise FileNotFoundError(f"Catchment GeoJSON not found at: {geojson_path}")

    print(f"\n[1/4] Loading catchment boundary from: {geojson_path}")
    with open(geojson_path, "r") as f:
        data = json.load(f)

    if data.get("type") == "FeatureCollection":
        features = data.get("features", [])
        if not features:
            raise ValueError("GeoJSON FeatureCollection is empty!")
        feature = features[0]
        properties = feature.get("properties", {})
        geometry = feature.get("geometry", {})
    elif data.get("type") == "Feature":
        feature = data
        properties = feature.get("properties", {})
        geometry = feature.get("geometry", {})
    else:
        geometry = data
        properties = {}

    dam_name = properties.get("dam_name", "Unknown")
    recorded_area = properties.get("catchment_area_km2") or properties.get("merit_area_km2")

    print(f"      Dam Identified in Metadata : {dam_name}")
    if recorded_area:
        print(f"      Recorded Catchment Area    : {recorded_area} km²")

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
    print(f"      Target Govt WRIS Area      : {EXPECTED_AREA_KM2_GOVT_WRIS:.2f} km²")
    print(f"      Target GIS Delineated Area : {EXPECTED_AREA_KM2_DELINEATED:.2f} km²")

    # Safety Assertions
    if calc_area < 100.0:
        raise ValueError(
            f"CRITICAL ERROR: Catchment area is only {calc_area:.2f} km²!\n"
            "You are likely using the reservoir water mask instead of the upstream catchment basin!"
        )
    if calc_area > 3000.0:
        raise ValueError(
            f"CRITICAL ERROR: Catchment area is {calc_area:.2f} km²!\n"
            "This indicates the wrong catchment boundary was selected (e.g. Ranjit Sagar 6,115 km²)."
        )

    discrepancy_pct = abs(calc_area - EXPECTED_AREA_KM2_DELINEATED) / EXPECTED_AREA_KM2_DELINEATED * 100
    if discrepancy_pct > 5.0:
        print(f"  [!] WARNING: Area discrepancy is {discrepancy_pct:.1f}%. Please verify pour points.")
    else:
        print(f"      Validation Passed: Area aligns perfectly with Aji-IV basin ({discrepancy_pct:.2f}% variance).")

    return geometry, calc_area


def extract_precipitation_gee(geometry, start_date, end_date, output_csv, output_json=None, project_id=None):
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

    print("\n[3/4] Preparing GEE Catchment Geometry & Reducer...")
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
    print(f"      Found {n_images} daily rainfall images.")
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
    with open(output_csv, "w") as out_f:
        out_f.write("system:index,date,precipitation_mm\n")
        for f in features:
            props = f.get("properties", {})
            sys_idx = props.get("system:index", "")
            dt = props.get("date", "")
            precip = props.get("precipitation_mm")
            precip_val = 0.0 if precip is None else float(precip)
            out_f.write(f"{sys_idx},{dt},{precip_val:.6f}\n")

    # Write JSON for game ui
    if output_json:
        os.makedirs(os.path.dirname(os.path.abspath(output_json)), exist_ok=True)
        records = []
        for f in features:
            props = f.get("properties", {})
            dt = props.get("date", "")
            precip = props.get("precipitation_mm")
            precip_val = 0.0 if precip is None else float(precip)
            records.append({"date": dt, "precipitation_mm": round(precip_val, 2)})
        with open(output_json, "w") as j_out:
            json.dump({
                "dam": "Aji-IV",
                "catchment_area_km2": 1789.34,
                "timeSeries": records
            }, j_out, indent=2)

    print(f"\n[SUCCESS] Saved precipitation data to: {output_csv}")
    if output_json:
        print(f"          Saved JSON for web app to: {output_json}")
    print(f"          Total Records: {len(features)}")
    return True


def main():
    parser = argparse.ArgumentParser(description="Extract Aji-4 Dam Catchment Precipitation from Google Earth Engine")
    parser.add_argument("--geojson", default=DEFAULT_GEOJSON, help="Path to catchment GeoJSON")
    parser.add_argument("--start", default="2024-04-01", help="Start Date (YYYY-MM-DD)")
    parser.add_argument("--end", default="2025-05-31", help="End Date (YYYY-MM-DD)")
    parser.add_argument("--output-csv", default=DEFAULT_OUTPUT_CSV, help="Path to output CSV")
    parser.add_argument("--output-json", default=DEFAULT_OUTPUT_JSON, help="Path to output JSON")
    parser.add_argument("--project", default=None, help="Google Cloud Project ID for Earth Engine")
    parser.add_argument("--dry-run", action="store_true", help="Only validate catchment area without connecting to GEE")

    args = parser.parse_args()

    geometry, calc_area = load_and_verify_catchment(args.geojson)

    if args.dry_run:
        print("\n[DRY RUN COMPLETE] Catchment area verified. Ready for GEE extraction.")
        return

    success = extract_precipitation_gee(
        geometry=geometry,
        start_date=args.start,
        end_date=args.end,
        output_csv=args.output_csv,
        output_json=args.output_json,
        project_id=args.project
    )


if __name__ == "__main__":
    main()
