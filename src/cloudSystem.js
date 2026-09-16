/**
 * cloudSystem.js — 3D Volumetric Cloud Layer for Opening Sequence
 * ===============================================================
 * Simulates flying through a real storm cloud layer during the cinematic
 * descent from space toward the Aji 4 Dam catchment.
 *
 * Technique:
 *   Three altitude-tiered CesiumJS ParticleSystem rings produce genuine 3D
 *   parallax as the camera descends through them.  A fullscreen CSS veil
 *   (div#cloudVeil) ramps in/out to give the convincing "immersed inside
 *   cloud" feeling and prevents seams between individual particles from
 *   being visible.
 *
 * Altitude-driven state machine (called every frame via scene.preRender):
 *   > cloudEntryAltitude  → clear sky, veil=0
 *   entering              → veil ramps up, fog increases, shake begins
 *   ~ cloudPeakAltitude   → maximum density / opacity / fog
 *   exiting               → veil ramps down, fog decreases, shake fades
 *   < cloudExitAltitude   → below cloud, veil=0, storm fog remains
 *
 * Lightning hook (for later integration):
 *   Call cloudSystem.onLightningFlash(intensity) from LightningSystem
 *   when camera is inside the cloud layer to produce a white-out flash
 *   effect from within the cloud.  This requires no changes to lightning.js.
 *
 * ── ALL TUNABLE PARAMETERS ARE IN CLOUD_CONFIG BELOW ────────────────────────
 */

import * as Cesium from 'cesium';

// =============================================================================
// CLOUD_CONFIG — edit these values to tune the cloud feel
// =============================================================================
export const CLOUD_CONFIG = {

  // ── Anchor: geographic centre of the cloud layer ──────────────────────────
  /** Longitude of the cloud layer centre (Aji 4 Dam catchment region). */
  anchorLongitude:      70.4846,
  /** Latitude of the cloud layer centre. */
  anchorLatitude:       22.7155,

  // ── Cloud layer altitude thresholds ──────────────────────────────────────
  /** Camera altitude (m) at which the cloud layer begins. */
  cloudEntryAltitude:   32_000,
  /** Camera altitude (m) at which cloud density is maximum. */
  cloudPeakAltitude:    14_000,
  /** Camera altitude (m) at which the cloud layer ends (ground visible). */
  cloudExitAltitude:    3_000,

  // ── Fullscreen veil overlay ───────────────────────────────────────────────
  /** Maximum CSS opacity of the cloud veil (0=none, 1=pure white). */
  maxVeilOpacity:       0.92,
  /** Base colour of the cloud veil — slightly grey-blue for storm realism. */
  veilColor:            'rgba(195, 207, 220, 1)',

  // ── Fog (Cesium scene.fog) ────────────────────────────────────────────────
  /** Cesium fog density when deep inside the cloud layer. */
  insideCloudFogDensity:  0.00090,
  /** Cesium fog density for clear conditions (outside cloud). */
  clearFogDensity:        0.00008,
  /** Storm fog density below the cloud layer (persistent atmospheric haze). */
  stormBelowFogDensity:   0.00035,

  // ── Camera shake inside cloud ─────────────────────────────────────────────
  /** Maximum heading/pitch perturbation (radians) at peak cloud density. */
  shakeIntensity:       0.00012,
  /** Shake oscillation frequency (Hz) — lower feels more organic. */
  shakeFrequency:       0.25,

  // ── Cloud particle layers ─────────────────────────────────────────────────
  /**
   * Each layer is a separate ParticleSystem ring at a specific altitude.
   * altitudeAboveTerrain: metres above ground level (approximate).
   * spreadRadius: horizontal spread of the ring in metres.
   * particleCount: max simultaneous particles in this ring.
   * particleScale: visual size of each cloud puff in metres.
   * driftSpeed: horizontal drift speed of the entire ring (m/s).
   * opacity: peak particle opacity (0–1).
   * lifetime: seconds each particle lives before respawning.
   */
  layers: [
    {
      label:                'upper',
      altitudeAboveTerrain: 26_000,
      spreadRadius:         22_000,
      particleCount:        70,
      particleScale:        180,      // screen pixels
      driftSpeed:           5.5,
      opacity:              0.50,
      lifetime:             38,
    },
    {
      label:                'mid',
      altitudeAboveTerrain: 17_000,
      spreadRadius:         18_000,
      particleCount:        120,
      particleScale:        160,      // screen pixels
      driftSpeed:           3.8,
      opacity:              0.68,
      lifetime:             32,
    },
    {
      label:                'lower',
      altitudeAboveTerrain: 9_500,
      spreadRadius:         14_000,
      particleCount:        90,
      particleScale:        130,      // screen pixels
      driftSpeed:           2.5,
      opacity:              0.58,
      lifetime:             25,
    },
  ],

  // ── Cloud puff appearance ─────────────────────────────────────────────────
  /** RGB tint for cloud particles (slightly warm-grey). */
  cloudColorR:          0.90,
  cloudColorG:          0.92,
  cloudColorB:          0.95,

  // ── Lightning flash from inside cloud ─────────────────────────────────────
  /**
   * Extra veil opacity added during a lightning flash (stacks on top of the
   * current altitude-based veil). Creates an inside-cloud white-flash.
   * Requires the lightning system to call cloudSystem.onLightningFlash().
   */
  lightningFlashBoost:  0.55,
  /** How quickly the lightning flash boost decays (ms). */
  lightningFlashDecayMs: 180,

  // ── Transition smoothing ──────────────────────────────────────────────────
  /**
   * How aggressively the veil tracks the target opacity.
   * Lower = smoother but laggy, higher = more responsive.
   * Range: 0.01 (very slow) – 0.15 (near-instant).
   */
  veilLerpSpeed:        0.12,

  /**
   * How aggressively fog density tracks the target.
   * Same scale as veilLerpSpeed.
   */
  fogLerpSpeed:         0.025,
};
// =============================================================================


