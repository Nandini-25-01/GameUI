/**
 * openingSequence.js — Storm Opening Camera Sequence & Rain Ramp Controller
 * ==========================================================================
 * Orchestrates the cinematic Earth → storm → catchment opening sequence.
 *
 * Sequence:
 *   Step 0  (instant)   — Planet Earth view over India
 *   Step 1  (5 s flight) — Regional zoom: Himachal/Punjab Himalayas
 *   Step 2  (6 s flight) — Storm approach / cloud entry: ~25 km → cloud layer
 *   Step 3  (5 s flight) — Through clouds and descent: ~7 km, catchment visible
 *   Step 4  (hold)       — Below clouds, rain begins, storm at peak
 *   [user clicks Skip or picks a dam → sequence ends]
 *
 * Storm state changes at each step are driven via stormState so all other
 * systems (lightning, future rain, atmosphere) respond automatically.
 *
 * Cloud system integration:
 *   The CloudSystem drives cloud density/veil/fog automatically every frame
 *   via its own scene.preRender listener.  This file simply calls start()
 *   when the sequence begins — no per-step cloud API calls are needed
 *   because CloudSystem reads camera altitude directly.
 *
 * Lightning hook:
 *   If you want inside-cloud flash effects, call:
 *     cloudSystem.onLightningFlash(intensity)
 *   from LightningSystem._handleEvent() — no changes to lightning.js needed.
 *
 * Integration note for Bhanu:
 *   The sequence calls stormState.set(intensity, phase) at each step.
 *   Once the hydrological simulation takes over, it can keep writing to
 *   stormState without touching this file at all.
 */

import * as Cesium from 'cesium';
import { stormState } from './stormState.js';

// =============================================================================
// SEQUENCE_CONFIG — tweak durations, altitudes, storm ramp-up here
// =============================================================================
const SEQUENCE_CONFIG = {
  // Camera positions for each step
  steps: [
    {
      // Step 0 — Planet Earth, India visible
      label: 'Earth View',
      destination: { longitude: 78.9629, latitude: 22.5937, height: 5_200_000 },
      heading: 0, pitch: -85, roll: 0,
      duration: 0,                 // instant (starting position)
      stormIntensity: 0.0,
      stormPhase: 'calm',
    },
    {
      // Step 1 — Regional: Himachal Pradesh / Punjab mountains
      label: 'Regional Zoom',
      destination: { longitude: 76.5, latitude: 33.0, height: 160_000 },
      heading: 5, pitch: -60, roll: 0,
      duration: 1.0,
      stormIntensity: 0.05,
      stormPhase: 'calm',
    },
    {
      // Step 2 — Storm approach: pushing through cloud layer, Ravi basin below
      label: 'Storm Approach',
      destination: { longitude: 75.82, latitude: 32.55, height: 28_000 },
      heading: 185, pitch: -52, roll: 0,
      duration: 4.0,
      stormIntensity: 0.35,
      stormPhase: 'building',
    },
    {
      // Step 3 — Low altitude storm: catchment visible, lightning active
      label: 'Storm Descent',
      destination: { longitude: 75.76, latitude: 32.50, height: 7_500 },
      heading: 190, pitch: -45, roll: 0,
      duration: 3.0,
      stormIntensity: 0.75,
      stormPhase: 'peak',
    },
    {
      // Step 4 — Hold at catchment view; rain begins; user sees storm in full
      label: 'Storm Hold',
      destination: { longitude: 75.72, latitude: 32.47, height: 4_800 },
      heading: 195, pitch: -40, roll: 0,
      duration: 3.5,
      stormIntensity: 1.0,
      stormPhase: 'peak',
    },
  ],

  // Atmosphere / fog adjustments per step (mapped onto Cesium scene)
  fog: {
    buildingDensity: 0.0003,   // Fog density during 'building' phase
    peakDensity: 0.0006,   // Fog density at 'peak' phase
    calmDensity: 0.00008,  // Fog density during 'calm'
  },
};
// =============================================================================

