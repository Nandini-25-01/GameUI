import * as Cesium from 'cesium';

/**
 * 3D Spillway Gate Visualizer
 * Accurately placed on the real satellite dam location with clean, subtle spillway markers.
 */
export class Dam3DStructure {
  constructor(viewer, damOrigin) {
    this.viewer = viewer;
    this.origin = damOrigin || {
      longitude: 75.72952783,
      latitude: 32.44319075
    };
    this.entities = [];
    this.currentGatePercent = 15;

    this.buildDamMarker();
  }

  buildDamMarker() {
    const { longitude, latitude } = this.origin;

    // Elegant dam locator pin on the actual satellite dam structure
    const damPin = this.viewer.entities.add({
      name: "Ranjit Sagar Dam - Spillway Gate Complex",
      position: Cesium.Cartesian3.fromDegrees(longitude, latitude, 540),
      point: {
        pixelSize: 12,
        color: Cesium.Color.fromCssColorString('#38bdf8'),
        outlineColor: Cesium.Color.WHITE,
        outlineWidth: 2
      },
      label: {
        text: "🚩 Spillway Gates (Ranjit Sagar Dam)",
        font: '600 13px -apple-system, sans-serif',
        fillColor: Cesium.Color.WHITE,
        outlineColor: Cesium.Color.BLACK,
        outlineWidth: 3,
        style: Cesium.LabelStyle.FILL_AND_OUTLINE,
        verticalOrigin: Cesium.VerticalOrigin.BOTTOM,
        pixelOffset: new Cesium.Cartesian2(0, -14)
      }
    });
    this.entities.push(damPin);
  }

  setGateOpening(percent) {
    this.currentGatePercent = Math.max(0, Math.min(100, percent));
  }

  setWaterElevation(elevation) {
    // Water level tracked in hydrologic telemetry
  }

  destroy() {
    this.entities.forEach(e => this.viewer.entities.remove(e));
    this.entities = [];
  }
}
