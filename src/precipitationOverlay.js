import * as Cesium from 'cesium';

/**
 * Animated Doppler Precipitation Radar Heatmap Overlay
 * Visualizes live storm precipitation accumulation and cloudburst intensity
 * across any dam's catchment basin and river valley.
 */
export class PrecipitationRadarOverlay {
  constructor(viewer, options = {}) {
    this.viewer = viewer;
    this.center = options.center || { longitude: 70.4846, latitude: 22.7155 };
    this.semiMajorAxis = options.semiMajorAxis || 18000.0; // 18 km radius
    this.semiMinorAxis = options.semiMinorAxis || 18000.0;
    
    this.canvas = null;
    this.ctx = null;
    this.radarEntity = null;
    this.animationFrame = null;
    this.angle = 0;
    this.intensity = 65; // mm/h
    this.visible = false; // default off until toggled or requested

    this.initCanvas();
    this.initEntity();
    this.startAnimation();
  }

  initCanvas() {
    this.canvas = document.createElement('canvas');
    this.canvas.width = 512;
    this.canvas.height = 512;
    this.ctx = this.canvas.getContext('2d');
  }

  initEntity() {
    if (!this.viewer) return;

    this.radarEntity = this.viewer.entities.add({
      name: "Catchment Precipitation Radar",
      show: this.visible,
      position: Cesium.Cartesian3.fromDegrees(this.center.longitude, this.center.latitude, 260),
      ellipse: {
        semiMajorAxis: this.semiMajorAxis,
        semiMinorAxis: this.semiMinorAxis,
        material: new Cesium.ImageMaterialProperty({
          image: new Cesium.CallbackProperty(() => this.canvas, false),
          transparent: true
        }),
        height: 220,
        outline: true,
        outlineColor: Cesium.Color.fromCssColorString('#38bdf8').withAlpha(0.25),
        outlineWidth: 1.5
      }
    });
  }

  setCenter(longitude, latitude, height = 260, radiusMeters = 18000.0) {
    this.center = { longitude, latitude };
    this.semiMajorAxis = radiusMeters;
    this.semiMinorAxis = radiusMeters;
    if (this.radarEntity) {
      this.radarEntity.position = Cesium.Cartesian3.fromDegrees(longitude, latitude, height);
      this.radarEntity.ellipse.semiMajorAxis = radiusMeters;
      this.radarEntity.ellipse.semiMinorAxis = radiusMeters;
    }
  }

  setIntensity(mmHr) {
    this.intensity = Math.max(0, mmHr);
  }

  toggleVisibility(show) {
    this.visible = show !== undefined ? show : !this.visible;
    if (this.radarEntity) {
      this.radarEntity.show = this.visible;
    }
    return this.visible;
  }

  startAnimation() {
    const draw = () => {
      if (!this.ctx || !this.visible) {
        this.animationFrame = requestAnimationFrame(draw);
        return;
      }

      this.angle = (this.angle + 0.028) % (Math.PI * 2);
      const w = this.canvas.width;
      const h = this.canvas.height;
      const cx = w / 2;
      const cy = h / 2;

      this.ctx.clearRect(0, 0, w, h);

      // 1. Base precipitation cloud mass gradient
      const normRain = Math.min(1.0, this.intensity / 120.0);

      if (normRain > 0.02) {
        const radGrad = this.ctx.createRadialGradient(cx, cy, 10, cx, cy, w * 0.46);
        
        // Radar Doppler Colors based on rain intensity:
        // Green (light) -> Yellow (moderate) -> Orange (heavy) -> Red/Crimson (cloudburst)
        if (normRain > 0.70) {
          radGrad.addColorStop(0.0, 'rgba(239, 68, 68, 0.52)');   // Crimson core
          radGrad.addColorStop(0.35, 'rgba(249, 115, 22, 0.42)'); // Orange
          radGrad.addColorStop(0.65, 'rgba(234, 179, 8, 0.32)');  // Yellow
          radGrad.addColorStop(0.88, 'rgba(34, 197, 94, 0.18)');  // Green
          radGrad.addColorStop(1.0, 'rgba(56, 189, 248, 0.0)');
        } else if (normRain > 0.40) {
          radGrad.addColorStop(0.0, 'rgba(249, 115, 22, 0.46)');  // Orange
          radGrad.addColorStop(0.40, 'rgba(234, 179, 8, 0.35)');  // Yellow
          radGrad.addColorStop(0.75, 'rgba(34, 197, 94, 0.22)');  // Green
          radGrad.addColorStop(1.0, 'rgba(56, 189, 248, 0.0)');
        } else {
          radGrad.addColorStop(0.0, 'rgba(34, 197, 94, 0.40)');   // Green
          radGrad.addColorStop(0.55, 'rgba(56, 189, 248, 0.25)'); // Cyan/Blue
          radGrad.addColorStop(1.0, 'rgba(14, 165, 233, 0.0)');
        }

        this.ctx.fillStyle = radGrad;
        this.ctx.beginPath();
        this.ctx.arc(cx, cy, w * 0.46, 0, Math.PI * 2);
        this.ctx.fill();
      }

      // 2. Animated precipitation radar sweep beam
      this.ctx.save();
      this.ctx.translate(cx, cy);
      this.ctx.rotate(this.angle);

      const sweepGrad = this.ctx.createLinearGradient(0, 0, w * 0.46, 0);
      sweepGrad.addColorStop(0.0, 'rgba(56, 189, 248, 0.35)');
      sweepGrad.addColorStop(1.0, 'rgba(56, 189, 248, 0.0)');

      this.ctx.fillStyle = sweepGrad;
      this.ctx.beginPath();
      this.ctx.moveTo(0, 0);
      this.ctx.arc(0, 0, w * 0.46, -0.35, 0);
      this.ctx.closePath();
      this.ctx.fill();

      // Sweep line
      this.ctx.strokeStyle = 'rgba(186, 230, 253, 0.70)';
      this.ctx.lineWidth = 1.8;
      this.ctx.beginPath();
      this.ctx.moveTo(0, 0);
      this.ctx.lineTo(w * 0.46, 0);
      this.ctx.stroke();

      this.ctx.restore();

      // 3. Radar Range rings & Crosshairs
      this.ctx.strokeStyle = 'rgba(255, 255, 255, 0.18)';
      this.ctx.lineWidth = 1;
      [0.15, 0.30, 0.46].forEach(r => {
        this.ctx.beginPath();
        this.ctx.arc(cx, cy, w * r, 0, Math.PI * 2);
        this.ctx.stroke();
      });

      // Crosshairs
      this.ctx.beginPath();
      this.ctx.moveTo(cx - w * 0.46, cy);
      this.ctx.lineTo(cx + w * 0.46, cy);
      this.ctx.moveTo(cx, cy - h * 0.46);
      this.ctx.lineTo(cx, cy + h * 0.46);
      this.ctx.strokeStyle = 'rgba(255, 255, 255, 0.10)';
      this.ctx.stroke();

      this.animationFrame = requestAnimationFrame(draw);
    };

    this.animationFrame = requestAnimationFrame(draw);
  }

  destroy() {
    if (this.animationFrame) cancelAnimationFrame(this.animationFrame);
    if (this.viewer && this.radarEntity) {
      this.viewer.entities.remove(this.radarEntity);
      this.radarEntity = null;
    }
  }
}
