import * as Cesium from 'cesium';
import { populationDescription } from './population.js';
import { maximumPopulation, populationDotDiameter, villageImpact } from './villageVisuals.js';
import 'cesium/Build/Cesium/Widgets/widgets.css';

Cesium.Ion.defaultAccessToken = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJub25jZSI6InBmTWdQZE55RnBnSTZxeU4iLCJqdGkiOiI5MWY0YjRiOS1lYmU4LTQyZDAtOTZmZi1iNGI1ZTU3OTE0MjUiLCJpZCI6NDY4ODIwLCJpc3MiOiJodHRwczovL2FwaS5jZXNpdW0uY29tIiwiYXVkIjoidW5kZWZpbmVkX2RlZmF1bHQiLCJpYXQiOjE3ODY5NjMwNzF9.ynqWjgr4GpQflcOBzaCh2zz37xsiDedkFMTF2a1zQ9Y';

let viewer = null;
let currentDamEntity = null;
let villageEntityMap = new Map();
let villageBoundaryLayer = null;
let villageFloodImage = Cesium.Material.DefaultImageId;
let villageFloodBounds = Cesium.Cartesian4.ZERO;

const VILLAGE_OUTLINE_MATERIAL = `
  czm_material czm_getMaterial(czm_materialInput materialInput) {
    czm_material material = czm_getDefaultMaterial(materialInput);
    material.diffuse = color.rgb;
    material.alpha = color.a;
    vec2 extent = floodBounds.zw - floodBounds.xy;
    if (all(greaterThan(extent, vec2(0.0)))) {
      vec2 uv = (materialInput.st - floodBounds.xy) / extent;
      if (all(greaterThanEqual(uv, vec2(0.0))) && all(lessThanEqual(uv, vec2(1.0)))) {
        material.alpha *= 1.0 - smoothstep(0.1, 0.3, texture(floodImage, uv).a);
      }
    }
    return material;
  }
`;
let focusRequest = 0;
const villageTerrainHeights = new Map();
let villagePopulationMaximum = 1;

let activeDam = null;
let mapMode = '3D';
let removeMorphListener = null;
let previousMaximumZoomDistance = null;
let previous3DHeading = 0;
const LOCAL_MAX_HEIGHT = 30000;

export function getMapMode() {
  return mapMode;
}

export function isLocalMapView() {
  if (!viewer) return false;
  if (mapMode === '2D') return true;
  const height = viewer.camera.positionCartographic?.height;
  return Number.isFinite(height) && height <= LOCAL_MAX_HEIGHT;
}

function localCenter() {
  const { camera, canvas, globe } = viewer.scene;
  const point = camera.pickEllipsoid(new Cesium.Cartesian2(canvas.clientWidth / 2,
    canvas.clientHeight / 2), globe.ellipsoid);
  if (point) return globe.ellipsoid.cartesianToCartographic(point);
  const rectangle = camera.computeViewRectangle(globe.ellipsoid);
  if (rectangle) return Cesium.Rectangle.center(rectangle);
  return Cesium.Cartographic.fromDegrees(activeDam?.coordinates?.longitude ?? 70.4846,
    activeDam?.coordinates?.latitude ?? 22.7155);
}

function localRectangle(center, height) {
  const latitude = Cesium.Math.toDegrees(center.latitude);
  const longitude = Cesium.Math.toDegrees(center.longitude);
  const halfLat = Math.min(0.045, Math.max(0.003, height / 111320 * 0.6));
  const aspect = viewer.canvas.clientWidth / Math.max(1, viewer.canvas.clientHeight);
  const halfLon = Math.min(0.07, halfLat * aspect / Math.max(0.2, Math.cos(center.latitude)));
  return Cesium.Rectangle.fromDegrees(longitude - halfLon, latitude - halfLat,
    longitude + halfLon, latitude + halfLat);
}

