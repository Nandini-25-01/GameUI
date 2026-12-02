/**
 * hydroMapPanel.js
 * ----------------------------------------------------------------------------
 * Localized precipitation map for the active dam.
 *
 * Only data-backed geography is drawn: satellite imagery, the supplied
 * catchment polygon, the dam's configured coordinates, and the one randomly
 * selected storm cell used by the live simulation.
 * ----------------------------------------------------------------------------
 */
import { zeroBasedTicks } from './chartAxes.js';

// ── State ───────────────────────────────────────────────────────────────────
let _canvas = null;
let _ctx = null;
let _dam = null;
let _catchmentRing = null;      // Array of [lon, lat]
let _bbox = null;               // { minLon, maxLon, minLat, maxLat }
let _currentIntensityMmHr = 65; // Live rainfall intensity
let _dailyPrecipitationMm = 0;
let _selectedDate = null;
let _precipitationRecords = [];
let _latestMetrics = {};
let _domFingerprint = '';
let _liveDateStr = 'Awaiting observation';
let _rainArea = null;           // { longitude, latitude, radiusKm }
let _onRainAreaFocus = null;

// Canvas display & buffer dimensions (retina 2x resolution)
const CSS_W = 360;
const CSS_H = 460;
const DPR = typeof window !== 'undefined' ? Math.min(window.devicePixelRatio || 2, 2) : 2;
const BUF_W = CSS_W * DPR;
const BUF_H = CSS_H * DPR;

// Padding inside map area
const PAD_TOP = 40 * DPR;
const PAD_BOTTOM = 36 * DPR;
const PAD_SIDE = 24 * DPR;

// Projection variables
let _renderScale = 1;
let _cosLat = 1;
let _offsetX = 0;
let _offsetY = 0;

// Satellite Tile Cache
const _tileCache = new Map(); // key -> HTMLImageElement

// ── Public API ──────────────────────────────────────────────────────────────

/**
 * Initialize the side map panel for the active dam.
 * @param {object} dam – entry from DAMS_DATA
 */
export async function initHydroMapPanel(dam, options = {}) {
  if (!dam) return;
  _dam = dam;
  _catchmentRing = null;
  _bbox = null;
  _selectedDate = null;
  _dailyPrecipitationMm = 0;
  _precipitationRecords = [];
  _latestMetrics = {};
  _currentIntensityMmHr = 0;
  _liveDateStr = 'Awaiting observation';
  _rainArea = null;
  _onRainAreaFocus = typeof options.onRainAreaFocus === 'function'
    ? options.onRainAreaFocus
    : null;

  _canvas = document.getElementById('hydroMapCanvas');
  if (!_canvas) return;

  _canvas.width = BUF_W;
  _canvas.height = BUF_H;
  _canvas.style.width = '100%';
  _canvas.style.height = 'auto';
  _canvas.style.cursor = _onRainAreaFocus ? 'pointer' : 'default';
  _canvas.tabIndex = _onRainAreaFocus ? 0 : -1;
  _canvas.title = _onRainAreaFocus ? 'Open the active rain cell in the 3D view' : '';
  _canvas.onclick = () => {
    if (_rainArea && _onRainAreaFocus) _onRainAreaFocus({ ..._rainArea });
  };
  _canvas.onkeydown = (event) => {
    if (!_rainArea || !_onRainAreaFocus || (event.key !== 'Enter' && event.key !== ' ')) return;
    event.preventDefault();
    _onRainAreaFocus({ ..._rainArea });
  };
  _ctx = _canvas.getContext('2d');

  _domFingerprint = '';
  _updatePanelDom();

  // Load Catchment GeoJSON
  const geoJsonUrl = dam.catchmentGeoJson || `/data/${dam.id}/catchment.geojson`;
  try {
    await _loadCatchmentGeoJson(geoJsonUrl);
  } catch (err) {
    console.warn('[HydroMap] Catchment boundary unavailable; no synthetic fallback will be drawn:', err);
  }

  // Initialize only the supplied catchment geometry and satellite tiles.
  _initProjection();
  _domFingerprint = '';
  _updatePanelDom();
  _prefetchSatelliteTiles();
  _renderMap();
}

/**
 * Update live hydrologic metrics from simulation loop.
 * @param {object} metrics – simulation telemetry metrics
 */
