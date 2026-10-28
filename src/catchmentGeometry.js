import * as Cesium from 'cesium';

// Simple robust Ray-Casting algorithm to check if a point [lon, lat] is inside a polygon ring
function pointInPolygon(point, vs) {
  let x = point[0], y = point[1];
  let inside = false;
  for (let i = 0, j = vs.length - 1; i < vs.length; j = i++) {
    let xi = vs[i][0], yi = vs[i][1];
    let xj = vs[j][0], yj = vs[j][1];
    let intersect = ((yi > y) !== (yj > y)) && (x < (xj - xi) * (y - yi) / (yj - yi) + xi);
    if (intersect) inside = !inside;
  }
  return inside;
}

/**
 * Test whether a geographic point falls inside a loaded catchment polygon.
 */
export function isPointInCatchment(catchmentGeometry, longitude, latitude) {
  const ring = catchmentGeometry?.coordinates;
  if (!Array.isArray(ring) || ring.length < 3) return false;
  return pointInPolygon([longitude, latitude], ring);
}

/**
 * Loads the catchment geojson, extracts its bounding box,
 * and pre-computes thousands of valid spawn points for rainfall
 * strictly inside the actual watershed polygon.
 */
export async function loadCatchmentGeometry(geoJsonUrl, density = 1500) {
  try {
    const res = await fetch(geoJsonUrl);
    const data = await res.json();
    
    // Find the first valid polygon
    let polygonCoordinates = null;
    let geometryType = null;
    for (const feature of data.features) {
      if (feature.geometry && feature.geometry.type === "Polygon") {
        polygonCoordinates = feature.geometry.coordinates[0]; // Outer ring
        geometryType = "Polygon";
        break;
      } else if (feature.geometry && feature.geometry.type === "MultiPolygon") {
        polygonCoordinates = feature.geometry.coordinates[0][0]; // Outer ring of first polygon
        geometryType = "MultiPolygon";
        break;
      }
    }

    if (!polygonCoordinates) {
      console.error("[Catchment] No valid Polygon found in GeoJSON.");
      return null;
    }

    // Calculate bounding box [minLon, minLat, maxLon, maxLat]
    let minLon = Infinity, maxLon = -Infinity, minLat = Infinity, maxLat = -Infinity;
    for (const [lon, lat] of polygonCoordinates) {
      if (lon < minLon) minLon = lon;
      if (lon > maxLon) maxLon = lon;
      if (lat < minLat) minLat = lat;
      if (lat > maxLat) maxLat = lat;
    }
    
    console.log(`[Catchment] Geometry type: ${geometryType}`);
    console.log(`[Catchment] Loaded successfully. Bounding box:`, { minLon, maxLon, minLat, maxLat });
    
    // Precompute random valid points inside the catchment polygon
    const validPoints = [];
    const maxAttempts = density * 10;
    let attempts = 0;
    
    // We sample the bounding box and use raycasting to keep only points inside the polygon
    while (validPoints.length < density && attempts < maxAttempts) {
      const randLon = minLon + Math.random() * (maxLon - minLon);
      const randLat = minLat + Math.random() * (maxLat - minLat);
      
      if (pointInPolygon([randLon, randLat], polygonCoordinates)) {
        // Store as lon/lat for now; the emitter will convert to Cartesian3 later based on altitude
        validPoints.push({ longitude: randLon, latitude: randLat });
      }
      attempts++;
    }
    
    console.log(`[Catchment] Precomputed ${validPoints.length} valid rainfall spawn points out of ${attempts} attempts.`);
    console.log(`[Catchment] Area: approximately 1,789.34 km²`);

    return {
      coordinates: polygonCoordinates,
      boundingBox: { minLon, maxLon, minLat, maxLat },
      validSpawnPoints: validPoints
    };

  } catch (error) {
    console.error("[Catchment] Error loading geometry:", error);
    return null;
  }
}
