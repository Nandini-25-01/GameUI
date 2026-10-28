import * as Cesium from 'cesium';

/**
 * 3D Spillway Gate Visualizer
 * Accurately placed on the real satellite dam location with clean, subtle spillway markers.
 */
export class Dam3DStructure {
  constructor(viewer, damOrigin, damName = "Spillway Gate Complex") {
    this.viewer = viewer;
    this.origin = damOrigin || {
      longitude: 70.4846,
      latitude: 22.7155
    };
    this.damName = damName;
    this.entities = [];
    this.currentGatePercent = 15;

    this.buildDamMarker();
  }

  buildDamMarker() {
    const { longitude, latitude } = this.origin;

    // Elegant dam locator pin on the actual satellite dam structure
    const damPin = this.viewer.entities.add({
      name: `${this.damName} - Spillway Gate Complex`,
      position: Cesium.Cartesian3.fromDegrees(longitude, latitude),
      point: {
        pixelSize: 12,
        heightReference: Cesium.HeightReference.CLAMP_TO_GROUND,
        color: Cesium.Color.fromCssColorString('#38bdf8'),
        outlineColor: Cesium.Color.WHITE,
        outlineWidth: 2
      },
      label: {
        text: `🚩 Spillway Gates (${this.damName})`,
        heightReference: Cesium.HeightReference.CLAMP_TO_GROUND,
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
