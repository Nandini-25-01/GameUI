import { gameRequest } from './serverSimulation.js';
let catalogue = null;
export async function initTrainingStory() {
  const select = document.getElementById('trainingFlood');
  if (catalogue) return;
  catalogue = await gameRequest('/scenarios');
  select.replaceChildren(...catalogue.events.map(event => {
    const option = document.createElement('option');
    option.value = event.id; option.textContent = `${event.id} · ${event.description}`;
    option.selected = event.id === 'S303';
    return option;
  }));
}
export function trainingFlood() { return document.getElementById('trainingFlood').value || 'S303'; }
export function updateTrainingStory(metrics) {
  const s = metrics.serverState;
  document.getElementById('trainingStory').hidden = !s;
  document.getElementById('gameControlDeck').dataset.serverMode = String(Boolean(s));
  for (const id of ['durationSelect', 'durationLabel', 'toggleDateModeBtn']) {
    const element = document.getElementById(id);
    if (element) element.style.display = s ? 'none' : '';
  }
  const duration = document.getElementById('durationSelect');
  if (s && !duration.querySelector('[data-training]')) {
    const option = new Option('Full scenario · hours 10–90', '80'); option.dataset.training = 'true'; duration.add(option); duration.value = '80';
  } else if (!s) { duration.querySelector('[data-training]')?.remove(); if (!duration.value) duration.value = '4'; }
  const gateBox = document.querySelector('.gate-control-box');
  if (gateBox) { gateBox.hidden = false; gateBox.style.display = ''; }
  const presets = document.querySelector('.preset-group');
  if (presets) presets.style.display = s ? 'none' : '';
  const hint = document.getElementById('gateSettingsHint');
  if (hint) { hint.hidden = !s; hint.style.display = s ? 'block' : 'none'; }
  const gateTitle = document.querySelector('.gate-title');
  if (gateTitle) gateTitle.textContent = s ? 'Gate setting' : 'Radial Spillway Gate Opening';
  const dates = document.getElementById('dateControlDeck');
  if (dates) dates.style.display = s ? 'none' : '';
  document.querySelector('#impactCard h2').textContent = 'Settings';
  const label = document.querySelector('.score-label');
  if (label) label.textContent = s ? 'Population exposed ≥ 0.1 m' : 'Downstream Casualties';
  for (const id of ['toggleDateModeBtn', 'durationSelect']) {
    const element = document.getElementById(id); if (element) element.disabled = Boolean(s);
  }
  document.querySelectorAll('.preset-btn').forEach(button => { button.disabled = Boolean(s); });
  const knob = document.getElementById('gateKnob');
  if (knob) { knob.style.pointerEvents = s ? 'none' : ''; knob.setAttribute('aria-disabled', String(Boolean(s))); }
  if (!s) return;
  document.getElementById('trainingMessage').textContent = s.phase === 'OBSERVATION'
    ? 'Choose gate groups, then execute your decision.'
    : s.phase === 'RESOLUTION' ? 'Decision locked during playback.' : 'Scenario complete.';
  document.getElementById('trainingClock').textContent = `${s.scenarioId} · Hour ${s.modelHour.toFixed(1)} / 90`;
  const select = document.getElementById('trainingFlood'); select.disabled = s.phase !== 'OBSERVATION';
  const groups = document.getElementById('trainingGateGroups');
  groups.disabled = s.phase !== 'OBSERVATION' || Boolean(metrics.serverError);
  if (groups !== document.activeElement) groups.value = String(s.gateGroups);
  const f = metrics.forecast;
  drawForecast(f);
  document.getElementById('trainingForecast').textContent = f
    ? `Forecast peak ~${Math.round(f.peakM3s).toLocaleString('en-IN')} m³/s · ${f.hoursToPeak.toFixed(0)} hours after scenario start` : '';
  const error = document.getElementById('trainingError');
  error.textContent = metrics.serverError || '';
  error.hidden = !metrics.serverError;
  document.getElementById('trainingReconnect').hidden = !metrics.serverError;
}

