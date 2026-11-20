import * as Cesium from 'cesium';
import { interpolatedDepthCm, planInundationEstimate } from './inundationSelection.js';
import { setFloodplainFrame } from './floodplainMap.js';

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

function renderDepths(state, weightedDepths, frame) {
  const [width, height] = state.manifest.frame_size_px;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  const classes = state.manifest.depth_classes;
  const grouped = classes.map(() => new Path2D());
  const nCells = state.manifest.n_cells;
  for (let cell = 0; cell < nCells; cell++) {
    const cm = interpolatedDepthCm(weightedDepths, cell, frame, nCells);
    if (cm < 10) continue;
    const index = classes.findIndex((item, i) => i === classes.length - 1 || cm < item.max_m * 100);
    grouped[index].addPath(state.paths[cell]);
  }
  ctx.globalAlpha = 0.8;
  grouped.forEach((path, i) => { ctx.fillStyle = classes[i].color; ctx.fill(path); });
  return canvas;
}

function weightedHydrographs(items) {
  return items[0].rows.map((row, index) => ({
    hour: row.hour,
    reservoir_inflow_m3s: items.reduce((sum, item) => sum + item.weight * item.rows[index].reservoir_inflow_m3s, 0),
    dam_release_m3s: items.reduce((sum, item) => sum + item.weight * item.rows[index].dam_release_m3s, 0)
  }));
}

function getGateConditionInfo(gatePercent) {
  const percent = Math.max(0, Math.min(100, Number(gatePercent) || 0));
  if (percent <= 0) {
    return {
      bays: '0 gates',
      label: '0% (Closed)',
      sub: 'Gates Closed · Reservoir Storing Water',
      status: 'Closed'
    };
  }
  if (percent <= 33) {
    return {
      bays: '1 gate bay',
      label: `${percent}% (1 Gate Open)`,
      sub: '1 Gate Group Active · Partial Spillway Release',
      status: '1 Gate Open'
    };
  }
  if (percent <= 66) {
    return {
      bays: '2 gate bays',
      label: `${percent}% (2 Gates Open)`,
      sub: '2 Gate Groups Active · Moderate Spillway Discharge',
      status: '2 Gates Open'
    };
  }
  return {
    bays: '3 gate bays (Full)',
    label: `${percent}% (All 3 Gates Open)`,
    sub: '3 Gate Groups Active · Full Emergency Spillway Release',
    status: '3 Gates Open'
  };
}

