import * as Cesium from 'cesium';
import { populationDescription } from './population.js';
import { maximumPopulation, populationDotDiameter, villageImpact } from './villageVisuals.js';
import 'cesium/Build/Cesium/Widgets/widgets.css';

Cesium.Ion.defaultAccessToken = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJub25jZSI6InBmTWdQZE55RnBnSTZxeU4iLCJqdGkiOiI5MWY0YjRiOS1lYmU4LTQyZDAtOTZmZi1iNGI1ZTU3OTE0MjUiLCJpZCI6NDY4ODIwLCJpc3MiOiJodHRwczovL2FwaS5jZXNpdW0uY29tIiwiYXVkIjoidW5kZWZpbmVkX2RlZmF1bHQiLCJpYXQiOjE3ODY5NjMwNzF9.ynqWjgr4GpQflcOBzaCh2zz37xsiDedkFMTF2a1zQ9Y';

let viewer = null;
let currentDamEntity = null;
let villageEntityMap = new Map();
let villagePopulationMaximum = 1;

let activeDam = null;

export function setActiveDam(dam) {
  activeDam = dam;
}

export function getCameraViewForDam(presetName, dam = activeDam) {
  const lon = dam?.coordinates?.longitude ?? 70.4846;
  const lat = dam?.coordinates?.latitude ?? 22.7155;
  const baseH = dam?.coordinates?.height ?? 500;

  switch (presetName) {
    case 'GATE_FLOW_POV':
      return {
        destination: Cesium.Cartesian3.fromDegrees(lon + 0.0014, lat - 0.0013, Math.max(250, baseH * 0.6)),
        orientation: { heading: Cesium.Math.toRadians(325), pitch: Cesium.Math.toRadians(-22), roll: 0 }
      };
    case 'DISTRICT_POV':
      return {
        destination: Cesium.Cartesian3.fromDegrees(lon - 0.0226, lat + 0.0165, Math.max(1400, baseH * 2.5)),
        orientation: { heading: Cesium.Math.toRadians(315), pitch: Cesium.Math.toRadians(-30), roll: 0 }
      };
    case 'CATCHMENT_POV':
      return {
        destination: Cesium.Cartesian3.fromDegrees(lon + 0.05, lat - 0.06, 62000),
        orientation: { heading: Cesium.Math.toRadians(0), pitch: Cesium.Math.toRadians(-85), roll: 0 }
      };
    case 'EAGLE_EYE_VILLAGES':
      return {
        destination: Cesium.Cartesian3.fromDegrees(lon - 0.038, lat + 0.038, 9800),
        orientation: { heading: Cesium.Math.toRadians(0), pitch: Cesium.Math.toRadians(-89.5), roll: 0 }
      };
    case 'UPSTREAM_RESERVOIR':
      return {
        destination: Cesium.Cartesian3.fromDegrees(lon + 0.035, lat - 0.035, 14000),
        orientation: { heading: Cesium.Math.toRadians(190), pitch: Cesium.Math.toRadians(-45), roll: 0 }
      };
    case 'DOWNSTREAM_VALLEY':
      return {
        destination: Cesium.Cartesian3.fromDegrees(lon - 0.042, lat + 0.035, 8500),
        orientation: { heading: Cesium.Math.toRadians(140), pitch: Cesium.Math.toRadians(-38), roll: 0 }
      };
    case 'OVERVIEW':
      return {
        destination: Cesium.Cartesian3.fromDegrees(lon, lat, 48000),
        orientation: { heading: Cesium.Math.toRadians(0), pitch: Cesium.Math.toRadians(-65), roll: 0 }
      };
    case 'DAM_CLOSE':
    default:
      return {
        destination: Cesium.Cartesian3.fromDegrees(lon, lat, Math.max(600, baseH)),
        orientation: { heading: Cesium.Math.toRadians(25), pitch: Cesium.Math.toRadians(-20), roll: 0 }
      };
  }
}

