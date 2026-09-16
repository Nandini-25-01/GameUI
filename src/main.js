import { 
  initCesiumScene, 
  flyToDamCloseUp, 
  flyToGlobalView, 
  setCameraPreset, 
  setActiveDam,
  setupVillageMarkers, 
  updateVillageMarkers, 
  getViewer,
  setAtmosphericCondition
} from './scene.js';
import { Dam3DStructure } from './gates.js';
import { DamSimulation } from './simulation.js';
import { VolumetricRainSystem } from './weather.js';
import { loadReservoirLayer, removeReservoirLayer } from './reservoir.js';
import { loadCatchmentLayer, removeCatchmentLayer, toggleCatchmentVisibility } from './catchment.js';
import { loadCatchmentGeometry } from './catchmentGeometry.js';
import { initUI, updateGameHUD, showToast, updateDatePrecipitationBadge, setDateModeState } from './ui.js';
import { stormState } from './stormState.js';
import { LightningSystem } from './lightning.js';
import { OpeningSequence } from './openingSequence.js';
import { CloudSystem } from './cloudSystem.js';
import { WaterFlowEffects } from './waterEffect.js';
import { precipitationManager } from './precipitationTimeSeries.js';
import { PrecipitationRadarOverlay } from './precipitationOverlay.js';