export function renderExposure(metrics) {
  const s = metrics.serverState;
  if (!s) return false;
  document.getElementById('fatalityTotal').textContent = `${Math.round(s.exposedPopulation).toLocaleString('en-IN')} exposed`;
  document.getElementById('fatalityTime').textContent = `Model hour ${s.modelHour.toFixed(1)} · threshold ≥ ${s.thresholdM} m`;
  const chart = document.getElementById('fatalityChart'); chart.hidden = true;
  const list = document.getElementById('fatalityVillageList');
  const key = `${s.scenarioId}:${s.frame}`;
  if (list.dataset.exposureKey !== key) {
    list.dataset.exposureKey = key; list.replaceChildren();
    for (const v of s.villages) {
      const row = document.createElement('button'); row.type = 'button'; row.className = 'fatality-village'; row.dataset.villageId = v.id;
      row.textContent = `${v.name}: ${Math.round(v.exposedPopulation).toLocaleString('en-IN')} exposed · ${Math.round(v.unknownPopulation).toLocaleString('en-IN')} outside coverage`;
      list.append(row);
    }
  }
  const paragraphs = document.querySelectorAll('#impactValues > p');
  if (paragraphs[0]) paragraphs[0].textContent = `${Math.round(s.unknownPopulation).toLocaleString('en-IN')} estimated residents outside model coverage.`;
  if (paragraphs[1]) paragraphs[1].textContent = 'Evacuation and fatalities are not modelled.';
  return true;
}

export function renderTrainingDebrief(metrics) {
  const s = metrics.serverState;
  if (!s) return false;
  const modal = document.getElementById('gameOverModal'); modal.classList.remove('hidden');
  document.getElementById('goTitle').textContent = 'Scenario complete — decision review';
  document.getElementById('goSubtitle').textContent = 'Comparison uses the same flood event and covered population. Reservoir safety, evacuation and fatalities are not assessed.';
  document.getElementById('goScoreLabel').textContent = 'Peak simultaneous exposed population ≥ 0.1 m';
  document.getElementById('goScore').textContent = Math.round(s.peakExposedPopulation).toLocaleString('en-IN');
  const grade = document.getElementById('goGrade');
  if (grade) grade.textContent = s.comparison.map(c => `${c.gateGroups} group(s): ${Math.round(c.peakExposedPopulation).toLocaleString('en-IN')}`).join(' · ');
  return true;
}

let forecastKey = null;
function drawForecast(forecast) {
  if (!forecast || forecastKey === forecast) return;
  forecastKey = forecast;
  const canvas = document.getElementById('trainingForecastChart');
  const ctx = canvas.getContext('2d');
  const w = canvas.width, h = canvas.height;
  ctx.clearRect(0, 0, w, h); ctx.fillStyle = '#0a202e'; ctx.fillRect(0, 0, w, h);
  const max = Math.max(1, ...forecast.points.map(p => p.inflowM3s));
  ctx.strokeStyle = '#7dd3fc'; ctx.lineWidth = 3; ctx.beginPath();
  forecast.points.forEach((p, i) => {
    const x = 40 + (p.hour - 10) / 80 * (w - 55), y = h - 25 - p.inflowM3s / max * (h - 45);
    if (i) ctx.lineTo(x, y); else ctx.moveTo(x, y);
  }); ctx.stroke(); ctx.fillStyle = '#dbeafe'; ctx.font = '14px sans-serif';
  ctx.fillText('10 h', 8, h - 5); ctx.fillText('90 h', w - 40, h - 5);
  ctx.fillText(`${Math.round(max).toLocaleString()} m³/s`, 10, 16);
  canvas.setAttribute('aria-label', `Prototype inflow forecast: peak ${Math.round(forecast.peakM3s)} cubic metres per second at hour ${forecast.peakHour}`);
}
