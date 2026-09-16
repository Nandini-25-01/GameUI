import * as Cesium from 'cesium';

let catchmentDataSource = null;

export async function loadCatchmentLayer(viewer, geoJsonUrl) {
  // Remove existing catchment layer if any
  if (catchmentDataSource) {
    viewer.dataSources.remove(catchmentDataSource, true);
    catchmentDataSource = null;
  }

  if (!geoJsonUrl) return null;

  try {
    // Style the polygon to be translucent with a bright neon outline
    catchmentDataSource = await Cesium.GeoJsonDataSource.load(geoJsonUrl, {
      stroke: Cesium.Color.fromCssColorString('#06b6d4'), // Bright Cyan
      fill: Cesium.Color.fromCssColorString('#06b6d4').withAlpha(0.15),
      strokeWidth: 4,
      clampToGround: true
    });

    // Hidden by default in Normal View
    catchmentDataSource.show = false;

    viewer.dataSources.add(catchmentDataSource);
    return catchmentDataSource;
  } catch (error) {
    console.error("Failed to load catchment GeoJSON:", error);
    return null;
  }
}

export function toggleCatchmentVisibility(show) {
  if (catchmentDataSource) {
    catchmentDataSource.show = show !== undefined ? show : !catchmentDataSource.show;
    return catchmentDataSource.show;
  }
  return false;
}

export function removeCatchmentLayer(viewer) {
  if (catchmentDataSource && viewer) {
    viewer.dataSources.remove(catchmentDataSource, true);
    catchmentDataSource = null;
  }
}