let viewer = null;
let dam3D = null;
let simulation = null;
let rainSystem = null;
let cloudSystem = null;        // CloudSystem — always-on altitude-gated cloud layer
let lightningSystem = null;   // LightningSystem — persists for the whole session
let waterFlowEffects = null;  // Dynamic spillway chute, district logging & evacuation routes
let radarOverlay = null;      // Doppler Precipitation Radar Overlay
let currentDam = null;        // Active dam definition
let isDateModeActive = false; // Toggle state for Date Mode (historical CSV vs. random storm)
let activeDateString = '2024-08-27'; // Default to peak cloudburst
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
      currentDam = dam;
      setActiveDam(dam);
      showToast(`🎦 Navigating to ${dam.name}...`);
      lightningSystem?.unlockAudio();

      // Reset and start simulation for the active dam
      simulation.reset(dam);
      const stormProfile = simulation.randomizeStorm();
      updateGameHUD(simulation.getMetrics());
      showToast(`🌧️ Catchment Basin: ${dam.overview?.catchmentArea || '1500 km²'} (${dam.river} System)`);

      // Prepare the storm, but do not activate lightning during the approach.
      stormState.set(0.6, 'building');
      stormAtDamActive = false;
      lightningSystem?.stop();

      // Dam pin marker
      if (dam3D) {
        dam3D.destroy();
      }
      if (viewer) {
        dam3D = new Dam3DStructure(viewer, {
          longitude: dam.coordinates.longitude,
          latitude: dam.coordinates.latitude
        }, dam.name);
      }

      // Re-anchor cloud puffs on the selected dam
      if (cloudSystem) {
        cloudSystem.anchorLng = dam.coordinates.longitude;
        cloudSystem.anchorLat = dam.coordinates.latitude;
      }

      // Load Catchment Geometry for Volumetric Rain Emitter if available
      let catchmentGeom = null;
      if (dam.catchmentGeoJson) {
        catchmentGeom = await loadCatchmentGeometry(dam.catchmentGeoJson, 1500);
      }

      // Reinitialize Volumetric 3D Rain Particle System around selected dam
      if (rainSystem) {
        rainSystem.destroy();
        rainSystem = null;
      }
      if (viewer) {
        rainSystem = new VolumetricRainSystem(viewer, {
          longitude: dam.coordinates.longitude,
          latitude: dam.coordinates.latitude,
          elevation: dam.coordinates.height ? dam.coordinates.height * 0.3 : 200.0
        }, catchmentGeom);
      }

      // Initialize WaterFlowEffects for downstream settlements
      if (viewer) {
        try {
          if (waterFlowEffects) waterFlowEffects.destroy();
          waterFlowEffects = new WaterFlowEffects(viewer);
          waterFlowEffects.init(simulation.villages);
        } catch (weErr) {
          console.warn("WaterFlowEffects init non-fatal warning:", weErr);
        }
      }

      // Add clean 3D village markers in downstream valley
      setupVillageMarkers(simulation.villages);

      // 1. Begin cinematic space-to-dam flight immediately through clouds
      flyToDamCloseUp(
        () => {
          stormAtDamActive = true;
          startSimulationLoop();

          if (isDateModeActive) {
            applyDatePrecipitation(activeDateString);
          } else {
            stormState.set(0.85, 'peak');
            lightningSystem?.start();
            rainSystem?.startRainGradually(simulation.rainIntensity, 1400);
            lightningSystem?.triggerManual();
            window.setTimeout(() => {
              if (lightningSystem?._running) lightningSystem.triggerManual();
            }, 1800);
            showToast(`⚡ Monsoon storm in progress! Control spillway gates to prevent dam overflow.`);
          }
        },
        null,
        dam
      );

      // 2. Load universal precipitation data for this dam
      await precipitationManager.loadForDam(dam);

      // 3. Initialize or reposition Doppler Precipitation Radar
      if (!radarOverlay && viewer) {
        radarOverlay = new PrecipitationRadarOverlay(viewer, {
          center: { longitude: dam.coordinates.longitude, latitude: dam.coordinates.latitude },
          semiMajorAxis: 18000.0,
          semiMinorAxis: 18000.0
        });
      } else if (radarOverlay) {
        radarOverlay.setCenter(dam.coordinates.longitude, dam.coordinates.latitude);
      }

      // 4. Automatically provision and enable Date Mode for the user
      isDateModeActive = true;
      setDateModeState(true);

      // 5. Load clean reservoir survey polygon if available
      if (dam.reservoirGeoJson && viewer) {
        await loadReservoirLayer(viewer, dam.reservoirGeoJson);
      }
      
      // 6. Load catchment boundary and display the highlighted watershed area
      if (dam.catchmentGeoJson && viewer) {
        await loadCatchmentLayer(viewer, dam.catchmentGeoJson);
        toggleCatchmentVisibility(true);
        const toggleCatchmentBtn = document.getElementById('toggleCatchmentBtn');
        if (toggleCatchmentBtn) {
          toggleCatchmentBtn.innerText = '🏞️ Catchment: ON';
          toggleCatchmentBtn.classList.remove('off');
        }
      }

      // 7. Apply initial date precipitation
      applyDatePrecipitation(activeDateString);
    },

    onToggleDateMode: (enabled) => {
      isDateModeActive = enabled;
      if (enabled) {
        applyDatePrecipitation(activeDateString);
        showToast(`📅 Date Mode: Historical precipitation active.`);
      } else {
        simulation?.clearHistoricalPrecipitation();
        const stormProfile = simulation?.randomizeStorm();
        if (rainSystem) rainSystem.setIntensity(simulation.rainIntensity);
        if (radarOverlay) radarOverlay.setIntensity(simulation.rainIntensity);
        stormState.setIntensity(Math.min(1.0, simulation.rainIntensity / 125.0));
        setAtmosphericCondition(Math.min(1.0, simulation.rainIntensity / 125.0));
        updateGameHUD(simulation.getMetrics());
        showToast(`🌦️ Default Mode: Synthetic storm (${stormProfile.intensity} mm/hr)`);
      }
    },

    onDateSelect: (dateStr) => {
      applyDatePrecipitation(dateStr);
    },

    onToggleRadar: (enabled) => {
      if (radarOverlay) {
        radarOverlay.toggleVisibility(enabled);
        showToast(enabled ? `📡 Doppler Radar Heatmap Enabled` : `📡 Doppler Radar Hidden`);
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

    onToggleCatchment: (show) => {
      toggleCatchmentVisibility(show);
    },

    onExecute: (hours) => {
      if (simulation) {
        simulation.executeDecision(simulation.gatePercent, hours);
      }
    },

    onRestart: () => {
      if (simulation) simulation.reset();
      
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
        if (radarOverlay) radarOverlay.setIntensity(simulation.rainIntensity);
        if (waterFlowEffects) waterFlowEffects.update(simulation.getMetrics());
        if (stormProfile) {
          updateGameHUD(simulation.getMetrics());
          showToast(`🔄 New rainfall intensity: ${stormProfile.intensity} mm/hr`);
        }
      }
    },

    onBackToSelection: () => {
      stopSimulationLoop();
      stormAtDamActive = false;
      lightningSystem?.stop();
      if (radarOverlay) {
        radarOverlay.toggleVisibility(false);
      }
      if (waterFlowEffects) {
        waterFlowEffects.destroy();
        waterFlowEffects = null;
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

function applyDatePrecipitation(dateStr) {
  if (!dateStr || !simulation) return;
  activeDateString = dateStr;

  const rainMm = precipitationManager.getPrecipitationForDate(dateStr);
  const peakMmHr = precipitationManager.mapPrecipitationToMmHr(rainMm);
  const inflowM3s = precipitationManager.estimateCatchmentInflowM3s(rainMm);

  simulation.setHistoricalPrecipitation(dateStr, rainMm, inflowM3s, peakMmHr);

  if (rainSystem) {
    rainSystem.setIntensity(peakMmHr);
  }

  if (radarOverlay) {
    radarOverlay.setIntensity(peakMmHr);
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

  updateDatePrecipitationBadge(dateStr, rainMm, peakMmHr, inflowM3s);
  updateGameHUD(simulation.getMetrics());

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

      // 3. Update Volumetric 3D Rain Particle Intensity & Doppler Radar
      if (rainSystem) {
        rainSystem.setIntensity(metrics.rainIntensity);
      }
      if (radarOverlay) {
        radarOverlay.setIntensity(metrics.rainIntensity);
      }

      // 4. Update 3D village casualty markers
      updateVillageMarkers(metrics.villages);

      // 5. Update Water Flow, Spillway Chute, District Logging & Evacuation Routes
      if (waterFlowEffects) {
        waterFlowEffects.update(metrics);
      }

      // 6. Update Game Control Deck HUD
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