export function setMapMode(mode, { instant = true, preserveView = true } = {}) {
  if (!viewer) return mapMode;
  const next = mode === '2D' ? '2D' : '3D';
  if (next === mapMode) {
    if (instant && viewer.scene.mode === Cesium.SceneMode.MORPHING) {
      if (!preserveView) {
        removeMorphListener?.();
        removeMorphListener = null;
      }
      viewer.scene.completeMorph();
    }
    return mapMode;
  }
  if (next === '2D' && !isLocalMapView()) return mapMode;
  removeMorphListener?.();
  removeMorphListener = null;
  if (viewer.scene.mode === Cesium.SceneMode.MORPHING) viewer.scene.completeMorph();

  const scene = viewer.scene;
  const camera = viewer.camera;
  camera.cancelFlight();
  if (next === '2D') {
    const center = localCenter();
    const rectangle = localRectangle(center, Math.max(300, camera.positionCartographic?.height || 300));
    previous3DHeading = camera.heading;
    previousMaximumZoomDistance = scene.screenSpaceCameraController.maximumZoomDistance;
    scene.screenSpaceCameraController.maximumZoomDistance = LOCAL_MAX_HEIGHT;
    mapMode = '2D';
    removeMorphListener = scene.morphComplete.addEventListener(() => {
      removeMorphListener?.();
      removeMorphListener = null;
      if (mapMode === '2D') camera.setView({ destination: rectangle });
    });
    scene.morphTo2D(instant ? 0 : 0.8);
  } else {
    const rectangle = camera.computeViewRectangle(scene.globe.ellipsoid);
    const center = rectangle ? Cesium.Rectangle.center(rectangle) : localCenter();
    const latSpanM = rectangle ? (rectangle.north - rectangle.south) * Cesium.Ellipsoid.WGS84.maximumRadius : 1500;
    const range = Math.min(12000, Math.max(800, latSpanM * 0.9));
    scene.screenSpaceCameraController.maximumZoomDistance = previousMaximumZoomDistance ?? Infinity;
    previousMaximumZoomDistance = null;
    mapMode = '3D';
    if (preserveView) {
      removeMorphListener = scene.morphComplete.addEventListener(() => {
        removeMorphListener?.();
        removeMorphListener = null;
        if (mapMode !== '3D') return;
        const ground = scene.globe.getHeight(center) ?? 0;
        camera.flyToBoundingSphere(new Cesium.BoundingSphere(
          Cesium.Cartesian3.fromRadians(center.longitude, center.latitude, ground), 0), {
          offset: new Cesium.HeadingPitchRange(previous3DHeading,
            Cesium.Math.toRadians(-42), range),
          duration: instant ? 0 : 0.45
        });
      });
    }
    scene.morphTo3D(instant ? 0 : 0.8);
  }
  if (instant && scene.mode === Cesium.SceneMode.MORPHING) scene.completeMorph();
  scene.requestRender();
  return mapMode;
}

export function toggleMapMode() {
  return setMapMode(mapMode === '3D' ? '2D' : '3D');
}

