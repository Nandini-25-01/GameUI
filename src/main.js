import * as Cesium from 'cesium';
import { 
  initCesiumScene, 
  setCameraPreset, 
  setMapMode,
  toggleMapMode,
  getMapMode,
  isLocalMapView,
  focusVillage,
  setActiveDam,
  setupVillageMarkers, 
  updateVillageMarkers, 
  setAtmosphericCondition
} from './scene.js';
import { Dam3DStructure } from './gates.js';
import { gameRequest, ServerSimulation } from './serverSimulation.js';
import { initTrainingStory, trainingFlood } from './trainingStory.js';
import { DamSimulation } from './simulation.js';
import { VolumetricRainSystem } from './weather.js';
import { loadReservoirLayer, removeReservoirLayer } from './reservoir.js';
import { loadCatchmentLayer, removeCatchmentLayer, toggleCatchmentVisibility } from './catchment.js';
import { loadCatchmentGeometry } from './catchmentGeometry.js';
import { loadRoadNetwork, removeRoadNetwork, setRoadNetworkVisible } from './roadNetwork.js';
import { loadPopulationGrid, clearPopulationGrid } from './populationGrid.js';
import { resetImpactVisuals } from './impactPanel.js';
import {
  initUI,
  setLandscapePreviewPlacement,
  setLandscapePreviewRainPlaced,
  setLandscapePreviewStatus,
  updateGameHUD,
  showToast,
  setDateModeState,
  setRoadNetworkState
} from './ui.js';
import { stormState } from './stormState.js';
import { LightningSystem } from './lightning.js';
import { CloudSystem } from './cloudSystem.js';
import { WaterFlowEffects } from './waterEffect.js';
import { precipitationManager } from './precipitationTimeSeries.js';
import { clearFloodplainView, loadFloodplainView, setFloodplainImpacts } from './floodplainMap.js';
import { clearInundationLayer, loadInundationLayer, updateInundationLayer } from './inundationScenarios.js';
import { enableHBVPreview, forecastPreviewRain, initPreviewInflow, resetPreviewInflow, updatePreviewInflow } from './previewInflow.js';
import { PREVIEW_DURATION_SECONDS, RunoffLayer, samplePreviewRunoff, sampleRunoffMotion } from './observationRunoff.js';
import {
  initHydroMapPanel,
  updateHydroMapPanel,
  setHydroMapDate,
  setHydroMapRainArea
} from './hydroMapPanel.js';
import {
  destroyPreviewRainMap,
  initPreviewRainMap,
  setPreviewRainMapPlacement,
  setPreviewRainMapSelection
} from './previewRainMap.js';

let viewer = null;
let dam3D = null;
let simulation = null;
let rainSystem = null;
let cloudSystem = null;        // CloudSystem — always-on altitude-gated cloud layer
let lightningSystem = null;   // LightningSystem — persists for the whole session
let waterFlowEffects = null;  // Dynamic spillway chute, district logging & evacuation routes
let currentDam = null;        // Active dam definition
let isDateModeActive = false; // Toggle state for Date Mode (historical CSV vs. random storm)
let activeDateString = '2024-08-27'; // Default to peak cloudburst
let stormAtDamActive = false; // Storm effects begin only after the run starts
let lastTimestamp = 0;
let animationFrameId = null;
let activeCatchmentGeometry = null;
let previewRainMarker = null;
let previewPlacementActive = false;
let previewLoadVersion = 0;
let previewRunoffFrame = null;
let previewRunoffLayer = null;
let runStormArea = null;
let selectedRainArea = null;
let runStormMarker = null;
let runInflow = null;
let floodplainAutoOpened = false;

function openFloodplainAfterDecision() {
  if (floodplainAutoOpened || currentDam?.id !== 'aji4') return;
  const tab = document.getElementById('tabShowFloodplain');
  if (!tab) return;
  const viewingInflow = document.getElementById('runoffViewBtn').classList.contains('active');
  clearRunInflow();
  if (viewingInflow) document.querySelector('.cam-btn[data-view="GATE_FLOW_POV"]').click();
  tab.disabled = false;
  tab.click();
  floodplainAutoOpened = true;
}

function syncMapModeButton() {
  const local = isLocalMapView();
  const mode = getMapMode();
  for (const [buttonId, panelId] of [['mapModeBtn', 'gameControlDeck'], ['previewMapModeBtn', 'landscapePreview']]) {
    const button = document.getElementById(buttonId);
    const panel = document.getElementById(panelId);
    if (!button || !panel) continue;
    button.hidden = !local || panel.classList.contains('hidden');
    if (button.dataset.mode !== mode) {
      button.dataset.mode = mode;
      button.textContent = mode === '3D' ? '2D map' : '3D terrain';
      button.setAttribute('aria-pressed', String(mode === '2D'));
    }
  }
}

