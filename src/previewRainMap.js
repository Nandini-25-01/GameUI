import { isPointInCatchment } from './catchmentGeometry.js';

const CSS_W = 300;
const CSS_H = 360;
const DPR = typeof window !== 'undefined' ? Math.min(window.devicePixelRatio || 1, 2) : 1;
const BUF_W = CSS_W * DPR;
const BUF_H = CSS_H * DPR;
const PAD_X = 18 * DPR;
const PAD_TOP = 24 * DPR;
const PAD_BOTTOM = 18 * DPR;

let canvas = null;
let ctx = null;
let dam = null;
let catchmentGeometry = null;
let ring = null;
let bbox = null;
let cosLat = 1;
let renderScale = 1;
let offsetX = 0;
let offsetY = 0;
let placementActive = false;
let selectedArea = null;
let callbacks = {};
const tileCache = new Map();

export function initPreviewRainMap(selectedDam, geometry, options = {}) {
  destroyPreviewRainMap();
  canvas = document.getElementById('previewRainMapCanvas');
  if (!canvas || !geometry?.coordinates?.length) return false;

  dam = selectedDam;
  catchmentGeometry = geometry;
  ring = geometry.coordinates;
  callbacks = options;
  canvas.width = BUF_W;
  canvas.height = BUF_H;
  ctx = canvas.getContext('2d');

  initializeProjection();
  canvas.addEventListener('click', handleMapClick);
  canvas.addEventListener('keydown', handleMapKeydown);
  render();
  prefetchSatelliteTiles();

  const instruction = document.getElementById('previewMapInstruction');
  if (instruction) instruction.textContent = 'Choose Make it rain, then tap inside the boundary.';
  return true;
}

export function setPreviewRainMapPlacement(active) {
  placementActive = Boolean(active);
  document.getElementById('previewSideMap')?.classList.toggle('placing', placementActive);
  const instruction = document.getElementById('previewMapInstruction');
  if (instruction) {
    instruction.textContent = placementActive
      ? 'Tap the catchment where you want the local shower.'
      : selectedArea
        ? 'Rain is limited to the highlighted area.'
        : 'Choose Make it rain, then tap inside the boundary.';
  }
}

export function setPreviewRainMapSelection(longitude, latitude, radiusKm) {
  selectedArea = { longitude, latitude, radiusKm };
  setPreviewRainMapPlacement(false);
  render();
}

export function destroyPreviewRainMap() {
  if (canvas) {
    canvas.removeEventListener('click', handleMapClick);
    canvas.removeEventListener('keydown', handleMapKeydown);
  }
  document.getElementById('previewSideMap')?.classList.remove('placing');
  canvas = null;
  ctx = null;
  dam = null;
  catchmentGeometry = null;
  ring = null;
  bbox = null;
  selectedArea = null;
  placementActive = false;
  callbacks = {};
}

function handleMapKeydown(event) {
  if ((event.key === 'Enter' || event.key === ' ') && placementActive) {
    event.preventDefault();
    if (!dam?.coordinates) return;
    selectLocation(dam.coordinates.longitude, dam.coordinates.latitude);
  }
}

function handleMapClick(event) {
  if (!placementActive || !canvas || !bbox) return;
  const rect = canvas.getBoundingClientRect();
  const x = (event.clientX - rect.left) * (BUF_W / rect.width);
  const y = (event.clientY - rect.top) * (BUF_H / rect.height);
  const longitude = bbox.minLon + ((x - offsetX) / renderScale) / cosLat;
  const latitude = bbox.maxLat - (y - offsetY) / renderScale;
  selectLocation(longitude, latitude);
}

function selectLocation(longitude, latitude) {
  if (!isPointInCatchment(catchmentGeometry, longitude, latitude)) {
    callbacks.onInvalid?.();
    return;
  }
  callbacks.onSelect?.({ longitude, latitude });
}