// =============================================================================
// CloudSystem — public API
// =============================================================================
export class CloudSystem {
  /**
   * @param {Cesium.Viewer} viewer  CesiumJS viewer instance
   * @param {object}        config  Optional override of CLOUD_CONFIG fields
   */
  constructor(viewer, config = {}) {
    this._viewer = viewer;
    this._cfg    = { ...CLOUD_CONFIG, ...config };

    // Particle systems — one per layer
    this._particleSystems = [];
    this._cloudBillboards = null;

    // Photorealistic cloud-bank sprite with a feathered alpha edge. It is used
    // by real Cesium billboards/particles rather than as a flat screen image.
    this._cloudTexture = '/assets/storm-cloud-bank.png';

    // DOM veil overlay
    this._veil          = null;
    this._veilOpacity   = 0;      // current actual opacity (lerped)
    this._veilTarget    = 0;      // target opacity this frame
    this._flashBoost    = 0;      // extra opacity from lightning flash
    this._veilPuffs     = [];     // screen-space cloud banks for the fly-through

    // Fog state
    this._fogDensity    = this._cfg.clearFogDensity;
    this._fogTarget     = this._cfg.clearFogDensity;

    // Camera shake state
    this._shakePhase    = 0;      // time accumulator for noise
    this._shakeStrength = 0;      // current shake amplitude (lerped)

    // Phase tracking for hooks
    this._phase         = 'above'; // 'above' | 'entering' | 'inside' | 'exiting' | 'below'

    // Scene preRender listener reference (for cleanup)
    this._preRenderListener = null;
    this._running           = false;
    this._stormIntensity    = 1.0; // Dynamic storm intensity: 0 = clear/no clouds, 1 = full storm
  }

  // ── Public lifecycle ───────────────────────────────────────────────────────

