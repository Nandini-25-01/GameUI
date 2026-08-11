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
    catchmentDataSource = await Cesium.GeoJsonDataSource.load(geoJsonUrl, {
      stroke: Cesium.Color.fromCssColorString('#f59e0b'),
      fill: Cesium.Color.fromCssColorString('#f59e0b').withAlpha(0.18),
      strokeWidth: 3,
      clampToGround: true
    });

    viewer.dataSources.add(catchmentDataSource);
    return catchmentDataSource;
  } catch (error) {
    console.error("Failed to load catchment GeoJSON:", error);
    return null;
  }
}

export function removeCatchmentLayer(viewer) {
  if (catchmentDataSource && viewer) {
    viewer.dataSources.remove(catchmentDataSource, true);
    catchmentDataSource = null;
  }
}