export function updateHydroMapPanel(metrics) {
  if (!metrics) return;
  _latestMetrics = metrics;

  if (metrics.rainIntensity !== undefined) {
    const parsed = parseFloat(metrics.rainIntensity);
    _currentIntensityMmHr = isNaN(parsed) ? 0 : parsed;
  } else if (metrics.dailyPrecipitationMm !== undefined && metrics.dailyPrecipitationMm > 0) {
    _currentIntensityMmHr = metrics.dailyPrecipitationMm / 8.0;
  }

  if (metrics.dailyPrecipitationMm !== undefined) {
    _dailyPrecipitationMm = Math.max(0, Number(metrics.dailyPrecipitationMm) || 0);
  }

  if (metrics.selectedDate) {
    _selectedDate = metrics.selectedDate;
    _liveDateStr = `${metrics.selectedDate} · daily`;
  } else if (metrics.isDateMode === false) {
    _selectedDate = null;
    _liveDateStr = 'Live simulation';
  }

  _updatePanelDom(metrics);
  _renderMap();
}

/**
 * Set explicit date string for date-mode playback.
 */
export function setHydroMapDate(dateStr, mmDay, options = {}) {
  _selectedDate = dateStr || null;
  _liveDateStr = dateStr ? `${dateStr} · daily` : 'Live simulation';
  _dailyPrecipitationMm = Math.max(0, Number(mmDay) || 0);

  if (Number.isFinite(options.intensityMmHr)) {
    _currentIntensityMmHr = Math.max(0, options.intensityMmHr);
  }

  if (Array.isArray(options.records)) {
    _precipitationRecords = options.records
      .filter(record => record && record.date)
      .map(record => ({
        date: record.date,
        precipitation_mm: Math.max(0, Number(record.precipitation_mm) || 0)
      }));
  }

  _domFingerprint = '';
  _updatePanelDom({
    ..._latestMetrics,
    isDateMode: true,
    selectedDate: dateStr,
    dailyPrecipitationMm: _dailyPrecipitationMm,
    rainIntensity: _currentIntensityMmHr
  });
  _renderMap();
}

/**
 * Keep the map heatmap aligned with the random storm cell used by 3D rain.
 */
export function setHydroMapRainArea(area) {
  const longitude = Number(area?.longitude);
  const latitude = Number(area?.latitude);
  const radiusKm = Number(area?.radiusKm);
  const isUserPlaced = Boolean(area?.isUserPlaced);

  _rainArea = Number.isFinite(longitude)
    && Number.isFinite(latitude)
    && Number.isFinite(radiusKm)
    && radiusKm > 0
    ? { longitude, latitude, radiusKm, isUserPlaced }
    : null;

  _domFingerprint = '';
  _updatePanelDom();
  _renderMap();
}

// ── Side-panel telemetry ────────────────────────────────────────────────────

function _setText(id, value) {
  const element = document.getElementById(id);
  if (element) element.textContent = value;
}

function _formatNumber(value, maximumFractionDigits = 0) {
  return Number(value || 0).toLocaleString('en-IN', { maximumFractionDigits });
}

function _intensityDescriptor(intensity) {
  if (intensity <= 0) return { label: 'Dry', icon: '○', className: 'dry' };
  if (intensity < 10) return { label: 'Light', icon: '●', className: 'dry' };
  if (intensity < 40) return { label: 'Moderate', icon: '●', className: 'heavy' };
  if (intensity < 75) return { label: 'Heavy', icon: '▲', className: 'heavy' };
  if (intensity < 100) return { label: 'Severe', icon: '▲', className: '' };
  return { label: 'Cloudburst', icon: '◆', className: '' };
}

function _getSelectedRecordIndex() {
  if (!_selectedDate || !_precipitationRecords.length) return -1;
  return _precipitationRecords.findIndex(record => record.date === _selectedDate);
}

function _getPrecipitationWindow() {
  const selectedIndex = _getSelectedRecordIndex();
  if (selectedIndex >= 0) {
    const startIndex = Math.max(0, Math.min(selectedIndex - 3, _precipitationRecords.length - 7));
    return _precipitationRecords.slice(startIndex, startIndex + 7);
  }

  return [];
}