  /**
   * Dynamically tunes cloud visibility, billboard opacity, particle emission,
   * and fog according to weather/rainfall intensity (0.0 to 1.0).
   * @param {number} intensity  0.0 (clear sky/dry day) – 1.0 (severe storm)
   */
  setStormIntensity(intensity) {
    this._stormIntensity = Math.max(0, Math.min(1, intensity));

    // 1. Distant Cloud Billboards (disappear completely on dry days / trace rain)
    if (this._cloudBillboards) {
      if (this._stormIntensity <= 0.08) {
        this._cloudBillboards.show = false;
      } else {
        this._cloudBillboards.show = true;
        const len = this._cloudBillboards.length;
        const alphaScale = Math.min(1.0, (this._stormIntensity - 0.08) / 0.92);
        for (let i = 0; i < len; i++) {
          const b = this._cloudBillboards.get(i);
          if (b) {
            b.color = new Cesium.Color(
              this._cfg.cloudColorR * 0.82,
              this._cfg.cloudColorG * 0.84,
              this._cfg.cloudColorB * 0.88,
              (0.08 + alphaScale * 0.42) * (0.8 + (i % 5) * 0.1)
            );
          }
        }
      }
    }

    // 2. Cloud particle systems
    this._particleSystems.forEach((ps, idx) => {
      if (!ps) return;
      if (this._stormIntensity <= 0.10) {
        ps.show = false;
        ps.emissionRate = 0;
      } else {
        ps.show = true;
        const layer = this._cfg.layers[idx];
        const alphaScale = (this._stormIntensity - 0.10) / 0.90;
        ps.emissionRate = layer ? layer.particleCount * 2 * alphaScale : 0;
      }
    });

    // 3. Screen veil
    if (this._stormIntensity <= 0.08 && this._veil) {
      this._veil.style.opacity = '0';
    }
  }

  /** Initialise particle systems and DOM overlay, then start the update loop. */
  start() {
    if (this._running) return;
    this._running = true;

    this._createVeil();
    this._createDistantCloudBanks();
    this._createParticleLayers();

    // Hook into CesiumJS render loop — fires once per rendered frame
    this._preRenderListener = this._viewer.scene.preRender.addEventListener(
      (scene, time) => this._onPreRender(scene, time)
    );

    console.log('[CloudSystem] Started — 3-layer cloud system active');
  }

  /** Remove all cloud particles and DOM elements. */
  destroy() {
    this._running = false;

    if (this._preRenderListener) {
      this._preRenderListener();        // Cesium event listeners return a removal fn
      this._preRenderListener = null;
    }

    // Remove particle systems from scene
    this._particleSystems.forEach(ps => {
      try {
        if (this._viewer?.scene?.primitives) {
          this._viewer.scene.primitives.remove(ps);
        }
      } catch (e) { /* ignore */ }
    });
    this._particleSystems = [];

    if (this._cloudBillboards) {
      try { this._viewer?.scene?.primitives?.remove(this._cloudBillboards); } catch (e) {}
      try { this._cloudBillboards.destroy(); } catch (e) {}
      this._cloudBillboards = null;
    }

    // Remove veil
    if (this._veil?.parentNode) {
      this._veil.parentNode.removeChild(this._veil);
      this._veil = null;
    }

    console.log('[CloudSystem] Destroyed');
  }

  /**
   * Called by LightningSystem (or anyone) when a lightning flash fires.
   * Produces a white-out brightening of the veil when camera is inside cloud.
   * Does nothing if camera is outside the cloud layer.
   *
   * @param {number} intensity  0–1 flash intensity
   */
  onLightningFlash(intensity = 1.0) {
    if (this._phase !== 'entering' && this._phase !== 'inside' && this._phase !== 'exiting') return;

    const boost = this._cfg.lightningFlashBoost * Math.max(0, Math.min(1, intensity));
    this._flashBoost = boost;

    // Decay the flash boost after lightningFlashDecayMs
    const decayMs = this._cfg.lightningFlashDecayMs;
    const startTime = performance.now();
    const startBoost = boost;

    const decay = (now) => {
      const elapsed = now - startTime;
      const t = Math.min(1.0, elapsed / decayMs);
      // Exponential decay tail
      this._flashBoost = startBoost * Math.exp(-t * 5.0);
      if (t < 1.0) {
        requestAnimationFrame(decay);
      } else {
        this._flashBoost = 0;
      }
    };
    requestAnimationFrame(decay);
  }

  // ── Internal ───────────────────────────────────────────────────────────────

