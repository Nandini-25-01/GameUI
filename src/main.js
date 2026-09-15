import { 
  initCesiumScene, 
  flyToDamCloseUp, 
  flyToGlobalView, 
  setCameraPreset, 
  setupVillageMarkers, 
  updateVillageMarkers, 
  getViewer,
  setAtmosphericCondition
} from './scene.js';
import { Dam3DStructure } from './gates.js';
import { DamSimulation } from './simulation.js';
import { VolumetricRainSystem } from './weather.js';
import { loadReservoirLayer, removeReservoirLayer } from './reservoir.js';
import { loadCatchmentLayer, removeCatchmentLayer } from './catchment.js';
import { initUI, updateGameHUD, showToast } from './ui.js';
import { stormState } from './stormState.js';
import { LightningSystem } from './lightning.js';
import { OpeningSequence } from './openingSequence.js';
import { CloudSystem } from './cloudSystem.js';
import { WaterFlowEffects } from './waterEffect.js';
import { PrecipitationRadarOverlay } from './precipitationOverlay.js';

let viewer = null;
let dam3D = null;
let simulation = null;
let rainSystem = null;
let cloudSystem = null;        // CloudSystem — always-on altitude-gated cloud layer
let lightningSystem = null;   // LightningSystem — persists for the whole session
let waterFlowEffects = null;  // Dynamic spillway chute, district logging & evacuation routes
let precipitationRadar = null;// Catchment radar overlay
let stormAtDamActive = false; // Storm effects begin only after the cinematic arrives
let lastTimestamp = 0;
let animationFrameId = null;

// Expose lightningSystem on window for easy console testing
// e.g. window.lightning.triggerManual()

