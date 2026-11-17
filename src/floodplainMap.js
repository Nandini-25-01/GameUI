// A local view of the saved Aji IV inundation footprint. The mask has no time
// dimension, so this map deliberately does not track the live game flood state.
let loadVersion = 0;
let floodplainData = null;
let viewMode = 'local';

export function clearFloodplainView() {
  loadVersion++;
  floodplainData = null;
  viewMode = 'local';
  const tab = document.getElementById('tabShowFloodplain');
  if (tab) tab.disabled = true;
  const list = document.getElementById('floodplainVillageList');
  if (list) list.replaceChildren();
  const status = document.getElementById('floodplainStatus');
  if (status) status.textContent = 'Floodplain data unavailable for this dam.';
  const summary = document.getElementById('floodplainSummary');
  if (summary) summary.textContent = 'Checking settlements against the mapped area…';
}

export async function loadFloodplainView(dam, onVillageSelect) {
  clearFloodplainView();
  if (!dam?.inundationGeoJson || !dam?.villagesGeoJson) return;
  const version = loadVersion;
  const status = document.getElementById('floodplainStatus');
  if (status) status.textContent = 'Loading mapped inundation and settlement boundaries…';

  try {
    const [maskResponse, villagesResponse, roadsResponse] = await Promise.all([
      fetch(dam.inundationGeoJson), fetch(dam.villagesGeoJson),
      dam.roadsGeoJson ? fetch(dam.roadsGeoJson).catch(() => null) : Promise.resolve(null)
    ]);
    if (!maskResponse.ok || !villagesResponse.ok) throw new Error('Floodplain data could not be loaded');
    const [mask, villages, roads] = await Promise.all([
      maskResponse.json(), villagesResponse.json(),
      roadsResponse?.ok ? roadsResponse.json() : Promise.resolve(null)
    ]);
    if (version !== loadVersion) return;
    floodplainData = { mask: mask.features || [], villages: villages.features || [],
      roads: roads?.features || [], dam: dam.coordinates };
    document.getElementById('floodplainLocalBtn').onclick = () => setViewMode('local');
    document.getElementById('floodplainFullBtn').onclick = () => setViewMode('full');
    setViewMode('local');
    renderVillageList(floodplainData.mask, floodplainData.villages, onVillageSelect);
    const tab = document.getElementById('tabShowFloodplain');
    if (tab) tab.disabled = false;
  } catch (error) {
    if (version !== loadVersion) return;
    if (status) status.textContent = 'Floodplain data could not be loaded.';
    console.warn('Floodplain view:', error);
  }
}

function setViewMode(mode) {
  viewMode = mode;
  if (!floodplainData) return;
  for (const [id, value] of [['floodplainLocalBtn', 'local'], ['floodplainFullBtn', 'full']]) {
    document.getElementById(id)?.setAttribute('aria-pressed', String(mode === value));
  }
  drawFloodplain(floodplainData.mask, floodplainData.villages, floodplainData.dam, floodplainData.roads);
  const status = document.getElementById('floodplainStatus');
  if (status) status.textContent = mode === 'local'
    ? 'Settlement area · zoomed to include the dam and all four villages.'
    : 'Full footprint · numbered markers locate the villages at this wider scale.';
}

function polygons(geometry) {
  if (geometry?.type === 'Polygon') return [geometry.coordinates];
  if (geometry?.type === 'MultiPolygon') return geometry.coordinates;
  return [];
}

function pointInRing(point, ring) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const a = ring[i], b = ring[j];
    if ((a[1] > point[1]) !== (b[1] > point[1]) &&
        point[0] < (b[0] - a[0]) * (point[1] - a[1]) / (b[1] - a[1]) + a[0]) inside = !inside;
  }
  return inside;
}

function pointInFeature(point, feature) {
  return polygons(feature.geometry).some(rings =>
    pointInRing(point, rings[0]) && !rings.slice(1).some(hole => pointInRing(point, hole))
  );
}