  /**
   * Called every frame by scene.preRender.
   * Reads camera altitude and drives cloud state transitions.
   */
  _onPreRender(scene, time) {
    if (!this._viewer || !this._running) return;

    // ── Read camera altitude ──────────────────────────────────────────────
    const camPos = this._viewer.camera.positionCartographic;
    if (!camPos) return;
    const alt = camPos.height;   // metres above WGS84 ellipsoid ≈ above ground for these altitudes

    const cfg = this._cfg;

    // ── Compute cloud density factor (0 = no cloud, 1 = peak cloud) ──────
    let density = 0;
    if (alt > cfg.cloudEntryAltitude) {
      density = 0;
      this._phase = 'above';
    } else if (alt > cfg.cloudPeakAltitude) {
      // Entering: ramp 0→1 as altitude drops from entry to peak
      density = 1.0 - (alt - cfg.cloudPeakAltitude) / (cfg.cloudEntryAltitude - cfg.cloudPeakAltitude);
      this._phase = 'entering';
    } else if (alt > cfg.cloudExitAltitude) {
      // Inside: ramp 1→0 as altitude drops from peak to exit
      density = (alt - cfg.cloudExitAltitude) / (cfg.cloudPeakAltitude - cfg.cloudExitAltitude);
      density = Math.min(1.0, density * 1.15);  // slight overshoot so peak feels truly opaque
      this._phase = alt > (cfg.cloudPeakAltitude + cfg.cloudExitAltitude) * 0.5 ? 'inside' : 'exiting';
    } else {
      density = 0;
      this._phase = 'below';
    }

    // Scale density by storm intensity (clouds clear when dry or trace rain)
    const stormMult = (this._stormIntensity !== undefined) ? this._stormIntensity : 1.0;
    if (stormMult <= 0.08) {
      density = 0;
    } else {
      density = density * Math.min(1.0, (stormMult - 0.08) / 0.92);
    }
    density = Math.max(0, Math.min(1, density));

    // ── Veil opacity ──────────────────────────────────────────────────────
    this._veilTarget = density * cfg.maxVeilOpacity;
    this._veilOpacity = _lerp(this._veilOpacity, this._veilTarget, cfg.veilLerpSpeed);
    const finalVeilOpacity = Math.min(1.0, this._veilOpacity + this._flashBoost);
    if (this._veil) {
      this._veil.style.opacity = finalVeilOpacity.toFixed(4);
      this._drawVeil(density);
    }

    // ── Fog density ───────────────────────────────────────────────────────
    let targetFog;
    if (this._phase === 'above' || stormMult <= 0.08) {
      targetFog = cfg.clearFogDensity;
    } else if (this._phase === 'below') {
      targetFog = cfg.clearFogDensity + stormMult * (cfg.stormBelowFogDensity - cfg.clearFogDensity);
    } else {
      targetFog = cfg.clearFogDensity + density * (cfg.insideCloudFogDensity - cfg.clearFogDensity);
    }
    this._fogTarget = targetFog;
    this._fogDensity = _lerp(this._fogDensity, this._fogTarget, cfg.fogLerpSpeed);

    if (this._viewer.scene?.fog) {
      this._viewer.scene.fog.enabled = true;
      this._viewer.scene.fog.density = this._fogDensity;
    }

    // ── Camera shake (inside cloud only) ─────────────────────────────────
    const targetShake = density * cfg.shakeIntensity;
    this._shakeStrength = _lerp(this._shakeStrength, targetShake, 0.04);

    if (this._shakeStrength > 0.000005 && this._viewer.camera) {
      // Perlin-like shake via summed sinusoids at incommensurable frequencies
      const t = performance.now() * 0.001;
      const f = cfg.shakeFrequency;
      const headingNoise = (
        Math.sin(t * f * 2.1)  * 0.50 +
        Math.sin(t * f * 3.7)  * 0.30 +
        Math.sin(t * f * 0.91) * 0.20
      ) * this._shakeStrength;

      const pitchNoise = (
        Math.sin(t * f * 1.8)  * 0.50 +
        Math.sin(t * f * 4.3)  * 0.30 +
        Math.sin(t * f * 0.67) * 0.20
      ) * this._shakeStrength * 0.6;

      // Add to current heading/pitch (subtle, never disorienting)
      try {
        const cam = this._viewer.camera;
        cam.setView({
          orientation: {
            heading: cam.heading + headingNoise,
            pitch:   cam.pitch   + pitchNoise,
            roll:    cam.roll,
          },
        });
      } catch (e) { /* camera may be locked during flyTo — silently skip */ }
    }

    // ── Drive cloud particle layer visibility via emission rate ───────────
    this._updateLayerEmissionRates(density, alt);
  }