export const CAMERA_VIEWS = {
  GATE_FLOW_POV: null,
  DISTRICT_POV: null,
  CATCHMENT_POV: null,
  EAGLE_EYE_VILLAGES: null,
  UPSTREAM_RESERVOIR: null,
  DOWNSTREAM_VALLEY: null,
  OVERVIEW: null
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

    window.viewer = viewer;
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
  if (duration <= 0) {
    viewer.camera.setView({
      destination: Cesium.Cartesian3.fromDegrees(78.9629, 22.5937, 5200000),
      orientation: {
        heading: Cesium.Math.toRadians(0),
        pitch: Cesium.Math.toRadians(-85),
        roll: 0
      }
    });
    return;
  }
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
 * Continuous cinematic flight from space / high altitude through the storm & cloud layer to the dam.
 * 8.5 seconds duration allows entering through the clouds at ~32 km.
 */
export function flyToDamCloseUp(damOrOnComplete, onCompleteOrCloudEntry, onCloudEntry) {
  if (!viewer) return;

  let dam = activeDam;
  let onComplete = null;
  let onCloud = null;

  if (typeof damOrOnComplete === 'function') {
    onComplete = damOrOnComplete;
    onCloud = onCompleteOrCloudEntry;
    if (onCloudEntry && onCloudEntry.coordinates) {
      dam = onCloudEntry;
      activeDam = dam;
    }
  } else if (damOrOnComplete && damOrOnComplete.coordinates) {
    dam = damOrOnComplete;
    activeDam = dam;
    onComplete = onCompleteOrCloudEntry;
    onCloud = onCloudEntry;
  }

  // Ensure flight begins high in space / global view if camera is close to ground
  const currentAlt = viewer.camera.positionCartographic?.height || 0;
  if (currentAlt < 200000) {
    viewer.camera.setView({
      destination: Cesium.Cartesian3.fromDegrees(78.9629, 22.5937, 5200000),
      orientation: {
        heading: Cesium.Math.toRadians(0),
        pitch: Cesium.Math.toRadians(-85),
        roll: 0
      }
    });
  }

  const targetView = getCameraViewForDam('DAM_CLOSE', dam);
  const durationSeconds = 8.5;

  viewer.camera.flyTo({
    destination: targetView.destination,
    orientation: targetView.orientation,
    duration: durationSeconds,
    easingFunction: Cesium.EasingFunction.SINE_IN_OUT,
    complete: () => {
      if (onComplete) onComplete();
    },
  });

  // At ~68% into the flight (below ~32 km altitude), camera enters the cloud band
  window.setTimeout(() => onCloud?.(), durationSeconds * 1000 * 0.68);
}

export function setCameraPreset(presetName, dam = activeDam) {
  if (!viewer) return;
  if (presetName === 'EAGLE_EYE_VILLAGES' && villageEntityMap.size) {
    const positions = [...villageEntityMap.values()]
      .map(entity => entity.position.getValue(viewer.clock.currentTime));
    const bounds = Cesium.BoundingSphere.fromPoints(positions);
    viewer.camera.flyToBoundingSphere(bounds, {
      offset: new Cesium.HeadingPitchRange(0, Cesium.Math.toRadians(-50), Math.max(16000, bounds.radius * 6)),
      duration: 1.5
    });
    return;
  }
  const targetView = getCameraViewForDam(presetName, dam);
  if (!targetView) return;

  viewer.camera.flyTo({
    destination: targetView.destination,
    orientation: targetView.orientation,
    duration: 2.0,
    easingFunction: Cesium.EasingFunction.QUADRATIC_IN_OUT
  });
}

/**
 * Adds clean 3D interactive pins for downstream settlements
 */
export function setupVillageMarkers(villages) {
  if (!viewer) return;

  villageEntityMap.forEach(e => viewer.entities.remove(e));
  villageEntityMap.clear();

  const baseLon = activeDam?.coordinates?.longitude || 70.4846;
  const baseLat = activeDam?.coordinates?.latitude || 22.7155;
  villagePopulationMaximum = maximumPopulation(villages);

  villages.forEach(v => {
    const vLon = v.coordinates?.longitude ?? (baseLon + (v.offsetLon || 0));
    const vLat = v.coordinates?.latitude ?? (baseLat + (v.offsetLat || 0));

    const entity = viewer.entities.add({
      name: v.name,
      description: populationDescription(v),
      position: Cesium.Cartesian3.fromDegrees(vLon, vLat),
      point: {
        pixelSize: populationDotDiameter(v.population, villagePopulationMaximum) || 6,
        heightReference: Cesium.HeightReference.CLAMP_TO_GROUND,
        disableDepthTestDistance: Number.POSITIVE_INFINITY,
        color: Cesium.Color.fromCssColorString('#10b981'),
        outlineColor: Cesium.Color.WHITE,
        outlineWidth: 2
      },
      label: {
        text: `🏘️ ${v.name}`,
        heightReference: Cesium.HeightReference.CLAMP_TO_GROUND,
        disableDepthTestDistance: Number.POSITIVE_INFINITY,
        font: '600 12px -apple-system, sans-serif',
        fillColor: Cesium.Color.WHITE,
        outlineColor: Cesium.Color.BLACK,
        outlineWidth: 3,
        style: Cesium.LabelStyle.FILL_AND_OUTLINE,
        verticalOrigin: Cesium.VerticalOrigin.BOTTOM,
        pixelOffset: new Cesium.Cartesian2(0, -(populationDotDiameter(v.population, villagePopulationMaximum) / 2 + 10))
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
    entity.point.pixelSize = populationDotDiameter(v.population, villagePopulationMaximum) || 6;
    const fatalities = villageImpact(v).fatalities;
    entity.point.outlineColor = fatalities > 0
      ? Cesium.Color.fromCssColorString('#fb7185') : Cesium.Color.WHITE;
    entity.point.outlineWidth = fatalities > 0 ? 5 : 2;

    if (v.status === "FLOODED") {
      entity.point.color = Cesium.Color.fromCssColorString('#ef4444');
      entity.label.text = `🚨 ${v.name} [FLOODED]`;
    } else if (v.status === "WARNING") {
      entity.point.color = Cesium.Color.fromCssColorString('#f59e0b');
      entity.label.text = `⚠️ ${v.name} [WARNING]\nDepth: ${v.floodDepth}m`;
    } else {
      entity.point.color = Cesium.Color.fromCssColorString('#10b981');
      entity.label.text = `🏘️ ${v.name}`;
    }
    if (fatalities > 0) {
      entity.label.text += `\nGame estimate: ${fatalities.toLocaleString('en-IN')} fatalities`;
    }
  });
}

/** Centre the map over a settlement selected in the sidebar. */
export function focusVillage(village) {
  if (!viewer || !village?.coordinates) return;
  const { longitude, latitude } = village.coordinates;
  if (!Number.isFinite(longitude) || !Number.isFinite(latitude)) return;
  const marker = villageEntityMap.get(village.id);
  if (marker) {
    viewer.camera.cancelFlight();
    viewer.flyTo(marker, { duration: 1.5,
      offset: new Cesium.HeadingPitchRange(0, Cesium.Math.toRadians(-45), 3500) });
    return;
  }
  const terrainHeight = viewer.scene.globe.getHeight(
    Cesium.Cartographic.fromDegrees(longitude, latitude)
  ) ?? 0;
  viewer.camera.cancelFlight();
  viewer.camera.flyTo({
    destination: Cesium.Cartesian3.fromDegrees(longitude, latitude, terrainHeight + 3200),
    orientation: { heading: 0, pitch: -Cesium.Math.PI_OVER_TWO, roll: 0 },
    duration: 1.5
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
