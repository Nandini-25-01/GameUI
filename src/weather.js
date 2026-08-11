import * as Cesium from 'cesium';

/**
 * Volumetric 3D Rainfall Particle System in CesiumJS (Cesium.ParticleSystem)
 * Creates a volumetric envelope of 3D raindrops falling through world space
 * around the camera and dam without any polylines or 2D screen geometry.
 */
export class VolumetricRainSystem {
  constructor(viewer, anchorLocation) {
    this.viewer = viewer;
    this.anchor = anchorLocation || {
      longitude: 75.7295,
      latitude: 32.4432,
      elevation: 550.0
    };

    this.particleSystem = null;
    this.rainDropTexture = this.generateDropletTexture();
    this.boxDimensions = new Cesium.Cartesian3(1400.0, 1400.0, 450.0);
    this.currentEmissionRate = 700.0;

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
        imageSize: new Cesium.Cartesian2(4.0, 22.0),
        emissionRate: this.currentEmissionRate,
        emitter: new Cesium.BoxEmitter(this.boxDimensions),
        modelMatrix: modelMatrix,
        lifetime: 16.0,
        loop: true,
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
  updateAnchor(longitude, latitude, elevation = 550.0) {
    if (!this.particleSystem) return;
    const originCartesian = Cesium.Cartesian3.fromDegrees(longitude, latitude, elevation + 200.0);
    this.particleSystem.modelMatrix = Cesium.Transforms.eastNorthUpToFixedFrame(originCartesian);
  }

  setIntensity(mmHr) {
    if (!this.particleSystem) return;
    const normalized = Math.max(0.1, Math.min(1.0, mmHr / 120.0));
    this.currentEmissionRate = normalized * 850.0;
    this.particleSystem.emissionRate = this.currentEmissionRate;
  }

  destroy() {
    if (this.particleSystem && this.viewer && this.viewer.scene) {
      this.viewer.scene.primitives.remove(this.particleSystem);
      this.particleSystem = null;
    }
  }
}