function getStormRadiusKm(dam = currentDam) {
  const areaKm2 = Math.max(1, Number(dam?.catchmentAreaKm2) || 1);
  return Math.max(4, Math.min(14, Math.sqrt(areaKm2 / Math.PI) * 0.18));
}

function chooseRandomRunStormArea(dam = currentDam) {
  const points = activeCatchmentGeometry?.validSpawnPoints || [];
  if (!points.length) return null;

  const point = points[Math.floor(Math.random() * points.length)];
  return {
    longitude: point.longitude,
    latitude: point.latitude,
    radiusKm: getStormRadiusKm(dam)
  };
}

function clearRunStormMarker() {
  if (runStormMarker && viewer) {
    viewer.entities.remove(runStormMarker);
  }
  runStormMarker = null;
}

function updateRunStormMarker(area) {
  clearRunStormMarker();
  if (!viewer || !area) return;

  runStormMarker = viewer.entities.add({
    name: 'Active rain area',
    position: Cesium.Cartesian3.fromDegrees(area.longitude, area.latitude),
    point: {
      pixelSize: 11,
      color: Cesium.Color.fromCssColorString('#38bdf8'),
      outlineColor: Cesium.Color.WHITE,
      outlineWidth: 2,
      heightReference: Cesium.HeightReference.CLAMP_TO_GROUND,
      disableDepthTestDistance: Number.POSITIVE_INFINITY
    },
    ellipse: {
      semiMajorAxis: area.radiusKm * 1000,
      semiMinorAxis: area.radiusKm * 1000,
      material: Cesium.Color.fromCssColorString('#0284c7').withAlpha(0.2),
      outline: true,
      outlineColor: Cesium.Color.fromCssColorString('#38bdf8').withAlpha(0.9),
      outlineWidth: 2,
      heightReference: Cesium.HeightReference.CLAMP_TO_GROUND
    },
    label: {
      text: area.isUserPlaced ? '🌧️ Selected Rain Area' : '🌧️ Active Rain Cell',
      font: 'bold 12px Inter, -apple-system, sans-serif',
      fillColor: Cesium.Color.WHITE,
      outlineColor: Cesium.Color.fromCssColorString('#0f172a'),
      outlineWidth: 3,
      style: Cesium.LabelStyle.FILL_AND_OUTLINE,
      verticalOrigin: Cesium.VerticalOrigin.BOTTOM,
      pixelOffset: new Cesium.Cartesian2(0, -16),
      heightReference: Cesium.HeightReference.CLAMP_TO_GROUND,
      disableDepthTestDistance: Number.POSITIVE_INFINITY
    }
  });
}

function assignRunStormArea(dam = currentDam, preferredArea = selectedRainArea) {
  const nextArea = preferredArea || chooseRandomRunStormArea(dam);
  if (!nextArea || !rainSystem?.setStormLocation(
    nextArea.longitude,
    nextArea.latitude,
    nextArea.radiusKm
  )) {
    runStormArea = null;
    setHydroMapRainArea(null);
    clearRunStormMarker();
    return null;
  }

  runStormArea = { ...nextArea };
  setHydroMapRainArea(runStormArea);

  if (cloudSystem) {
    cloudSystem.anchorLng = runStormArea.longitude;
    cloudSystem.anchorLat = runStormArea.latitude;
  }

  updateRunStormMarker(runStormArea);
  return runStormArea;
}

function focusRunStormArea(area = runStormArea, notify = true) {
  if (!viewer || !area) return;

  document.querySelectorAll('.cam-btn').forEach(button => button.classList.remove('active'));
  if (notify) showToast('Viewing the active rain cell. Use Gate to return to dam operations.');
  if (getMapMode() === '2D') {
    const half = Math.min(0.045, Math.max(0.012, area.radiusKm / 111.32));
    viewer.camera.flyTo({
      destination: Cesium.Rectangle.fromDegrees(area.longitude - half, area.latitude - half,
        area.longitude + half, area.latitude + half),
      duration: 1.5
    });
    return;
  }
  viewer.camera.flyTo({
    destination: Cesium.Cartesian3.fromDegrees(
      area.longitude,
      area.latitude,
      Math.min(7800, Math.max(3200, area.radiusKm * 340))
    ),
    orientation: {
      heading: viewer.camera.heading,
      pitch: Cesium.Math.toRadians(-58),
      roll: 0
    },
    duration: 1.8,
    easingFunction: Cesium.EasingFunction.QUADRATIC_IN_OUT
  });

}

function clearPreviewRainMarker() {
  if (previewRainMarker && viewer) {
    viewer.entities.remove(previewRainMarker);
  }
  previewRainMarker = null;
}

function setPreviewRainPlacement(active) {
  previewPlacementActive = Boolean(active);
  setPreviewRainMapPlacement(previewPlacementActive);
}

