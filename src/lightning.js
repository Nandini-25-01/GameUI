/**
 * lightning.js — Randomised Thunder & Lightning Event System
 * ===========================================================
 * Three cleanly separated sub-systems:
 *
 *   1. LightningScheduler  — decides WHEN a lightning event fires
 *   2. LightningVisualEffect — handles WHAT you SEE (flash overlay + Cesium light)
 *   3. ThunderAudioEffect   — handles WHAT you HEAR (Web Audio synthesised rumble)
 *
 * External API (the class you instantiate):
 *   const lightning = new LightningSystem(viewer, stormState);
 *   lightning.start();   // begins random event loop
 *   lightning.stop();    // halts event loop cleanly
 *   lightning.destroy(); // teardown (removes DOM elements, closes AudioContext)
 *
 * Integration with storm intensity:
 *   The scheduler automatically reads stormState.intensity (0–1) each event
 *   cycle to scale frequency, brightness, and thunder volume.  No tight
 *   coupling — you just pass the stormState object in.
 *
 * ── ALL TUNABLE PARAMETERS ARE IN LIGHTNING_CONFIG BELOW ──────────────────
 */

// =============================================================================
// LIGHTNING_CONFIG — edit these values to tune the storm feel
// =============================================================================
export const LIGHTNING_CONFIG = {
  // ── Timing ──────────────────────────────────────────────────────────────
  /** Minimum gap between lightning events (ms). At intensity=1 this is halved. */
  minInterval: 2500,
  /** Maximum gap between lightning events (ms). At intensity=1 this is halved. */
  maxInterval: 6500,
  /**
   * Probability (0–1) that an event actually fires each interval tick.
   * Combined with stormState.intensity so calm storms have far fewer events.
   * e.g. 0.7 means 70% chance per interval, further scaled by intensity.
   */
  eventProbability: 0.95,

  // ── Flashes per event ───────────────────────────────────────────────────
  /** Minimum number of flashes per lightning event (usually single flash). */
  minFlashCount: 1,
  /** Maximum number of flashes per lightning event (a cluster). */
  maxFlashCount: 3,
  /**
   * Probability (0–1) that an event produces MORE than one flash.
   * Multiple flashes feel like cloud-to-cloud rather than cloud-to-ground.
   */
  multiFlashProbability: 0.35,

  // ── Flash visual ────────────────────────────────────────────────────────
  /** Minimum CSS opacity of the flash overlay (0 = invisible, 1 = fully white). */
  minFlashIntensity: 0.20,
  /** Maximum CSS opacity of the flash overlay — keep below ~0.35 to avoid jumpscares. */
  maxFlashIntensity: 0.60,
  /** Minimum flash duration (ms) — time from onset to peak brightness. */
  minFlashDuration: 35,
  /** Maximum flash duration (ms). */
  maxFlashDuration: 110,
  /** Fraction of flashDuration for the decay tail (0.5 = decay as fast as onset). */
  decayRatio: 0.55,
  /**
   * CSS colour of the flash overlay.
   * Pure white looks harsh; a warm blue-white is more naturalistic.
   */
  flashColor: 'rgba(220, 235, 255, 1)',
  /** Delay between consecutive flashes in a multi-flash event (ms). */
  minInterFlashDelay: 60,
  maxInterFlashDelay: 280,

  // ── Cesium scene light boost ─────────────────────────────────────────────
  /**
   * How much to multiply Cesium's scene directional light intensity during a
   * flash. 1.0 = no change, 4.0 = quadruple brightness.
   * Illuminates terrain and the 3D globe briefly.
   */
  cesiumLightBoostFactor: 6.0,
  /** Normal (non-flash) Cesium scene light intensity. */
  cesiumBaseIntensity: 2.0,

  // ── Thunder audio ────────────────────────────────────────────────────────
  /**
   * Delay after the lightning flash before thunder plays (seconds).
   * Natural range is ~1–5 s (sound travels ~340 m/s, storm ~2–6 km away).
   */
  minThunderDelay: 0.45,
  maxThunderDelay: 1.4,
  /** Minimum thunder volume (0–1). */
  minThunderVolume: 0.15,
  /** Maximum thunder volume (0–1). Scaled by stormState.intensity. */
  maxThunderVolume: 0.60,
  /** Duration of the thunder rumble envelope (seconds). */
  thunderDuration: 2.8,
  /** Base frequency (Hz) of the thunder oscillator — lower = more distant. */
  thunderFrequency: 80,
};
// =============================================================================

