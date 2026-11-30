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
  static async create(dam, flood = null, seed = null) {
    const result = await gameRequest('/runs', { flood, seed, gateGroups: 3 });
    const instance = new ServerSimulation(dam);
    instance.runId = result.runId;
    instance.forecast = result.forecast;
    instance.state = result.state;
    instance.selectedGateGroups = result.state.gateGroups;
    return instance;
  }
  constructor(dam) {
    super(); super.reset(dam);
    this.serverMode = true; this.state = null; this.pendingAction = {};
    this.pendingSeconds = 0; this.inFlight = false; this.disposed = false; this.error = null;
    this.selectedGateGroups = null; this.decisionLocked = false; this.pauseIntent = null;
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
      if (!this.disposed) {
        this.state = result.state;
        if (this.pauseIntent === result.state.paused && !Object.hasOwn(this.pendingAction, 'paused')) {
          this.pauseIntent = null;
        }
      }
    } catch (error) {
      // A timeout may have committed server-side. Stop; reconcile before resuming.
      if (!this.disposed) this.error = `${error.message}. Use Reconnect to recover the server state.`;
    } finally { this.inFlight = false; }
  }
  async reconnect() {
    if (this.inFlight) return;
    const result = await gameRequest(`/runs/${this.runId}`);
    this.state = result.state; this.error = null; this.pendingAction = {}; this.pendingSeconds = 0;
    this.pauseIntent = null;
    this.selectedGateGroups = result.state.gateGroups;
    this.decisionLocked = result.state.phase !== 'OBSERVATION';
  }
  chooseGroups(groups) {
    if (this.state.phase !== 'OBSERVATION' || this.decisionLocked || this.error) return;
    if (![1, 2, 3].includes(Number(groups))) return;
    this.selectedGateGroups = Number(groups);
    this.pendingAction.gateGroups = Number(groups);
  }
  setGateOpening(percent) {
    if (!Number.isFinite(percent)) return;
    // Dial position is not a physical opening percentage: three supported stops.
    this.chooseGroups(1 + Math.round(Math.max(0, Math.min(100, percent)) / 50));
  }
  computeGateOutflow() { return this.state?.releaseM3s ?? 0; }
  setHistoricalPrecipitation() {} // Rainfall visuals do not alter the reference hydrograph.
  clearHistoricalPrecipitation() {}
  randomizeStorm() { return { intensity: 40 }; }
  togglePause() {
    if (!this.state || this.disposed || this.error || this.state.phase === 'DEBRIEF') {
      return this.pauseIntent ?? this.state?.paused ?? false;
    }
    const paused = !(this.pendingAction.paused ?? this.pauseIntent ?? this.state.paused);
    this.pendingAction.paused = paused;
    this.pauseIntent = paused;
    return paused;
  }
  executeDecision() {
    if (!this.error && this.state?.phase === 'OBSERVATION' && !this.decisionLocked) {
      this.decisionLocked = true; this.pendingAction.execute = true;
    }
  }
  getMetrics() {
    if (!this.state) return super.getMetrics();
    const s = this.state;
    const selected = this.selectedGateGroups ?? s.gateGroups;
    return { ...super.getMetrics(), serverState: s, forecast: this.forecast, serverError: this.error,
      selectedGateGroups: selected, knobPercent: (selected - 1) * 50,
      knobLocked: this.decisionLocked || s.phase !== 'OBSERVATION' || Boolean(this.error),
      gateSelectionPending: selected !== s.gateGroups,
      gamePhase: s.phase === 'DEBRIEF' ? 'RESOLUTION' : s.phase,
      isGameOver: s.phase === 'DEBRIEF', gameResult: 'complete', damBreached: false,
      gatePercent: s.gateGroups * 100 / 3, inflow: s.inflowM3s, outflow: s.releaseM3s,
      gateDischargeEstimate: s.releaseM3s, totalKillCount: null,
      waterElevation: null, storageMillionM3: null, fillPercent: 0,
      isPaused: this.pauseIntent ?? s.paused, remainingSeconds: Math.max(0, Math.ceil(60 - s.observationSeconds)),
      elapsedSeconds: s.observationSeconds, simulatedSeconds: (s.modelHour - 10) * 3600,
      villages: s.villages, isDateMode: false };
  }
}
