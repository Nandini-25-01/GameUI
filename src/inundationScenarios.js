import * as Cesium from 'cesium';
import { interpolatedDepthCm, planInundationEstimate } from './inundationSelection.js';
import { setFloodplainFrame } from './floodplainMap.js';
import { setVillageInundationFrame } from './scene.js';
import { visibleHydrographRows, hydraulicReferenceLabel } from './trainingPresentation.js';

const API = '/api/aji4/';
const CACHE_LIMIT = 8;
let active = null;
const el = id => document.getElementById(id);

function cached(state, url, type) {
  if (state.cache.has(url)) return state.cache.get(url);
  const promise = fetch(url).then(response => {
    if (!response.ok) throw new Error(`${url}: ${response.status}`);
    return type === 'binary' ? response.arrayBuffer() : response.json();
  }).then(data => type === 'binary' ? new Uint16Array(data) : data)
    .catch(error => { state.cache.delete(url); throw error; });
  state.cache.set(url, promise);
  while (state.cache.size > CACHE_LIMIT) state.cache.delete(state.cache.keys().next().value);
  return promise;
}

function meshPaths(mesh, manifest) {
  const { west, east, south, north } = manifest.rectangle_degrees;
  const [width, height] = manifest.frame_size_px;
  const paths = new Array(manifest.n_cells);
  for (const feature of mesh.features) {
    const path = new Path2D();
    for (const ring of feature.geometry.coordinates) {
      ring.forEach(([lon, lat], i) => {
        const x = (lon - west) / (east - west) * width;
        const y = (north - lat) / (north - south) * height;
        if (i === 0) path.moveTo(x, y);
        else path.lineTo(x, y);
      });
      path.closePath();
    }
    paths[feature.properties.cell] = path;
  }
  return paths;
}

function depthPalette(classes) {
  const centers = [0.3, 0.75, 1.5, 2.5, 4];
  const colors = classes.map(({ color }) => {
    const hex = color.slice(1);
    return [0, 2, 4].map(offset => parseInt(hex.slice(offset, offset + 2), 16));
  });
  return Array.from({ length: 256 }, (_, value) => {
    const depth = value / 255 * 5;
    let high = centers.findIndex(center => depth < center);
    if (high < 0) high = centers.length - 1;
    if (high === 0) return colors[0];
    const low = high - 1;
    const t = Math.max(0, Math.min(1, (depth - centers[low]) / (centers[high] - centers[low])));
    return colors[low].map((channel, index) => Math.round(channel * (1 - t) + colors[high][index] * t));
  });
}

function smoothstep(low, high, value) {
  const t = Math.max(0, Math.min(1, (value - low) / (high - low)));
  return t * t * (3 - 2 * t);
}

function renderDepths(state, weightedDepths, frame) {
  const [width, height] = state.manifest.frame_size_px;
  const raw = state.depthRaw;
  const smooth = state.depthSmooth;
  const rawCtx = raw.getContext('2d');
  rawCtx.fillStyle = '#000';
  rawCtx.fillRect(0, 0, width, height);
  const bins = Array.from({ length: 64 }, () => new Path2D());
  const nCells = state.manifest.n_cells;
  for (let cell = 0; cell < nCells; cell++) {
    const cm = interpolatedDepthCm(weightedDepths, cell, frame, nCells);
    if (cm < 10) continue;
    bins[Math.min(63, Math.round(cm / 500 * 63))].addPath(state.paths[cell]);
  }
  bins.forEach((path, index) => {
    rawCtx.fillStyle = `rgb(${index * 4}, 255, 0)`;
    rawCtx.fill(path);
  });

  const smoothCtx = smooth.getContext('2d', { willReadFrequently: true });
  smoothCtx.fillStyle = '#000';
  smoothCtx.fillRect(0, 0, width, height);
  smoothCtx.filter = 'blur(6px)';
  smoothCtx.drawImage(raw, 0, 0);
  smoothCtx.filter = 'none';

  const source = smoothCtx.getImageData(0, 0, width, height).data;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  const output = ctx.createImageData(width, height);
  const palette = state.depthPalette;
  for (let p = 0; p < source.length; p += 4) {
    const mask = smoothstep(0.18, 0.82, source[p + 1] / 255);
    if (mask <= 0) continue;
    const depth = source[p];
    const color = palette[depth];
    output.data[p] = color[0];
    output.data[p + 1] = color[1];
    output.data[p + 2] = color[2];
    output.data[p + 3] = Math.round(mask * (0.55 + 0.32 * depth / 255) * 255);
  }
  ctx.putImageData(output, 0, 0);
  return { canvas, depthMap: smooth };
}