// =============================================================================
// LightningScheduler — randomised event loop
// =============================================================================
class LightningScheduler {
  /**
   * @param {object} config   LIGHTNING_CONFIG reference
   * @param {object} stormState  stormState object (reads .intensity)
   * @param {function} onEvent  Called with a LightningEvent descriptor when firing
   */
  constructor(config, stormState, onEvent) {
    this._cfg = config;
    this._stormState = stormState;
    this._onEvent = onEvent;
    this._timeoutId = null;
    this._running = false;
  }

  start() {
    this._running = true;
    this._scheduleNext();
  }

  stop() {
    this._running = false;
    if (this._timeoutId !== null) {
      clearTimeout(this._timeoutId);
      this._timeoutId = null;
    }
  }

  _scheduleNext() {
    if (!this._running) return;

    const intensity = this._stormState.intensity;

    // No lightning or thunder during dry weather, clear sky, or light drizzle (< 0.35)
    if (intensity < 0.35) {
      this._timeoutId = setTimeout(() => {
        if (this._running) this._scheduleNext();
      }, 2500);
      return;
    }

    // Scale interval: intense storm → shorter gaps between events
    const normalizedIntensity = Math.min(1.0, Math.max(0.0, (intensity - 0.35) / 0.65));
    const intervalScale = 1.0 - (normalizedIntensity * 0.5);
    const minMs = this._cfg.minInterval * intervalScale;
    const maxMs = this._cfg.maxInterval * intervalScale;
    const waitMs = _randBetween(minMs, maxMs);

    this._timeoutId = setTimeout(() => {
      if (!this._running) return;

      if (this._stormState.intensity < 0.35) {
        this._scheduleNext();
        return;
      }

      // Probability check scaled by storm intensity above threshold
      const effectiveProbability = this._cfg.eventProbability * (0.35 + normalizedIntensity * 0.65);
      if (Math.random() < effectiveProbability) {
        this._fireEvent();
      }

      // Always schedule the next cycle regardless of whether this one fired
      this._scheduleNext();
    }, waitMs);
  }

  _fireEvent() {
    const cfg = this._cfg;
    const intensity = this._stormState.intensity;

    // Decide flash count
    const isMultiFlash = Math.random() < cfg.multiFlashProbability;
    const flashCount = isMultiFlash
      ? _randIntBetween(2, cfg.maxFlashCount)
      : cfg.minFlashCount;

    // Build per-flash descriptors with randomised parameters
    const flashes = [];
    for (let i = 0; i < flashCount; i++) {
      flashes.push({
        // Intensity scales with storm, but each flash is individually varied
        intensity: _randBetween(cfg.minFlashIntensity, cfg.maxFlashIntensity) * (0.6 + intensity * 0.4),
        duration: _randBetween(cfg.minFlashDuration, cfg.maxFlashDuration),
        delayBeforeFlash: i === 0 ? 0 : _randBetween(cfg.minInterFlashDelay, cfg.maxInterFlashDelay),
      });
    }

    // Thunder descriptor
    const thunder = {
      delay: _randBetween(cfg.minThunderDelay, cfg.maxThunderDelay),
      // Louder when storm is intense
      volume: _randBetween(cfg.minThunderVolume, cfg.maxThunderVolume) * (0.4 + intensity * 0.6),
    };

    this._onEvent({ flashes, thunder });
  }
}

// =============================================================================
// LightningVisualEffect — CSS overlay + Cesium light manipulation
// =============================================================================
class LightningVisualEffect {
  /**
   * @param {object} viewer   Cesium Viewer instance
   * @param {object} config   LIGHTNING_CONFIG reference
   */
  constructor(viewer, config) {
    this._viewer = viewer;
    this._cfg = config;
    this._overlay = null;
    this._baseIntensity = config.cesiumBaseIntensity;
    this._animFrame = null;

    this._createOverlay();
    this._initCesiumLight();
  }