function _getAntecedentRainfall() {
  const selectedIndex = _getSelectedRecordIndex();
  if (selectedIndex < 0) return 0;
  return _precipitationRecords
    .slice(Math.max(0, selectedIndex - 3), selectedIndex)
    .reduce((total, record) => total + record.precipitation_mm, 0);
}

function _formatChartDate(dateStr) {
  const parts = String(dateStr || '').split('-').map(Number);
  if (parts.length !== 3 || parts.some(Number.isNaN)) return dateStr || '—';
  return new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'short', timeZone: 'UTC' })
    .format(new Date(Date.UTC(parts[0], parts[1] - 1, parts[2])));
}

function _renderPrecipitationTrend() {
  const container = document.getElementById('hydroTrendBars');
  if (!container) return;

  const records = _getPrecipitationWindow();
  container.replaceChildren();

  if (!records.length) {
    const empty = document.createElement('div');
    empty.className = 'hydro-panel-sub';
    empty.textContent = _selectedDate
      ? `No rainfall record for ${_selectedDate}`
      : 'Select a historical date to view the rainfall window';
    container.appendChild(empty);
    _setText('hydroTrendRange', 'Daily basin mean');
    container.setAttribute('aria-label', empty.textContent);
    return;
  }

  const ticks = zeroBasedTicks(Math.max(...records.map(record => record.precipitation_mm)), { intervals: 3 });
  const maximum = ticks.at(-1);
  const yLabel = document.createElement('div');
  yLabel.className = 'hydro-trend-axis-label';
  yLabel.textContent = 'Daily basin rainfall (mm)';
  const plot = document.createElement('div');
  plot.className = 'hydro-trend-plot';
  plot.style.gridTemplateColumns = `repeat(${records.length}, minmax(0, 1fr))`;
  const grid = document.createElement('div');
  grid.className = 'hydro-trend-grid';
  for (const tick of ticks) {
    const line = document.createElement('div');
    line.className = 'hydro-trend-tick';
    line.style.bottom = `${tick / maximum * 100}%`;
    const label = document.createElement('span');
    label.textContent = _formatNumber(tick, 3);
    line.append(label);
    grid.append(line);
  }
  plot.append(grid);
  const spokenValues = [];

  records.forEach(record => {
    const day = document.createElement('div');
    day.className = `hydro-trend-day${record.date === _selectedDate ? ' selected' : ''}`;
    day.title = `${record.date}: ${record.precipitation_mm.toFixed(1)} mm`;

    const amount = document.createElement('span');
    amount.className = 'hydro-trend-amount';
    amount.textContent = `${record.precipitation_mm.toFixed(1)}`;

    const column = document.createElement('span');
    column.className = 'hydro-trend-column';
    column.style.height = `${record.precipitation_mm / maximum * 100}%`;
    column.append(amount);
    const track = document.createElement('div');
    track.className = 'hydro-trend-track';
    track.append(column);

    const label = document.createElement('span');
    label.className = 'hydro-trend-label';
    label.textContent = _formatChartDate(record.date);

    day.append(track, label);
    plot.append(day);
    spokenValues.push(`${record.date}: ${record.precipitation_mm.toFixed(1)} millimetres`);
  });

  const xLabel = document.createElement('div');
  xLabel.className = 'hydro-trend-axis-label hydro-trend-x-label';
  xLabel.textContent = 'Date';
  container.append(yLabel, plot, xLabel);

  const first = records[0];
  const last = records[records.length - 1];
  _setText('hydroTrendRange', records.length > 1
    ? `${_formatChartDate(first.date)}–${_formatChartDate(last.date)}`
    : _formatChartDate(first.date));
  container.setAttribute('aria-label', `Daily basin rainfall by date. ${spokenValues.join('; ')}`);
}