async function bootstrap() {
  // 1. Initialize Cesium 3D Globe Scene
  viewer = await initCesiumScene('cesiumContainer');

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

  // 7. Initialize UI with Game event hooks
  initUI({
    onSelectDam: async (dam) => {
      showToast(`🎦 Flying to ${dam.name}...`);
      lightningSystem?.unlockAudio();

      // Reset and start simulation
      simulation.reset();
      const stormProfile = simulation.randomizeStorm();
      updateGameHUD(simulation.getMetrics());
      showToast(`🌧️ Rainfall intensity: ${stormProfile.intensity} mm/hr`);

      // Prepare the storm, but do not activate lightning during the approach.
      stormState.set(0.6, 'building');
      stormAtDamActive = false;
      lightningSystem?.stop();

      // Dam pin marker
      if (!dam3D && viewer) {
        dam3D = new Dam3DStructure(viewer, {
          longitude: dam.coordinates.longitude,
          latitude: dam.coordinates.latitude
        });
      }

      // Initialize Volumetric 3D Rain Particle System around dam
      if (!rainSystem && viewer) {
        rainSystem = new VolumetricRainSystem(viewer, {
          longitude: dam.coordinates.longitude,
          latitude: dam.coordinates.latitude,
          elevation: 550.0
        });
      }

      // Initialize WaterFlowEffects (spillway chute, district logging, depth tiers, evacuation paths)
      if (viewer) {
        if (waterFlowEffects) waterFlowEffects.destroy();
        waterFlowEffects = new WaterFlowEffects(viewer);
        waterFlowEffects.init(simulation.villages);
      }

      // Initialize Precipitation Radar Overlay
      if (viewer) {
        if (precipitationRadar) precipitationRadar.destroy();
        precipitationRadar = new PrecipitationRadarOverlay(viewer, {
          center: { longitude: 70.4900, latitude: 22.7200 }
        });
        precipitationRadar.setIntensity(simulation.rainIntensity);
      }

      // Add clean 3D village markers in downstream valley
      setupVillageMarkers(simulation.villages);

      // Perform cinematic camera flight to dam and reservoir
      flyToDamCloseUp(
        () => {
          // Let the cloud layer clear first, then bring the monsoon rain in.
          stormState.set(0.85, 'peak');
          stormAtDamActive = true;
          lightningSystem?.start();
          rainSystem?.startRainGradually(simulation.rainIntensity, 1400);
          startSimulationLoop();
          lightningSystem?.triggerManual();
          // A second near-immediate strike confirms that the storm is active
          // once the rain begins, rather than waiting for the random scheduler.
          window.setTimeout(() => {
            if (lightningSystem?._running) lightningSystem.triggerManual();
          }, 1800);
          showToast(`⚡ Monsoon storm in progress! Control spillway gates to prevent dam overflow.`);
        },
        null
      );

      // Load clean reservoir survey polygon
      if (dam.reservoirGeoJson && viewer) {
        await loadReservoirLayer(viewer, dam.reservoirGeoJson);
      }
      
      // Load catchment boundary
      if (dam.catchmentGeoJson && viewer) {
        await loadCatchmentLayer(viewer, dam.catchmentGeoJson);
      }

    },

    onGateChange: (percent) => {
      if (simulation) {
        simulation.setGateOpening(percent);
      }
      if (dam3D) {
        dam3D.setGateOpening(percent);
      }
    },

    onCameraChange: (preset) => {
      setCameraPreset(preset);
    },

    onTogglePause: () => {
      if (simulation) return simulation.togglePause();
      return false;
    },

    onSpeedChange: (speed) => {
      if (simulation) simulation.setSimSpeed(speed);
    },

    onToggleRadar: (show) => {
      if (precipitationRadar) return precipitationRadar.toggleVisibility(show);
      return false;
    },

    onRestart: () => {
      if (simulation) simulation.reset();
      const stormProfile = simulation?.randomizeStorm();
      if (dam3D) dam3D.setGateOpening(simulation.gatePercent);
      if (rainSystem) rainSystem.setIntensity(simulation.rainIntensity);
      if (waterFlowEffects) waterFlowEffects.update(simulation.getMetrics());
      if (precipitationRadar) precipitationRadar.setIntensity(simulation.rainIntensity);
      if (stormProfile) {
        updateGameHUD(simulation.getMetrics());
        showToast(`🔄 New rainfall intensity: ${stormProfile.intensity} mm/hr`);
      }
    },

    onBackToSelection: () => {
      stopSimulationLoop();
      stormAtDamActive = false;
      lightningSystem?.stop();
      if (waterFlowEffects) {
        waterFlowEffects.destroy();
        waterFlowEffects = null;
      }
      if (precipitationRadar) {
        precipitationRadar.destroy();
        precipitationRadar = null;
      }
      flyToGlobalView(2.0);
      if (viewer) {
        removeReservoirLayer(viewer);
        removeCatchmentLayer(viewer);
      }
      showToast(`🌐 Back to Dam Selection`);
    }
  });

  console.log("Dam Operations Simulation Engine Loaded.");
  console.log("Debug helpers: window.lightning.triggerManual(), window.stormState.setIntensity(0.9)");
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

      // 2. Sync stormState.intensity with simulation rain so the lightning
      //    system automatically scales with real hydrology.
      //    rainIntensity range is ~40–125 mm/hr; normalise to 0–1.
      stormState.setIntensity(Math.min(1.0, metrics.rainIntensity / 125.0));

      // 3. Update Volumetric 3D Rain Particle Intensity
      if (rainSystem) {
        rainSystem.setIntensity(metrics.rainIntensity);
      }

      // 4. Update 3D village casualty markers
      updateVillageMarkers(metrics.villages);

      // 5. Update Water Flow, Spillway Chute, District Logging & Evacuation Routes
      if (waterFlowEffects) {
        waterFlowEffects.update(metrics);
      }

      // 6. Update Catchment Precipitation Radar
      if (precipitationRadar) {
        precipitationRadar.setIntensity(metrics.rainIntensity);
      }

      // 7. Update Game Control Deck HUD
      updateGameHUD(metrics);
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
