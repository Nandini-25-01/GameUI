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
      clampToGround: true
    });

    // Style the polygon entities with a realistic animated water material
    const entities = reservoirDataSource.entities.values;
    for (let i = 0; i < entities.length; i++) {
      const entity = entities[i];
      if (entity.polygon) {
        entity.polygon.material = new Cesium.WaterMaterialProperty({
          baseWaterColor: Cesium.Color.fromCssColorString('#1e3a8a').withAlpha(0.6),
          blendColor: Cesium.Color.fromCssColorString('#3b82f6').withAlpha(0.4),
          frequency: 800.0,
          animationSpeed: 0.02,
          amplitude: 8.0,
          normalMap: Cesium.buildModuleUrl('Assets/Textures/waterNormals.jpg')
        });
        
        // Remove the harsh outline
        entity.polygon.outline = false;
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