function clearPreviewRunoff() {
  if (previewRunoffFrame !== null) cancelAnimationFrame(previewRunoffFrame);
  previewRunoffFrame = null;
  if (previewRunoffLayer) {
    previewRunoffLayer.destroy();
    previewRunoffLayer = null;
    rainSystem?.setIntensity(0);
  }
}

function focusRunoffRoute(storm, path = []) {
  if (!viewer || !currentDam || !storm) return;
  const gate = currentDam.coordinates;
  const longitudes = [storm.longitude, gate.longitude, ...path.map(([lon]) => lon)];
  const latitudes = [storm.latitude, gate.latitude, ...path.map(([, lat]) => lat)];
  const latPadding = storm.radiusKm / 111.32 + .012;
  const lonPadding = latPadding / Math.cos(Cesium.Math.toRadians(storm.latitude));
  viewer.camera.flyTo({
    destination: Cesium.Rectangle.fromDegrees(
      Math.min(...longitudes) - lonPadding, Math.min(...latitudes) - latPadding,
      Math.max(...longitudes) + lonPadding, Math.max(...latitudes) + latPadding,
    ),
    duration: 1.2,
  });
}

function clearRunInflow() {
  runInflow?.layer?.destroy();
  runInflow = null;
  document.getElementById('runoffViewBtn').hidden = true;
  document.getElementById('runoffMapNote').hidden = true;
}

async function showRunInflow(area) {
  const button = document.getElementById('runoffViewBtn');
  const view = { path: [], layer: null, elapsed: 0 };
  runInflow = view;
  button.hidden = false;
  button.click();
  try {
    const { longitude, latitude, radiusKm } = area;
    const { runoffPath } = await gameRequest('/runoff-path', { longitude, latitude, radiusKm });
    if (runInflow !== view) return;
    if (runoffPath?.length > 1) {
      view.path = runoffPath;
      view.layer = new RunoffLayer(viewer, runoffPath);
      document.getElementById('runoffMapNote').hidden = false;
      return;
    }
  } catch (error) {
    console.warn('Runoff route unavailable:', error);
  }
  if (runInflow !== view) return;
  clearRunInflow();
  if (button.classList.contains('active')) document.querySelector('.cam-btn[data-view="GATE_FLOW_POV"]').click();
}

function playPreviewRunoff(forecast) {
  if (currentDam?.id !== 'aji4' || document.getElementById('landscapePreview').classList.contains('hidden')) return;
  const { runoffPath, storm } = forecast;
  focusRunoffRoute(storm, runoffPath);
  previewRunoffLayer = new RunoffLayer(viewer, runoffPath);
  const start = performance.now();
  let lastReading = -Infinity;
  const animate = now => {
    const elapsed = (now - start) / 1000;
    const sample = samplePreviewRunoff(forecast, elapsed);
    const finished = elapsed >= PREVIEW_DURATION_SECONDS;
    previewRunoffLayer.update(sample);
    rainSystem?.setIntensity(finished ? 0 : sample.rainMmHr);
    if (now - lastReading >= 150 || finished) {
      updatePreviewInflow(forecast, finished ? undefined : sample);
      lastReading = now;
    }
    viewer.scene.requestRender();
    if (finished) {
      previewRunoffLayer.destroy();
      previewRunoffLayer = null;
      previewRunoffFrame = null;
    } else {
      previewRunoffFrame = requestAnimationFrame(animate);
    }
  };
  previewRunoffFrame = requestAnimationFrame(animate);
}

