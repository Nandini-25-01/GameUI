import * as Cesium from 'cesium';
import { isPointInCatchment } from './catchmentGeometry.js';

class CatchmentEmitter {
  constructor(viewer, catchmentGeometry, anchorLocation, initialModelMatrix) {
    this.viewer = viewer;
    this.catchmentGeometry = catchmentGeometry;
    this.anchor = anchorLocation;
    this.visiblePoints = [];
    this.stormCenters = [];
    this.inverseModelMatrix = new Cesium.Matrix4();
    if (initialModelMatrix) {
      Cesium.Matrix4.inverse(initialModelMatrix, this.inverseModelMatrix);
    }
    this.initStormCells();
  }

  initStormCells() {
    this.stormCenters = [];
    this.visiblePoints = [];
    if (!this.catchmentGeometry || !this.catchmentGeometry.validSpawnPoints || this.catchmentGeometry.validSpawnPoints.length === 0) return;
    
    // Pick 2-3 random points inside the catchment to act as localized "Storm Centers"
    const numCells = 2 + Math.floor(Math.random() * 2);
    for (let i = 0; i < numCells; i++) {
       const pt = this.catchmentGeometry.validSpawnPoints[Math.floor(Math.random() * this.catchmentGeometry.validSpawnPoints.length)];
       this.stormCenters.push(pt);
    }
    
    // Only allow rain to spawn within ~10km (0.008 squared degrees) of these specific storm cells
    this.visiblePoints = this.catchmentGeometry.validSpawnPoints.filter(p => {
       for (const center of this.stormCenters) {
          const dLon = p.longitude - center.longitude;
          const dLat = p.latitude - center.latitude;
          if ((dLon * dLon + dLat * dLat) < 0.008) return true;
       }
       return false;
    });
  }

  setStormCenter(longitude, latitude, radiusKm = 18) {
    const points = this.catchmentGeometry?.validSpawnPoints || [];
    if (!points.length) return false;

    this.stormCenters = [{ longitude, latitude }];
    const latScale = 111.32;
    const lonScale = Math.max(1, latScale * Math.cos(latitude * Math.PI / 180));
    const radiusSquared = radiusKm * radiusKm;

    this.visiblePoints = points.filter((point) => {
      const eastKm = (point.longitude - longitude) * lonScale;
      const northKm = (point.latitude - latitude) * latScale;
      return eastKm * eastKm + northKm * northKm <= radiusSquared;
    });

    // Fill sparse sampled basins with extra points inside the chosen circle.
    // Every generated point is checked against the real catchment polygon, so
    // preview rain never spreads to the rest of the basin as a fallback.
    let attempts = 0;
    while (this.visiblePoints.length < 120 && attempts < 1400) {
      const angle = Math.random() * Math.PI * 2;
      const distanceKm = Math.sqrt(Math.random()) * radiusKm;
      const candidate = {
        longitude: longitude + Math.cos(angle) * distanceKm / lonScale,
        latitude: latitude + Math.sin(angle) * distanceKm / latScale
      };
      if (isPointInCatchment(this.catchmentGeometry, candidate.longitude, candidate.latitude)) {
        this.visiblePoints.push(candidate);
      }
      attempts++;
    }

    if (this.visiblePoints.length === 0 && isPointInCatchment(this.catchmentGeometry, longitude, latitude)) {
      this.visiblePoints.push({ longitude, latitude });
    }

    return this.visiblePoints.length > 0;
  }
  
  updateAnchor(anchorLocation, modelMatrix) {
    this.anchor = anchorLocation;
    Cesium.Matrix4.inverse(modelMatrix, this.inverseModelMatrix);
  }
  
