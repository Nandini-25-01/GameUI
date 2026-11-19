import * as Cesium from 'cesium';

let layer = null;
let version = 0;
let selectionHandler = null;

function status(message) {
  const element = document.getElementById('populationGridStatus');
  if (element) element.textContent = message;
}

export function clearPopulationGrid(viewer) {
  version++;
  selectionHandler?.destroy();
  selectionHandler = null;
  const detail = document.getElementById('populationCellDetail');
  if (detail) detail.textContent = 'Enable the layer, then click a shaded cell to inspect it.';
  if (layer && viewer && !viewer.isDestroyed()) viewer.dataSources.remove(layer, true);
  layer = null;
  const controls = document.getElementById('populationGridControls');
  if (controls) controls.hidden = true;
}

export async function loadPopulationGrid(viewer, dam) {
  clearPopulationGrid(viewer);
  const current = version;
  const controls = document.getElementById('populationGridControls');
  const button = document.getElementById('togglePopulationGridBtn');
  if (!viewer || !dam.populationGridUrl) return;
  controls.hidden = false;
  button.disabled = true;
  button.textContent = 'Show population distribution';
  button.setAttribute('aria-pressed', 'false');
  status('Loading population cells…');
  try {
    const response = await fetch(dam.populationGridUrl);
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const grid = await response.json();
    if (current !== version) return;
    const source = new Cesium.CustomDataSource('Meta/CIESIN population distribution');
    const cellProperties = new Map(grid.features.map(f => [f.id, f.properties]));
    const maximum = Math.max(...grid.features.map(f => f.properties.population));
    for (const feature of grid.features) {
      const p = feature.properties;
      const ring = feature.geometry.coordinates[0];
      source.entities.add({ id: p.cellId,
        name: `${p.villageName} · population cell`,
        description: `Meta/CIESIN HRSL v1.5.2<br>Estimated residents: ${p.population.toFixed(2)}<br>Cell: ${p.cellId}<br>Reference year unspecified. Approximately 30 m cell, not an individual household.`,
        polygon: { hierarchy: Cesium.Cartesian3.fromDegreesArray(ring.flat()),
          material: Cesium.Color.fromCssColorString('#fbbf24').withAlpha(0.2 + 0.65 * Math.sqrt(p.population / maximum)),
          heightReference: Cesium.HeightReference.CLAMP_TO_GROUND,
          classificationType: Cesium.ClassificationType.TERRAIN }
      });
    }
    source.show = false;
    await viewer.dataSources.add(source);
    if (current !== version) { viewer.dataSources.remove(source, true); return; }
    layer = source;
    selectionHandler = new Cesium.ScreenSpaceEventHandler(viewer.scene.canvas);
    selectionHandler.setInputAction(event => {
      if (!source.show) return;
      const entity = viewer.scene.drillPick(event.position).map(hit => hit.id)
        .find(candidate => candidate && source.entities.contains(candidate));
      let cell = entity && cellProperties.get(entity.id);
      // Terrain classification can be obscured by another map layer when picking.
      if (!cell) {
        const ray = viewer.camera.getPickRay(event.position);
        const ground = (ray && viewer.scene.globe.pick(ray, viewer.scene))
          || viewer.camera.pickEllipsoid(event.position, viewer.scene.globe.ellipsoid);
        if (ground) {
          const location = Cesium.Cartographic.fromCartesian(ground);
          const lon = Cesium.Math.toDegrees(location.longitude);
          const lat = Cesium.Math.toDegrees(location.latitude);
          cell = grid.features.find(feature => {
            const ring = feature.geometry.coordinates[0];
            return lon >= ring[0][0] && lon < ring[1][0]
              && lat <= ring[0][1] && lat > ring[2][1];
          })?.properties;
        }
      }
      const detail = document.getElementById('populationCellDetail');
      if (cell && detail) detail.textContent = `${cell.villageName} · ${cell.population.toFixed(2)} estimated residents · ${cell.cellId}. Reference year unspecified.`;
    }, Cesium.ScreenSpaceEventType.LEFT_CLICK);
    button.disabled = false;
    button.onclick = () => {
      source.show = !source.show;
      button.textContent = source.show ? 'Hide population distribution' : 'Show population distribution';
      button.setAttribute('aria-pressed', String(source.show));
      viewer.scene.requestRender();
    };
    status(`${grid.features.length.toLocaleString('en-IN')} populated cells · approximately 30 m · Meta/CIESIN. Brighter cells contain more estimated residents.`);
  } catch (error) {
    if (current !== version) return;
    status('Population distribution could not be loaded.');
    console.warn('Population grid:', error);
  }
}