export class OpeningSequence {
  /**
   * @param {object}   viewer          Cesium Viewer instance
   * @param {object}   lightningSystem LightningSystem instance (to start/stop)
   * @param {object}   rainSystem      VolumetricRainSystem instance (to ramp rain)
   * @param {function} onComplete      Called when the sequence fully ends
   * @param {object}   [cloudSystem]   CloudSystem instance — started at sequence begin,
   *                                   destroyed after sequence completes
   */
  constructor(viewer, lightningSystem, rainSystem, onComplete, cloudSystem = null) {
    this._viewer = viewer;
    this._lightning = lightningSystem;
    this._rain = rainSystem;
    this._onComplete = onComplete;
    this._cloud = cloudSystem;   // CloudSystem — may be null if not provided
    this._currentStep = -1;
    this._skipped = false;
    this._finished = false;

    this._buildSkipButton();
    this._buildStatusHint();
  }

  /** Begin the opening sequence from Step 0. */
  start() {
    if (!this._viewer) {
      // No viewer ready — skip straight to completion
      this._complete();
      return;
    }

    // Start the 3D cloud system — it self-manages via scene.preRender
    if (this._cloud) {
      try {
        this._cloud.start();
      } catch (e) {
        console.warn('[OpeningSequence] CloudSystem.start() failed:', e);
      }
    }

    this._advanceToStep(0);
  }

  /** Skip the remaining sequence and jump straight to onComplete. */
  skip() {
    if (this._finished) return;
    this._skipped = true;
    this._removeSkipButton();
    this._removeStatusHint();
    // Jump camera to final catchment position instantly
    const finalStep = SEQUENCE_CONFIG.steps[SEQUENCE_CONFIG.steps.length - 1];
    this._applyCameraStep(finalStep, 1.0);
    stormState.set(1.0, 'peak');
    this._activateLightning();
    // Clear any cloud veil immediately when skipping
    if (this._cloud) {
      try { this._cloud.destroy(); } catch (e) { }
      this._cloud = null;
    }
    this._complete();
  }

  // ── Internal ──────────────────────────────────────────────────────────────

  _advanceToStep(stepIndex) {
    const steps = SEQUENCE_CONFIG.steps;
    if (stepIndex >= steps.length) {
      this._complete();
      return;
    }

    this._currentStep = stepIndex;
    const step = steps[stepIndex];

    // Update storm state — drives lightning + future rain systems
    stormState.set(step.stormIntensity, step.stormPhase);

    // Apply atmosphere adjustments
    this._applyAtmosphere(step.stormPhase);

    // Update status hint
    this._updateHint(step.label);

    // Activate lightning once we're in 'building' phase
    if (step.stormPhase !== 'calm' && this._lightning && !this._lightning._running) {
      this._activateLightning();
    }

    // Ramp rain intensity when we reach 'peak'
    if (step.stormPhase === 'peak' && this._rain) {
      // Ramp to ~80 mm/hr over the flight duration
      this._rain.startRainGradually(80, step.duration * 1000);
    }

    if (step.duration === 0) {
      // Instant positioning (Step 0) — apply camera and move to next
      this._applyCameraInstant(step);
      // Brief pause then advance
      setTimeout(() => this._advanceToStep(stepIndex + 1), 300);
    } else {
      // Cinematic flight
      this._applyCameraStep(step, step.duration, () => {
        if (!this._skipped) {
          this._advanceToStep(stepIndex + 1);
        }
      });
    }
  }

  _applyCameraInstant(step) {
    if (!this._viewer) return;
    const { longitude, latitude, height } = step.destination;
    this._viewer.camera.setView({
      destination: Cesium.Cartesian3.fromDegrees(longitude, latitude, height),
      orientation: {
        heading: Cesium.Math.toRadians(step.heading),
        pitch: Cesium.Math.toRadians(step.pitch),
        roll: step.roll,
      },
    });
  }

  _applyCameraStep(step, duration, onComplete) {
    if (!this._viewer) {
      if (onComplete) onComplete();
      return;
    }
    const { longitude, latitude, height } = step.destination;
    this._viewer.camera.flyTo({
      destination: Cesium.Cartesian3.fromDegrees(longitude, latitude, height),
      orientation: {
        heading: Cesium.Math.toRadians(step.heading),
        pitch: Cesium.Math.toRadians(step.pitch),
        roll: step.roll,
      },
      duration,
      easingFunction: Cesium.EasingFunction.QUINTIC_IN_OUT,
      complete: () => {
        if (onComplete) onComplete();
      },
    });
  }

