import { gameRequest } from './serverSimulation.js';
import { peakExposureSummary } from './trainingPresentation.js';
import { drawChartAxes, timeTicks, zeroBasedTicks } from './chartAxes.js';
let catalogueRequest = null;
const eventNames = {
  S053: 'Small monsoon flood', S156: 'Moderate monsoon flood', S303: 'Large monsoon flood',
  R049: 'Two rainfall bursts', R026: 'Prolonged high inflow', R037: 'Three inflow peaks',
  V043: 'Very large flood', R004: 'Sharp inflow peak', R086: 'Reference flood pattern', V028: 'Extreme design flood'
};
export function loadTrainingEvents() {
  catalogueRequest ??= gameRequest('/scenarios').then(({ events }) => {
    const select = document.getElementById('trainingFlood');
    select.append(...events.map(event => {
      const option = new Option(`${eventNames[event.id] || event.description} · practice`, event.id);
      option.title = `${event.id} · ${event.description}`;
      return option;
    }));
  }).catch(error => {
    catalogueRequest = null;
    throw error;
  });
  return catalogueRequest;
}
export function trainingFlood() {
  const value = document.getElementById('trainingFlood').value;
  return !value || value === 'challenge' ? null : value;
}
export function updateTrainingStory(metrics) {
  const s = metrics.serverState;
  document.getElementById('trainingStory').hidden = !s;
  document.getElementById('trainingConnection').hidden = !s || !metrics.serverError;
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
  if (hint) { hint.hidden = !s; hint.style.display = s ? 'block' : 'none';
    hint.textContent = metrics.knobLocked ? 'Decision locked for playback.' : 'Turn the knob or use ← → to choose.'; }
  const gateTitle = document.querySelector('.gate-title');
  if (gateTitle) gateTitle.textContent = s ? 'Your gate decision' : 'Radial Spillway Gate Opening';
  const dates = document.getElementById('dateControlDeck');
  if (dates) dates.style.display = s ? 'none' : '';
  document.getElementById('impactMetricLabel').textContent = s ? 'Estimated residents in flooded areas' : 'Game fatalities';
  const label = document.querySelector('.score-label');
  if (label) label.textContent = s ? 'Population exposed ≥ 0.1 m' : 'Downstream Casualties';
  for (const id of ['toggleDateModeBtn', 'durationSelect']) {
    const element = document.getElementById(id); if (element) element.disabled = Boolean(s);
  }
  document.querySelectorAll('.preset-btn').forEach(button => { button.disabled = Boolean(s); });
  const knob = document.getElementById('gateKnob');
  if (knob) {
    const locked = Boolean(s && metrics.knobLocked);
    knob.style.pointerEvents = locked ? 'none' : '';
    knob.setAttribute('aria-disabled', String(locked));
    knob.setAttribute('aria-label', s ? 'Gate setting, three modelled positions' : 'Gate opening');
    knob.setAttribute('aria-valuemin', s ? '1' : '0');
    knob.setAttribute('aria-valuemax', s ? '3' : '100');
    knob.setAttribute('aria-valuenow', String(s ? metrics.selectedGateGroups : Math.round(metrics.gatePercent)));
    knob.setAttribute('aria-valuetext', s ? `Setting ${metrics.selectedGateGroups} of 3${locked ? ', locked' : ''}` : `${Math.round(metrics.gatePercent)} percent`);
  }
  if (!s) return;
  const f = metrics.forecast;
  drawForecast(f);
  document.getElementById('forecastPeakValue').textContent = f ? `${range(f.peakRangeM3s ?? [f.peakM3s, f.peakM3s])} m³/s` : '—';
  document.getElementById('forecastPeakTime').textContent = f ? `${range(f.hoursToPeakRange ?? [f.hoursToPeak, f.hoursToPeak])} hours` : '—';
  document.getElementById('trainingOutlookNote').textContent = f?.caseCount
    ? `The shaded range comes from ${f.caseCount} saved cases with similar inflows through hour ${f.asOfHour}.`
    : '';
  document.getElementById('trainingError').textContent = metrics.serverError || '';
}

export function renderExposure(metrics) {
  const s = metrics.serverState;
  if (!s) return false;
  document.getElementById('fatalityTotal').textContent = Math.round(s.exposedPopulation).toLocaleString('en-IN');
  document.getElementById('fatalityTime').textContent = `Model hour ${s.modelHour.toFixed(1)} · threshold ≥ ${s.thresholdM} m`;
  const observing = s.phase === 'OBSERVATION';
  document.getElementById('impactValues').style.display = observing ? 'none' : '';
  document.getElementById('impactIntro').textContent = observing ? 'Village results appear after your decision.' : 'Estimated residents in cells with at least 10 cm of water. This is not a death count.';
  const chart = document.getElementById('fatalityChart'); chart.hidden = true;
  const list = document.getElementById('fatalityVillageList');
  const key = `${s.scenarioId}:${s.frame}`;
  if (list.dataset.exposureKey !== key) {
    list.dataset.exposureKey = key; list.replaceChildren();
    for (const v of s.villages) {
      const row = document.createElement('button'); row.type = 'button'; row.className = 'exposure-village'; row.dataset.villageId = v.id;
      row.innerHTML = '<span class="exposure-row"><span class="exposure-name"></span><strong class="exposure-value"></strong></span><span class="exposure-note"></span>';
      row.querySelector('.exposure-name').textContent = v.name;
      row.querySelector('.exposure-value').textContent = Math.round(v.exposedPopulation).toLocaleString('en-IN');
      row.querySelector('.exposure-note').textContent = v.unknownPopulation ? `${Math.round(v.unknownPopulation).toLocaleString('en-IN')} residents outside model coverage` : 'Estimated residents in flooded cells';
      list.append(row);
    }
  }
  const paragraphs = document.querySelectorAll('#impactValues > p');
  if (paragraphs[0]) paragraphs[0].textContent = `${Math.round(s.unknownPopulation).toLocaleString('en-IN')} estimated residents outside model coverage.`;
  if (paragraphs[1]) paragraphs[1].textContent = 'Evacuation and fatalities are not modelled.';
  return true;
}