function placePreviewRain(longitude, latitude) {
  const radiusKm = getStormRadiusKm();

  if (!rainSystem?.setStormLocation(longitude, latitude, radiusKm)) {
    setLandscapePreviewStatus('Rain could not be placed at that location. Try another point.', 'error');
    return;
  }

  selectedRainArea = {
    longitude,
    latitude,
    radiusKm,
    isUserPlaced: true
  };

  clearPreviewRainMarker();
  previewRainMarker = viewer.entities.add({
    name: 'Preview rain area',
    position: Cesium.Cartesian3.fromDegrees(longitude, latitude),
    point: {
      pixelSize: 11,
      color: Cesium.Color.fromCssColorString('#7dd3fc'),
      outlineColor: Cesium.Color.WHITE,
      outlineWidth: 2,
      heightReference: Cesium.HeightReference.CLAMP_TO_GROUND
    },
    ellipse: {
      semiMajorAxis: radiusKm * 1000,
      semiMinorAxis: radiusKm * 1000,
      material: Cesium.Color.fromCssColorString('#38bdf8').withAlpha(0.12),
      outline: true,
      outlineColor: Cesium.Color.fromCssColorString('#7dd3fc').withAlpha(0.85),
      heightReference: Cesium.HeightReference.CLAMP_TO_GROUND
    },
    label: {
      text: 'Preview rain',
      font: '700 12px sans-serif',
      fillColor: Cesium.Color.WHITE,
      outlineColor: Cesium.Color.BLACK,
      outlineWidth: 3,
      style: Cesium.LabelStyle.FILL_AND_OUTLINE,
      verticalOrigin: Cesium.VerticalOrigin.BOTTOM,
      pixelOffset: new Cesium.Cartesian2(0, -14),
      heightReference: Cesium.HeightReference.CLAMP_TO_GROUND
    }
  });

  setPreviewRainPlacement(false);
  setPreviewRainMapSelection(longitude, latitude, radiusKm);
  const previewOnly = currentDam.id === 'aji4';
  setLandscapePreviewRainPlaced(longitude, latitude, previewOnly);
  if (previewOnly) {
    forecastPreviewRain(selectedRainArea);
    return;
  }
  stormState.set(0.42, 'building');
  setAtmosphericCondition(0.32);
  if (cloudSystem) {
    cloudSystem.anchorLng = longitude;
    cloudSystem.anchorLat = latitude;
    cloudSystem.setStormIntensity(0.42);
  }
  lightningSystem?.stop();
  rainSystem.startRainGradually(62, 800);

  viewer.camera.flyTo({
    destination: Cesium.Cartesian3.fromDegrees(longitude, latitude, Math.min(7800, Math.max(3600, radiusKm * 320))),
    orientation: {
      heading: viewer.camera.heading,
      pitch: Cesium.Math.toRadians(-58),
      roll: 0
    },
    duration: 1.8,
    easingFunction: Cesium.EasingFunction.QUADRATIC_IN_OUT
  });
}

async function prepareDamPreview(dam) {
  const loadVersion = ++previewLoadVersion;
  clearInundationLayer();
  clearPopulationGrid(viewer);
  currentDam = dam;
  setActiveDam(dam);
  setMapMode('3D', { instant: true, preserveView: false });
  syncMapModeButton();
  resetPreviewInflow();
  stopSimulationLoop();
  setPreviewRainPlacement(false);
  clearPreviewRainMarker();
  clearRunStormMarker();
  selectedRainArea = null;
  runStormArea = null;
  stormAtDamActive = false;
  lightningSystem?.stop();
  lightningSystem?.unlockAudio();
  stormState.set(0, 'calm');
  setAtmosphericCondition(0);
  cloudSystem?.setStormIntensity(0);

  if (simulation?.serverMode) { simulation.dispose(); simulation = new DamSimulation(); }
  simulation.reset(dam);
  resetImpactVisuals();
  updateGameHUD(simulation.getMetrics());

  setRoadNetworkState({ available: false, loading: Boolean(dam.roadsGeoJson), visible: false });
  loadRoadNetwork(viewer, dam).then(state => {
    if (loadVersion === previewLoadVersion) setRoadNetworkState(state);
  }).catch(error => {
    if (loadVersion === previewLoadVersion) {
      setRoadNetworkState({ available: false, visible: false, error: 'Road data could not be loaded.' });
      console.warn('Road layer:', error);
    }
  });

  if (dam3D) dam3D.destroy();
  if (viewer) {
    dam3D = new Dam3DStructure(viewer, {
      longitude: dam.coordinates.longitude,
      latitude: dam.coordinates.latitude
    }, dam.name);
  }

  if (cloudSystem) {
    cloudSystem.anchorLng = dam.coordinates.longitude;
    cloudSystem.anchorLat = dam.coordinates.latitude;
  }

  activeCatchmentGeometry = dam.catchmentGeoJson
    ? await loadCatchmentGeometry(dam.catchmentGeoJson, 1800)
    : null;
  if (loadVersion !== previewLoadVersion) return { canPlaceRain: false };

  if (rainSystem) rainSystem.destroy();
  rainSystem = viewer ? new VolumetricRainSystem(viewer, {
    longitude: dam.coordinates.longitude,
    latitude: dam.coordinates.latitude,
    elevation: dam.coordinates.height ? dam.coordinates.height * 0.3 : 200.0
  }, activeCatchmentGeometry) : null;
  rainSystem?.setIntensity(0);

  const previewMapReady = initPreviewRainMap(dam, activeCatchmentGeometry, {
    onSelect: ({ longitude, latitude }) => placePreviewRain(longitude, latitude),
    onInvalid: () => setLandscapePreviewStatus(
      'That point is outside the catchment. Tap inside the white boundary.',
      'error'
    )
  });

  if (waterFlowEffects) {
    waterFlowEffects.destroy();
    waterFlowEffects = null;
  }
  setupVillageMarkers([]);

  if (viewer) {
    removeReservoirLayer(viewer);
    removeCatchmentLayer(viewer);
  }

  if (dam.reservoirGeoJson && viewer) {
    await loadReservoirLayer(viewer, dam.reservoirGeoJson);
    if (loadVersion !== previewLoadVersion) return { canPlaceRain: false };
  }

  let catchmentLayer = null;
  if (dam.catchmentGeoJson && viewer) {
    catchmentLayer = await loadCatchmentLayer(viewer, dam.catchmentGeoJson);
    if (loadVersion !== previewLoadVersion) return { canPlaceRain: false };
    toggleCatchmentVisibility(true);
    const toggleCatchmentBtn = document.getElementById('toggleCatchmentBtn');
    if (toggleCatchmentBtn) {
      toggleCatchmentBtn.textContent = '🏞️ Catchment: ON';
      toggleCatchmentBtn.classList.remove('off');
    }
  }

  await precipitationManager.loadForDam(dam);
  if (loadVersion !== previewLoadVersion) return { canPlaceRain: false };
  isDateModeActive = true;
  setDateModeState(true);

  if (viewer && catchmentLayer) {
    await viewer.flyTo(catchmentLayer, { duration: 3.0 });
  } else {
    setCameraPreset('CATCHMENT_POV', dam, activeCatchmentGeometry?.boundingBox);
  }

  if (loadVersion !== previewLoadVersion) return { canPlaceRain: false };
  if (dam.id === 'aji4') void enableHBVPreview();
  else showToast(`Catchment preview ready for ${dam.name}.`);
  return { canPlaceRain: Boolean(activeCatchmentGeometry && previewMapReady) };
}