  /** Creates the DOM flash overlay element. */
  _createOverlay() {
    // Re-use if already exists (e.g. hot-reload)
    let el = document.getElementById('lightningFlashOverlay');
    if (!el) {
      el = document.createElement('div');
      el.id = 'lightningFlashOverlay';
      el.style.cssText = [
        'position: fixed',
        'inset: 0',
        'pointer-events: none',
        'z-index: 450',       // above Cesium, below all UI panels (z≥500)
        'opacity: 0',
        `background: ${this._cfg.flashColor}`,
        'will-change: opacity',
        'transition: none',   // We drive this manually via rAF
      ].join(';');
      document.body.appendChild(el);
    }
    this._overlay = el;
  }

  /** Ensure Cesium's directional light starts at a known base intensity. */
  _initCesiumLight() {
    if (!this._viewer || !this._viewer.scene) return;
    try {
      // Cesium >= 1.83 exposes scene.light
      if (this._viewer.scene.light) {
        this._viewer.scene.light.intensity = this._baseIntensity;
      }
    } catch (e) { /* older Cesium — silently skip */ }
  }

  /**
   * Trigger the visual effect for one LightningEvent.
   * @param {{ flashes: Array, thunder: object }} event
   */
  triggerEvent(event) {
    let cumulativeDelay = 0;

    event.flashes.forEach((flash, index) => {
      cumulativeDelay += flash.delayBeforeFlash;
      const localDelay = cumulativeDelay; // capture for closure

      setTimeout(() => {
        this._doSingleFlash(flash.intensity, flash.duration);
      }, localDelay);

      // Accumulate duration so subsequent flashes don't overlap
      cumulativeDelay += flash.duration * (1 + this._cfg.decayRatio) + 20;
    });
  }

  /**
   * Performs one flash using a manual rAF loop for smooth timing.
   * Phase 1 (onset): opacity 0 → peak  over ~15% of duration
   * Phase 2 (decay): opacity peak → 0  over remaining ~85%
   */
  _doSingleFlash(peakOpacity, totalDurationMs) {
    if (!this._overlay) return;

    const onsetDuration = totalDurationMs * 0.15;   // fast onset
    const decayDuration  = totalDurationMs * 0.85;  // slower exponential decay
    const startTime = performance.now();

    // Boost Cesium light
    this._setCesiumLight(peakOpacity);

    const animate = (now) => {
      const elapsed = now - startTime;

      let opacity;
      if (elapsed < onsetDuration) {
        // Linear ramp up
        opacity = (elapsed / onsetDuration) * peakOpacity;
      } else {
        // Exponential decay — gives the characteristic rapid-then-lingering look
        const decayProgress = (elapsed - onsetDuration) / decayDuration;
        opacity = peakOpacity * Math.exp(-decayProgress * 4.5);
      }

      this._overlay.style.opacity = Math.max(0, opacity).toFixed(4);

      if (elapsed < totalDurationMs + decayDuration * 0.5) {
        this._animFrame = requestAnimationFrame(animate);
      } else {
        // Flash complete — restore
        this._overlay.style.opacity = '0';
        this._restoreCesiumLight();
      }
    };

    requestAnimationFrame(animate);
  }

  _setCesiumLight(flashOpacity) {
    if (!this._viewer?.scene?.light) return;
    // Boost proportional to flash opacity
    const boost = 1.0 + (this._cfg.cesiumLightBoostFactor - 1.0) * (flashOpacity / this._cfg.maxFlashIntensity);
    try {
      this._viewer.scene.light.intensity = this._baseIntensity * boost;
    } catch (e) {}
  }

  _restoreCesiumLight() {
    if (!this._viewer?.scene?.light) return;
    try {
      this._viewer.scene.light.intensity = this._baseIntensity;
    } catch (e) {}
  }

  destroy() {
    if (this._animFrame) cancelAnimationFrame(this._animFrame);
    if (this._overlay && this._overlay.parentNode) {
      this._overlay.parentNode.removeChild(this._overlay);
      this._overlay = null;
    }
    this._restoreCesiumLight();
  }
}