  emit(particle, dt) {
    if (!this.visiblePoints || this.visiblePoints.length === 0) {
      particle.position = Cesium.Cartesian3.clone(Cesium.Cartesian3.ZERO);
      particle.velocity = Cesium.Cartesian3.clone(Cesium.Cartesian3.ZERO);
      particle.life = 0.0;
      return;
    }
    
    // Pick random valid point
    const pt = this.visiblePoints[Math.floor(Math.random() * this.visiblePoints.length)];
    
    // Convert to absolute Cartesian3 (random height 400 - 850m above MSL)
    const height = 400.0 + Math.random() * 450.0;
    const absPos = Cesium.Cartesian3.fromDegrees(pt.longitude, pt.latitude, height);
    
    // Convert to local ENU (relative to particle system modelMatrix)
    Cesium.Matrix4.multiplyByPoint(this.inverseModelMatrix, absPos, particle.position);
    
    // Initial velocity
    particle.velocity = new Cesium.Cartesian3(
      (Math.random() - 0.5) * 2.0,
      (Math.random() - 0.5) * 2.0,
      -10.0 - Math.random() * 15.0
    );
  }
}

/**
 * Volumetric 3D Rainfall Particle System in CesiumJS (Cesium.ParticleSystem)
 * Creates a volumetric envelope of 3D raindrops falling through world space
 * around the camera and dam without any polylines or 2D screen geometry.
 */
export class VolumetricRainSystem {
  constructor(viewer, anchorLocation, catchmentGeometry = null) {
    this.viewer = viewer;
    this.anchor = anchorLocation || {
      longitude: 70.4846,
      latitude: 22.7155,
      elevation: 200.0
    };
    this.defaultAnchor = { ...this.anchor };
    this.catchmentGeometry = catchmentGeometry;

    this.particleSystem = null;
    this.rainDropTexture = this.generateDropletTexture();
    this.boxDimensions = new Cesium.Cartesian3(1800.0, 1800.0, 650.0);
    // Rain particles are prepared up front, but remain off during the descent.
    // They are ramped in only once the camera arrives at the dam.
    this.currentEmissionRate = 0.0;
    this._isRaining = false;
    this._requestedIntensity = 0;
    this._rainOverlay = null;
    this._rainDrops = [];
    this._rainOverlayFrame = null;
    this._screenRainIntensity = 0;
    this._localizedStorm = null;
    this._gustEndsAt = 0;
    this._nextGustAt = 0;
    this._gustStrength = 0;

    this.initParticleSystem();
    this.initAtmosphericFog();
  }

  generateDropletTexture() {
    const canvas = document.createElement('canvas');
    canvas.width = 8;
    canvas.height = 32;
    const ctx = canvas.getContext('2d');

    const grad = ctx.createLinearGradient(4, 0, 4, 32);
    grad.addColorStop(0.0, 'rgba(255, 255, 255, 0.0)');
    grad.addColorStop(0.2, 'rgba(215, 235, 255, 0.55)');
    grad.addColorStop(0.85, 'rgba(255, 255, 255, 0.95)');
    grad.addColorStop(1.0, 'rgba(255, 255, 255, 0.0)');

    ctx.fillStyle = grad;
    ctx.fillRect(2, 0, 4, 32);
    return canvas.toDataURL();
  }

  initAtmosphericFog() {
    if (!this.viewer || !this.viewer.scene) return;

    if (this.viewer.scene.fog) {
      this.viewer.scene.fog.enabled = true;
      this.viewer.scene.fog.density = 0.00015;
      this.viewer.scene.fog.screenSpaceErrorFactor = 2.0;
    }
  }