  _applyAtmosphere(phase) {
    if (!this._viewer?.scene?.fog) return;
    const fogCfg = SEQUENCE_CONFIG.fog;
    try {
      switch (phase) {
        case 'peak':
          this._viewer.scene.fog.enabled = true;
          this._viewer.scene.fog.density = fogCfg.peakDensity;
          break;
        case 'building':
          this._viewer.scene.fog.enabled = true;
          this._viewer.scene.fog.density = fogCfg.buildingDensity;
          break;
        default:
          this._viewer.scene.fog.enabled = true;
          this._viewer.scene.fog.density = fogCfg.calmDensity;
      }
    } catch (e) { /* silently skip if fog API differs */ }
  }

  _activateLightning() {
    if (!this._lightning) return;
    try {
      this._lightning.start();
    } catch (e) {
      console.warn('[OpeningSequence] Could not start LightningSystem:', e);
    }
  }

  _complete() {
    if (this._finished) return;
    this._finished = true;
    this._removeSkipButton();
    this._removeStatusHint();

    // Sequence done — destroy cloud system (rain/sim take over atmosphere)
    if (this._cloud) {
      try { this._cloud.destroy(); } catch (e) { }
      this._cloud = null;
    }

    console.log('[OpeningSequence] Sequence complete.');
    if (this._onComplete) this._onComplete();
  }

  // ── DOM helpers ────────────────────────────────────────────────────────────

  _buildSkipButton() {
    let btn = document.getElementById('skipIntroBtn');
    if (btn) { this._skipBtn = btn; return; }

    btn = document.createElement('button');
    btn.id = 'skipIntroBtn';
    btn.textContent = 'Skip Intro ▶';
    btn.setAttribute('aria-label', 'Skip the opening cinematic sequence');
    btn.style.cssText = [
      'position: fixed',
      'bottom: 28px',
      'right: 28px',
      'z-index: 900',
      'padding: 8px 18px',
      'background: rgba(15, 23, 42, 0.82)',
      'backdrop-filter: blur(8px)',
      'border: 1px solid rgba(56, 189, 248, 0.35)',
      'border-radius: 24px',
      'color: rgba(248, 250, 252, 0.85)',
      'font-size: 12px',
      'font-weight: 600',
      'letter-spacing: 0.4px',
      'cursor: pointer',
      'transition: all 0.2s ease',
    ].join(';');

    btn.addEventListener('mouseenter', () => {
      btn.style.background = 'rgba(56, 189, 248, 0.22)';
      btn.style.borderColor = 'rgba(56, 189, 248, 0.7)';
    });
    btn.addEventListener('mouseleave', () => {
      btn.style.background = 'rgba(15, 23, 42, 0.82)';
      btn.style.borderColor = 'rgba(56, 189, 248, 0.35)';
    });
    btn.addEventListener('click', () => this.skip());

    document.body.appendChild(btn);
    this._skipBtn = btn;
  }

  _removeSkipButton() {
    if (this._skipBtn?.parentNode) {
      this._skipBtn.parentNode.removeChild(this._skipBtn);
      this._skipBtn = null;
    }
  }

  _buildStatusHint() {
    let el = document.getElementById('sequenceStatusHint');
    if (el) { this._hintEl = el; return; }

    el = document.createElement('div');
    el.id = 'sequenceStatusHint';
    el.style.cssText = [
      'position: fixed',
      'bottom: 28px',
      'left: 50%',
      'transform: translateX(-50%)',
      'z-index: 900',
      'padding: 6px 16px',
      'background: rgba(15, 23, 42, 0.70)',
      'backdrop-filter: blur(8px)',
      'border: 1px solid rgba(255, 255, 255, 0.12)',
      'border-radius: 20px',
      'color: rgba(148, 163, 184, 0.9)',
      'font-size: 11px',
      'letter-spacing: 0.5px',
      'pointer-events: none',
      'transition: opacity 0.5s ease',
    ].join(';');
    document.body.appendChild(el);
    this._hintEl = el;
  }

  _updateHint(label) {
    if (!this._hintEl) return;
    this._hintEl.textContent = `🌩  ${label}`;
  }

  _removeStatusHint() {
    if (this._hintEl?.parentNode) {
      this._hintEl.style.opacity = '0';
      setTimeout(() => {
        if (this._hintEl?.parentNode) this._hintEl.parentNode.removeChild(this._hintEl);
        this._hintEl = null;
      }, 500);
    }
  }
}
