/**
 * Hydrologic & Dam Spillway Operation Simulation Engine
 * Computes reservoir mass balance, storm hydrographs, downstream river routing,
 * flood inundation depth, and casualty accumulation (Kill Count).
 */

export const DOWNSTREAM_VILLAGES = [
  {
    id: "thein",
    name: "Thein Village",
    distanceKm: 2.2,
    population: 1850,
    safeCapacityM3s: 1500, // River capacity before bank overflow
    coordinates: { longitude: 75.7190, latitude: 32.4350 },
    floodDepth: 0,
    casualties: 0,
    status: "Safe"
  },
  {
    id: "shahpur",
    name: "Shahpur Kandi",
    distanceKm: 6.8,
    population: 5200,
    safeCapacityM3s: 2400,
    coordinates: { longitude: 75.6980, latitude: 32.4180 },
    floodDepth: 0,
    casualties: 0,
    status: "Safe"
  },
  {
    id: "jugial",
    name: "Jugial Settlement",
    distanceKm: 11.5,
    population: 9800,
    safeCapacityM3s: 3200,
    coordinates: { longitude: 75.6790, latitude: 32.3950 },
    floodDepth: 0,
    casualties: 0,
    status: "Safe"
  },
  {
    id: "madhopur",
    name: "Madhopur Plain",
    distanceKm: 18.0,
    population: 16500,
    safeCapacityM3s: 4200,
    coordinates: { longitude: 75.6350, latitude: 32.3680 },
    floodDepth: 0,
    casualties: 0,
    status: "Safe"
  }
];

export class DamSimulation {
  constructor() {
    this.reset();
  }

  reset() {
    // Physical state
    this.waterElevation = 520.0; // Normal starting elevation (meters MSL)
    this.minPoolElevation = 490.0;
    this.fullReservoirElevation = 527.9; // FRL
    this.crestElevation = 530.0; // Overtopping redline
    this.reservoirAreaKm2 = 63.66; // ~63.66 km² water spread

    // Gate & Flow variables
    this.gatePercent = 15; // Starting default: 15% open
    this.maxSpillwayCapacity = 8500; // m³/s at FRL
    this.inflow = 2200; // m³/s
    this.outflow = 1275; // m³/s
    this.storageMillionM3 = 2750; // Current storage in million m³
    this.maxStorageMillionM3 = 3280; // Total capacity

    // Storm conditions
    this.stormBaseRain = 40; // mm/hr
    this.stormPeakRain = 125; // mm/hr
    this.rainIntensity = this.stormBaseRain;
    this.stormDurationSeconds = 180; // 3 minutes simulation round
    this.elapsedSeconds = 0;
    this.isPaused = false;
    this.simSpeed = 1; // 1x, 2x, 5x

    // Score & Casualties
    this.villages = JSON.parse(JSON.stringify(DOWNSTREAM_VILLAGES));
    this.totalKillCount = 0;
    this.damBreached = false;
    this.isGameOver = false;
    this.gameResult = null; // 'survived' or 'breached'
  }

  /** Creates one fixed, random rainfall intensity for the whole game run. */
  randomizeStorm() {
    const intensity = Math.round(45 + Math.random() * 75); // 45–120 mm/hr
    this.stormBaseRain = intensity;
    this.stormPeakRain = intensity;
    this.rainIntensity = intensity;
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

  update(dtSeconds) {
    if (this.isPaused || this.isGameOver) return;

    const dt = dtSeconds * this.simSpeed;
    this.elapsedSeconds += dt;

    // 1. Fixed precipitation for this run; the random value is chosen at start.
    const stormPeakFactor = 0;
    this.rainIntensity = this.stormBaseRain;
    const baseInflow = 900 + this.stormBaseRain * 15;
    const peakInflow = 1800 + this.stormPeakRain * 36;
    this.inflow = Math.round(baseInflow + stormPeakFactor * (peakInflow - baseInflow));

    // 2. Outflow through Spillway Gates
    if (this.damBreached) {
      // Uncontrolled dam overtopping discharge
      this.outflow = 24000 + (this.waterElevation - this.crestElevation) * 8000;
    } else {
      const head = Math.max(0.1, this.waterElevation - this.minPoolElevation);
      const headFactor = Math.sqrt(head / (this.fullReservoirElevation - this.minPoolElevation));
      this.outflow = (this.gatePercent / 100) * this.maxSpillwayCapacity * headFactor;
    }

    // 3. Reservoir Water Level Mass Balance
    // Storage delta in m³ = (Inflow - Outflow) * dt
    const netFlowM3s = this.inflow - this.outflow;
    const deltaStorageM3 = netFlowM3s * dt;
    const deltaStorageMillionM3 = deltaStorageM3 / 1_000_000;

    this.storageMillionM3 = Math.max(1200, this.storageMillionM3 + deltaStorageMillionM3);
    
    // Convert storage to water surface elevation
    // dH = dV / Area
    const deltaElevation = deltaStorageM3 / (this.reservoirAreaKm2 * 1_000_000);
    this.waterElevation += deltaElevation;

    // 4. Overtopping Check
    if (this.waterElevation >= this.crestElevation && !this.damBreached) {
      this.damBreached = true;
      this.isGameOver = true;
      this.gameResult = 'breached';
    }

    // 5. Downstream Village Flood & Casualty (Kill Count) Computation
    let stepCasualties = 0;
    this.villages.forEach((village) => {
      const excessDischarge = Math.max(0, this.outflow - village.safeCapacityM3s);

      if (excessDischarge > 0) {
        // Flood depth in meters across village plain
        village.floodDepth = +(Math.pow(excessDischarge / 750, 0.75)).toFixed(2);
        
        if (village.floodDepth > 0.4) {
          village.status = "FLOODED";
        } else {
          village.status = "WARNING";
        }

        // Casualty accumulation rate based on flood depth severity
        // 0.5m -> minor, 1.5m -> severe, >3m -> catastrophic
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
      villages: this.villages
    };
  }
}