function _updatePanelDom(metrics = _latestMetrics) {
  if (!_dam) return;

  const dailyTotal = metrics.isDateMode
    ? Math.max(0, Number(metrics.dailyPrecipitationMm ?? _dailyPrecipitationMm) || 0)
    : Math.max(0, _dailyPrecipitationMm);
  const intensity = Math.max(0, Number(metrics.rainIntensity ?? _currentIntensityMmHr) || 0);
  const areaKm2 = Number(_dam.catchmentAreaKm2) || 0;
  const antecedent = _getAntecedentRainfall();
  const descriptor = _intensityDescriptor(intensity);
  const fingerprint = [
    _dam.id,
    metrics.isDateMode,
    _selectedDate,
    dailyTotal.toFixed(1),
    Math.round(intensity),
    _precipitationRecords.length,
    _rainArea?.longitude?.toFixed(4) || 'none',
    _rainArea?.latitude?.toFixed(4) || 'none',
    _rainArea?.radiusKm?.toFixed(1) || 'none'
  ].join('|');

  if (fingerprint === _domFingerprint) return;
  _domFingerprint = fingerprint;

  _setText('hydroMapTitle', _dam.name || _dam.alias || 'Active dam');
  _setText('hydroMapSub', `${_dam.river || 'River basin'} · ${_dam.location || 'Catchment'}`);
  _setText('hydroLiveTime', _liveDateStr);
  _setText('hydroDataMode', metrics.isDateMode
    ? (_rainArea?.isUserPlaced ? 'Historical intensity · Selected rain area' : 'Historical intensity · simulated location')
    : (_rainArea?.isUserPlaced ? 'Selected rain area' : 'Simulation storm cell'));
  _setText('hydroMapCaption', _rainArea
    ? (_rainArea.isUserPlaced
        ? `Selected rain area · ${_formatNumber(_rainArea.radiusKm, 1)} km radius`
        : `Random storm cell · ${_formatNumber(_rainArea.radiusKm, 1)} km radius`)
    : `Catchment · ${_formatNumber(areaKm2, 1)} km²`);
  _setText('hydro24hTotal', `${dailyTotal.toFixed(1)} mm`);
  _setText('hydroPeakIntensity', `${Math.round(intensity)} mm/h`);
  _setText('hydroAntecedentRain', `${antecedent.toFixed(1)} mm`);

  const badge = document.getElementById('hydroMapStormBadge');
  if (badge) {
    badge.className = `storm-badge-live${descriptor.className ? ` ${descriptor.className}` : ''}`;
    badge.textContent = `${descriptor.icon} ${descriptor.label} · ${Math.round(intensity)} mm/h`;
  }

  const canvas = document.getElementById('hydroMapCanvas');
  if (canvas) {
    const stormLabel = _rainArea?.isUserPlaced ? 'A selected rain area' : 'A random storm cell';
    canvas.setAttribute(
      'aria-label',
      _rainArea
        ? `${_dam.name} localized precipitation heatmap. ${stormLabel} with a ${_rainArea.radiusKm.toFixed(1)} kilometre radius has ${descriptor.label.toLowerCase()} rainfall at ${Math.round(intensity)} millimetres per hour and ${dailyTotal.toFixed(1)} millimetres in 24 hours. Activate the map to view the rain cell in 3D.`
        : `${_dam.name} catchment map. No storm cell is active.`
    );
  }

  _renderPrecipitationTrend();
}

// ── GeoJSON Loading & Projection ────────────────────────────────────────────

async function _loadCatchmentGeoJson(url) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const data = await res.json();

  for (const feature of data.features) {
    const g = feature.geometry;
    if (!g) continue;
    if (g.type === 'Polygon') {
      _catchmentRing = g.coordinates[0];
      break;
    }
    if (g.type === 'MultiPolygon') {
      _catchmentRing = g.coordinates[0][0];
      break;
    }
  }

  if (!_catchmentRing || _catchmentRing.length < 3) {
    throw new Error('No valid polygon ring in GeoJSON');
  }
}