function renderVillageList(mask, villages, onVillageSelect) {
  const list = document.getElementById('floodplainVillageList');
  if (!list) return;
  list.replaceChildren();
  let withinCount = 0;
  for (const [index, village] of villages.entries()) {
    const { id, name, coordinates } = village.properties || {};
    if (!coordinates) continue;
    const withinFootprint = mask.some(feature => pointInFeature([coordinates.longitude, coordinates.latitude], feature));
    if (withinFootprint) withinCount++;
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = `${index + 1}. ${name}`;
    const detail = document.createElement('small');
    detail.textContent = withinFootprint ? 'Centre inside footprint' : 'Centre outside footprint';
    button.append(detail);
    button.addEventListener('click', () => onVillageSelect?.(id));
    list.append(button);
  }
  const summary = document.getElementById('floodplainSummary');
  if (summary) summary.textContent = `${withinCount} of ${villages.length} settlement centres lie inside the saved inundation footprint`;
}

function drawFloodplain(mask, villages, dam, roads) {
  const canvas = document.getElementById('floodplainCanvas');
  const ctx = canvas?.getContext('2d');
  if (!ctx) return;
  const width = canvas.width, height = canvas.height;
  const cosLat = Math.cos(dam.latitude * Math.PI / 180);
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
  const include = ([longitude, latitude]) => {
    const x = longitude * cosLat;
    minX = Math.min(minX, x); maxX = Math.max(maxX, x);
    minY = Math.min(minY, latitude); maxY = Math.max(maxY, latitude);
  };
  include([dam.longitude, dam.latitude]);
  for (const village of villages) {
    const p = village.properties?.coordinates;
    if (p) include([p.longitude, p.latitude]);
  }
  if (viewMode === 'full') {
    for (const feature of mask) {
      for (const poly of polygons(feature.geometry)) for (const ring of poly) for (const p of ring) include(p);
    }
  }
  const padX = Math.max((maxX - minX) * .12, .006);
  const padY = Math.max((maxY - minY) * .12, .006);
  minX -= padX; maxX += padX; minY -= padY; maxY += padY;
  const scale = Math.min((width - 80) / (maxX - minX), (height - 135) / (maxY - minY));
  const centerX = (minX + maxX) / 2, centerY = (minY + maxY) / 2;
  const project = p => [width / 2 + (p[0] * cosLat - centerX) * scale,
    height / 2 - (p[1] - centerY) * scale];

  const land = ctx.createLinearGradient(0, 0, width, height);
  land.addColorStop(0, '#314941'); land.addColorStop(1, '#1b302e');
  ctx.fillStyle = land;
  ctx.fillRect(0, 0, width, height);
  ctx.strokeStyle = 'rgba(207, 224, 210, .1)';
  ctx.lineWidth = 1;
  for (let x = 0; x < width; x += 100) { ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, height); ctx.stroke(); }
  for (let y = 0; y < height; y += 100) { ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(width, y); ctx.stroke(); }

  const trace = feature => {
    ctx.beginPath();
    for (const poly of polygons(feature.geometry)) {
      for (const ring of poly) {
        ring.forEach((point, index) => {
          const [x, y] = project(point);
          if (index === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
        });
        ctx.closePath();
      }
    }
  };

  if (viewMode === 'local') {
    ctx.strokeStyle = 'rgba(235, 240, 231, .4)';
    ctx.lineWidth = 2;
    for (const feature of roads) {
      const line = feature.geometry?.coordinates;
      if (feature.geometry?.type !== 'LineString' || !line?.length) continue;
      ctx.beginPath();
      line.forEach((point, index) => {
        const [x, y] = project(point);
        if (index === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
      });
      ctx.stroke();
    }
  }

  ctx.fillStyle = '#38bdf8';
  for (const feature of mask) { trace(feature); ctx.fill('evenodd'); }

  ctx.fillStyle = 'rgba(251, 191, 36, .12)';
  ctx.strokeStyle = '#fbbf24';
  ctx.lineWidth = viewMode === 'local' ? 3 : 2;
  for (const feature of villages) { trace(feature); ctx.fill('evenodd'); ctx.stroke(); }

  const [damX, damY] = project([dam.longitude, dam.latitude]);
  ctx.beginPath();
  ctx.moveTo(damX, damY - 10); ctx.lineTo(damX + 10, damY);
  ctx.lineTo(damX, damY + 10); ctx.lineTo(damX - 10, damY); ctx.closePath();
  ctx.fillStyle = '#fff'; ctx.fill();
  ctx.strokeStyle = '#102332'; ctx.lineWidth = 3; ctx.stroke();
  if (viewMode === 'local') drawLabel(ctx, 'Aji IV dam', damX + 14, damY + 14, '#e0f2fe');

  for (const [index, village] of villages.entries()) {
    const { name, coordinates } = village.properties || {};
    if (!coordinates) continue;
    const [x, y] = project([coordinates.longitude, coordinates.latitude]);
    ctx.fillStyle = '#fb7185';
    ctx.beginPath(); ctx.arc(x, y, 15, 0, Math.PI * 2); ctx.fill();
    ctx.lineWidth = 3; ctx.strokeStyle = '#fff'; ctx.stroke();
    ctx.font = 'bold 17px sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillStyle = '#17212b'; ctx.fillText(String(index + 1), x, y + 1);
    if (viewMode === 'local') {
      const labelY = y + ({ Morana: 32, Tarana: -38, Madhapar: 32, Balambha: -38 }[name] ?? -38);
      const labelX = x > width * .66 ? x - 138 : x + 19;
      ctx.strokeStyle = '#fda4af'; ctx.lineWidth = 2;
      ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(labelX + 6, labelY + 10); ctx.stroke();
      drawLabel(ctx, name, labelX, labelY, '#fff');
    }
  }

  // North and distance scale keep the two zoom levels easy to compare.
  ctx.fillStyle = '#e2e8f0'; ctx.font = 'bold 21px sans-serif';
  ctx.textAlign = 'center'; ctx.fillText('N', width - 38, 29);
  ctx.beginPath(); ctx.moveTo(width - 38, 37); ctx.lineTo(width - 49, 60);
  ctx.lineTo(width - 38, 54); ctx.lineTo(width - 27, 60); ctx.closePath(); ctx.fill();
  const scaleKm = viewMode === 'local' ? 2 : 10;
  const scalePixels = scaleKm / 111.32 * scale;
  const baseX = 27, baseY = height - 34;
  ctx.strokeStyle = '#fff'; ctx.lineWidth = 4;
  ctx.beginPath(); ctx.moveTo(baseX, baseY); ctx.lineTo(baseX + scalePixels, baseY); ctx.stroke();
  ctx.lineWidth = 2;
  for (const x of [baseX, baseX + scalePixels]) {
    ctx.beginPath(); ctx.moveTo(x, baseY - 8); ctx.lineTo(x, baseY + 8); ctx.stroke();
  }
  ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic'; ctx.font = 'bold 19px sans-serif';
  ctx.fillText(`${scaleKm} km`, baseX, baseY - 12);
}

function drawLabel(ctx, text, x, y, color) {
  ctx.font = 'bold 20px sans-serif';
  ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
  const labelWidth = ctx.measureText(text).width + 20;
  ctx.fillStyle = 'rgba(8, 23, 33, .93)';
  ctx.beginPath(); ctx.roundRect(x, y, labelWidth, 30, 6); ctx.fill();
  ctx.strokeStyle = 'rgba(255, 255, 255, .32)'; ctx.lineWidth = 1; ctx.stroke();
  ctx.fillStyle = color; ctx.fillText(text, x + 10, y + 15);
}