  /**
   * Clouds scale according to weather intensity — completely stop on dry days
   */
  _updateLayerEmissionRates(globalDensity, cameraAlt) {
    const cfg = this._cfg;
    const stormMult = (this._stormIntensity !== undefined) ? this._stormIntensity : 1.0;
    this._particleSystems.forEach((ps, idx) => {
      const layer = cfg.layers[idx];
      if (!ps || !layer) return;
      if (stormMult <= 0.10) {
        ps.show = false;
        ps.emissionRate = 0;
      } else {
        ps.show = true;
        const alphaScale = (stormMult - 0.10) / 0.90;
        ps.emissionRate = layer.particleCount * 2 * alphaScale;
      }
    });
  }

  // ── DOM: Screen-space cloud passage ───────────────────────────────────────

  _createVeil() {
    // Reuse if already present (e.g. hot-reload)
    let el = document.getElementById('cloudVeil');
    if (!el) {
      el = document.createElement('canvas');
      el.id = 'cloudVeil';
      el.style.cssText = [
        'position: fixed',
        'inset: 0',
        'pointer-events: none',
        'z-index: 400',         // above Cesium globe, below lightning overlay (z:450) and UI (z≥500)
        'opacity: 0',
        'will-change: opacity',
        'transition: none',     // driven manually via rAF for frame-accurate timing
      ].join('; ');
      document.body.appendChild(el);
    }
    this._veil = el;
    this._seedVeilPuffs();
  }

  _seedVeilPuffs() {
    // Each entry is a bank of overlapping puffs. Their different speeds create
    // parallax, which is what makes this feel like travelling through clouds.
    this._veilPuffs = Array.from({ length: 84 }, (_, index) => ({
      x: Math.random() * 1.3 - 0.15,
      y: Math.random() * 1.25 - 0.12,
      size: 0.13 + Math.random() * 0.24,
      speed: 0.00016 + Math.random() * 0.00038,
      drift: (Math.random() - 0.5) * 0.00022,
      alpha: 0.28 + Math.random() * 0.58,
      shade: index % 3,
    }));
  }

  _drawVeil(density) {
    const canvas = this._veil;
    const width = window.innerWidth;
    const height = window.innerHeight;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const pixelWidth = Math.round(width * dpr);
    const pixelHeight = Math.round(height * dpr);
    if (canvas.width !== pixelWidth || canvas.height !== pixelHeight) {
      canvas.width = pixelWidth;
      canvas.height = pixelHeight;
    }

    const ctx = canvas.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, width, height);
    if (density < 0.015) return;

    // Draw the distant, blue-grey banks first; near banks cross the frame more
    // quickly and grow as if the camera is passing through them.
    for (const puff of this._veilPuffs) {
      puff.y += puff.speed * (0.45 + density * 2.8);
      puff.x += puff.drift * (0.3 + density * 2.4);
      puff.size += puff.speed * density * 0.22;
      if (puff.y - puff.size > 1.2 || puff.size > 0.52) {
        puff.y = -puff.size * 1.35;
        // Keep the same bank and drift path when it wraps. This avoids the
        // noticeable random-image pop from giving it a new position each pass.
        puff.size = 0.13 + (puff.size % 0.18);
      }

      const x = puff.x * width;
      const y = puff.y * height;
      const radius = puff.size * Math.min(width, height);
      const colours = [
        ['208, 219, 230', '91, 110, 132'],
        ['185, 200, 215', '67, 86, 108'],
        ['228, 234, 240', '115, 132, 151'],
      ][puff.shade];
      // Banks fade in outside the viewport and fade out before wrapping, so
      // the field stays continuous rather than introducing visible new puffs.
      const edgeFade = Math.max(0, Math.min(
        1,
        (puff.y + puff.size) / (puff.size * 1.8),
        (1.16 - puff.y) / (puff.size * 1.8)
      ));
      const alpha = puff.alpha * (0.18 + density * 0.56) * edgeFade;
      const gradient = ctx.createRadialGradient(x, y, radius * 0.08, x, y, radius);
      gradient.addColorStop(0, `rgba(${colours[0]}, ${alpha})`);
      gradient.addColorStop(0.42, `rgba(${colours[0]}, ${alpha * 0.82})`);
      gradient.addColorStop(0.72, `rgba(${colours[1]}, ${alpha * 0.42})`);
      gradient.addColorStop(1, 'rgba(70, 88, 108, 0)');
      ctx.fillStyle = gradient;
      ctx.beginPath();
      ctx.ellipse(x, y, radius * 1.7, radius, 0, 0, Math.PI * 2);
      ctx.fill();

      // Offset lobes break up the circular gradient into a recognisable cloud.
      ctx.globalAlpha = 0.55;
      ctx.beginPath();
      ctx.ellipse(x - radius * 0.7, y + radius * 0.12, radius, radius * 0.72, 0, 0, Math.PI * 2);
      ctx.ellipse(x + radius * 0.62, y - radius * 0.18, radius * 0.88, radius * 0.64, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.globalAlpha = 1;
    }
  }