function weightedHydrographs(items) {
  return items[0].rows.map((row, index) => ({
    hour: row.hour,
    reservoir_inflow_m3s: items.reduce((sum, item) => sum + item.weight * item.rows[index].reservoir_inflow_m3s, 0),
    dam_release_m3s: items.reduce((sum, item) => sum + item.weight * item.rows[index].dam_release_m3s, 0)
  }));
}

function updateTimeControls(state) {
  el('floodTimeSlider').disabled = Boolean(state.metrics?.serverState);
  const timeLabel = el('floodTimeControls').querySelector('label');
  if (timeLabel) timeLabel.textContent = state.metrics?.serverState ? 'Reference scenario time' : 'Estimated flood time';
  el('floodTimeSlider').value = state.frame;
  el('floodTimeHour').textContent = `Hour ${(state.frame * state.manifest.time_step_hours).toFixed(1)}`;
  el('floodFollowBtn').textContent = state.followRun ? 'Following run' : 'Follow run';
  el('floodFollowBtn').setAttribute('aria-pressed', String(state.followRun));

  const catchmentInflow = state.metrics?.inflow ?? 0;

  const row = state.hydro?.[state.frame];
  const hourInflow = row ? Math.round(row.reservoir_inflow_m3s) : 0;
  const hourRelease = row ? Math.round(row.dam_release_m3s) : 0;

  const inflowEl = el('floodInflowVal');
  const inflowSubEl = el('floodInflowSub');
  if (inflowEl) {
    inflowEl.textContent = `${Math.round(catchmentInflow).toLocaleString()} m³/s`;
  }
  if (inflowSubEl) {
    inflowSubEl.textContent = row ? `Model at this hour: ${hourInflow.toLocaleString()} m³/s` : 'Catchment inflow';
  }

  const current = state.renderedKey === `${state.plan?.key}@${state.frame}`;
  el('floodTimeSummary').textContent = row && current
    ? `At Hour ${(state.frame * state.manifest.time_step_hours).toFixed(1)}: Inflow ${hourInflow.toLocaleString()} m³/s · Release ${hourRelease.toLocaleString()} m³/s${state.plan?.flowClamped ? ' · inflow beyond supplied range' : ''}`
    : 'Calculating flood estimate…';
  drawHydrograph(state);
}

function getNiceMax(rawMax) {
  const target = Math.max(20, rawMax * 1.25);
  const power = Math.pow(10, Math.floor(Math.log10(target)));
  const fraction = target / power;
  let multiplier;
  if (fraction <= 1.2) multiplier = 1.2;
  else if (fraction <= 1.5) multiplier = 1.5;
  else if (fraction <= 1.6) multiplier = 1.6;
  else if (fraction <= 2.0) multiplier = 2.0;
  else if (fraction <= 2.5) multiplier = 2.5;
  else if (fraction <= 3.0) multiplier = 3.0;
  else if (fraction <= 4.0) multiplier = 4.0;
  else if (fraction <= 5.0) multiplier = 5.0;
  else if (fraction <= 6.0) multiplier = 6.0;
  else if (fraction <= 8.0) multiplier = 8.0;
  else multiplier = 10.0;
  return Math.ceil(multiplier * power);
}

