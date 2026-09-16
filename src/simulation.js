/**
 * Hydrologic & Dam Spillway Operation Simulation Engine
 * Computes reservoir mass balance, storm hydrographs, downstream river routing,
 * flood inundation depth, and casualty accumulation (Kill Count).
 */

export const DOWNSTREAM_VILLAGES = [
  {
    id: "alpha",
    name: "Targhadi",
    distanceKm: 2.0,
    population: 1850,
    safeCapacityM3s: 1500, // River capacity before bank overflow
    coordinates: { longitude: 70.4720, latitude: 22.7281 },
    floodDepth: 0,
    casualties: 0,
    status: "Safe"
  },
  {
    id: "beta",
    name: "Paddhari",
    distanceKm: 5.0,
    population: 5200,
    safeCapacityM3s: 2400,
    coordinates: { longitude: 70.4531, latitude: 22.7470 },
    floodDepth: 0,
    casualties: 0,
    status: "Safe"
  },
  {
    id: "gamma",
    name: "Khakhra",
    distanceKm: 8.0,
    population: 9800,
    safeCapacityM3s: 3200,
    coordinates: { longitude: 70.4342, latitude: 22.7659 },
    floodDepth: 0,
    casualties: 0,
    status: "Safe"
  },
  {
    id: "delta",
    name: "Rampar",
    distanceKm: 12.0,
    population: 16500,
    safeCapacityM3s: 4800,
    coordinates: { longitude: 70.4090, latitude: 22.7911 },
    floodDepth: 0,
    casualties: 0,
    status: "Safe"
  }
];

export class DamSimulation {
  constructor() {
    this.reset();
  }

  reset(dam = null) {
    this.dam = dam;
    // Physical state
    this.waterElevation = 520.0; // Normal starting elevation (meters MSL)
    this.minPoolElevation = 490.0;
    this.fullReservoirElevation = 527.9; // FRL
    this.crestElevation = 530.0; // Overtopping redline
    this.reservoirAreaKm2 = dam?.catchmentAreaKm2 ? Math.max(25, dam.catchmentAreaKm2 * 0.035) : 63.66;

    // Gate & Flow variables
    this.gatePercent = 15; // Starting default: 15% open
    this.maxSpillwayCapacity = dam?.catchmentAreaKm2 && dam.catchmentAreaKm2 > 10000 ? 16000 : 8500; // m³/s at FRL
    this.inflow = 2200; // m³/s
    this.outflow = 1275; // m³/s
    this.storageMillionM3 = 2750; // Current storage in million m³
    this.maxStorageMillionM3 = 3280; // Total capacity

    // Storm conditions
    this.stormBaseRain = 40; // mm/hr
    this.stormPeakRain = 125; // mm/hr
    this.rainIntensity = this.stormBaseRain;
    this.stormDurationSeconds = 60; // 60 seconds observation timer
    this.elapsedSeconds = 0;
    this.isPaused = false;
    this.simSpeed = 1; // 1x, 2x, 5x

    // Score & Casualties — populated dynamically for the selected dam
    const baseLon = dam?.coordinates?.longitude || 70.4846;
    const baseLat = dam?.coordinates?.latitude || 22.7155;
    const villageList = (dam && dam.villages && dam.villages.length > 0) ? dam.villages : DOWNSTREAM_VILLAGES;
    this.villages = JSON.parse(JSON.stringify(villageList)).map(v => {
      const vLon = v.coordinates?.longitude ?? (v.offsetLon !== undefined ? baseLon + v.offsetLon : baseLon);
      const vLat = v.coordinates?.latitude ?? (v.offsetLat !== undefined ? baseLat + v.offsetLat : baseLat);
      return {
        ...v,
        coordinates: { longitude: vLon, latitude: vLat },
        floodDepth: 0,
        casualties: 0,
        status: "Safe"
      };
    });
    this.totalKillCount = 0;
    this.damBreached = false;
    this.isGameOver = false;
    this.gameResult = null; // 'survived' or 'breached'

    // New Game Phases: OBSERVATION vs RESOLUTION
    this.gamePhase = 'OBSERVATION'; 
    this.targetSimSeconds = 0;
    this.simulatedSeconds = 0;

    // Historical Date Precipitation Mode (CSV driven)
    this.isDateMode = false;
    this.selectedDate = null;
    this.dailyPrecipitationMm = 0;
    this.dateInflowM3s = 2200;
    this.dateIntensityMmHr = 65;
  }

