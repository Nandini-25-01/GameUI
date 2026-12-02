import { gameRequest } from './serverSimulation.js';
import { drawChartAxes, timeTicks, zeroBasedTicks } from './chartAxes.js';

const number = new Intl.NumberFormat('en-IN', { maximumFractionDigits: 1 });
const previewElement = id => document.getElementById(id);
let area = null;
let requestVersion = 0;
let previewEnabled = false;
let onForecast;
let onClear;

export async function enableHBVPreview() {
  previewEnabled = true;
  const version = ++requestVersion;
  const picker = previewElement('previewHBVEvent');
  const status = previewElement('previewInflowStatus');
  previewElement('landscapePreview').classList.add('hbv-preview');
  previewElement('previewInflow').hidden = false;
  status.textContent = 'Loading storms…';
  try {
    const data = await gameRequest('/hbv/scenarios');
    if (version !== requestVersion) return;
    const options = data.events.map(event => new Option(event.label, event.id));
    if (data.supportsCustomStorms) options.push(new Option('Custom rain cell', 'custom'));
    if (!options.length) {
      status.textContent = 'The HBV storm package is unavailable.';
      return;
    }
    picker.replaceChildren(...options);
    picker.value = data.defaultEvent ?? options[0].value;
    previewElement('previewHBVPicker').hidden = false;
    void loadForecast();
  } catch {
    if (version === requestVersion) status.textContent = 'Could not load the HBV preview.';
  }
}

export function initPreviewInflow(callbacks) {
  ({ onForecast, onClear } = callbacks);
  previewElement('previewHBVEvent').addEventListener('change', loadForecast);
  const form = previewElement('previewInflowForm');
  form.addEventListener('submit', event => {
    event.preventDefault();
    void loadForecast();
  });
  form.addEventListener('input', () => {
    requestVersion++;
    onClear();
    hideForecast();
    previewElement('previewInflowStatus').textContent = '';
  });
}

export function resetPreviewInflow() {
  requestVersion++;
  previewEnabled = false;
  area = null;
  onClear?.();
  previewElement('landscapePreview').classList.remove('hbv-preview');
  previewElement('previewHBVEvent').replaceChildren();
  previewElement('previewHBVPicker').hidden = true;
  previewElement('previewInflow').hidden = true;
  previewElement('previewInflowForm').reset();
  previewElement('previewInflowForm').hidden = true;
  hideForecast();
  previewElement('previewInflowStatus').textContent = '';
}

function hideForecast() {
  previewElement('previewInflowSummary').hidden = true;
  previewElement('previewInflowChart').hidden = true;
  previewElement('previewInflowModel').textContent = '';
}

export function forecastPreviewRain({ longitude, latitude, radiusKm }) {
  area = { longitude, latitude, radiusKm };
  void loadForecast();
}

export function updatePreviewInflow(forecast, sample) {
  const peak = number.format(forecast.peakM3s);
  const peakHour = number.format(forecast.hoursToPeak);
  previewElement('previewInflowLabel').textContent = sample ? 'Dam inflow' : 'Peak dam inflow';
  previewElement('previewInflowValue').textContent = sample ? number.format(sample.inflowM3s) : peak;
  previewElement('previewInflowTiming').textContent = sample
    ? `Hour ${number.format(sample.hour - forecast.startHour)} · Peak ${peak} m³/s at ${peakHour} h`
    : forecast.peakM3s > 0 ? `${peakHour} h after rain starts` : 'No runoff';
  previewElement('previewInflowSummary').hidden = false;
}

async function loadForecast() {
  const event = previewElement('previewHBVEvent').value;
  if (!previewEnabled || !event) return;
  const version = ++requestVersion;
  const form = previewElement('previewInflowForm');
  const status = previewElement('previewInflowStatus');
  const chart = previewElement('previewInflowChart');
  const note = previewElement('previewInflowModel');
  const custom = event === 'custom';
  onClear();
  hideForecast();
  form.hidden = !custom || !area;
  if (custom && !area) {
    status.textContent = 'Place rain on the map to estimate inflow.';
    return;
  }
  if (custom && !form.reportValidity()) {
    status.textContent = 'Enter a valid intensity and duration.';
    return;
  }
  status.textContent = 'Calculating inflow…';
  try {
    const scenario = `/hbv/scenarios/${encodeURIComponent(event)}`;
    let result;
    if (custom) {
      result = await gameRequest('/hbv/from-rainfall', {
        ...area,
        intensityMmHr: form.elements.intensityMmHr.valueAsNumber,
        durationHours: form.elements.durationHours.valueAsNumber
      });
    } else {
      result = area ? await gameRequest(`${scenario}/preview`, area) : await gameRequest(scenario);
    }
    if (version !== requestVersion) return;
    status.textContent = '';
    note.textContent = custom ? 'HBV median · 10th–90th percentile band' : 'HBV · basin-wide storm';
    drawForecast(chart, result);
    chart.hidden = false;
    updatePreviewInflow(result);
    if (result.runoffPath?.length > 1) onForecast(result);
  } catch (error) {
    if (version !== requestVersion) return;
    status.textContent = 'HBV hydrograph unavailable.';
    console.warn('Preview rainfall forecast:', error);
  }
}

function drawForecast(canvas, forecast) {
  const ctx = canvas.getContext('2d');
  const { width, height } = canvas;
  const { startHour, endHour } = forecast;
  const stormPoints = forecast.points.filter(point => point.hour >= startHour && point.hour <= endHour);
  const scalePeak = Math.max(0, ...stormPoints.map(p => Math.max(p.inflowM3s, p.p90M3s ?? 0)));

  ctx.fillStyle = '#0a202e';
  ctx.fillRect(0, 0, width, height);
  const { x: elapsedX, y } = drawChartAxes(ctx, {
    left: 66, right: width - 32, top: 32, bottom: height - 49,
    xTicks: timeTicks(0, Math.max(1, endHour - startHour)),
    yTicks: zeroBasedTicks(scalePeak),
    xLabel: 'Time since rain started (h)',
    yLabel: 'Dam inflow (m³/s)'
  });
  const x = hour => elapsedX(hour - startHour);

  if (stormPoints[0]?.p90M3s !== undefined) {
    ctx.beginPath();
    stormPoints.forEach((p, i) => i ? ctx.lineTo(x(p.hour), y(p.p90M3s)) : ctx.moveTo(x(p.hour), y(p.p90M3s)));
    stormPoints.slice().reverse().forEach(p => ctx.lineTo(x(p.hour), y(p.p10M3s)));
    ctx.closePath(); ctx.fillStyle = '#7dd3fc36'; ctx.fill();
  }
  ctx.strokeStyle = '#7dd3fc';
  ctx.lineWidth = 2.5;
  ctx.beginPath();
  stormPoints.forEach(({ hour, inflowM3s }, index) => {
    if (index === 0) ctx.moveTo(x(hour), y(inflowM3s));
    else ctx.lineTo(x(hour), y(inflowM3s));
  });
  ctx.stroke();

  if (forecast.peakM3s > 0 && forecast.peakHour >= startHour && forecast.peakHour <= endHour) {
    ctx.beginPath();
    ctx.fillStyle = '#fbbf24';
    ctx.arc(x(forecast.peakHour), y(forecast.peakM3s), 4, 0, 2 * Math.PI);
    ctx.fill();
  }
  canvas.setAttribute('aria-label', forecast.peakM3s === 0
    ? 'Predicted inflow hydrograph with no storm runoff'
    : `Predicted inflow hydrograph with a peak of ${number.format(forecast.peakM3s)} cubic metres per second after ${number.format(forecast.hoursToPeak)} hours`);
}