async function startDamRun(dam, replay = null) {
  const loadVersion = previewLoadVersion;
  floodplainAutoOpened = false;
  stopSimulationLoop();
  clearRunInflow();
  if (dam.id === 'aji4') {
    clearFloodplainView();
    document.getElementById('floodplainStatus').textContent = 'Loading floodplain data…';
  }
  simulation?.dispose?.();
  simulation = null;
  if (dam.id === 'aji4') {
    await initTrainingStory();
    const run = await ServerSimulation.create(dam, replay ? replay.flood : trainingFlood(), replay?.seed ?? null);
    if (loadVersion !== previewLoadVersion) {
      run.dispose();
      return;
    }
    simulation = run;
    document.getElementById('trainingFlood').value = simulation.state.exerciseMode === 'challenge' ? 'challenge' : simulation.state.flood;
    document.getElementById('gameOverModal').classList.add('hidden');
    resetPreviewInflow();
    selectedRainArea = null;
  } else simulation = new DamSimulation();
  const run = simulation;
  setPreviewRainPlacement(false);
  destroyPreviewRainMap();
  clearPreviewRainMarker();
  rainSystem?.setIntensity(0);

  if (!simulation.serverMode) simulation.reset(dam);
  resetImpactVisuals();
  updateGameHUD(simulation.getMetrics());
  document.getElementById(simulation.serverMode ? 'tabShowImpact' : 'tabShowMap')?.click();

  if (viewer) {
    try {
      waterFlowEffects?.destroy();
      waterFlowEffects = simulation.serverMode ? null : new WaterFlowEffects(viewer);
      waterFlowEffects?.init(simulation.villages);
    } catch (error) {
      console.warn('WaterFlowEffects init non-fatal warning:', error);
    }
  }

  setupVillageMarkers(simulation.villages);
  loadFloodplainView(dam, id => {
    const village = simulation?.villages.find(item => item.id === id);
    if (village) focusVillage(village);
  });
  await loadPopulationGrid(viewer, dam);
  if (run !== simulation || loadVersion !== previewLoadVersion) return;
  loadInundationLayer(viewer, dam).catch(error => {
    console.warn('Inundation scenario layer:', error);
  });
  await initHydroMapPanel(dam, {
    onRainAreaFocus: (area) => focusRunStormArea(area)
  });
  if (run !== simulation || loadVersion !== previewLoadVersion) return;
  const activeStormArea = assignRunStormArea(dam, run.serverMode ? runStormArea : selectedRainArea);
  if (run.serverMode && activeStormArea && viewer && !run.decisionLocked) {
    void showRunInflow(activeStormArea);
  } else {
    document.querySelectorAll('.cam-btn[data-view]').forEach(button => {
      button.classList.toggle('active', button.dataset.view === 'GATE_FLOW_POV');
    });
    setCameraPreset('GATE_FLOW_POV', dam);
  }

  isDateModeActive = true;
  setDateModeState(true);
  stormAtDamActive = true;
  startSimulationLoop();
  applyDatePrecipitation(activeDateString);
  if (!run.serverMode) {
    showToast(`Run started at ${dam.name}. Rain is falling in the ${activeStormArea?.isUserPlaced ? 'selected rain area' : 'highlighted storm cell'}.`);
  }
}

// Expose lightningSystem on window for easy console testing
// e.g. window.lightning.triggerManual()