  /**
   * Sets historical precipitation from date selection in CSV dataset
   */
  setHistoricalPrecipitation(dateStr, dailyMm, inflowM3s, intensityMmHr) {
    this.isDateMode = true;
    this.selectedDate = dateStr;
    this.dailyPrecipitationMm = Math.max(0, dailyMm);
    this.dateInflowM3s = Math.max(40, inflowM3s);
    this.dateIntensityMmHr = Math.max(0, intensityMmHr);
    this.rainIntensity = this.dateIntensityMmHr;
    this.inflow = Math.round(this.dateInflowM3s);
  }

  /**
   * Clears historical precipitation and returns to default synthetic storm
   */
  clearHistoricalPrecipitation() {
    this.isDateMode = false;
    this.selectedDate = null;
    this.dailyPrecipitationMm = 0;
    this.rainIntensity = this.stormBaseRain;
    this.inflow = Math.round(900 + this.stormBaseRain * 15);
  }

  /** Creates one fixed, random rainfall intensity for the whole game run. */
  randomizeStorm() {
    this.isDateMode = false;
    this.selectedDate = null;
    const intensity = Math.round(45 + Math.random() * 75); // 45–120 mm/hr
    this.stormBaseRain = intensity;
    this.stormPeakRain = intensity;
    this.rainIntensity = intensity;
    this.inflow = Math.round(900 + this.stormBaseRain * 15);
    return { intensity };
  }

  setGateOpening(percent) {
    this.gatePercent = Math.max(0, Math.min(100, percent));
  }

  setSimSpeed(speed) {
    this.simSpeed = speed;
  }

  togglePause() {
    this.isPaused = !this.isPaused;
    return this.isPaused;
  }

  executeDecision(gatePercent, durationHours) {
    if (this.gamePhase !== 'OBSERVATION') return;
    this.gamePhase = 'RESOLUTION';
    this.setGateOpening(gatePercent);
    this.targetSimSeconds = durationHours * 3600; // e.g. 4 hours = 14400s
    this.simulatedSeconds = 0;
    // Animate the outcome over exactly 4 seconds of real-time
    this.simSpeed = this.targetSimSeconds / 4.0;
  }

  update(dtSeconds) {
    if (this.isPaused || this.isGameOver) return;

    if (this.gamePhase === 'OBSERVATION') {
      this.elapsedSeconds += dtSeconds; // real-time ticking
      
      // Auto-execute if time runs out (default 4 hours)
      if (this.elapsedSeconds >= this.stormDurationSeconds) {
        this.executeDecision(this.gatePercent, 4);
      }
      return; // Hold hydraulic state steady during observation
    }

    if (this.gamePhase === 'RESOLUTION') {
      const dt = dtSeconds * this.simSpeed;
      this.simulatedSeconds += dt;
      this.elapsedSeconds += dtSeconds; // Keep real timer moving visually if needed

      if (this.simulatedSeconds >= this.targetSimSeconds) {
         this.isGameOver = true;
         this.gameResult = this.damBreached ? 'breached' : 'survived';
         return;
      }

      // Sub-step the integration to prevent numerical instability with large dt
      const MAX_DT = 60; // Max 1 minute per step
      let remainingDt = dt;
      while (remainingDt > 0) {
        const stepDt = Math.min(remainingDt, MAX_DT);
        this.stepHydrology(stepDt);
        remainingDt -= stepDt;
        if (this.isGameOver) break; // Break early if dam breaches during sub-step
      }
    }
  }

