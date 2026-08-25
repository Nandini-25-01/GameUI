/**
 * stormState.js — Shared Storm Intensity State
 * =============================================
 * A lightweight reactive state object that acts as the single source of
 * truth for "how bad is the storm right now?"
 *
 * Other modules (lightning, rain, atmosphere, future hydrology) READ from
 * this object and scale their behaviour accordingly.
 *
 * Bhanu's hydrological simulation can eventually WRITE to this by calling
 * stormState.setIntensity(value) from outside, and all visual systems will
 * automatically respond without any tight coupling between them.
 *
 * Phases:
 *   'calm'     — before storm arrives, intensity ~0
 *   'building' — lightning begins, rain ramps up
 *   'peak'     — full storm, intense lightning + rain
 *   'fading'   — storm passing, lightning rare, rain slows
 */

const VALID_PHASES = ['calm', 'building', 'peak', 'fading'];

const _state = {
  intensity: 0.0,   // 0.0 (no storm) → 1.0 (peak storm)
  phase: 'calm',    // see VALID_PHASES above
};

// Registered listener callbacks — called whenever intensity or phase changes
const _listeners = [];

export const stormState = {
  // ── Getters ──────────────────────────────────────────────────────────────

  get intensity() {
    return _state.intensity;
  },

  get phase() {
    return _state.phase;
  },

  // ── Setters ──────────────────────────────────────────────────────────────

  /**
   * Set storm intensity.
   * @param {number} value  0.0 – 1.0
   */
  setIntensity(value) {
    _state.intensity = Math.max(0.0, Math.min(1.0, value));
    _notify();
  },

  /**
   * Set storm phase.
   * @param {'calm'|'building'|'peak'|'fading'} phase
   */
  setPhase(phase) {
    if (!VALID_PHASES.includes(phase)) {
      console.warn(`stormState: unknown phase "${phase}"`);
      return;
    }
    _state.phase = phase;
    _notify();
  },

  /**
   * Convenience: set both intensity and phase at once.
   * @param {number} intensity  0.0 – 1.0
   * @param {string} phase
   */
  set(intensity, phase) {
    _state.intensity = Math.max(0.0, Math.min(1.0, intensity));
    if (VALID_PHASES.includes(phase)) _state.phase = phase;
    _notify();
  },

  // ── Listener API ─────────────────────────────────────────────────────────

  /**
   * Register a callback that fires whenever the storm state changes.
   * Returns an unsubscribe function.
   * @param {function} callback  Called with { intensity, phase }
   * @returns {function} unsubscribe
   */
  onChange(callback) {
    _listeners.push(callback);
    return () => {
      const idx = _listeners.indexOf(callback);
      if (idx !== -1) _listeners.splice(idx, 1);
    };
  },

  // ── Snapshot ─────────────────────────────────────────────────────────────

  /** Returns a plain copy of the current state. */
  snapshot() {
    return { intensity: _state.intensity, phase: _state.phase };
  },
};

function _notify() {
  const snap = stormState.snapshot();
  _listeners.forEach(cb => {
    try { cb(snap); } catch (e) { console.error('stormState listener error:', e); }
  });
}
