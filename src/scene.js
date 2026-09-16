import * as Cesium from 'cesium';
import 'cesium/Build/Cesium/Widgets/widgets.css';

Cesium.Ion.defaultAccessToken = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJub25jZSI6InBmTWdQZE55RnBnSTZxeU4iLCJqdGkiOiI5MWY0YjRiOS1lYmU4LTQyZDAtOTZmZi1iNGI1ZTU3OTE0MjUiLCJpZCI6NDY4ODIwLCJpc3MiOiJodHRwczovL2FwaS5jZXNpdW0uY29tIiwiYXVkIjoidW5kZWZpbmVkX2RlZmF1bHQiLCJpYXQiOjE3ODY5NjMwNzF9.ynqWjgr4GpQflcOBzaCh2zz37xsiDedkFMTF2a1zQ9Y';

let viewer = null;
let currentDamEntity = null;
let villageEntityMap = new Map();

export const CAMERA_VIEWS = {
  // Primary user POVs
  GATE_FLOW_POV: {
    destination: Cesium.Cartesian3.fromDegrees(70.4860, 22.7142, 280),
    orientation: {
      heading: Cesium.Math.toRadians(325),
      pitch: Cesium.Math.toRadians(-22),
      roll: 0
    }
  },
  DISTRICT_POV: {
    destination: Cesium.Cartesian3.fromDegrees(70.4620, 22.7320, 1900),
    orientation: {
      heading: Cesium.Math.toRadians(315),
      pitch: Cesium.Math.toRadians(-30),
      roll: 0
    }
  },
  CATCHMENT_POV: {
    destination: Cesium.Cartesian3.fromDegrees(70.6500, 22.5500, 65000), // High altitude to see the entire 1700km2
    orientation: {
      heading: Cesium.Math.toRadians(0),
      pitch: Cesium.Math.toRadians(-85), // Looking almost straight down
      roll: 0
    }
  },
  EAGLE_EYE_VILLAGES: {
    destination: Cesium.Cartesian3.fromDegrees(70.4450, 22.7550, 9800),
    orientation: {
      heading: Cesium.Math.toRadians(0),
      pitch: Cesium.Math.toRadians(-89.5),
      roll: 0
    }
  },
  // Additional standard camera views
  DAM_CLOSE: {
    destination: Cesium.Cartesian3.fromDegrees(70.4846, 22.7155, 600),
    orientation: {
      heading: Cesium.Math.toRadians(25),
      pitch: Cesium.Math.toRadians(-20),
      roll: 0
    }
  },
  UPSTREAM_RESERVOIR: {
    destination: Cesium.Cartesian3.fromDegrees(70.5200, 22.6800, 14000),
    orientation: {
      heading: Cesium.Math.toRadians(190),
      pitch: Cesium.Math.toRadians(-45),
      roll: 0
    }
  },
  DOWNSTREAM_VALLEY: {
    destination: Cesium.Cartesian3.fromDegrees(70.4400, 22.7500, 8500),
    orientation: {
      heading: Cesium.Math.toRadians(140),
      pitch: Cesium.Math.toRadians(-38),
      roll: 0
    }
  },
  OVERVIEW: {
    destination: Cesium.Cartesian3.fromDegrees(70.4846, 22.7155, 48000),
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

  // Load ArcGIS World Imagery provider
  let baseImageryLayer = null;
  try {
    if (Cesium.ArcGisMapServerImageryProvider.fromUrl) {
      const esriProvider = await Cesium.ArcGisMapServerImageryProvider.fromUrl(
        'https://services.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer'
      );
      baseImageryLayer = new Cesium.ImageryLayer(esriProvider);
    }
  } catch (esriErr) {
    console.error("Failed to load ArcGIS World Imagery, falling back to OSM:", esriErr);
  }

  // Fallback to OSM if ArcGIS fails to initialize
  if (!baseImageryLayer) {
    const osmProvider = new Cesium.UrlTemplateImageryProvider({
      url: 'https://tile.openstreetmap.org/{z}/{x}/{y}.png',
      maximumLevel: 19,
      credit: '© OpenStreetMap contributors'
    });
    baseImageryLayer = new Cesium.ImageryLayer(osmProvider);
  }

  try {
    viewer = new Cesium.Viewer(containerId, {
      terrain: Cesium.Terrain.fromWorldTerrain(),
      baseLayer: baseImageryLayer,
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

    // 1. Load Google Photorealistic 3D Tiles (True 3D Earth Photogrammetry Mesh)
    let google3DTileset = null;
    /* TEMPORARILY DISABLED FOR TESTING
    try {
      if (typeof Cesium.createGooglePhotorealistic3DTileset === 'function') {
        google3DTileset = await Cesium.createGooglePhotorealistic3DTileset();
        viewer.scene.primitives.add(google3DTileset);
        console.log("Google Photorealistic 3D Tiles loaded successfully");
      }
    } catch (googleErr) {
      console.log("Google 3D Tiles fallback:", googleErr);
    }
    */

    // 2. High-resolution satellite imagery base layer fallback (TEMPORARILY DISABLED/BYPASSED FOR TEST 2)
    /*
    try {
      if (Cesium.ArcGisMapServerImageryProvider.fromUrl) {
        const esriProvider = await Cesium.ArcGisMapServerImageryProvider.fromUrl(
          'https://services.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer'
        );
        if (viewer && !viewer.isDestroyed() && !google3DTileset) {
          viewer.imageryLayers.removeAll();
          viewer.imageryLayers.addImageryProvider(esriProvider);
        }
      }
    } catch (esriErr) {
      console.log("Using OpenStreetMap imagery fallback:", esriErr);
    }
    */

    console.log("TEST 2: Google Photorealistic 3D Tiles DISABLED");
    console.log("TEST 2: ArcGIS World Imagery ACTIVE");
    console.log("TEST 2: Cesium World Terrain ENABLED");

    // Enable globe & 3D lighting
    viewer.scene.globe.enableLighting = true;
    viewer.scene.globe.depthTestAgainstTerrain = true;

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
 * One continuous cinematic flight through the storm layer to Aji 4 Dam.
 * The longer duration gives the cloud veil and fog time to build naturally,
 * without the pauses caused by chaining several independent camera flights.
 */
export function flyToDamCloseUp(onComplete, onCloudEntry) {
  if (!viewer) return;

  const durationSeconds = 9;
  viewer.camera.flyTo({
    ...CAMERA_VIEWS.DAM_CLOSE,
    duration: durationSeconds,
    easingFunction: Cesium.EasingFunction.SINE_IN_OUT,
    complete: () => {
      if (onComplete) onComplete();
    },
  });

  // The latter half of this slow descent is inside the cloud band.
  window.setTimeout(() => onCloudEntry?.(), durationSeconds * 1000 * 0.68);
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

/**
 * Adjusts Cesium atmosphere and fog to reflect storm intensity.
 * Called by the opening sequence and can be called by any weather system.
 *
 * @param {number} intensity  0.0 (clear) – 1.0 (full storm)
 */
export function setAtmosphericCondition(intensity) {
  if (!viewer || !viewer.scene) return;

  const clamped = Math.max(0, Math.min(1, intensity));

  // Fog density scales from near-zero (clear) to a stormy overcast
  if (viewer.scene.fog) {
    viewer.scene.fog.enabled = true;
    // Clear = 0.00008, light haze = 0.0002, heavy storm = 0.0008
    viewer.scene.fog.density = 0.00008 + clamped * 0.00072;
    // Increase screen-space error so distant detail degrades naturally in fog
    viewer.scene.fog.screenSpaceErrorFactor = 2.0 + clamped * 3.5;
  }

  // Sky atmosphere scattering: push toward a grey overcast as intensity rises
  if (viewer.scene.skyAtmosphere) {
    try {
      // hueShift = 0 is normal; slight negative tint goes grey-blue (stormy)
      viewer.scene.skyAtmosphere.hueShift = -0.04 * clamped;
      // Saturation drops toward grey in overcast conditions
      viewer.scene.skyAtmosphere.saturationShift = -0.35 * clamped;
      // Brightness dims slightly (overcast diffuses direct sunlight)
      viewer.scene.skyAtmosphere.brightnessShift = -0.18 * clamped;
    } catch (e) {
      // Some Cesium builds don't expose these shifts — silently skip
    }
  }
}
