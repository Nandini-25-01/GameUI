import * as Cesium from 'cesium';

export const PREVIEW_DURATION_SECONDS = 21;
const ARRIVAL_SECONDS = 7;
const PEAK_SECONDS = 13;

export function sampleRunoffMotion(seconds) {
  return {
    progress: Math.min(1, seconds / ARRIVAL_SECONDS),
    flowSeconds: seconds - 16 * Math.expm1(-seconds / 8),
  };
}

export function samplePreviewRunoff(forecast, seconds) {
  const elapsed = Math.max(0, Math.min(seconds, PREVIEW_DURATION_SECONDS));
  const { startHour, arrivalHour, peakHour, endHour, points, peakM3s } = forecast;
  const arrival = Math.max(startHour, Math.min(peakHour, arrivalHour));

  // Give the approach to the gate and the peak time to register on screen.
  let hour;
  if (elapsed < ARRIVAL_SECONDS) {
    hour = startHour + (arrival - startHour) * elapsed / ARRIVAL_SECONDS;
  } else if (elapsed < PEAK_SECONDS) {
    hour = arrival + (peakHour - arrival) * (elapsed - ARRIVAL_SECONDS) / (PEAK_SECONDS - ARRIVAL_SECONDS);
  } else {
    hour = peakHour + (endHour - peakHour) * (elapsed - PEAK_SECONDS) / (PREVIEW_DURATION_SECONDS - PEAK_SECONDS);
  }
  const lower = points[Math.floor(hour)];
  const upper = points[Math.ceil(hour)];
  const portion = hour - lower.hour;
  const inflowM3s = lower.inflowM3s + portion * (upper.inflowM3s - lower.inflowM3s);
  const rainMmHr = lower.rainMmHr + portion * (upper.rainMmHr - lower.rainMmHr);
  const motion = sampleRunoffMotion(elapsed);
  return {
    ...motion, hour, inflowM3s, rainMmHr,
    progress: peakM3s > 0 ? motion.progress : 0,
    strength: peakM3s > 0 ? inflowM3s / peakM3s : 0,
  };
}

// The geometry is static. The material reveals a wet front and moves ripples downstream.
const RUNOFF_SURFACE = `
  czm_material czm_getMaterial(czm_materialInput materialInput) {
    czm_material material = czm_getDefaultMaterial(materialInput);
    float s = materialInput.st.s;
    float t = materialInput.st.t;
    float across = abs(t * 2.0 - 1.0);
    float phase = s * repeats - flowSeconds * 3.6;
    float drift = sin(phase * 0.24 + t * 6.0);
    float halfWidth = mix(0.50, 0.87, strength) + 0.045 * drift;
    float banks = 1.0 - smoothstep(halfWidth - 0.28, halfWidth, across);
    float front = 1.0 - smoothstep(wetFront - 0.021, wetFront, s);
    float water = 0.5 + 0.5 * sin(phase + sin(t * 8.0) * 0.9);
    float ripples = 0.5 + 0.5 * sin(phase * 2.31 + t * 11.0 + drift);
    float glints = pow(water * ripples, 5.0) * banks;
    vec3 deep = vec3(0.035, 0.29, 0.48);
    vec3 shallow = vec3(0.13, 0.56, 0.68);
    vec3 surface = mix(deep, shallow, 0.31 + 0.33 * water + 0.13 * across);
    material.diffuse = mix(surface, vec3(0.65, 0.87, 0.91), 0.48 * glints);
    material.alpha = front * banks * (0.69 + 0.22 * strength) * runoffOpacity;
    return material;
  }
`;

function evenlySpacedPath(path) {
  const longitudeScale = Math.cos(Cesium.Math.toRadians(path[0][1]));
  const distances = [0];
  for (let i = 1; i < path.length; i++) {
    const [x0, y0] = path[i - 1], [x1, y1] = path[i];
    distances.push(distances[i - 1] + Math.hypot((x1 - x0) * longitudeScale, y1 - y0));
  }
  const length = distances.at(-1);
  if (length <= 0) return path;
  // Cesium advances its material coordinate by vertex. Equal spacing keeps
  // the crest moving smoothly past tight bends on both versions of the map.
  const segments = Math.max(1, Math.ceil(length * 111195 / 38));
  let segment = 1;
  return Array.from({ length: segments + 1 }, (_, index) => {
    if (index === segments) return path.at(-1);
    const at = index / segments * length;
    while (distances[segment] <= at && segment < distances.length - 1) segment++;
    const weight = (at - distances[segment - 1]) / (distances[segment] - distances[segment - 1]);
    const [x0, y0] = path[segment - 1], [x1, y1] = path[segment];
    return [x0 + weight * (x1 - x0), y0 + weight * (y1 - y0)];
  });
}

export class RunoffLayer {
  constructor(viewer, path) {
    this.viewer = viewer;
    const positions = evenlySpacedPath(path).map(([longitude, latitude]) => {
      const point = Cesium.Cartographic.fromDegrees(longitude, latitude);
      const terrainHeight = viewer.scene.globe.getHeight(point) ?? 0;
      return Cesium.Cartesian3.fromRadians(point.longitude, point.latitude, terrainHeight);
    });
    const metres = positions.slice(1).reduce((sum, position, index) =>
      sum + Cesium.Cartesian3.distance(positions[index], position), 0);
    this.material = new Cesium.Material({ fabric: {
      type: 'AjiRunoffSurface',
      uniforms: { wetFront: 0, flowSeconds: 0, strength: 0.5, runoffOpacity: 1, repeats: Math.max(25, metres / 160) },
      source: RUNOFF_SURFACE,
    } });
    this.primitive = viewer.scene.primitives.add(new Cesium.Primitive({
      geometryInstances: new Cesium.GeometryInstance({
        id: 'aji4-runoff',
        geometry: new Cesium.PolylineGeometry({
          positions,
          width: 13,
          arcType: Cesium.ArcType.NONE,
          vertexFormat: Cesium.PolylineMaterialAppearance.VERTEX_FORMAT,
        }),
      }),
      // This teaching overlay stays visible through missing terrain tiles.
      appearance: new Cesium.PolylineMaterialAppearance({
        material: this.material,
        renderState: { depthTest: { enabled: false } },
      }),
      allowPicking: false,
    }));
  }

  update(runoff) {
    const uniforms = this.material.uniforms;
    uniforms.wetFront = runoff.progress === 1 ? 1.021 : runoff.progress;
    uniforms.flowSeconds = runoff.flowSeconds;
    uniforms.strength = runoff.progress < 1 ? .46 : .46 + .54 * runoff.strength;
    uniforms.runoffOpacity = runoff.opacity ?? 1;
  }

  destroy() {
    this.viewer.scene.primitives.remove(this.primitive);
    if (!this.material.isDestroyed()) this.material.destroy();
  }
}