  // ── Texture: soft Gaussian cloud blob ─────────────────────────────────────

  /**
   * Generates a soft circular blob texture on an offscreen canvas.
   * Gaussian falloff from centre → edge gives a natural cloud puff look.
   * Returns a data URL used as the particle image.
   */
  _generateCloudTexture() {
    const size = 256;
    const canvas = document.createElement('canvas');
    canvas.width  = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d');
    const cx = size / 2;
    const cy = size / 2;
    const r  = size / 2;

    // Multiple overlapping radial gradients = more natural cloud puff
    const drawBlob = (x, y, radius, alpha) => {
      const grad = ctx.createRadialGradient(x, y, 0, x, y, radius);
      const cr = Math.round(this._cfg.cloudColorR * 255);
      const cg = Math.round(this._cfg.cloudColorG * 255);
      const cb = Math.round(this._cfg.cloudColorB * 255);
      grad.addColorStop(0.00, `rgba(${cr}, ${cg}, ${cb}, ${alpha})`);
      grad.addColorStop(0.40, `rgba(${cr}, ${cg}, ${cb}, ${alpha * 0.85})`);
      grad.addColorStop(0.70, `rgba(${cr}, ${cg}, ${cb}, ${alpha * 0.45})`);
      grad.addColorStop(0.88, `rgba(${cr}, ${cg}, ${cb}, ${alpha * 0.15})`);
      grad.addColorStop(1.00, `rgba(${cr}, ${cg}, ${cb}, 0)`);
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, size, size);
    };

    // Main central blob
    drawBlob(cx, cy, r, 0.95);

    // Sub-blobs for a lumpy, natural cloud shape
    drawBlob(cx - r * 0.28, cy - r * 0.18, r * 0.72, 0.70);
    drawBlob(cx + r * 0.30, cy - r * 0.12, r * 0.65, 0.65);
    drawBlob(cx - r * 0.10, cy + r * 0.25, r * 0.60, 0.55);
    drawBlob(cx + r * 0.15, cy + r * 0.20, r * 0.55, 0.50);
    drawBlob(cx - r * 0.42, cy + r * 0.10, r * 0.45, 0.40);

