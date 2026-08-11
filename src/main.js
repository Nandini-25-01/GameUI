import { 
  initCesiumScene, 
  flyToDamCloseUp, 
  flyToGlobalView, 
  setCameraPreset, 
  setupVillageMarkers, 
  updateVillageMarkers, 
  getViewer 
} from './scene.js';
import { Dam3DStructure } from './gates.js';
import { DamSimulation } from './simulation.js';
import { VolumetricRainSystem } from './weather.js';
import { loadReservoirLayer, removeReservoirLayer } from './reservoir.js';
import { loadCatchmentLayer, removeCatchmentLayer } from './catchment.js';
import { initUI, updateGameHUD, showToast } from './ui.js';

let viewer = null;
let dam3D = null;
let simulation = null;
let rainSystem = null;
let lastTimestamp = 0;
let animationFrameId = null;

async function bootstrap() {
  // 1. Initialize Cesium 3D Globe Scene
  viewer = await initCesiumScene('cesiumContainer');

  // 2. Initialize Hydrologic Simulation Engine
  simulation = new DamSimulation();

  // 3. Initialize UI with Game event hooks
  initUI({
    onSelectDam: async (dam) => {
      showToast(`🎦 Flying to ${dam.name}...`);

      // Reset and start simulation
      simulation.reset();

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

      // Add clean 3D village markers in downstream valley
      setupVillageMarkers(simulation.villages);

      // Perform cinematic camera flight to dam and reservoir
      flyToDamCloseUp(() => {
        showToast(`⚡ Monsoon storm in progress! Control spillway gates to prevent dam overflow.`);
      });

      // Load clean reservoir survey polygon
      if (dam.reservoirGeoJson && viewer) {
        await loadReservoirLayer(viewer, dam.reservoirGeoJson);
      }

      // Start the real-time simulation loop
      startSimulationLoop();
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

    onRestart: () => {
      if (simulation) simulation.reset();
      if (dam3D) dam3D.setGateOpening(simulation.gatePercent);
      if (rainSystem) rainSystem.setIntensity(simulation.rainIntensity);
      showToast(`🔄 Simulation restarted`);
    },

    onBackToSelection: () => {
      stopSimulationLoop();
      flyToGlobalView(2.0);
      if (viewer) {
        removeReservoirLayer(viewer);
        removeCatchmentLayer(viewer);
      }
      showToast(`🌐 Back to Dam Selection`);
    }
  });

  console.log("Dam Operations Simulation Engine Loaded.");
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

      // 2. Update Volumetric 3D Rain Particle Intensity
      if (rainSystem) {
        rainSystem.setIntensity(metrics.rainIntensity);
      }

      // 3. Update 3D village casualty markers
      updateVillageMarkers(metrics.villages);

      // 4. Update Game Control Deck HUD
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
