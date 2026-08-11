import * as Cesium from 'cesium';
import 'cesium/Build/Cesium/Widgets/widgets.css';

let viewer = null;
let currentDamEntity = null;
let villageEntityMap = new Map();

export const CAMERA_VIEWS = {
  DAM_CLOSE: {
    destination: Cesium.Cartesian3.fromDegrees(75.7295, 32.4340, 2400),
    orientation: {
      heading: Cesium.Math.toRadians(0), // Looking North across the dam and reservoir
      pitch: Cesium.Math.toRadians(-35),
      roll: 0
    }
  },
  UPSTREAM_RESERVOIR: {
    destination: Cesium.Cartesian3.fromDegrees(75.7600, 32.4800, 14000),
    orientation: {
      heading: Cesium.Math.toRadians(190),
      pitch: Cesium.Math.toRadians(-45),
      roll: 0
    }
  },
  DOWNSTREAM_VALLEY: {
    destination: Cesium.Cartesian3.fromDegrees(75.7000, 32.4100, 8500),
    orientation: {
      heading: Cesium.Math.toRadians(140),
      pitch: Cesium.Math.toRadians(-38),
      roll: 0
    }
  },
  OVERVIEW: {
    destination: Cesium.Cartesian3.fromDegrees(75.7500, 32.5500, 48000),
    orientation: {
      heading: Cesium.Math.toRadians(0),
      pitch: Cesium.Math.toRadians(-65),
      roll: 0
    }
  }
};

export async function initCesiumScene(containerId = 'cesiumContainer') {
  const container = document.getElementById(containerId);
  if (!container) {
    console.error(`Container #${containerId} not found`);
    return null;
  }

  // Reliable OpenStreetMap base layer
  const osmProvider = new Cesium.UrlTemplateImageryProvider({
    url: 'https://tile.openstreetmap.org/{z}/{x}/{y}.png',
    maximumLevel: 19,
    credit: '© OpenStreetMap contributors'
  });

  try {
    viewer = new Cesium.Viewer(containerId, {
      baseLayer: new Cesium.ImageryLayer(osmProvider),
      animation: false,
      timeline: false,
      baseLayerPicker: false,
      geocoder: false,
      homeButton: false,
      sceneModePicker: false,
      navigationHelpButton: false,
      fullscreenButton: true,
      infoBox: false,
      selectionIndicator: false
    });

    // High-resolution real satellite imagery
    try {
      if (Cesium.ArcGisMapServerImageryProvider.fromUrl) {
        const esriProvider = await Cesium.ArcGisMapServerImageryProvider.fromUrl(
          'https://services.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer'
        );
        if (viewer && !viewer.isDestroyed()) {
          viewer.imageryLayers.removeAll();
          viewer.imageryLayers.addImageryProvider(esriProvider);
        }
      }
    } catch (esriErr) {
      console.log("Using OpenStreetMap imagery fallback:", esriErr);
    }

    // Natural lighting
    viewer.scene.globe.enableLighting = true;
    viewer.scene.globe.depthTestAgainstTerrain = false;

    // Start with global view of India
    flyToGlobalView(0);

    return viewer;
  } catch (err) {
    console.error("Fatal error creating Cesium viewer:", err);
    return null;
  }
}

export function getViewer() {
  return viewer;
}

export function flyToGlobalView(duration = 2.5) {
  if (!viewer) return;
  viewer.camera.flyTo({
    destination: Cesium.Cartesian3.fromDegrees(78.9629, 22.5937, 5200000),
    orientation: {
      heading: Cesium.Math.toRadians(0),
      pitch: Cesium.Math.toRadians(-85),
      roll: 0
    },
    duration
  });
}

/**
 * Cinematic camera flight directly to Ranjit Sagar Dam
 */
export function flyToDamCloseUp(onComplete) {
  if (!viewer) return;

  viewer.camera.flyTo({
    ...CAMERA_VIEWS.DAM_CLOSE,
    duration: 3.0,
    complete: () => {
      if (onComplete) onComplete();
    }
  });
}

export function setCameraPreset(presetName) {
  if (!viewer || !CAMERA_VIEWS[presetName]) return;
  viewer.camera.flyTo({
    ...CAMERA_VIEWS[presetName],
    duration: 2.0
  });
}

/**
 * Adds clean 3D interactive pins for downstream settlements
 */
export function setupVillageMarkers(villages) {
  if (!viewer) return;

  villageEntityMap.forEach(e => viewer.entities.remove(e));
  villageEntityMap.clear();

  villages.forEach(v => {
    const entity = viewer.entities.add({
      name: v.name,
      position: Cesium.Cartesian3.fromDegrees(v.coordinates.longitude, v.coordinates.latitude, 400),
      point: {
        pixelSize: 10,
        color: Cesium.Color.fromCssColorString('#10b981'),
        outlineColor: Cesium.Color.WHITE,
        outlineWidth: 2
      },
      label: {
        text: `🏘️ ${v.name} (Pop: ${v.population.toLocaleString()})`,
        font: '600 12px -apple-system, sans-serif',
        fillColor: Cesium.Color.WHITE,
        outlineColor: Cesium.Color.BLACK,
        outlineWidth: 3,
        style: Cesium.LabelStyle.FILL_AND_OUTLINE,
        verticalOrigin: Cesium.VerticalOrigin.BOTTOM,
        pixelOffset: new Cesium.Cartesian2(0, -12)
      }
    });

    villageEntityMap.set(v.id, entity);
  });
}

/**
 * Updates village markers with flood status
 */
export function updateVillageMarkers(villages) {
  villages.forEach(v => {
    const entity = villageEntityMap.get(v.id);
    if (!entity) return;

    if (v.status === "FLOODED") {
      entity.point.color = Cesium.Color.fromCssColorString('#ef4444');
      entity.point.pixelSize = 14;
      entity.label.text = `🚨 ${v.name} [FLOODED]\nCasualties: ${v.casualties.toLocaleString()}`;
    } else if (v.status === "WARNING") {
      entity.point.color = Cesium.Color.fromCssColorString('#f59e0b');
      entity.point.pixelSize = 12;
      entity.label.text = `⚠️ ${v.name} [WARNING]\nDepth: ${v.floodDepth}m`;
    } else {
      entity.point.color = Cesium.Color.fromCssColorString('#10b981');
      entity.point.pixelSize = 10;
      entity.label.text = `🏘️ ${v.name} (Pop: ${v.population.toLocaleString()})`;
    }
  });
}