export function setActiveDam(dam) {
  if (activeDam?.id !== dam?.id) {
    focusRequest++;
    villageTerrainHeights.clear();
    clearVillageEntities();
  }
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

  const osmProvider = new Cesium.UrlTemplateImageryProvider({
    url: 'https://tile.openstreetmap.org/{z}/{x}/{y}.png',
    maximumLevel: 19,
    credit: '© OpenStreetMap contributors'
  });
  const baseImageryLayer = new Cesium.ImageryLayer(osmProvider);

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

    // ArcGIS metadata needs a network request. Let the controls open while it loads.
    if (typeof Cesium.ArcGisMapServerImageryProvider.fromUrl === 'function') {
      Cesium.ArcGisMapServerImageryProvider.fromUrl(
        'https://services.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer'
      ).then(provider => {
        if (!viewer || viewer.isDestroyed()) return;
        viewer.imageryLayers.addImageryProvider(provider);
      }).catch(error => console.warn('Satellite imagery unavailable; using the base map:', error));
    }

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
    console.log("TEST 2: ArcGIS World Imagery loading");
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
 * Fly to the dam without resetting a nearby camera to the global view.
 * A high-altitude approach still allows the cloud-entry effect.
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

  const currentAlt = viewer.camera.positionCartographic?.height || 0;
  const targetView = getCameraViewForDam('DAM_CLOSE', dam);
  const durationSeconds = currentAlt < 200000 ? 2.5 : 8.5;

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

export function setCameraPreset(presetName, dam = activeDam, catchmentBounds = null) {
  if (!viewer) return;
  focusRequest++;
  if (presetName === 'CATCHMENT_POV' && catchmentBounds) {
    const { minLon, minLat, maxLon, maxLat } = catchmentBounds;
    const lonPadding = (maxLon - minLon) * 0.2;
    const latPadding = (maxLat - minLat) * 0.2;
    if (mapMode === '2D') setMapMode('3D', { instant: true, preserveView: false });
    viewer.camera.flyTo({
      destination: Cesium.Rectangle.fromDegrees(
        minLon - lonPadding, minLat - latPadding, maxLon + lonPadding, maxLat + latPadding),
      duration: 2.0,
      easingFunction: Cesium.EasingFunction.QUADRATIC_IN_OUT
    });
    return;
  }
  if (presetName === 'GATE_FLOW_POV' && dam?.coordinates) {
    const target = Cesium.Cartographic.fromDegrees(dam.coordinates.longitude, dam.coordinates.latitude);
    if (mapMode === '2D') {
      viewer.camera.flyTo({ destination: localRectangle(target, 1200), duration: 1.2 });
    } else {
      const groundHeight = viewer.scene.globe.getHeight(target) ?? 0;
      viewer.camera.flyToBoundingSphere(new Cesium.BoundingSphere(
        Cesium.Cartesian3.fromRadians(target.longitude, target.latitude, groundHeight), 0), {
        offset: new Cesium.HeadingPitchRange(0, Cesium.Math.toRadians(-55), 900),
        duration: 2.0
      });
    }
    return;
  }
  if (presetName === 'INUNDATION_POV' && dam?.inundationBounds) {
    const { west, south, east, north } = dam.inundationBounds;
    const lonPadding = (east - west) * 0.05;
    const latPadding = (north - south) * 0.05;
    viewer.camera.flyTo({
      destination: Cesium.Rectangle.fromDegrees(
        west - lonPadding, south - latPadding, east + lonPadding, north + latPadding),
      duration: 2.0,
      easingFunction: Cesium.EasingFunction.QUADRATIC_IN_OUT
    });
    return;
  }
  if (presetName === 'EAGLE_EYE_VILLAGES' && villageEntityMap.size && mapMode === '3D') {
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

  if (mapMode === '2D') {
    const target = Cesium.Cartographic.fromCartesian(targetView.destination);
    if (target.height <= LOCAL_MAX_HEIGHT) {
      viewer.camera.flyTo({ destination: localRectangle(target, target.height), duration: 1.2 });
      return;
    }
    setMapMode('3D', { instant: true, preserveView: false });
  }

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
function villagePosition(village) {
  const longitude = village?.coordinates?.longitude ??
    ((activeDam?.coordinates?.longitude ?? 70.4846) + (village?.offsetLon || 0));
  const latitude = village?.coordinates?.latitude ??
    ((activeDam?.coordinates?.latitude ?? 22.7155) + (village?.offsetLat || 0));
  return Number.isFinite(longitude) && Number.isFinite(latitude) ? { longitude, latitude } : null;
}

function clearVillageEntities() {
  if (viewer) {
    villageEntityMap.forEach(entity => viewer.entities.remove(entity));
    if (villageBoundaryLayer) {
      const material = villageBoundaryLayer.appearance.material;
      viewer.scene.primitives.remove(villageBoundaryLayer);
      if (!material.isDestroyed()) material.destroy();
    }
  }
  villageEntityMap.clear();
  villageBoundaryLayer = null;
}

export function setVillageInundationFrame(image, rectangle) {
  villageFloodImage = image ?? Cesium.Material.DefaultImageId;
  villageFloodBounds = rectangle
    ? new Cesium.Cartesian4(rectangle.west, rectangle.south, rectangle.east, rectangle.north)
    : Cesium.Cartesian4.ZERO;
  if (villageBoundaryLayer) {
    const uniforms = villageBoundaryLayer.appearance.material.uniforms;
    uniforms.floodImage = villageFloodImage;
    uniforms.floodBounds = villageFloodBounds;
  }
}

function villageOutlineGeometry(positions) {
  const geometry = Cesium.PolylineGeometry.createGeometry(new Cesium.PolylineGeometry({
    positions,
    width: 2,
    vertexFormat: Cesium.PolylineMaterialAppearance.VERTEX_FORMAT,
  }));
  if (!geometry) return;
  // Use longitude and latitude as texture coordinates so the outline samples the flood raster.
  const vertices = geometry.attributes.position.values;
  const coordinates = geometry.attributes.st.values;
  const position = new Cesium.Cartesian3();
  const location = new Cesium.Cartographic();
  for (let i = 0, j = 0; i < vertices.length; i += 3, j += 2) {
    Cesium.Cartesian3.fromArray(vertices, i, position);
    Cesium.Ellipsoid.WGS84.cartesianToCartographic(position, location);
    coordinates[j] = Cesium.Math.toDegrees(location.longitude);
    coordinates[j + 1] = Cesium.Math.toDegrees(location.latitude);
  }
  return geometry;
}

export function setupVillageBoundaries(features) {
  if (!viewer) return;
  clearVillageEntities();
  const color = Cesium.Color.fromCssColorString('#f5d68c');
  const outlines = [];
  for (const { geometry, properties = {} } of features) {
    const { id, name, coordinates } = properties;
    const polygons = geometry?.type === 'Polygon' ? [geometry.coordinates]
      : geometry?.type === 'MultiPolygon' ? geometry.coordinates : [];
    for (const ring of polygons.flat()) {
      if (ring.length < 4) continue;
      const positions = ring.map(([longitude, latitude]) => {
        const location = Cesium.Cartographic.fromDegrees(longitude, latitude);
        const height = viewer.scene.globe.getHeight(location) ?? 0;
        return Cesium.Cartesian3.fromRadians(location.longitude, location.latitude, height);
      });
      const geometry = villageOutlineGeometry(positions);
      if (geometry) outlines.push(new Cesium.GeometryInstance({ geometry }));
    }
    if (!coordinates) continue;
    const label = viewer.entities.add({
      id: `village-label-${id}`,
      name,
      position: Cesium.Cartesian3.fromDegrees(coordinates.longitude, coordinates.latitude),
      label: {
        text: name,
        heightReference: Cesium.HeightReference.CLAMP_TO_GROUND,
        font: '600 12px sans-serif',
        fillColor: Cesium.Color.WHITE,
        outlineColor: Cesium.Color.BLACK,
        outlineWidth: 3,
        style: Cesium.LabelStyle.FILL_AND_OUTLINE,
      },
    });
    villageEntityMap.set(id, label);
  }
  if (outlines.length) {
    villageBoundaryLayer = viewer.scene.primitives.add(new Cesium.Primitive({
      geometryInstances: outlines,
      appearance: new Cesium.PolylineMaterialAppearance({
        material: new Cesium.Material({
          fabric: {
            type: 'AjiVillageOutline',
            uniforms: { color, floodImage: villageFloodImage, floodBounds: villageFloodBounds },
            source: VILLAGE_OUTLINE_MATERIAL,
          },
        }),
        renderState: { depthTest: { enabled: false } },
      }),
      asynchronous: false,
      compressVertices: false,
      allowPicking: false,
    }));
  }
  viewer.scene.requestRender();
}

export function setupVillageMarkers(villages) {
  if (!viewer) return;

  clearVillageEntities();
  const mappedVillages = villages.filter(v => villagePosition(v));
  if (!mappedVillages.length) {
    focusRequest++;
  }

  villagePopulationMaximum = maximumPopulation(villages);

  mappedVillages.forEach(v => {
    const { longitude: vLon, latitude: vLat } = villagePosition(v);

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
    if (!entity?.point) return;
    entity.point.pixelSize = populationDotDiameter(v.population, villagePopulationMaximum) || 6;
    const fatalities = villageImpact(v).fatalities;
    entity.point.outlineColor = fatalities > 0
      ? Cesium.Color.fromCssColorString('#fb7185') : Cesium.Color.WHITE;
    entity.point.outlineWidth = fatalities > 0 ? 5 : 2;

    if (v.status === "FLOODED") {
      entity.point.color = Cesium.Color.fromCssColorString('#ef4444');
      entity.label.text = `🚨 ${v.name} [FLOODED]`;
    } else if (v.status === "UNKNOWN") {
      entity.point.color = Cesium.Color.fromCssColorString('#94a3b8');
      entity.label.text = `${v.name} [COVERAGE INCOMPLETE]`;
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

function cachedTerrainHeight(longitude, latitude) {
  const key = `${longitude},${latitude}`;
  const cached = villageTerrainHeights.get(key);
  if (Number.isFinite(cached)) return cached;
  return viewer.scene.globe.getHeight(Cesium.Cartographic.fromDegrees(longitude, latitude)) ?? 0;
}

async function sampleVillageTerrain(longitude, latitude) {
  const terrainProvider = viewer?.terrainProvider;
  if (!terrainProvider?.availability) return null;
  try {
    const [position] = await Cesium.sampleTerrainMostDetailed(terrainProvider,
      [Cesium.Cartographic.fromDegrees(longitude, latitude)]);
    if (!Number.isFinite(position.height)) return null;
    villageTerrainHeights.set(`${longitude},${latitude}`, position.height);
    return position.height;
  } catch (error) {
    console.warn('Village terrain height unavailable:', error);
    return null;
  }
}

function flyToVillage3D(longitude, latitude, height, duration = 1.4) {
  const target = Cesium.Cartesian3.fromDegrees(longitude, latitude, height);
  viewer.camera.cancelFlight();
  viewer.camera.flyToBoundingSphere(new Cesium.BoundingSphere(target, 100), {
    offset: new Cesium.HeadingPitchRange(Cesium.Math.toRadians(25), Cesium.Math.toRadians(-38), 2100),
    duration
  });
}

/** Centre a selected settlement on the always-3D Earth. */
export function focusVillage(village) {
  if (!viewer) return;
  const location = villagePosition(village);
  if (!location) return;
  const { longitude, latitude } = location;
  const request = ++focusRequest;
  if (mapMode === '2D') {
    viewer.camera.cancelFlight();
    viewer.camera.flyTo({
      destination: Cesium.Rectangle.fromDegrees(longitude - 0.012, latitude - 0.009,
        longitude + 0.012, latitude + 0.009),
      duration: 1.2
    });
    return;
  }
  const initialHeight = cachedTerrainHeight(longitude, latitude);
  flyToVillage3D(longitude, latitude, initialHeight);
  if (villageTerrainHeights.has(`${longitude},${latitude}`)) return;
  sampleVillageTerrain(longitude, latitude).then(height => {
    if (height === null || !viewer || viewer.isDestroyed() || request !== focusRequest) return;
    if (Math.abs(height - initialHeight) > 25) flyToVillage3D(longitude, latitude, height, 0.6);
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