function initializeProjection() {
  let minLon = Infinity;
  let maxLon = -Infinity;
  let minLat = Infinity;
  let maxLat = -Infinity;

  for (const [longitude, latitude] of ring) {
    minLon = Math.min(minLon, longitude);
    maxLon = Math.max(maxLon, longitude);
    minLat = Math.min(minLat, latitude);
    maxLat = Math.max(maxLat, latitude);
  }

  const spanLon = Math.max(0.01, maxLon - minLon);
  const spanLat = Math.max(0.01, maxLat - minLat);
  minLon -= spanLon * 0.07;
  maxLon += spanLon * 0.07;
  minLat -= spanLat * 0.07;
  maxLat += spanLat * 0.07;
  bbox = { minLon, maxLon, minLat, maxLat };

  cosLat = Math.cos(((minLat + maxLat) / 2) * Math.PI / 180);
  const geoW = (maxLon - minLon) * cosLat;
  const geoH = maxLat - minLat;
  const availableW = BUF_W - PAD_X * 2;
  const availableH = BUF_H - PAD_TOP - PAD_BOTTOM;
  renderScale = Math.min(availableW / geoW, availableH / geoH);
  offsetX = PAD_X + (availableW - geoW * renderScale) / 2;
  offsetY = PAD_TOP + (availableH - geoH * renderScale) / 2;
}

function project(longitude, latitude) {
  return {
    x: offsetX + (longitude - bbox.minLon) * cosLat * renderScale,
    y: offsetY + (bbox.maxLat - latitude) * renderScale
  };
}

function render() {
  if (!ctx || !ring || !bbox) return;
  ctx.clearRect(0, 0, BUF_W, BUF_H);
  ctx.fillStyle = '#07101c';
  ctx.fillRect(0, 0, BUF_W, BUF_H);

  drawSatelliteTiles();
  drawOutsideMask();
  if (selectedArea) drawSelectedRainArea();
  drawBoundary();
  drawDamMarker();
  drawNorthArrow();
}

function drawPolygonPath() {
  const points = ring.map(([longitude, latitude]) => project(longitude, latitude));
  ctx.beginPath();
  ctx.moveTo(points[0].x, points[0].y);
  for (let index = 1; index < points.length; index++) {
    ctx.lineTo(points[index].x, points[index].y);
  }
  ctx.closePath();
}

function drawOutsideMask() {
  ctx.save();
  ctx.beginPath();
  ctx.rect(0, 0, BUF_W, BUF_H);
  const points = ring.map(([longitude, latitude]) => project(longitude, latitude));
  ctx.moveTo(points[0].x, points[0].y);
  for (let index = 1; index < points.length; index++) ctx.lineTo(points[index].x, points[index].y);
  ctx.closePath();
  ctx.fillStyle = 'rgba(2, 6, 14, 0.68)';
  ctx.fill('evenodd');
  ctx.restore();
}

function drawSelectedRainArea() {
  const center = project(selectedArea.longitude, selectedArea.latitude);
  const radiusPx = (selectedArea.radiusKm / 111.32) * renderScale;

  ctx.save();
  drawPolygonPath();
  ctx.clip();
  ctx.beginPath();
  ctx.arc(center.x, center.y, radiusPx, 0, Math.PI * 2);
  ctx.fillStyle = 'rgba(56, 189, 248, 0.34)';
  ctx.fill();
  ctx.strokeStyle = '#7dd3fc';
  ctx.lineWidth = 2 * DPR;
  ctx.setLineDash([5 * DPR, 4 * DPR]);
  ctx.stroke();
  ctx.restore();
}

function drawBoundary() {
  ctx.save();
  drawPolygonPath();
  ctx.strokeStyle = '#e0f2fe';
  ctx.lineWidth = 2 * DPR;
  ctx.shadowColor = 'rgba(56, 189, 248, 0.75)';
  ctx.shadowBlur = 5 * DPR;
  ctx.stroke();
  ctx.restore();
}