async function bootstrap() {
  // 1. Initialize Cesium 3D Globe Scene
  viewer = await initCesiumScene('cesiumContainer');
  viewer?.scene.postRender.addEventListener(syncMapModeButton);
  syncMapModeButton();

  // 2. Initialize Hydrologic Simulation Engine
  simulation = new DamSimulation();

  // 3. Show dam selection modal immediately (no intro sequence)
  const damSelectionModal = document.getElementById('damSelectionModal');
  if (damSelectionModal) damSelectionModal.classList.remove('hidden');

  // 4. Create the lightning system (used once user selects a dam)
  lightningSystem = new LightningSystem(viewer, stormState);
  window.lightning = lightningSystem;
  window.stormState = stormState;

  // Lightning and thunder are local storm effects: suppress them in overview
  // and space views, then resume automatically when returning to the dam.
  viewer?.camera.changed.addEventListener(() => {
    if (!stormAtDamActive || !lightningSystem) return;
    const altitude = viewer.camera.positionCartographic?.height;
    if (Number.isFinite(altitude) && altitude >= 9_000) {
      lightningSystem.stop();
    } else if (!lightningSystem._running) {
      lightningSystem.start();
    }
  });

  // 5. Keep Cesium atmosphere in sync with storm state
  stormState.onChange(({ intensity }) => {
    setAtmosphericCondition(intensity);
  });

  // 6. Start the cloud layer — altitude-gated, always on.
  //    Clouds become visible when camera descends below ~32 km toward the dam.
  if (viewer) {
    cloudSystem = new CloudSystem(viewer, {
      // Centre particles on the playable dam; the former catchment anchor was
      // far enough away that the camera could miss most visible puffs.
      anchorLongitude: 70.4846,
      anchorLatitude:  22.7155,
    });
    cloudSystem.start();
    lightningSystem.setCloudSystem(cloudSystem);
    window.cloudSystem = cloudSystem;   // console: window.cloudSystem
  }

  document.getElementById('trainingNewRun').addEventListener('click', async event => {
    event.target.disabled = true;
    try { await startDamRun(currentDam); } catch (error) { showToast(`Backend unavailable: ${error.message}`); }
    finally { event.target.disabled = false; }
  });
  document.getElementById('trainingReconnect').addEventListener('click', async () => {
    try { await simulation?.reconnect?.(); } catch (error) { showToast(error.message); }
  });
  document.getElementById('trainingReplay').addEventListener('click', async event => {
    if (!simulation?.state) return;
    const previous = simulation.state;
    event.target.disabled = true;
    try {
      await startDamRun(currentDam, {seed: previous.seed, flood: previous.exerciseMode === 'challenge' ? null : previous.flood});
    } catch (error) { showToast(`Backend unavailable: ${error.message}`); }
    finally { event.target.disabled = false; }
  });
  document.getElementById('trainingNextRound').addEventListener('click', async event => {
    event.target.disabled = true;
    try { await startDamRun(currentDam); } catch (error) { showToast(`Backend unavailable: ${error.message}`); }
    finally { event.target.disabled = false; }
  });
  // 7. Initialize UI with Game event hooks
  initPreviewInflow({ onForecast: playPreviewRunoff, onClear: clearPreviewRunoff });
  initUI({
    onPreviewDam: prepareDamPreview,

    onPreviewRainPlacement: (active) => {
      setPreviewRainPlacement(active);
    },

    onStartRun: startDamRun,

    onToggleDateMode: (enabled) => {
      isDateModeActive = enabled;
      if (enabled) {
        applyDatePrecipitation(activeDateString);
        showToast(`📅 Date Mode: Historical precipitation active.`);
      } else {
        simulation?.clearHistoricalPrecipitation();
        const stormProfile = simulation?.randomizeStorm();
        if (rainSystem) rainSystem.setIntensity(simulation.rainIntensity);
        stormState.setIntensity(Math.min(1.0, simulation.rainIntensity / 125.0));
        setAtmosphericCondition(Math.min(1.0, simulation.rainIntensity / 125.0));
        updateGameHUD(simulation.getMetrics());
        showToast(`🌦️ Default Mode: Synthetic storm (${stormProfile.intensity} mm/hr)`);
      }
    },

    onDateSelect: (dateStr) => {
      applyDatePrecipitation(dateStr);
    },

    onGateChange: (percent) => {
      if (simulation) {
        simulation.setGateOpening(percent);
      }
      if (dam3D && !simulation?.serverMode) {
        dam3D.setGateOpening(percent);
      }
      return simulation?.computeGateOutflow();
    },

    onCameraChange: (preset) => {
      if (preset === 'RUNOFF_POV') focusRunoffRoute(runStormArea, runInflow?.path);
      else setCameraPreset(preset, currentDam, activeCatchmentGeometry?.boundingBox);
      syncMapModeButton();
    },

    onToggleMapMode: () => {
      const mode = toggleMapMode();
      syncMapModeButton();
      return mode;
    },

    onVillageSelect: (id) => {
      const village = simulation?.villages.find(v => v.id === id);
      if (!village) return;
      document.querySelectorAll('.cam-btn').forEach(button => button.classList.remove('active'));
      focusVillage(village);
    },

    onToggleRoads: (visible) => {
      return setRoadNetworkVisible(visible);
    },

    onTogglePause: () => {
      if (simulation) return simulation.togglePause();
      return false;
    },

    onSpeedChange: (speed) => {
      if (simulation) simulation.setSimSpeed(speed);
    },

    onToggleCatchment: (show) => {
      toggleCatchmentVisibility(show);
    },

    onExecute: (hours) => {
      if (simulation) {
        simulation.executeDecision(simulation.gatePercent, hours);
        if (simulation.serverMode && simulation.decisionLocked) openFloodplainAfterDecision();
      }
    },

    onRestart: async () => {
      if (currentDam?.id === 'aji4') {
        const previous = simulation?.state;
        const replay = previous ? {seed: previous.seed, flood: previous.exerciseMode === 'challenge' ? null : previous.flood} : null;
        try { await startDamRun(currentDam, replay); } catch (error) { showToast(`Backend unavailable: ${error.message}`); }
        return;
      }
      if (simulation) simulation.reset(currentDam);
      resetImpactVisuals();
      const restartedStormArea = assignRunStormArea(currentDam, selectedRainArea);
      if (restartedStormArea) focusRunStormArea(restartedStormArea, false);
      
      const executeBtn = document.getElementById('executeBtn');
      if (executeBtn) {
        executeBtn.disabled = false;
        executeBtn.innerText = '⚡ Execute Decision';
      }
      if (isDateModeActive) {
        applyDatePrecipitation(activeDateString);
      } else {
        const stormProfile = simulation?.randomizeStorm();
        if (dam3D) dam3D.setGateOpening(simulation.gatePercent);
        if (rainSystem) rainSystem.setIntensity(simulation.rainIntensity);
        if (waterFlowEffects) waterFlowEffects.update(simulation.getMetrics());
        if (stormProfile) {
          updateGameHUD(simulation.getMetrics());
          showToast(`🔄 New rainfall intensity: ${stormProfile.intensity} mm/hr`);
        }
      }
    },

    onBackToSelection: () => {
      simulation?.dispose?.();
      resetImpactVisuals();
      previewLoadVersion++;
      resetPreviewInflow();
      setMapMode('3D', { instant: true, preserveView: false });
      syncMapModeButton();
      clearFloodplainView();
      clearInundationLayer();
      stopSimulationLoop();
      clearRunInflow();
      setPreviewRainPlacement(false);
      destroyPreviewRainMap();
      clearPreviewRainMarker();
      clearRunStormMarker();
      selectedRainArea = null;
      stormAtDamActive = false;
      lightningSystem?.stop();
      stormState.set(0, 'calm');
      setAtmosphericCondition(0);
      cloudSystem?.setStormIntensity(0);
      activeCatchmentGeometry = null;
      runStormArea = null;
      setHydroMapRainArea(null);
      if (rainSystem) {
        rainSystem.destroy();
        rainSystem = null;
      }
      if (dam3D) {
        dam3D.destroy();
        dam3D = null;
      }
      if (waterFlowEffects) {
        waterFlowEffects.destroy();
        waterFlowEffects = null;
      }
      setupVillageMarkers([]);
      clearPopulationGrid(viewer);
      removeRoadNetwork(viewer);
      setRoadNetworkState({ available: false, visible: false });
      if (viewer) {
        removeReservoirLayer(viewer);
        removeCatchmentLayer(viewer);
      }
      const toggleCatchmentBtn = document.getElementById('toggleCatchmentBtn');
      if (toggleCatchmentBtn) {
        toggleCatchmentBtn.textContent = '🏞️ Catchment: OFF';
        toggleCatchmentBtn.classList.add('off');
      }
      currentDam = null;
      showToast(`🌐 Back to Dam Selection`);
    }
  });

  console.log("Dam Operations Simulation Engine Loaded.");
  console.log("Debug helpers: window.lightning.triggerManual(), window.stormState.setIntensity(0.9)");
}