    return canvas.toDataURL();
  }

  /**
   * Persistent, metre-sized cloud banks. These are visible from the regional
   * view and get naturally larger through perspective as the camera descends.
   * Unlike the veil, they are real objects positioned over the dam terrain.
   */
  _createDistantCloudBanks() {
    if (!this._viewer?.scene || this._cloudBillboards) return;

    const banks = new Cesium.BillboardCollection();
    const cfg = this._cfg;
    const latitudeRadians = Cesium.Math.toRadians(cfg.anchorLatitude);

    for (let index = 0; index < 120; index++) {
      const layer = cfg.layers[index % cfg.layers.length];
      const angle = Math.random() * Math.PI * 2;
      const radius = 3_000 + Math.sqrt(Math.random()) * 65_000;
      const latitude = cfg.anchorLatitude + (Math.sin(angle) * radius) / 111_000;
      const longitude = cfg.anchorLongitude +
        (Math.cos(angle) * radius) / (111_000 * Math.cos(latitudeRadians));
      const size = 11_000 + Math.random() * 12_000;

      banks.add({
        image: this._cloudTexture,
        position: Cesium.Cartesian3.fromDegrees(longitude, latitude, layer.altitudeAboveTerrain),
        width: size,
        height: size * (0.48 + Math.random() * 0.18),
        sizeInMeters: true,
        rotation: (Math.random() - 0.5) * 0.32,
        color: new Cesium.Color(
          cfg.cloudColorR * 0.78,
          cfg.cloudColorG * 0.80,
          cfg.cloudColorB * 0.84,
          0.38 + Math.random() * 0.20
        ),
        // Starts as a faint weather mass from a high-altitude/plane-like view,
        // then gains definition naturally as the camera closes in.
        translucencyByDistance: new Cesium.NearFarScalar(40_000, 1.0, 4_800_000, 0.28),
        distanceDisplayCondition: new Cesium.DistanceDisplayCondition(0, 4_800_000),
      });
    }

    this._viewer.scene.primitives.add(banks);
    this._cloudBillboards = banks;
  }

  // ── Particle systems: one per altitude layer ───────────────────────────────

  _createParticleLayers() {
    const cfg = this._cfg;

    cfg.layers.forEach((layer, idx) => {
      const ps = this._createOneLayer(layer);
      if (ps) {
        this._particleSystems.push(ps);
        console.log(`[CloudSystem] Layer ${idx} (${layer.label}) at ~${layer.altitudeAboveTerrain / 1000}km initialised`);
      }
    });
  }

  _createOneLayer(layer) {
    if (!this._viewer?.scene) return null;

    // Position the emitter above the catchment centre at the layer's altitude
    const originCart = Cesium.Cartesian3.fromDegrees(
      this._cfg.anchorLongitude,
      this._cfg.anchorLatitude,
      layer.altitudeAboveTerrain
    );
    const modelMatrix = Cesium.Transforms.eastNorthUpToFixedFrame(originCart);

    const cr = this._cfg.cloudColorR;
    const cg = this._cfg.cloudColorG;
    const cb = this._cfg.cloudColorB;

    // Drift: slow horizontal movement to simulate wind
    const driftSpeed = layer.driftSpeed;
    const spreadHalf = layer.spreadRadius;

    const gravityScratch = new Cesium.Cartesian3();
    const updateCallback = (particle, dt) => {
      // Gentle horizontal drift (east + slight north component)
      gravityScratch.x =  driftSpeed * dt * 0.4;
      gravityScratch.y = -driftSpeed * dt * 0.12;
      gravityScratch.z =  0;    // clouds don't fall
      particle.velocity = Cesium.Cartesian3.add(
        particle.velocity,
        gravityScratch,
        particle.velocity
      );
      // Dampen to prevent run-away velocity
      const speed = Cesium.Cartesian3.magnitude(particle.velocity);
      if (speed > driftSpeed * 1.8) {
        Cesium.Cartesian3.multiplyByScalar(
          particle.velocity,
          (driftSpeed * 1.8) / speed,
          particle.velocity
        );
      }
    };

    // Pixel size — large enough to be visible from below the cloud layer.
    // These are in screen pixels; at typical zoom levels toward the dam a
    // value of ~150–250 px makes each cloud puff fill a meaningful portion
    // of the sky when looked up at.
    const pixelSize = layer.particleScale;

    // Box emitter spread horizontally across the cloud layer
    const boxDims = new Cesium.Cartesian3(spreadHalf * 2, spreadHalf * 2, 500);

    try {
      const ps = new Cesium.ParticleSystem({
        image:               this._cloudTexture,
        startColor:          new Cesium.Color(cr, cg, cb, layer.opacity),
        endColor:            new Cesium.Color(cr, cg, cb, layer.opacity * 0.55),
        startScale:          1.0,
        endScale:            1.3,
        minimumParticleLife: layer.lifetime * 0.7,
        maximumParticleLife: layer.lifetime * 1.3,
        minimumSpeed:        driftSpeed * 0.4,
        maximumSpeed:        driftSpeed * 1.6,
        imageSize:           new Cesium.Cartesian2(pixelSize, pixelSize),
        emissionRate:        layer.particleCount * 2,   // full rate from the start
        emitter:             new Cesium.BoxEmitter(boxDims),
        modelMatrix:         modelMatrix,
        lifetime:            16.0,
        loop:                true,
        updateCallback:      updateCallback,
        sizeInMeters:        false,   // pixel-space — more reliable across Cesium versions
      });

      this._viewer.scene.primitives.add(ps);
      return ps;
    } catch (e) {
      console.warn(`[CloudSystem] Could not create layer "${layer.label}":`, e);
      return null;
    }
  }
}

// =============================================================================
// Utility
// =============================================================================

/** Linear interpolation — smooth step between current and target values. */
function _lerp(current, target, speed) {
  return current + (target - current) * speed;
}