function drawHydrograph(state) {
  const canvas = el('floodHydrographCanvas');
  const ctx = canvas?.getContext('2d');
  if (!ctx) return;
  const { width, height } = canvas;
  ctx.fillStyle = '#0c2231';
  ctx.fillRect(0, 0, width, height);
  const rows = state.hydro;
  if (!rows?.length) return;

  const minHour = state.manifest.recommended_start_hour;
  const maxHour = state.manifest.last_hour;
  const validRows = visibleHydrographRows(rows, state.metrics?.serverState).filter(row => row.hour >= minHour);
  if (!validRows.length) return;

  // Find genuine peaks within the active simulation time range (ignoring hour 0.0 transient priming spikes)
  const peakInflow = validRows.reduce((highest, row) => row.reservoir_inflow_m3s > highest.reservoir_inflow_m3s ? row : highest, validRows[0]);
  const peakRelease = validRows.reduce((highest, row) => row.dam_release_m3s > highest.dam_release_m3s ? row : highest, validRows[0]);
  const rawMax = Math.max(1, peakInflow.reservoir_inflow_m3s, peakRelease.dam_release_m3s);
  const maxFlow = getNiceMax(rawMax);

  const left = 74, right = width - 18, top = 56, bottom = height - 44;
  const x = hour => left + (hour - minHour) / (maxHour - minHour) * (right - left);
  const y = flow => bottom - (flow / maxFlow) * (bottom - top);

  // ── 1. Top Header: Y-Axis Title & Legend Summary Pills ──
  ctx.save();
  ctx.font = 'bold 13.5px Inter, system-ui, sans-serif';
  ctx.fillStyle = '#7dd3fc';
  ctx.textAlign = 'left';
  ctx.fillText('▲ Flow rate (m³/s)', left, 22);

  const peakInflowVal = Math.round(peakInflow.reservoir_inflow_m3s);
  const peakReleaseVal = Math.round(peakRelease.dam_release_m3s);

  // Header Legend Pill: Release
  const observedOnly = state.metrics?.serverState && state.metrics.serverState.phase !== 'DEBRIEF';
  const releasePillText = `${observedOnly ? 'Release high so far' : 'Release Peak'}: ${peakReleaseVal.toLocaleString()} m³/s (${peakRelease.hour.toFixed(0)}h)`;
  ctx.font = 'bold 11px Inter, system-ui, sans-serif';
  const relPillW = ctx.measureText(releasePillText).width + 24;
  const relPillX = right - relPillW;
  ctx.fillStyle = 'rgba(251, 191, 36, 0.12)';
  ctx.strokeStyle = '#fbbf24';
  ctx.lineWidth = 1.2;
  ctx.beginPath();
  if (ctx.roundRect) ctx.roundRect(relPillX, 15, relPillW, 24, 12);
  else ctx.rect(relPillX, 15, relPillW, 24);
  ctx.fill(); ctx.stroke();
  ctx.fillStyle = '#fbbf24';
  ctx.beginPath(); ctx.arc(relPillX + 10, 27, 4.5, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = '#fef3c7'; ctx.textAlign = 'left';
  ctx.fillText(releasePillText, relPillX + 18, 30);

  // Header Legend Pill: Inflow
  const inflowPillText = `${observedOnly ? 'Inflow high so far' : 'Inflow Peak'}: ${peakInflowVal.toLocaleString()} m³/s (${peakInflow.hour.toFixed(0)}h)`;
  const inPillW = ctx.measureText(inflowPillText).width + 24;
  const inPillX = relPillX - inPillW - 10;
  ctx.fillStyle = 'rgba(56, 189, 248, 0.12)';
  ctx.strokeStyle = '#38bdf8';
  ctx.lineWidth = 1.2;
  ctx.beginPath();
  if (ctx.roundRect) ctx.roundRect(inPillX, 15, inPillW, 24, 12);
  else ctx.rect(inPillX, 15, inPillW, 24);
  ctx.fill(); ctx.stroke();
  ctx.fillStyle = '#38bdf8';
  ctx.beginPath(); ctx.arc(inPillX + 10, 27, 4.5, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = '#e0f2fe'; ctx.textAlign = 'left';
  ctx.fillText(inflowPillText, inPillX + 18, 30);
  ctx.restore();

  // ── 2. Y-Axis Horizontal Gridlines & Tick Numbers ──
  ctx.save();
  const numYTicks = 4;
  for (let i = 0; i <= numYTicks; i++) {
    const val = (maxFlow / numYTicks) * i;
    const yPos = y(val);

    ctx.beginPath();
    ctx.strokeStyle = i === 0 ? '#35556a' : '#1e384c';
    ctx.lineWidth = i === 0 ? 1.5 : 1;
    ctx.setLineDash(i === 0 ? [] : [4, 4]);
    ctx.moveTo(left, yPos);
    ctx.lineTo(right, yPos);
    ctx.stroke();

    ctx.textAlign = 'right';
    ctx.font = '11px Inter, system-ui, sans-serif';
    ctx.fillStyle = i === 0 ? '#64748b' : '#94a3b8';
    ctx.fillText(Math.round(val).toLocaleString(), left - 8, yPos + 4);
  }
  ctx.restore();

  // ── 3. Solid Axes Lines ──
  ctx.save();
  ctx.strokeStyle = '#35556a';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(left, top);
  ctx.lineTo(left, bottom);
  ctx.lineTo(right, bottom);
  ctx.stroke();

  // ── 4. X-Axis Hour Ticks (Evenly Spaced) ──
  const tickHours = [10, 30, 50, 70, 90];
  tickHours.forEach(hour => {
    const xPos = x(hour);
    ctx.beginPath();
    ctx.strokeStyle = '#35556a';
    ctx.lineWidth = 1.5;
    ctx.moveTo(xPos, bottom);
    ctx.lineTo(xPos, bottom + 5);
    ctx.stroke();

    ctx.textAlign = 'center';
    ctx.font = '11px Inter, system-ui, sans-serif';
    ctx.fillStyle = '#94a3b8';
    ctx.fillText(`${hour} h`, xPos, bottom + 18);
  });
  ctx.restore();

  // ── 5. Curves with Gradient Glow & Bold Stroke ──
  for (const [key, color, gradAlpha] of [
    ['reservoir_inflow_m3s', '#38bdf8', 0.22],
    ['dam_release_m3s', '#fbbf24', 0.18]
  ]) {
    // Fill under curve
    ctx.save();
    ctx.beginPath();
    ctx.moveTo(x(validRows[0].hour), bottom);
    validRows.forEach(row => ctx.lineTo(x(row.hour), y(row[key])));
    ctx.lineTo(x(validRows[validRows.length - 1].hour), bottom);
    ctx.closePath();
    const grad = ctx.createLinearGradient(0, top, 0, bottom);
    grad.addColorStop(0, key === 'reservoir_inflow_m3s' ? `rgba(56, 189, 248, ${gradAlpha})` : `rgba(251, 191, 36, ${gradAlpha})`);
    grad.addColorStop(1, 'rgba(12, 34, 49, 0)');
    ctx.fillStyle = grad;
    ctx.fill();
    ctx.restore();

    // Line stroke
    ctx.save();
    ctx.beginPath();
    ctx.strokeStyle = color;
    ctx.lineWidth = 3.5;
    validRows.forEach((row, index) => {
      if (index === 0) ctx.moveTo(x(row.hour), y(row[key]));
      else ctx.lineTo(x(row.hour), y(row[key]));
    });
    ctx.stroke();
    ctx.restore();
  }

  // ── 6. Peak Drop Lines & Glowing Marker Dots ──
  const xInflow = x(peakInflow.hour);
  const yInflow = y(peakInflow.reservoir_inflow_m3s);
  const xRelease = x(peakRelease.hour);
  const yRelease = y(peakRelease.dam_release_m3s);

  // Dashed drop lines to bottom axis
  ctx.save();
  ctx.setLineDash([3, 3]);
  ctx.lineWidth = 1.4;

  ctx.strokeStyle = 'rgba(56, 189, 248, 0.7)';
  ctx.beginPath();
  ctx.moveTo(xInflow, yInflow);
  ctx.lineTo(xInflow, bottom);
  ctx.stroke();

  ctx.strokeStyle = 'rgba(251, 191, 36, 0.7)';
  ctx.beginPath();
  ctx.moveTo(xRelease, yRelease);
  ctx.lineTo(xRelease, bottom);
  ctx.stroke();
  ctx.restore();

  // Glowing peak markers
  ctx.save();
  // Inflow Marker
  ctx.beginPath();
  ctx.arc(xInflow, yInflow, 9, 0, Math.PI * 2);
  ctx.fillStyle = 'rgba(56, 189, 248, 0.35)';
  ctx.fill();
  ctx.beginPath();
  ctx.arc(xInflow, yInflow, 5, 0, Math.PI * 2);
  ctx.fillStyle = '#38bdf8';
  ctx.fill();
  ctx.strokeStyle = '#ffffff';
  ctx.lineWidth = 2;
  ctx.stroke();

  // Release Marker
  ctx.beginPath();
  ctx.arc(xRelease, yRelease, 9, 0, Math.PI * 2);
  ctx.fillStyle = 'rgba(251, 191, 36, 0.35)';
  ctx.fill();
  ctx.beginPath();
  ctx.arc(xRelease, yRelease, 5, 0, Math.PI * 2);
  ctx.fillStyle = '#fbbf24';
  ctx.fill();
  ctx.strokeStyle = '#ffffff';
  ctx.lineWidth = 2;
  ctx.stroke();
  ctx.restore();

  // ── 7. Directional Non-Overlapping Callout Badges ──
  // Inflow is anchored to the LEFT of its peak; Release is anchored to the RIGHT of its peak.
  // This physically guarantees they can never overlap even when peaks occur at close hours.
  function drawPeakBadge(title, flowText, hourText, px, py, color, align) {
    ctx.save();
    ctx.font = 'bold 11px Inter, system-ui, sans-serif';
    const line1 = `${title}: ${flowText}`;
    const line2 = `at ${hourText}`;
    const textWidth = Math.max(ctx.measureText(line1).width, ctx.measureText(line2).width);
    const boxW = textWidth + 16;
    const boxH = 34;

    let boxX = align === 'left' ? px - boxW - 12 : px + 12;
    // Bound within chart
    boxX = Math.max(left + 4, Math.min(right - boxW - 4, boxX));
    const boxY = Math.max(top + 4, Math.min(bottom - boxH - 10, py - boxH / 2));

    // Pointer line
    ctx.beginPath();
    ctx.strokeStyle = color;
    ctx.lineWidth = 1.4;
    ctx.moveTo(px, py);
    const anchorX = align === 'left' ? boxX + boxW : boxX;
    ctx.lineTo(anchorX, boxY + boxH / 2);
    ctx.stroke();

    // Box
    ctx.fillStyle = 'rgba(8, 22, 34, 0.94)';
    ctx.strokeStyle = color;
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    if (ctx.roundRect) ctx.roundRect(boxX, boxY, boxW, boxH, 5);
    else ctx.rect(boxX, boxY, boxW, boxH);
    ctx.fill();
    ctx.stroke();

    // Texts
    ctx.textAlign = 'left';
    ctx.fillStyle = color;
    ctx.font = 'bold 11px Inter, system-ui, sans-serif';
    ctx.fillText(line1, boxX + 8, boxY + 15);

    ctx.fillStyle = '#94a3b8';
    ctx.font = '10px Inter, system-ui, sans-serif';
    ctx.fillText(line2, boxX + 8, boxY + 28);
    ctx.restore();
  }

  // Draw Inflow Callout (positioned to the left of Inflow peak)
  drawPeakBadge(
    'Inflow Peak',
    `${peakInflowVal.toLocaleString()} m³/s`,
    `Hour ${peakInflow.hour.toFixed(1)}`,
    xInflow,
    yInflow,
    '#38bdf8',
    'left'
  );

  // Draw Release Callout (positioned to the right of Release peak)
  drawPeakBadge(
    'Release Peak',
    `${peakReleaseVal.toLocaleString()} m³/s`,
    `Hour ${peakRelease.hour.toFixed(1)}`,
    xRelease,
    yRelease,
    '#fbbf24',
    'right'
  );

  // ── 8. Current Simulation Time Indicator ──
  const currentHour = state.frame * state.manifest.time_step_hours;
  const currentX = x(currentHour);
  if (currentX >= left && currentX <= right) {
    ctx.save();

    // Subtle vertical cursor line
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.85)';
    ctx.lineWidth = 1.8;
    ctx.setLineDash([4, 4]);
    ctx.beginPath();
    ctx.moveTo(currentX, top);
    ctx.lineTo(currentX, bottom);
    ctx.stroke();
    ctx.setLineDash([]);

    // Curve intersection markers for inflow and release
    const currentRow = state.hydro?.[state.frame];
    if (currentRow) {
      const curInflow = currentRow.reservoir_inflow_m3s;
      const curRelease = currentRow.dam_release_m3s;
      const yCurInflow = y(curInflow);
      const yCurRelease = y(curRelease);

      // Inflow intersection marker (cyan)
      ctx.beginPath();
      ctx.arc(currentX, yCurInflow, 7, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(56, 189, 248, 0.45)';
      ctx.fill();
      ctx.beginPath();
      ctx.arc(currentX, yCurInflow, 4, 0, Math.PI * 2);
      ctx.fillStyle = '#38bdf8';
      ctx.fill();
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 1.8;
      ctx.stroke();

      // Release intersection marker (amber)
      ctx.beginPath();
      ctx.arc(currentX, yCurRelease, 7, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(251, 191, 36, 0.45)';
      ctx.fill();
      ctx.beginPath();
      ctx.arc(currentX, yCurRelease, 4, 0, Math.PI * 2);
      ctx.fillStyle = '#fbbf24';
      ctx.fill();
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 1.8;
      ctx.stroke();
    }

    // High-contrast bottom hour tag at cursor base
    const timeLabel = `${currentHour.toFixed(1)}h`;
    ctx.font = 'bold 11px Inter, system-ui, sans-serif';
    const tagW = ctx.measureText(timeLabel).width + 12;
    const tagX = Math.max(left, Math.min(right - tagW, currentX - tagW / 2));
    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    if (ctx.roundRect) ctx.roundRect(tagX, bottom - 18, tagW, 16, 4);
    else ctx.rect(tagX, bottom - 18, tagW, 16);
    ctx.fill();

    ctx.fillStyle = '#0c2231';
    ctx.textAlign = 'center';
    ctx.fillText(timeLabel, tagX + tagW / 2, bottom - 6);
    ctx.restore();
  }
}

function removeWater(state) {
  if (state.waterPrimitive && !state.viewer.isDestroyed())
    state.viewer.scene.primitives.remove(state.waterPrimitive);
  if (state.waterMaterial && !state.waterMaterial.isDestroyed()) state.waterMaterial.destroy();
  if (state.depthTexture && !state.depthTexture.isDestroyed()) state.depthTexture.destroy();
  state.waterPrimitive = null;
  state.waterMaterial = null;
  state.depthTexture = null;
}

function showWater(state, depthMap) {
  try {
    if (state.waterPrimitive) state.depthTexture.copyFrom({ source: depthMap });
    else createWater(state, depthMap);
  }
  catch (error) {
    removeWater(state);
    state.waterSupported = false;
    console.warn('Cesium water unavailable; showing the depth map instead:', error);
  }
}

function createWater(state, depthMap) {
  state.depthTexture = new Cesium.Texture({
    context: state.viewer.scene.context,
    source: depthMap,
    sampler: new Cesium.Sampler({
      minificationFilter: Cesium.TextureMinificationFilter.LINEAR,
      magnificationFilter: Cesium.TextureMagnificationFilter.LINEAR
    })
  });
  state.waterMaterial = new Cesium.Material({
    translucent: true,
    fabric: {
      type: 'AjiFloodWater',
      uniforms: { depthMap: Cesium.Material.DefaultImageId },
      materials: {
        waterSurface: {
          type: Cesium.Material.WaterType,
          uniforms: {
            baseWaterColor: new Cesium.Color(0.08, 0.31, 0.42, 1),
            blendColor: new Cesium.Color(0.08, 0.31, 0.42, 1),
            normalMap: Cesium.buildModuleUrl('Assets/Textures/waterNormals.jpg'),
            frequency: 500,
            animationSpeed: 0.006,
            amplitude: 2.5,
            specularIntensity: 0.45
          }
        }
      },
      source: `
        czm_material czm_getMaterial(czm_materialInput materialInput) {
          czm_material water = waterSurface;
          vec4 flood = texture(depthMap, materialInput.st);
          float depth = flood.r;
          float shoreline = smoothstep(0.18, 0.82, flood.g);
          vec3 shallow = vec3(0.55, 0.76, 0.82);
          vec3 middle = vec3(0.13, 0.43, 0.61);
          vec3 deep = vec3(0.025, 0.16, 0.35);
          vec3 color = mix(shallow, middle, smoothstep(0.02, 0.38, depth));
          color = mix(color, deep, smoothstep(0.38, 0.85, depth));
          water.diffuse = mix(color, water.diffuse, 0.18);
          float shoreLight = smoothstep(0.2, 0.55, flood.g) *
            (1.0 - smoothstep(0.65, 0.97, flood.g));
          water.diffuse += vec3(0.04, 0.06, 0.07) * shoreLight;
          water.alpha = shoreline * mix(0.55, 0.88, smoothstep(0.02, 0.75, depth));
          water.specular = mix(0.24, 0.52, depth);
          return water;
        }
      `
    }
  });
  state.waterMaterial.uniforms.depthMap = state.depthTexture;
  const { west, south, east, north } = state.manifest.rectangle_degrees;
  state.waterPrimitive = state.viewer.scene.primitives.add(new Cesium.GroundPrimitive({
    geometryInstances: new Cesium.GeometryInstance({
      geometry: new Cesium.RectangleGeometry({
        rectangle: Cesium.Rectangle.fromDegrees(west, south, east, north),
        vertexFormat: Cesium.EllipsoidSurfaceAppearance.VERTEX_FORMAT
      })
    }),
    appearance: new Cesium.EllipsoidSurfaceAppearance({
      aboveGround: true, translucent: true, material: state.waterMaterial
    }),
    classificationType: Cesium.ClassificationType.TERRAIN,
    allowPicking: false
  }));
  state.viewer.scene.requestRender();
}

function showRaster(state) {
  if (state.raster) {
    state.raster.appearance.material.uniforms.image = state.image;
    state.raster.show = true;
    return;
  }
  const r = state.manifest.rectangle_degrees;
  state.raster = state.viewer.scene.primitives.add(new Cesium.Primitive({
    geometryInstances: new Cesium.GeometryInstance({
      geometry: new Cesium.RectangleGeometry({
        rectangle: Cesium.Rectangle.fromDegrees(r.west, r.south, r.east, r.north),
        vertexFormat: Cesium.EllipsoidSurfaceAppearance.VERTEX_FORMAT,
      }),
    }),
    appearance: new Cesium.EllipsoidSurfaceAppearance({
      aboveGround: true,
      material: Cesium.Material.fromType(Cesium.Material.ImageType, { image: state.image }),
      renderState: { depthTest: { enabled: false } },
    }),
    allowPicking: false,
  }));
}

function showImage(state, image, depthMap) {
  state.image = image;
  if (state.metrics?.serverState?.phase !== 'OBSERVATION') {
    const terrainAvailable = Boolean(state.viewer.terrainProvider?.availability);
    if (state.waterSupported && terrainAvailable) showWater(state, depthMap);
    const showTerrainWater = Boolean(terrainAvailable && state.waterPrimitive);
    if (state.waterPrimitive) state.waterPrimitive.show = showTerrainWater;
    if (showTerrainWater) {
      if (state.raster) state.raster.show = false;
    } else showRaster(state);
    setVillageInundationFrame(image, state.manifest.rectangle_degrees);
  }
  setFloodplainFrame(image, state.manifest.rectangle_degrees);
  if (state.metrics?.serverState) el('floodplainStatus').textContent = hydraulicReferenceLabel(state.metrics.serverState);
  state.viewer.scene.requestRender();
}

async function showEstimate(state) {
  if (!state.plan || !state.paths) return;
  const key = `${state.plan.key}@${state.frame}`;
  if (key === state.pendingKey || key === state.renderedKey) return;
  const request = ++state.request;
  const plan = state.plan;
  const frame = state.frame;
  state.pendingKey = key;
  try {
    const items = await Promise.all(plan.cases.map(async ({ scenario, weight }) => {
      const [depth, hydro] = await Promise.all([
        cached(state, scenario.api?.depth || `${API}depth/${scenario.id}.bin`, 'binary'),
        cached(state, scenario.api?.hydrograph || `${API}hydrographs/${scenario.id}.json`, 'json')
      ]);
      if (depth.length !== state.manifest.n_frames * state.manifest.n_cells || hydro.rows.length !== state.manifest.n_frames)
        throw new Error(`Invalid flood data for ${scenario.id}`);
      return { depth, rows: hydro.rows, weight };
    }));
    if (active !== state || request !== state.request) return;
    const { canvas: image, depthMap } = renderDepths(state, items, frame);
    state.hydro = weightedHydrographs(items);
    state.renderedKey = key;
    state.pendingKey = null;
    showImage(state, image, depthMap);
    updateTimeControls(state);
  } catch (error) {
    if (active === state && request === state.request) {
      state.pendingKey = null;
      el('floodTimeSummary').textContent = 'Flood estimate unavailable.';
      console.warn('Inundation estimate:', error);
    }
  }
}

export function updateInundationLayer(metrics) {
  const state = active;
  if (!state) return;
  const wasObserving = state.metrics?.serverState?.phase === 'OBSERVATION';
  state.metrics = metrics;
  if (!state.manifest || !state.paths) return;
  const reference = metrics.serverState;
  const exact = reference && state.manifest.scenarios.find(s => s.id === reference.scenarioId);
  const plan = reference ? (exact ? { cases: [{ scenario: exact, weight: 1 }], key: exact.id, flowClamped: false } : null)
    : planInundationEstimate(state.manifest, metrics);
  if (!plan) {
    if (!state.plan) return;
    state.request++;
    state.plan = null;
    state.renderedKey = null;
    state.pendingKey = null;
    if (state.raster) state.raster.show = false;
    removeWater(state);
    setVillageInundationFrame(null);
    setFloodplainFrame(null, null);
    el('floodTimeControls').hidden = true;
    return;
  }
  const elapsed = metrics.elapsedSecondsPrecise ?? metrics.elapsedSeconds ?? 0;
  const target = Math.min(state.manifest.n_frames - 1, Math.max(state.manifest.recommended_start_frame,
    Math.round((state.manifest.recommended_start_hour + elapsed) / state.manifest.time_step_hours)));
  if (reference) state.followRun = true;
  if (state.followRun) state.frame = reference ? reference.frame : target;
  const planChanged = plan.key !== state.plan?.key || plan.flowClamped !== state.plan?.flowClamped;
  if (planChanged) {
    state.plan = plan;
    state.hydro = null;
    state.renderedKey = null;
  }
  // The starting frame may already be on the Floodplain canvas when playback begins.
  if (wasObserving && reference?.phase !== 'OBSERVATION') state.renderedKey = null;
  if (!planChanged && (`${plan.key}@${state.frame}` === state.renderedKey ||
      `${plan.key}@${state.frame}` === state.pendingKey)) return;
  el('floodTimeControls').hidden = false;
  updateTimeControls(state);
  showEstimate(state);
}

export function clearInundationLayer() {
  const state = active;
  if (!state) return;
  active = null;
  state.request++;
  if (state.raster && !state.viewer.isDestroyed()) {
    const material = state.raster.appearance.material;
    state.viewer.scene.primitives.remove(state.raster);
    if (!material.isDestroyed()) material.destroy();
  }
  removeWater(state);
  setVillageInundationFrame(null);
  setFloodplainFrame(null, null);
  el('floodTimeControls').hidden = true;
}

export async function loadInundationLayer(viewer, dam) {
  clearInundationLayer();
  if (!viewer || dam?.id !== 'aji4') return;
  const state = {
    viewer, manifest: null, paths: null, metrics: null, plan: null, hydro: null,
    frame: 20, followRun: true, image: null, raster: null,
    depthRaw: null, depthSmooth: null, depthPalette: null,
    waterPrimitive: null, waterMaterial: null, depthTexture: null,
    waterSupported: Cesium.GroundPrimitive.isSupported(viewer.scene) &&
      Cesium.GroundPrimitive.supportsMaterials(viewer.scene),
    cache: new Map(), request: 0, pendingKey: null, renderedKey: null
  };
  active = state;
  el('floodTimeSlider').oninput = event => {
    if (state.metrics?.serverState) return;
    state.followRun = false;
    state.frame = Number(event.target.value);
    updateTimeControls(state);
    showEstimate(state);
  };
  el('floodFollowBtn').onclick = () => {
    state.followRun = true;
    updateInundationLayer(state.metrics);
  };
  try {
    const response = await fetch(`${API}scenarios.json`);
    if (!response.ok) throw new Error(`Scenario catalogue unavailable (${response.status})`);
    state.manifest = await response.json();
    const meshResponse = await fetch(state.manifest.api?.mesh || `${API}mesh_cells.geojson`);
    if (!meshResponse.ok) throw new Error(`Flood mesh unavailable (${meshResponse.status})`);
    const mesh = await meshResponse.json();
    state.paths = meshPaths(mesh, state.manifest);
    state.depthPalette = depthPalette(state.manifest.depth_classes);
    const [width, height] = state.manifest.frame_size_px;
    state.depthRaw = document.createElement('canvas');
    state.depthRaw.width = width;
    state.depthRaw.height = height;
    state.depthSmooth = document.createElement('canvas');
    state.depthSmooth.width = width;
    state.depthSmooth.height = height;
    if (active !== state) return;
    el('tabShowFloodplain').disabled = false;
    state.frame = state.manifest.recommended_start_frame;
    el('floodTimeSlider').min = state.manifest.recommended_start_frame;
    el('floodTimeSlider').max = state.manifest.n_frames - 1;
    if (state.metrics) updateInundationLayer(state.metrics);
  } catch (error) {
    if (active === state) console.warn('Inundation layer:', error);
  }
}