function applyDatePrecipitation(dateStr) {
  if (!dateStr || !simulation) return;
  activeDateString = dateStr;

  const rainMm = precipitationManager.getPrecipitationForDate(dateStr);
  const peakMmHr = precipitationManager.mapPrecipitationToMmHr(rainMm);
  const inflowM3s = precipitationManager.estimateCatchmentInflowM3s(rainMm);

  simulation.setHistoricalPrecipitation(dateStr, rainMm, inflowM3s, peakMmHr);
  setHydroMapDate(dateStr, rainMm, {
    intensityMmHr: peakMmHr,
    records: precipitationManager.records
  });

  if (rainSystem) {
    rainSystem.setIntensity(peakMmHr);
  }

  // Visual atmosphere & storm scaling
  // Visual atmosphere, clouds & lightning scaling
  const normIntensity = Math.min(1.0, peakMmHr / 120.0);
  if (normIntensity <= 0.05) {
    // Dry weather / trace rain (<= 1.0 mm, e.g. 0.1 mm or 0.0 mm): Clear sky, no clouds, no thunder
    stormState.set(0.0, 'calm');
    setAtmosphericCondition(0.0);
    lightningSystem?.stop();
    cloudSystem?.setStormIntensity(0.0);
  } else if (normIntensity < 0.35) {
    // Light rain (1 - 15 mm): gentle overcast, no thunder or lightning
    stormState.set(normIntensity, 'light');
    setAtmosphericCondition(normIntensity);
    lightningSystem?.stop();
    cloudSystem?.setStormIntensity(normIntensity);
  } else if (normIntensity < 0.70) {
    // Moderate rain (15 - 60 mm): convective storm clouds
    stormState.set(normIntensity, 'building');
    setAtmosphericCondition(normIntensity);
    cloudSystem?.setStormIntensity(normIntensity);
    if (stormAtDamActive && lightningSystem && !lightningSystem._running) {
      lightningSystem.start();
    }
  } else {
    // Severe cloudburst (> 60 mm): dark storm clouds, maximum lightning
    stormState.set(0.95, 'peak');
    setAtmosphericCondition(0.95);
    cloudSystem?.setStormIntensity(1.0);
    if (stormAtDamActive && lightningSystem) {
      if (!lightningSystem._running) lightningSystem.start();
      lightningSystem.triggerManual();
    }
  }

  updateGameHUD(simulation.getMetrics());
  if (simulation.serverMode) return;

  if (peakMmHr === 0) {
    showToast(`☀️ ${dateStr}: 0.0 mm (Clear sky, clouds cleared, baseflow ~${Math.round(inflowM3s)} m³/s)`);
  } else if (rainMm < 1.0) {
    showToast(`🌤️ ${dateStr}: ${rainMm.toFixed(1)} mm (Trace drizzle, clouds dissipated, no thunder)`);
  } else {
    showToast(`🌧️ ${dateStr}: ${rainMm.toFixed(1)} mm/day (${peakMmHr} mm/h peak, Inflow: ${Math.round(inflowM3s).toLocaleString()} m³/s)`);
  }
}