const number = value => Math.round(value).toLocaleString('en-IN');
const range = values => values[0] === values[1] ? number(values[0]) : `${number(values[0])}–${number(values[1])}`;

function reviewTable(headers, rows) {
  const wrap = document.createElement('div'); wrap.className = 'training-table-wrap';
  const table = document.createElement('table');
  const head = table.createTHead().insertRow();
  for (const label of headers) { const th = document.createElement('th'); th.scope = 'col'; th.textContent = label; head.append(th); }
  const body = table.createTBody();
  rows.forEach(values => {
    const row = body.insertRow();
    for (const value of values) { const td = row.insertCell(); td.textContent = value; }
  });
  wrap.append(table); return wrap;
}

export function renderTrainingDebrief(metrics) {
  const s = metrics.serverState;
  const review = document.getElementById('trainingDecisionReview');
  const card = document.querySelector('.gameover-card');
  const subtitle = document.getElementById('goSubtitle');
  const grade = document.getElementById('goGrade');
  if (!s) {
    review.hidden = true; card.dataset.training = 'false';
    subtitle.hidden = false; grade.hidden = false;
    return false;
  }
  card.dataset.training = 'true';
  document.getElementById('goTitle').textContent = 'Flood impact';
  subtitle.hidden = true; grade.hidden = true;
  document.getElementById('goScoreLabel').textContent = 'Estimated residents exposed at peak';
  const summary = peakExposureSummary(s);
  document.getElementById('goScore').textContent = summary ? number(summary.total) : '—';
  document.getElementById('restartBtn').textContent = 'Replay this flood';
  review.hidden = false;
  review.replaceChildren();
  review.append(reviewTable(['Village', 'Exposed', 'Outside model'],
    (summary?.rows ?? s.villages).map(v => [v.name, summary ? number(v.exposed) : '—',
      (summary ? v.outsideModel : v.unknownPopulation) === null ? '—' : number(summary ? v.outsideModel : v.unknownPopulation)])));
  return true;
}

let forecastKey = null;
function drawForecast(forecast) {
  const canvas = document.getElementById('trainingForecastChart');
  canvas.hidden = !forecast?.points?.length;
  if (canvas.hidden || forecastKey === forecast) return;
  forecastKey = forecast;
  const ctx = canvas.getContext('2d');
  const w = canvas.width, h = canvas.height;
  ctx.fillStyle = '#0a202e';
  ctx.fillRect(0, 0, w, h);
  const start = forecast.asOfHour ?? forecast.points[0].hour;
  const end = forecast.points.at(-1).hour;
  const maximum = Math.max(...forecast.points.map(p => Math.max(p.inflowM3s, p.maxM3s ?? 0)));
  const { x, y } = drawChartAxes(ctx, {
    left: 66, right: w - 32, top: 32, bottom: h - 49,
    xTicks: timeTicks(start, end > start ? end : start + 1),
    yTicks: zeroBasedTicks(maximum),
    xLabel: 'Model time (h)',
    yLabel: 'Reservoir inflow (m³/s)'
  });
  if (forecast.kind === 'library_outlook') {
    ctx.fillStyle = 'rgba(125, 211, 252, .18)'; ctx.beginPath();
    forecast.points.forEach((p, i) => { if (i) ctx.lineTo(x(p.hour), y(p.maxM3s)); else ctx.moveTo(x(p.hour), y(p.maxM3s)); });
    [...forecast.points].reverse().forEach(p => ctx.lineTo(x(p.hour), y(p.minM3s)));
    ctx.closePath(); ctx.fill();
  }
  ctx.strokeStyle = '#7dd3fc'; ctx.lineWidth = 3; ctx.beginPath();
  forecast.points.forEach((p, i) => {
    if (i) ctx.lineTo(x(p.hour), y(p.inflowM3s)); else ctx.moveTo(x(p.hour), y(p.inflowM3s));
  }); ctx.stroke();
  canvas.setAttribute('aria-label', forecast.kind === 'library_outlook'
    ? `Saved-case inflow range from ${forecast.caseCount} cases, with pointwise middle line. Not a confidence interval.`
    : `Prototype inflow forecast: peak ${Math.round(forecast.peakM3s)} cubic metres per second at hour ${forecast.peakHour}`);
}
