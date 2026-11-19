import { DamSimulation } from './simulation.js';

export async function gameRequest(path, body) {
  const response = await fetch(`/api/v1${path}`, {
    method: body === undefined ? 'GET' : 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(15000)
  });
  if (!response.ok) {
    let message = `Backend HTTP ${response.status}`;
    try { const result = await response.json(); message = typeof result.detail === 'string' ? result.detail : message; } catch {}
    throw new Error(message);
  }
  return response.json();
}

/** Aji 4 state is owned by Python; RAF only schedules serialized requests. */
export class ServerSimulation extends DamSimulation {
  static async create(dam, flood) {
    const result = await gameRequest('/runs', { flood, gateGroups: 3 });
    const instance = new ServerSimulation(dam);
    instance.runId = result.runId;
    instance.forecast = result.forecast;
    instance.state = result.state;
    return instance;
  }
  constructor(dam) {
    super(); super.reset(dam);
    this.serverMode = true; this.state = null; this.pendingAction = {};
    this.pendingSeconds = 0; this.inFlight = false; this.disposed = false; this.error = null;
  }
  dispose() { this.disposed = true; }
  reset(dam) { super.reset(dam); } // Constructor compatibility; replay creates a fresh run.
  update(seconds) {
    if (!this.state || this.disposed || this.error || this.state.phase === 'DEBRIEF') return;
    this.pendingSeconds = Math.min(5, this.pendingSeconds + seconds);
    if (!this.inFlight && (this.pendingSeconds >= .5 || Object.keys(this.pendingAction).length)) this.flush();
  }
  async flush() {
    if (this.inFlight || this.disposed || this.error) return;
    this.inFlight = true;
    const seconds = this.pendingSeconds; this.pendingSeconds = 0;
    const action = this.pendingAction; this.pendingAction = {};
    try {
      const result = await gameRequest(`/runs/${this.runId}/step`, {
        expectedVersion: this.state.version, dtSeconds: seconds, action
      });
      if (!this.disposed) this.state = result.state;
    } catch (error) {
      // A timeout may have committed server-side. Stop; reconcile before resuming.
      if (!this.disposed) this.error = `${error.message}. Use Reconnect to recover the server state.`;
    } finally { this.inFlight = false; }
  }
  async reconnect() {
    if (this.inFlight) return;
    const result = await gameRequest(`/runs/${this.runId}`);
    this.state = result.state; this.error = null; this.pendingAction = {}; this.pendingSeconds = 0;
  }
  chooseGroups(groups) {
    if (this.state.phase !== 'OBSERVATION') return;
    this.pendingAction.gateGroups = Number(groups);
  }
  setGateOpening() {} // Percentage controls do not correspond to supplied model groups.
  computeGateOutflow() { return this.state?.releaseM3s ?? 0; }
  setHistoricalPrecipitation() {} // Rainfall visuals do not alter the reference hydrograph.
  clearHistoricalPrecipitation() {}
  randomizeStorm() { return { intensity: 40 }; }
  togglePause() {
    const paused = !(this.pendingAction.paused ?? this.state.paused);
    this.pendingAction.paused = paused;
    return paused;
  }
  executeDecision() { if (!this.error) this.pendingAction.execute = true; }
  getMetrics() {
    if (!this.state) return super.getMetrics();
    const s = this.state;
    return { ...super.getMetrics(), serverState: s, forecast: this.forecast, serverError: this.error,
      gamePhase: s.phase === 'DEBRIEF' ? 'RESOLUTION' : s.phase,
      isGameOver: s.phase === 'DEBRIEF', gameResult: 'complete', damBreached: false,
      gatePercent: s.gateGroups * 100 / 3, inflow: s.inflowM3s, outflow: s.releaseM3s,
      gateDischargeEstimate: s.releaseM3s, totalKillCount: null,
      waterElevation: null, storageMillionM3: null, fillPercent: 0,
      isPaused: s.paused, remainingSeconds: Math.max(0, Math.ceil(60 - s.observationSeconds)),
      elapsedSeconds: s.observationSeconds, simulatedSeconds: (s.modelHour - 10) * 3600,
      villages: s.villages, isDateMode: false };
  }
}