function startSimulationLoop() {
  lastTimestamp = performance.now();

  function tick(currentTimestamp) {
    const dtSeconds = Math.min(0.2, (currentTimestamp - lastTimestamp) / 1000);
    lastTimestamp = currentTimestamp;

    if (simulation) {
      // 1. Advance hydraulic mass balance
      simulation.update(dtSeconds);
      const metrics = simulation.getMetrics();
      if (metrics.serverState?.phase === 'RESOLUTION' || metrics.serverState?.phase === 'DEBRIEF') {
        openFloodplainAfterDecision();
      }
      if (runInflow?.layer && !metrics.isPaused && !metrics.serverError) {
        runInflow.elapsed += dtSeconds;
        runInflow.layer.update({ ...sampleRunoffMotion(runInflow.elapsed), strength: .45 });
      }
      if (metrics.serverState && dam3D) dam3D.setGateOpening(metrics.gatePercent);
      updateInundationLayer(metrics);

      // 2. Sync stormState, clouds, and lightning with simulation rain
      const rainNorm = Math.min(1.0, metrics.rainIntensity / 125.0);
      stormState.setIntensity(rainNorm);

      if (cloudSystem) {
        cloudSystem.setStormIntensity(rainNorm);
      }

      // Stop thunder and lightning if rain is calm/trace (< 0.35 intensity)
      if (rainNorm < 0.35) {
        if (lightningSystem?._running) lightningSystem.stop();
      } else if (stormAtDamActive && lightningSystem && !lightningSystem._running) {
        lightningSystem.start();
      }

      // 3. Update volumetric 3D rain intensity. Radar colors stay in the side panel.
      if (rainSystem) {
        rainSystem.setIntensity(metrics.rainIntensity);
      }

      // 4. Update 3D village casualty markers
      updateVillageMarkers(metrics.villages);
      setFloodplainImpacts(metrics.villages);

      // 5. Update Water Flow, Spillway Chute, District Logging & Evacuation Routes
      if (waterFlowEffects) {
        waterFlowEffects.update(metrics);
      }

      // 6. Update Game Control Deck HUD
      updateGameHUD(metrics);

      // 7. Update 2D Hydro Precipitation & Flow Map
      updateHydroMapPanel(metrics);
    }

    animationFrameId = requestAnimationFrame(tick);
  }

  if (animationFrameId) cancelAnimationFrame(animationFrameId);
  animationFrameId = requestAnimationFrame(tick);
}


function stopSimulationLoop() {
  if (animationFrameId) {
    cancelAnimationFrame(animationFrameId);
    animationFrameId = null;
  }
}

bootstrap();