  initParticleSystem() {
    if (!this.viewer || !this.viewer.scene) return;

    const { longitude, latitude, elevation } = this.anchor;
    const originCartesian = Cesium.Cartesian3.fromDegrees(longitude, latitude, elevation + 200.0);

    const modelMatrix = Cesium.Transforms.eastNorthUpToFixedFrame(originCartesian);
    
    // Use custom CatchmentEmitter if geometry is provided, otherwise fallback to BoxEmitter
    if (this.catchmentGeometry) {
      this.emitter = new CatchmentEmitter(this.viewer, this.catchmentGeometry, this.anchor, modelMatrix);
    } else {
      this.emitter = new Cesium.BoxEmitter(this.boxDimensions);
    }

    const gravityScratch = new Cesium.Cartesian3();
    const updateParticle = (particle, dt) => {
      // Natural downward precipitation gravity + slight wind drift
      gravityScratch.x = -1.5 * dt;
      gravityScratch.y = -0.8 * dt;
      gravityScratch.z = -9.8 * dt * 4.0;
      particle.velocity = Cesium.Cartesian3.add(particle.velocity, gravityScratch, particle.velocity);
    };

    try {
      this.particleSystem = new Cesium.ParticleSystem({
        image: this.rainDropTexture,
        startColor: new Cesium.Color(0.85, 0.92, 1.0, 0.75),
        endColor: new Cesium.Color(0.85, 0.92, 1.0, 0.05),
        startScale: 1.0,
        endScale: 1.0,
        minimumParticleLife: 0.6,
        maximumParticleLife: 1.2,
        minimumSpeed: 20.0,
        maximumSpeed: 35.0,
        imageSize: new Cesium.Cartesian2(6.0, 32.0),
        emissionRate: this.currentEmissionRate,
        emitter: this.emitter,
        modelMatrix: modelMatrix,
        // Do not give the system a short lifetime: it is created before the
        // cinematic flight and must still be ready when the dam is reached.
        loop: true,
        show: false,
        updateCallback: updateParticle
      });

      this.viewer.scene.primitives.add(this.particleSystem);
      console.log("Volumetric Cesium.ParticleSystem rain initialized around dam");
    } catch (e) {
      console.error("Error creating volumetric rain particle system:", e);
    }
  }

  /**
   * Centers the volumetric rain volume dynamically around the active view/dam
   */
  updateAnchor(longitude, latitude, elevation = 200.0) {
    if (!this.particleSystem) return;
    const originCartesian = Cesium.Cartesian3.fromDegrees(longitude, latitude, elevation + 200.0);
    const modelMatrix = Cesium.Transforms.eastNorthUpToFixedFrame(originCartesian);
    this.particleSystem.modelMatrix = modelMatrix;
    
    if (this.emitter instanceof CatchmentEmitter) {
      this.emitter.updateAnchor({longitude, latitude, elevation}, modelMatrix);
    }
  }

  /**
   * Move the rain emitter to a user-selected catchment area.
   */
  setStormLocation(longitude, latitude, radiusKm = 18) {
    if (!this.particleSystem) return false;
    this.updateAnchor(longitude, latitude, this.defaultAnchor.elevation);
    if (this.emitter instanceof CatchmentEmitter) {
      const placed = this.emitter.setStormCenter(longitude, latitude, radiusKm);
      this._localizedStorm = placed ? { longitude, latitude, radiusKm } : null;
      return placed;
    }
    this._localizedStorm = { longitude, latitude, radiusKm };
    return true;
  }

  /** Restore the normal simulation emitter after an interactive preview. */
  resetStormLocation() {
    this._localizedStorm = null;
    const { longitude, latitude, elevation } = this.defaultAnchor;
    this.updateAnchor(longitude, latitude, elevation);
    if (this.emitter instanceof CatchmentEmitter) {
      this.emitter.initStormCells();
    }
  }

  /**
   * Instantly sets rain emission rate from a mm/hr value.
   * Accurately supports 0 mm/hr (clear dry weather) up to 120+ mm/hr (extreme downpour).
   * @param {number} mmHr  0 – 120+ mm/hr
   */
  setIntensity(mmHr) {
    this._requestedIntensity = mmHr;
    if (mmHr <= 0) {
      this._isRaining = false;
      this._screenRainIntensity = 0;
      this.currentEmissionRate = 0;
      if (this.particleSystem) {
        this.particleSystem.show = false;
        this.particleSystem.emissionRate = 0;
      }
      return;
    }

    this._isRaining = true;
    if (!this._rainOverlayFrame) {
      this._startScreenRain();
    }
    if (this.particleSystem) {
      this.particleSystem.show = this._isCameraNearDam();
    }
    const normalized = Math.max(0, Math.min(1.0, mmHr / 120.0));
    this._screenRainIntensity = normalized;
    this._apply3DRainAppearance(normalized);
  }