function _initProjection() {
  if (!_catchmentRing || _catchmentRing.length === 0) return;

  let minLon = Infinity, maxLon = -Infinity, minLat = Infinity, maxLat = -Infinity;
  for (const [lon, lat] of _catchmentRing) {
    if (lon < minLon) minLon = lon;
    if (lon > maxLon) maxLon = lon;
    if (lat < minLat) minLat = lat;
    if (lat > maxLat) maxLat = lat;
  }

  // Also include dam coordinates in bbox
  if (_dam?.coordinates) {
    const { longitude: dLon, latitude: dLat } = _dam.coordinates;
    if (dLon < minLon) minLon = dLon;
    if (dLon > maxLon) maxLon = dLon;
    if (dLat < minLat) minLat = dLat;
    if (dLat > maxLat) maxLat = dLat;
  }

  // Add 10% breathing buffer around bounds
  const spanLon = (maxLon - minLon) || 0.05;
  const spanLat = (maxLat - minLat) || 0.05;
  minLon -= spanLon * 0.08;
  maxLon += spanLon * 0.08;
  minLat -= spanLat * 0.08;
  maxLat += spanLat * 0.08;

  _bbox = { minLon, maxLon, minLat, maxLat };

  _cosLat = Math.cos(((_bbox.minLat + _bbox.maxLat) / 2) * (Math.PI / 180));
  const geoW = (_bbox.maxLon - _bbox.minLon) * _cosLat;
  const geoH = (_bbox.maxLat - _bbox.minLat);

  const availW = BUF_W - PAD_SIDE * 2;
  const availH = BUF_H - PAD_TOP - PAD_BOTTOM;

  _renderScale = Math.min(availW / (geoW || 0.01), availH / (geoH || 0.01));
  const renderW = geoW * _renderScale;
  const renderH = geoH * _renderScale;

  _offsetX = PAD_SIDE + (availW - renderW) / 2;
  _offsetY = PAD_TOP + (availH - renderH) / 2;

}

/**
 * Project Geographic [lon, lat] → Canvas Buffer Coordinates {x, y}
 */
function _project(lon, lat) {
  if (!_bbox) return { x: BUF_W / 2, y: BUF_H / 2 };
  const normX = ((lon - _bbox.minLon) * _cosLat) * _renderScale;
  // Higher latitude (North) → lower Y (top of canvas)
  const normY = (_bbox.maxLat - lat) * _renderScale;
  return {
    x: _offsetX + normX,
    y: _offsetY + normY
  };
}

// ── Satellite Tile Fetcher ──────────────────────────────────────────────────

function _lon2tile(lon, zoom) {
  return Math.floor((lon + 180) / 360 * Math.pow(2, zoom));
}
function _lat2tile(lat, zoom) {
  const rad = lat * Math.PI / 180;
  return Math.floor((1 - Math.log(Math.tan(rad) + 1 / Math.cos(rad)) / Math.PI) / 2 * Math.pow(2, zoom));
}
function _tile2lon(x, z) {
  return x / Math.pow(2, z) * 360 - 180;
}
function _tile2lat(y, z) {
  const n = Math.PI - 2 * Math.PI * y / Math.pow(2, z);
  return 180 / Math.PI * Math.atan(0.5 * (Math.exp(n) - Math.exp(-n)));
}

async function _prefetchSatelliteTiles() {
  if (!_bbox) return;

  // Choose zoom level based on latitude span (typically z=10 or 11)
  const span = Math.max(_bbox.maxLon - _bbox.minLon, _bbox.maxLat - _bbox.minLat);
  let zoom = 11;
  if (span > 1.2) zoom = 9;
  else if (span > 0.5) zoom = 10;
  else if (span < 0.15) zoom = 12;

  const minX = _lon2tile(_bbox.minLon, zoom);
  const maxX = _lon2tile(_bbox.maxLon, zoom);
  const minY = _lat2tile(_bbox.maxLat, zoom); // Note: higher lat is smaller tile Y
  const maxY = _lat2tile(_bbox.minLat, zoom);

  const tilesToLoad = [];
  for (let x = minX; x <= maxX; x++) {
    for (let y = minY; y <= maxY; y++) {
      tilesToLoad.push({ x, y, z: zoom });
    }
  }

  // Load each tile
  tilesToLoad.forEach(tile => {
    const key = `${tile.z}/${tile.y}/${tile.x}`;
    if (_tileCache.has(key)) return;

    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      _tileCache.set(key, img);
      _renderMap();
    };
    img.onerror = () => {
      // Fallback to empty on error
      _tileCache.set(key, null);
    };
    // ArcGIS World Imagery (Satellite)
    img.src = `https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/${tile.z}/${tile.y}/${tile.x}`;
  });
}

// ── Main Render Frame ───────────────────────────────────────────────────────

