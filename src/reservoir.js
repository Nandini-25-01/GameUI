import * as Cesium from 'cesium';

let reservoirDataSource = null;

/**
 * Loads and renders the static reservoir polygon from reservoir.geojson onto CesiumJS
 * @param {Cesium.Viewer} viewer 
 * @param {string} geoJsonUrl 
 */
export async function loadReservoirLayer(viewer, geoJsonUrl = '/data/reservoir/reservoir.geojson') {
  // Remove existing reservoir layer if any
  if (reservoirDataSource && viewer) {
    viewer.dataSources.remove(reservoirDataSource, true);
    reservoirDataSource = null;
  }

  if (!geoJsonUrl || !viewer) return null;

  try {
    reservoirDataSource = await Cesium.GeoJsonDataSource.load(geoJsonUrl, {
      stroke: Cesium.Color.fromCssColorString('#0284c7'),
      fill: Cesium.Color.fromCssColorString('#0ea5e9').withAlpha(0.55),
      strokeWidth: 3,
      clampToGround: true
    });

    // Style the polygon entities for realistic static water body rendering
    const entities = reservoirDataSource.entities.values;
    for (let i = 0; i < entities.length; i++) {
      const entity = entities[i];
      if (entity.polygon) {
        entity.polygon.material = Cesium.Color.fromCssColorString('#0ea5e9').withAlpha(0.55);
        entity.polygon.outline = true;
        entity.polygon.outlineColor = Cesium.Color.fromCssColorString('#0284c7');
        entity.polygon.outlineWidth = 3;
        entity.polygon.classificationType = Cesium.ClassificationType.BOTH;
      }
    }

    viewer.dataSources.add(reservoirDataSource);
    console.log("Reservoir boundary polygon loaded successfully from:", geoJsonUrl);
    return reservoirDataSource;
  } catch (error) {
    console.error("Failed to load reservoir GeoJSON:", error);
    return null;
  }
}

export function removeReservoirLayer(viewer) {
  if (reservoirDataSource && viewer) {
    viewer.dataSources.remove(reservoirDataSource, true);
    reservoirDataSource = null;
  }
}
