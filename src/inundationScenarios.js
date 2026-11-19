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

function updateTimeControls(state) {
  el('floodTimeSlider').disabled = Boolean(state.metrics?.serverState);
  const timeLabel = el('floodTimeControls').querySelector('label');
  if (timeLabel) timeLabel.textContent = state.metrics?.serverState ? 'Reference scenario time' : 'Estimated flood time';
  el('floodTimeSlider').value = state.frame;
  el('floodTimeHour').textContent = `Hour ${(state.frame * state.manifest.time_step_hours).toFixed(1)}`;
  el('floodFollowBtn').textContent = state.followRun ? 'Following run' : 'Follow run';
  el('floodFollowBtn').setAttribute('aria-pressed', String(state.followRun));
  const row = state.hydro?.[state.frame];
  const current = state.renderedKey === `${state.plan?.key}@${state.frame}`;
  el('floodTimeSummary').textContent = row && current
    ? `Scenario inflow ${Math.round(row.reservoir_inflow_m3s).toLocaleString()} m³/s · release ${Math.round(row.dam_release_m3s).toLocaleString()} m³/s${state.plan?.flowClamped ? ' · inflow beyond supplied range' : ''}`
    : 'Calculating flood estimate…';
  drawHydrograph(state);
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
  const left = 48, right = width - 16, top = 20, bottom = height - 35;
  const maxFlow = Math.max(1, ...rows.map(row => Math.max(row.reservoir_inflow_m3s, row.dam_release_m3s)));
  const minHour = state.manifest.recommended_start_hour;
  const maxHour = state.manifest.last_hour;
  const x = hour => left + (hour - minHour) / (maxHour - minHour) * (right - left);
  const y = flow => bottom - flow / maxFlow * (bottom - top);
  ctx.strokeStyle = '#35556a'; ctx.lineWidth = 2;
  ctx.beginPath(); ctx.moveTo(left, top); ctx.lineTo(left, bottom); ctx.lineTo(right, bottom); ctx.stroke();
  for (const [key, color] of [['reservoir_inflow_m3s', '#38bdf8'], ['dam_release_m3s', '#fbbf24']]) {
    ctx.beginPath(); ctx.strokeStyle = color; ctx.lineWidth = 4;
    rows.filter(row => row.hour >= minHour).forEach((row, index) => {
      if (index === 0) ctx.moveTo(x(row.hour), y(row[key]));
      else ctx.lineTo(x(row.hour), y(row[key]));
    });
    ctx.stroke();
  }
  ctx.strokeStyle = '#fff'; ctx.lineWidth = 2;
  ctx.beginPath(); ctx.moveTo(x(state.frame * state.manifest.time_step_hours), top);
  ctx.lineTo(x(state.frame * state.manifest.time_step_hours), bottom); ctx.stroke();
  ctx.fillStyle = '#dbeafe'; ctx.font = '18px sans-serif';
  ctx.fillText('10 h', left, height - 8);
  ctx.fillText('90 h', right - 42, height - 8);
  ctx.fillStyle = '#38bdf8'; ctx.fillText('Inflow', left + 20, top + 20);
  ctx.fillStyle = '#fbbf24'; ctx.fillText('Release', left + 110, top + 20);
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