// =============================================================================
// ThunderAudioEffect — Play real thunder sound file
// =============================================================================
class ThunderAudioEffect {
  constructor(config) {
    this._cfg = config;
    this._audioSrc = '/data/audio/thunder.mp3';
    this._timers = new Set();
  }

  /**
   * Play the thunder sound file.
   * @param {number} delaySeconds  How long after call to wait before playing.
   * @param {number} volume        0.0 – 1.0
   */
  play(delaySeconds, volume) {
    const delay = delaySeconds;
    const vol = Math.max(0, Math.min(1, volume));

    const timer = setTimeout(() => {
      this._timers.delete(timer);
      const audio = new Audio(this._audioSrc);
      audio.volume = vol;
      audio.play().catch(e => console.warn('ThunderAudioEffect: Audio play blocked', e));
    }, delay * 1000);
    this._timers.add(timer);
  }

  /** Call from a user gesture so later delayed thunder is allowed to play. */
  unlock() {
    const audio = new Audio(this._audioSrc);
    audio.muted = true;
    audio.play()
      .then(() => {
        audio.pause();
        audio.currentTime = 0;
      })
      .catch(() => {});
  }

  destroy() {
    this.stop();
  }

  stop() {
    this._timers.forEach(timer => clearTimeout(timer));
    this._timers.clear();
  }
}

// =============================================================================
// LightningSystem — public facade wiring all three sub-systems together
// =============================================================================
export class LightningSystem {
  /**
   * @param {object} viewer      Cesium Viewer instance
   * @param {object} stormState  stormState object (reads .intensity / .phase)
   * @param {object} [config]    Optional override of LIGHTNING_CONFIG
   */
  constructor(viewer, stormState, config = {}, cloudSystem = null) {
    this._cfg = { ...LIGHTNING_CONFIG, ...config };
    this._stormState = stormState;
    this._running = false;
    this._cloudSystem = cloudSystem;

    // Instantiate sub-systems
    this._visual  = new LightningVisualEffect(viewer, this._cfg);
    this._audio   = new ThunderAudioEffect(this._cfg);
    this._scheduler = new LightningScheduler(
      this._cfg,
      stormState,
      (event) => this._handleEvent(event)
    );
  }

  /** Start the random lightning event loop. */
  start() {
    if (this._running) return;
    this._running = true;
    this._scheduler.start();
    console.log('[LightningSystem] Started — watching stormState.intensity');
  }

  /** Pause the event loop (does not destroy anything). */
  stop() {
    this._running = false;
    this._scheduler.stop();
    this._audio.stop();
  }

  /**
   * Manually trigger a single lightning event (useful for testing).
   * Call lightningSystem.triggerManual() in the browser console.
   */
  triggerManual() {
    if (this._stormState.intensity < 0.35 || this._stormState.phase === 'calm') return;
    this._scheduler._fireEvent();
  }

  unlockAudio() {
    this._audio.unlock();
  }

  /** Attach the cloud layer after construction (the scene builds it separately). */
  setCloudSystem(cloudSystem) {
    this._cloudSystem = cloudSystem;
  }

  /** Tear down all resources. */
  destroy() {
    this.stop();
    this._visual.destroy();
    this._audio.destroy();
  }

  // ── Internal ──────────────────────────────────────────────────────────────

  _handleEvent(event) {
    // Phase guard — no lightning during 'calm' phase or low intensity
    if (this._stormState.phase === 'calm' || this._stormState.intensity < 0.35) return;

    // Visual flash
    this._visual.triggerEvent(event);

    // Add the brief white-out that makes flashes feel embedded in the cloud.
    const strongestFlash = Math.max(...event.flashes.map(flash => flash.intensity));
    this._cloudSystem?.onLightningFlash(strongestFlash);

    // Thunder (delayed after first flash, simulates sound travel time)
    this._audio.play(event.thunder.delay, event.thunder.volume);
  }
}

// =============================================================================
// Utility helpers
// =============================================================================

/** Random float in [min, max] */
function _randBetween(min, max) {
  return min + Math.random() * (max - min);
}

/** Random integer in [min, max] inclusive */
function _randIntBetween(min, max) {
  return Math.floor(min + Math.random() * (max - min + 1));
}