function _renderMap() {
  const ctx = _ctx;
  if (!ctx) return;
  ctx.save();
  ctx.clearRect(0, 0, BUF_W, BUF_H);

  // 1. Dark Base Background
  ctx.fillStyle = '#060b14';
  ctx.fillRect(0, 0, BUF_W, BUF_H);

  if (!_bbox || !_catchmentRing) {
    ctx.fillStyle = '#38bdf8';
    ctx.font = `${12 * DPR}px sans-serif`;
    ctx.textAlign = 'center';
    ctx.fillText('Catchment boundary unavailable', BUF_W / 2, BUF_H / 2);
    ctx.restore();
    return;
  }

  // 2. Satellite Basemap Tiles (Rendered over the area)
  _drawSatelliteTiles(ctx);

  // 3. Dark Outer Vignette (Dims terrain outside catchment so watershed pops)
  _drawCatchmentVignette(ctx);

  // 4. Heatmap for the random storm cell driving the live rain system
  _drawCatchmentRainfallLayer(ctx);

  // 5. Supplied watershed boundary
  _drawWatershedBoundary(ctx);

  // 6. Configured dam coordinates
  _drawDamMarker(ctx);

  // 7. North indicator
  _drawCompass(ctx);

  // 8. Rainfall value colour key
  _drawRainfallColorBar(ctx);

  ctx.restore();
}

// ── Layer Rendering Helpers ─────────────────────────────────────────────────

/**
 * Draw cached satellite imagery tiles onto canvas.
 */
function _drawSatelliteTiles(ctx) {
  if (!_bbox) return;

  const span = Math.max(_bbox.maxLon - _bbox.minLon, _bbox.maxLat - _bbox.minLat);
  let zoom = 11;
  if (span > 1.2) zoom = 9;
  else if (span > 0.5) zoom = 10;
  else if (span < 0.15) zoom = 12;

  const minX = _lon2tile(_bbox.minLon, zoom);
  const maxX = _lon2tile(_bbox.maxLon, zoom);
  const minY = _lat2tile(_bbox.maxLat, zoom);
  const maxY = _lat2tile(_bbox.minLat, zoom);

  ctx.save();
  // Filter: slightly contrast and dark grade the satellite tiles
  ctx.filter = 'brightness(0.72) contrast(1.18) saturate(0.85)';

  for (let x = minX; x <= maxX; x++) {
    for (let y = minY; y <= maxY; y++) {
      const key = `${zoom}/${y}/${x}`;
      const img = _tileCache.get(key);
      if (img && img.complete && img.naturalWidth > 0) {
        // Tile geographic bounds
        const tileW = _tile2lon(x, zoom);
        const tileE = _tile2lon(x + 1, zoom);
        const tileN = _tile2lat(y, zoom);
        const tileS = _tile2lat(y + 1, zoom);

        const nw = _project(tileW, tileN);
        const se = _project(tileE, tileS);

        const dw = se.x - nw.x;
        const dh = se.y - nw.y;

        ctx.drawImage(img, nw.x, nw.y, dw, dh);
      }
    }
  }

  ctx.restore();
}

/**
 * Dim area outside the catchment boundary so the watershed basin illuminates.
 */
function _drawCatchmentVignette(ctx) {
  const pts = _catchmentRing.map(([lon, lat]) => _project(lon, lat));
  if (pts.length < 3) return;

  ctx.save();
  // Draw full canvas then cut out the catchment polygon (even-odd winding)
  ctx.beginPath();
  ctx.rect(0, 0, BUF_W, BUF_H);

  // Inverse cutout
  ctx.moveTo(pts[0].x, pts[0].y);
  for (let i = 1; i < pts.length; i++) {
    ctx.lineTo(pts[i].x, pts[i].y);
  }
  ctx.closePath();

  ctx.fillStyle = 'rgba(4, 9, 20, 0.65)';
  ctx.fill('evenodd');

  ctx.restore();
}

/**
 * Draw the simulation's random rain cell as a radial heatmap. The catchment
 * clips the gradient so the visual never implies rain outside the watershed.
 */