  /**
   * Smoothly ramps rain from current emission rate to a target mm/hr value
   * over the given duration.  Used by the opening sequence to avoid a
   * sudden particle system jump that breaks immersion.
   *
   * @param {number} targetMmHr  Target intensity in mm/hr
   * @param {number} durationMs  Ramp duration in milliseconds
   */
  startRainGradually(targetMmHr, durationMs) {
    if (!this.particleSystem) return;

    this._isRaining = true;
    this._requestedIntensity = targetMmHr;
    this.particleSystem.show = true;
    this._startScreenRain();

    // Cancel any in-progress ramp
    if (this._rampRafId) cancelAnimationFrame(this._rampRafId);

    const startRate = this.currentEmissionRate;
    const targetNorm = Math.max(0.0, Math.min(1.0, targetMmHr / 120.0));
    const targetRate = targetNorm * 1200.0;
    const startTime = performance.now();

    const ramp = (now) => {
      const elapsed = now - startTime;
      const t = Math.min(1.0, elapsed / durationMs);

      // Ease-in-out cubic for a natural feel
      const easedT = t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;

      this.currentEmissionRate = startRate + (targetRate - startRate) * easedT;
      this._screenRainIntensity = targetNorm * easedT;
      if (this.particleSystem) {
        this._apply3DRainAppearance(targetNorm * easedT);
      }

      if (t < 1.0) {
        this._rampRafId = requestAnimationFrame(ramp);
      } else {
        this._rampRafId = null;
      }
    };

    this._rampRafId = requestAnimationFrame(ramp);
  }