function updateTimeControls(state) {
  el('floodTimeSlider').disabled = Boolean(state.metrics?.serverState);
  const timeLabel = el('floodTimeControls').querySelector('label');
  if (timeLabel) timeLabel.textContent = state.metrics?.serverState ? 'Reference scenario time' : 'Estimated flood time';
  el('floodTimeSlider').value = state.frame;
  el('floodTimeHour').textContent = `Hour ${(state.frame * state.manifest.time_step_hours).toFixed(1)}`;
  el('floodFollowBtn').textContent = state.followRun ? 'Following run' : 'Follow run';
  el('floodFollowBtn').setAttribute('aria-pressed', String(state.followRun));

  const gatePercent = state.metrics?.gatePercent ?? 0;
  const catchmentInflow = state.metrics?.inflow ?? 0;
  const gateInfo = getGateConditionInfo(gatePercent);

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

  const gateEl = el('floodGateVal');
  const gateSubEl = el('floodGateSub');
  if (gateEl) {
    gateEl.textContent = gateInfo.label;
  }
  if (gateSubEl) {
    gateSubEl.textContent = gateInfo.sub;
  }

  const current = state.renderedKey === `${state.plan?.key}@${state.frame}`;
  el('floodTimeSummary').textContent = row && current
    ? `At Hour ${(state.frame * state.manifest.time_step_hours).toFixed(1)}: Inflow ${hourInflow.toLocaleString()} m³/s · Release ${hourRelease.toLocaleString()} m³/s · Gate: ${gateInfo.label}${state.plan?.flowClamped ? ' · inflow beyond supplied range' : ''}`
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
  const validRows = rows.filter(row => row.hour >= minHour);
  if (!validRows.length) return;

  // Find genuine peaks within the active simulation time range (ignoring hour 0.0 transient priming spikes)
  const peakInflow = validRows.reduce((highest, row) => row.reservoir_inflow_m3s > highest.reservoir_inflow_m3s ? row : highest, validRows[0]);
  const peakRelease = validRows.reduce((highest, row) => row.dam_release_m3s > highest.dam_release_m3s ? row : highest, validRows[0]);
  const rawMax = Math.max(1, peakInflow.reservoir_inflow_m3s, peakRelease.dam_release_m3s);
  const maxFlow = getNiceMax(rawMax);

  const left = 74, right = width - 18, top = 56, bottom = height - 44;
  const x = hour => left + (hour - minHour) / (maxHour - minHour) * (right - left);
  const y = flow => bottom - (flow / maxFlow) * (bottom - top);

  const gatePercent = state.metrics?.gatePercent ?? 0;
  const gateInfo = getGateConditionInfo(gatePercent);

  // ── 1. Top Header: Y-Axis Title, Gate Condition & Legend Summary Pills ──
  ctx.save();
  ctx.font = 'bold 13.5px Inter, system-ui, sans-serif';
  ctx.fillStyle = '#7dd3fc';
  ctx.textAlign = 'left';
  ctx.fillText('▲ Flow rate (m³/s)', left, 22);

  ctx.font = '12px Inter, system-ui, sans-serif';
  ctx.fillStyle = '#94a3b8';
  ctx.fillText(`Gate Condition: ${gateInfo.label}`, left, 41);

  const peakInflowVal = Math.round(peakInflow.reservoir_inflow_m3s);
  const peakReleaseVal = Math.round(peakRelease.dam_release_m3s);

  // Header Legend Pill: Release
  const releasePillText = `Release Peak: ${peakReleaseVal.toLocaleString()} m³/s (${peakRelease.hour.toFixed(0)}h)`;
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
  const inflowPillText = `Inflow Peak: ${peakInflowVal.toLocaleString()} m³/s (${peakInflow.hour.toFixed(0)}h)`;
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

function showImage(state, image) {
  state.image = image;
  if (!state.entity) {
    const r = state.manifest.rectangle_degrees;
    state.entity = state.viewer.entities.add({
      name: 'Aji IV interpolated flood estimate',
      rectangle: {
        coordinates: Cesium.Rectangle.fromDegrees(r.west, r.south, r.east, r.north),
        material: new Cesium.ImageMaterialProperty({
          image: new Cesium.CallbackProperty(() => state.image, false),
          transparent: true
        })
      }
    });
  }
  state.entity.show = true;
  setFloodplainFrame(image, state.manifest.rectangle_degrees);
  if (state.metrics?.serverState) el('floodplainStatus').textContent = `Supplied HEC-RAS scenario ${state.metrics.serverState.scenarioId} · model hour ${(state.frame * .5).toFixed(1)}`;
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
    const image = renderDepths(state, items, frame);
    state.hydro = weightedHydrographs(items);
    state.renderedKey = key;
    state.pendingKey = null;
    showImage(state, image);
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
    if (state.entity) state.entity.show = false;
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
  if (state.entity && !state.viewer.isDestroyed()) state.viewer.entities.remove(state.entity);
  setFloodplainFrame(null, null);
  el('floodTimeControls').hidden = true;
}

export async function loadInundationLayer(viewer, dam) {
  clearInundationLayer();
  if (!viewer || dam?.id !== 'aji4') return;
  const state = {
    viewer, manifest: null, paths: null, metrics: null, plan: null, hydro: null,
    frame: 20, followRun: true, image: null, entity: null,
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
    state.paths = meshPaths(await meshResponse.json(), state.manifest);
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