  stepHydrology(dt) {
    // 1. Precipitation & Catchment Inflow
    if (this.isDateMode) {
      this.rainIntensity = this.dateIntensityMmHr;
      this.inflow = Math.round(this.dateInflowM3s);
    } else {
      this.rainIntensity = this.stormBaseRain;
      const baseInflow = 900 + this.stormBaseRain * 15;
      this.inflow = Math.round(baseInflow);
    }

    // 2. Outflow through Spillway Gates
    if (this.damBreached) {
      this.outflow = 24000 + (this.waterElevation - this.crestElevation) * 8000;
    } else {
      const head = Math.max(0.1, this.waterElevation - this.minPoolElevation);
      const headFactor = Math.sqrt(head / (this.fullReservoirElevation - this.minPoolElevation));
      this.outflow = (this.gatePercent / 100) * this.maxSpillwayCapacity * headFactor;
    }

    // 3. Mass Balance
    const netFlowM3s = this.inflow - this.outflow;
    const deltaStorageM3 = netFlowM3s * dt;
    this.storageMillionM3 = Math.max(1200, this.storageMillionM3 + (deltaStorageM3 / 1_000_000));
    
    const deltaElevation = deltaStorageM3 / (this.reservoirAreaKm2 * 1_000_000);
    this.waterElevation += deltaElevation;

    // 4. Overtopping Check
    if (this.waterElevation >= this.crestElevation && !this.damBreached) {
      this.damBreached = true;
      this.isGameOver = true;
      this.gameResult = 'breached';
    }

    // 5. Downstream Village Flood Computation
    let stepCasualties = 0;
    this.villages.forEach((village) => {
      const excessDischarge = Math.max(0, this.outflow - village.safeCapacityM3s);

      if (excessDischarge > 0) {
        village.floodDepth = +(Math.pow(excessDischarge / 750, 0.75)).toFixed(2);
        village.status = village.floodDepth > 0.4 ? "FLOODED" : "WARNING";

        const lethalityRate = Math.min(0.045, Math.pow(village.floodDepth / 4.5, 2.2) * 0.008);
        const remainingPopulation = Math.max(0, village.population - village.casualties);
        const newDeaths = remainingPopulation * lethalityRate * dt;

        village.casualties = Math.min(village.population, Math.round(village.casualties + newDeaths));
        stepCasualties += newDeaths;
      } else {
        village.floodDepth = 0;
        village.status = "Safe";
      }
    });

    this.totalKillCount = this.villages.reduce((sum, v) => sum + v.casualties, 0);
  }

  getMetrics() {
    const fillPercent = Math.min(120, ((this.waterElevation - this.minPoolElevation) / (this.crestElevation - this.minPoolElevation)) * 100);

    return {
      waterElevation: +this.waterElevation.toFixed(2),
      crestElevation: this.crestElevation,
      fillPercent: +fillPercent.toFixed(1),
      storageMillionM3: +this.storageMillionM3.toFixed(1),
      inflow: Math.round(this.inflow),
      outflow: Math.round(this.outflow),
      gatePercent: this.gatePercent,
      rainIntensity: Math.round(this.rainIntensity),
      elapsedSeconds: Math.round(this.elapsedSeconds),
      remainingSeconds: Math.max(0, Math.round(this.stormDurationSeconds - this.elapsedSeconds)),
      totalKillCount: this.totalKillCount,
      damBreached: this.damBreached,
      isGameOver: this.isGameOver,
      gameResult: this.gameResult,
      isPaused: this.isPaused,
      simSpeed: this.simSpeed,
      villages: this.villages,
      gamePhase: this.gamePhase,
      isDateMode: this.isDateMode,
      selectedDate: this.selectedDate,
      dailyPrecipitationMm: this.dailyPrecipitationMm
    };
  }
}