function _drawCatchmentRainfallLayer(ctx) {
  if (!_rainArea) return;

  const pts = _catchmentRing.map(([lon, lat]) => _project(lon, lat));
  if (pts.length < 3) return;

  const center = _project(_rainArea.longitude, _rainArea.latitude);
  const radiusPx = Math.max(4 * DPR, (_rainArea.radiusKm / 111.32) * _renderScale);
  const rain = _currentIntensityMmHr;

  ctx.save();
  ctx.beginPath();
  ctx.moveTo(pts[0].x, pts[0].y);
  for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i].x, pts[i].y);
  ctx.closePath();
  ctx.clip();

  if (rain >= 1.0) {
    let color = '6, 182, 212';
    if (rain >= 200) color = '168, 85, 247';
    else if (rain >= 100) color = '236, 72, 153';
    else if (rain >= 50) color = '239, 68, 68';
    else if (rain >= 20) color = '249, 115, 22';
    else if (rain >= 10) color = '234, 179, 8';
    else if (rain >= 5) color = '34, 197, 94';

    const heat = ctx.createRadialGradient(
      center.x,
      center.y,
      0,
      center.x,
      center.y,
      radiusPx
    );
    heat.addColorStop(0, `rgba(${color}, 0.88)`);
    heat.addColorStop(0.35, `rgba(${color}, 0.72)`);
    heat.addColorStop(0.7, `rgba(${color}, 0.36)`);
    heat.addColorStop(1, `rgba(${color}, 0)`);
    ctx.fillStyle = heat;
    ctx.fillRect(
      center.x - radiusPx,
      center.y - radiusPx,
      radiusPx * 2,
      radiusPx * 2
    );

    // Dashed boundary ring outlining the active rain area
    ctx.beginPath();
    ctx.arc(center.x, center.y, radiusPx, 0, Math.PI * 2);
    ctx.strokeStyle = `rgba(${color}, 0.85)`;
    ctx.lineWidth = 1.6 * DPR;
    ctx.setLineDash([4 * DPR, 3 * DPR]);
    ctx.stroke();
  } else {
    // Soft outline for dry/low rain so the placed area remains visible
    ctx.beginPath();
    ctx.arc(center.x, center.y, radiusPx, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(56, 189, 248, 0.14)';
    ctx.fill();
    ctx.strokeStyle = 'rgba(56, 189, 248, 0.75)';
    ctx.lineWidth = 1.6 * DPR;
    ctx.setLineDash([4 * DPR, 3 * DPR]);
    ctx.stroke();
  }

  ctx.restore();
}

/**
 * Watershed Boundary Line (Crisp white glowing border).
 */
function _drawWatershedBoundary(ctx) {
  const pts = _catchmentRing.map(([lon, lat]) => _project(lon, lat));
  if (pts.length < 3) return;

  ctx.save();
  ctx.beginPath();
  ctx.moveTo(pts[0].x, pts[0].y);
  for (let i = 1; i < pts.length; i++) {
    ctx.lineTo(pts[i].x, pts[i].y);
  }
  ctx.closePath();

  // Pure white border with crisp glow, exactly like reference photo
  ctx.strokeStyle = '#ffffff';
  ctx.lineWidth = 2.4 * DPR;
  ctx.shadowColor = 'rgba(255, 255, 255, 0.85)';
  ctx.shadowBlur = 6 * DPR;
  ctx.stroke();

  ctx.restore();
}

/**
 * Dam Location Marker (Orange Triangle & Name).
 */
function _drawDamMarker(ctx) {
  if (!_dam?.coordinates) return;
  const { longitude: dLon, latitude: dLat } = _dam.coordinates;
  const { x, y } = _project(dLon, dLat);

  ctx.save();

  // Orange Triangle Icon (▲)
  const size = 9 * DPR;
  ctx.beginPath();
  ctx.moveTo(x, y - size);
  ctx.lineTo(x + size * 0.86, y + size * 0.5);
  ctx.lineTo(x - size * 0.86, y + size * 0.5);
  ctx.closePath();

  ctx.fillStyle = '#f97316';
  ctx.shadowColor = 'rgba(249, 115, 22, 0.85)';
  ctx.shadowBlur = 8 * DPR;
  ctx.fill();

  ctx.strokeStyle = '#ffffff';
  ctx.lineWidth = 1.5 * DPR;
  ctx.stroke();

  // Dam Label Callout (e.g. "North Ridge Dam" / "Aji 4 Dam")
  const damLabel = _dam.name || 'Dam Spillway';
  ctx.font = `bold ${10.5 * DPR}px sans-serif`;
  ctx.fillStyle = '#ffffff';
  ctx.textAlign = 'left';
  ctx.shadowColor = 'rgba(0, 0, 0, 0.9)';
  ctx.shadowBlur = 5 * DPR;
  ctx.fillText(damLabel, x + 12 * DPR, y + 3 * DPR);

  ctx.restore();
}