function drawDamMarker() {
  if (!dam?.coordinates) return;
  const point = project(dam.coordinates.longitude, dam.coordinates.latitude);
  const size = 7 * DPR;
  ctx.save();
  ctx.beginPath();
  ctx.moveTo(point.x, point.y - size);
  ctx.lineTo(point.x + size * 0.86, point.y + size * 0.55);
  ctx.lineTo(point.x - size * 0.86, point.y + size * 0.55);
  ctx.closePath();
  ctx.fillStyle = '#f97316';
  ctx.fill();
  ctx.strokeStyle = '#fff';
  ctx.lineWidth = DPR;
  ctx.stroke();
  ctx.restore();
}

function drawNorthArrow() {
  const x = BUF_W - 18 * DPR;
  const y = 18 * DPR;
  ctx.save();
  ctx.fillStyle = '#fff';
  ctx.font = `700 ${9 * DPR}px sans-serif`;
  ctx.textAlign = 'center';
  ctx.fillText('N', x, y + 13 * DPR);
  ctx.beginPath();
  ctx.moveTo(x, y - 6 * DPR);
  ctx.lineTo(x - 3.5 * DPR, y + 1 * DPR);
  ctx.lineTo(x + 3.5 * DPR, y + 1 * DPR);
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}

function lonToTile(longitude, zoom) {
  return Math.floor((longitude + 180) / 360 * 2 ** zoom);
}

function latToTile(latitude, zoom) {
  const radians = latitude * Math.PI / 180;
  return Math.floor((1 - Math.log(Math.tan(radians) + 1 / Math.cos(radians)) / Math.PI) / 2 * 2 ** zoom);
}

function tileToLon(x, zoom) {
  return x / 2 ** zoom * 360 - 180;
}

function tileToLat(y, zoom) {
  const value = Math.PI - 2 * Math.PI * y / 2 ** zoom;
  return 180 / Math.PI * Math.atan(0.5 * (Math.exp(value) - Math.exp(-value)));
}

function getZoom() {
  const span = Math.max(bbox.maxLon - bbox.minLon, bbox.maxLat - bbox.minLat);
  if (span > 4) return 7;
  if (span > 1.2) return 8;
  if (span > 0.5) return 9;
  if (span < 0.15) return 12;
  return 10;
}

function getTileRange() {
  const zoom = getZoom();
  return {
    zoom,
    minX: lonToTile(bbox.minLon, zoom),
    maxX: lonToTile(bbox.maxLon, zoom),
    minY: latToTile(bbox.maxLat, zoom),
    maxY: latToTile(bbox.minLat, zoom)
  };
}

function prefetchSatelliteTiles() {
  if (!bbox) return;
  const range = getTileRange();
  for (let x = range.minX; x <= range.maxX; x++) {
    for (let y = range.minY; y <= range.maxY; y++) {
      const key = `${range.zoom}/${y}/${x}`;
      if (tileCache.has(key)) continue;
      const image = new Image();
      image.crossOrigin = 'anonymous';
      image.onload = () => {
        tileCache.set(key, image);
        render();
      };
      image.onerror = () => tileCache.set(key, null);
      image.src = `https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/${range.zoom}/${y}/${x}`;
    }
  }
}

function drawSatelliteTiles() {
  const range = getTileRange();
  ctx.save();
  ctx.filter = 'brightness(0.72) contrast(1.15) saturate(0.82)';
  for (let x = range.minX; x <= range.maxX; x++) {
    for (let y = range.minY; y <= range.maxY; y++) {
      const image = tileCache.get(`${range.zoom}/${y}/${x}`);
      if (!image?.complete || image.naturalWidth <= 0) continue;
      const northwest = project(tileToLon(x, range.zoom), tileToLat(y, range.zoom));
      const southeast = project(tileToLon(x + 1, range.zoom), tileToLat(y + 1, range.zoom));
      ctx.drawImage(image, northwest.x, northwest.y, southeast.x - northwest.x, southeast.y - northwest.y);
    }
  }
  ctx.restore();
}