  // Camera-facing streaks guarantee that rain remains readable at the dam,
  // even when terrain depth or particle culling hides the 3D volume.
  _startScreenRain() {
    if (this._rainOverlayFrame) return;

    const canvas = document.createElement('canvas');
    canvas.id = 'rainOverlay';
    canvas.style.cssText = [
      'position: fixed', 'inset: 0', 'pointer-events: none',
      'z-index: 425', 'mix-blend-mode: screen',
    ].join('; ');
    document.body.appendChild(canvas);
    this._rainOverlay = canvas;
    this._rainDrops = Array.from({ length: 360 }, () => this._newScreenDrop(true));

    const draw = () => {
      if (!this._rainOverlay) return;
      const width = window.innerWidth;
      const height = window.innerHeight;
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      if (canvas.width !== Math.round(width * dpr) || canvas.height !== Math.round(height * dpr)) {
        canvas.width = Math.round(width * dpr);
        canvas.height = Math.round(height * dpr);
      }
      const ctx = canvas.getContext('2d');
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, width, height);

      // Rain is a local dam effect, not a globe/space effect. Hide both the
      // visual overlay and the Cesium particles when the camera pulls back.
      const isNearDam = this._isCameraNearDam();
      if (this.particleSystem) this.particleSystem.show = this._isRaining && isNearDam;
      const now = performance.now();
      const dynamicRain = this._getDynamicRainIntensity(now);
      // Treat 40 mm/hr as a gentle shower and 120 mm/hr as a true downpour.
      const rainFactor = Math.max(0, Math.min(1, (dynamicRain * 120 - 40) / 80));
      const visibleCount = (isNearDam && this._isRaining && this._screenRainIntensity > 0)
        ? Math.round(12 + (this._rainDrops.length - 12) * rainFactor)
        : 0;
      for (let i = 0; i < visibleCount; i++) {
        const drop = this._rainDrops[i];
        const windMultiplier = 0.72 + 0.32 * Math.sin(now * 0.0007) + this._gustStrength * 0.22;
        const speedMultiplier = 0.62 + rainFactor * 0.90 + this._gustStrength * 0.12;
        const lengthMultiplier = 0.58 + rainFactor * 0.88;
        drop.y += drop.speed * speedMultiplier;
        drop.x -= drop.wind * speedMultiplier * windMultiplier;
        if (drop.y > height + drop.length || drop.x < -20) {
          Object.assign(drop, this._newScreenDrop(false));
        }
        const length = drop.length * lengthMultiplier;
        const gradient = ctx.createLinearGradient(drop.x, drop.y, drop.x - drop.wind * windMultiplier, drop.y + length);
        gradient.addColorStop(0, 'rgba(180, 220, 255, 0)');
        gradient.addColorStop(0.45, `rgba(205, 232, 255, ${Math.min(0.95, drop.alpha * (0.38 + rainFactor * 1.15))})`);
        gradient.addColorStop(1, 'rgba(220, 240, 255, 0)');
        ctx.strokeStyle = gradient;
        ctx.lineWidth = drop.width * (0.55 + rainFactor * 0.95);
        ctx.beginPath();
        ctx.moveTo(drop.x, drop.y);
        ctx.lineTo(drop.x - drop.wind * speedMultiplier * windMultiplier, drop.y + length);
        ctx.stroke();
      }
      if (this.particleSystem) {
        this.particleSystem.emissionRate = Math.max(0, this.currentEmissionRate * (0.82 + this._gustStrength * 0.35));
      }
      this._rainOverlayFrame = requestAnimationFrame(draw);
    };
    this._rainOverlayFrame = requestAnimationFrame(draw);
  }

  _isCameraNearDam() {
    const cameraPosition = this.viewer?.camera?.positionCartographic;
    const altitude = cameraPosition?.height;
    // At 9 km the weather should be out of view; dam and valley views remain rainy.
    if (!Number.isFinite(altitude) || altitude >= 9_000) return false;

    if (this._localizedStorm && cameraPosition) {
      const cameraLongitude = Cesium.Math.toDegrees(cameraPosition.longitude);
      const cameraLatitude = Cesium.Math.toDegrees(cameraPosition.latitude);
      const latitudeKm = (cameraLatitude - this._localizedStorm.latitude) * 111.32;
      const longitudeKm = (cameraLongitude - this._localizedStorm.longitude)
        * 111.32
        * Math.cos(this._localizedStorm.latitude * Math.PI / 180);
      const distanceKm = Math.hypot(longitudeKm, latitudeKm);
      return distanceKm <= this._localizedStorm.radiusKm * 1.35;
    }

    return true;
  }

  _getDynamicRainIntensity(now) {
    if (now >= this._nextGustAt) {
      this._gustStrength = 0;
      this._nextGustAt = now + 1_800 + Math.random() * 4_000;
      if (Math.random() < 0.58) {
        this._gustStrength = 0.35 + Math.random() * 0.65;
        this._gustEndsAt = now + 500 + Math.random() * 1_400;
      }
    }

    let gust = 0;
    if (now < this._gustEndsAt) {
      // Smooth burst envelope: rain rises, sheets across the scene, then eases.
      const progress = 1 - (this._gustEndsAt - now) / 1_900;
      gust = this._gustStrength * Math.sin(Math.max(0, Math.min(1, progress)) * Math.PI);
    } else {
      this._gustStrength *= 0.94;
    }

    const naturalLull = 0.84 + 0.10 * Math.sin(now * 0.0013) + 0.06 * Math.sin(now * 0.0037);
    return Math.max(0, Math.min(1, this._screenRainIntensity * (naturalLull + gust)));
  }

  _apply3DRainAppearance(normalized) {
    if (!this.particleSystem) return;
    this.currentEmissionRate = Math.max(0, normalized * 1200.0);
    this.particleSystem.emissionRate = this.currentEmissionRate;
    this.particleSystem.imageSize = new Cesium.Cartesian2(
      2.5 + normalized * 5.5,
      14 + normalized * 34
    );
    this.particleSystem.startColor = new Cesium.Color(0.85, 0.92, 1.0, 0.18 + normalized * 0.68);
  }

  _newScreenDrop(randomY) {
    return {
      x: Math.random() * window.innerWidth,
      y: randomY ? Math.random() * window.innerHeight : -30,
      length: 14 + Math.random() * 22,
      speed: 13 + Math.random() * 16,
      wind: 1.5 + Math.random() * 3.5,
      width: 0.7 + Math.random() * 0.8,
      alpha: 0.30 + Math.random() * 0.35,
    };
  }

  destroy() {
    if (this._rainOverlayFrame) cancelAnimationFrame(this._rainOverlayFrame);
    if (this._rainOverlay?.parentNode) this._rainOverlay.parentNode.removeChild(this._rainOverlay);
    this._rainOverlay = null;
    this._rainOverlayFrame = null;
    if (this.particleSystem && this.viewer && this.viewer.scene) {
      this.viewer.scene.primitives.remove(this.particleSystem);
      this.particleSystem = null;
    }
  }
}