/**
 * Vertical "Rainfall · mm/h" Scale Bar in top-left corner.
 */
function _drawRainfallColorBar(ctx) {
  ctx.save();

  const startX = 14 * DPR;
  const startY = 16 * DPR;
  const barW = 8 * DPR;
  const barH = 100 * DPR;

  // Title: "Rainfall · mm/h"
  ctx.font = `bold ${8.5 * DPR}px sans-serif`;
  ctx.fillStyle = '#ffffff';
  ctx.textAlign = 'left';
  ctx.shadowColor = 'rgba(0, 0, 0, 0.8)';
  ctx.shadowBlur = 4 * DPR;
  ctx.fillText('Rainfall · mm/h', startX, startY);

  const barTopY = startY + 8 * DPR;

  // Vertical Color Bar Gradient
  const grad = ctx.createLinearGradient(0, barTopY, 0, barTopY + barH);
  grad.addColorStop(0.00, '#a855f7'); // 200+ (Purple)
  grad.addColorStop(0.18, '#ec4899'); // 100 (Magenta)
  grad.addColorStop(0.36, '#ef4444'); // 50 (Red)
  grad.addColorStop(0.54, '#f97316'); // 20 (Orange)
  grad.addColorStop(0.72, '#eab308'); // 10 (Yellow)
  grad.addColorStop(0.88, '#22c55e'); // 5 (Green)
  grad.addColorStop(1.00, '#06b6d4'); // 1 (Cyan/Blue)

  ctx.fillStyle = grad;
  ctx.beginPath();
  ctx.roundRect(startX, barTopY, barW, barH, 3 * DPR);
  ctx.fill();

  ctx.strokeStyle = 'rgba(255, 255, 255, 0.3)';
  ctx.lineWidth = 1 * DPR;
  ctx.stroke();

  // Numerical scale tick labels to the right of bar
  const labels = [
    { t: '200+', p: 0.02 },
    { t: '100',  p: 0.18 },
    { t: '50',   p: 0.36 },
    { t: '20',   p: 0.54 },
    { t: '10',   p: 0.72 },
    { t: '5',    p: 0.88 },
    { t: '1',    p: 0.98 }
  ];

  ctx.font = `600 ${7.5 * DPR}px sans-serif`;
  ctx.fillStyle = 'rgba(241, 245, 249, 0.9)';
  ctx.textAlign = 'left';

  labels.forEach(l => {
    const ly = barTopY + barH * l.p + 3 * DPR;
    ctx.fillText(l.t, startX + barW + 5 * DPR, ly);
  });

  ctx.restore();
}

/**
 * Compass north indicator.
 */
function _drawCompass(ctx) {
  ctx.save();

  // North indicator ('N' arrow in upper-right)
  const nX = BUF_W - 22 * DPR;
  const nY = 24 * DPR;

  ctx.font = `bold ${10 * DPR}px sans-serif`;
  ctx.fillStyle = '#ffffff';
  ctx.textAlign = 'center';
  ctx.shadowColor = 'rgba(0,0,0,0.8)';
  ctx.shadowBlur = 4 * DPR;
  ctx.fillText('N', nX, nY + 14 * DPR);

  // Arrowhead pointing up
  ctx.beginPath();
  ctx.moveTo(nX, nY - 8 * DPR);
  ctx.lineTo(nX - 4 * DPR, nY);
  ctx.lineTo(nX + 4 * DPR, nY);
  ctx.closePath();
  ctx.fillStyle = '#ffffff';
  ctx.fill();

  ctx.strokeStyle = '#ffffff';
  ctx.lineWidth = 1.4 * DPR;
  ctx.beginPath();
  ctx.moveTo(nX, nY - 6 * DPR);
  ctx.lineTo(nX, nY + 4 * DPR);
  ctx.stroke();

  ctx.restore();
}
