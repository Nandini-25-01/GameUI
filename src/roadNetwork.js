import * as Cesium from 'cesium';

let roadLayer = null;
let generation = 0;

export function removeRoadNetwork(viewer) {
  generation++;
  if (roadLayer && viewer) viewer.dataSources.remove(roadLayer, true);
  roadLayer = null;
}

export async function loadRoadNetwork(viewer, dam) {
  removeRoadNetwork(viewer);
  const requestGeneration = generation;
  if (!viewer || !dam?.roadsGeoJson) return { available: false, visible: false };
  const response = await fetch(dam.roadsGeoJson);
  if (!response.ok) throw new Error(`Road dataset failed: HTTP ${response.status}`);
  const data = await response.json();
  const layer = await Cesium.GeoJsonDataSource.load(data, {
    clampToGround: true,
    credit: new Cesium.Credit('<a href="https://www.openstreetmap.org/copyright" target="_blank">© OpenStreetMap contributors · ODbL</a>')
  });
  if (generation !== requestGeneration) return { available: false, visible: false };
  layer.name = 'Aji IV mapped road network';
  layer.show = false;
  for (const entity of layer.entities.values) {
    if (!entity.polyline) continue;
    const roadClass = entity.properties?.highway?.getValue();
    const mainRoad = ['trunk', 'primary', 'secondary'].includes(roadClass);
    entity.polyline.width = mainRoad ? 3 : 2;
    entity.polyline.material = Cesium.Color.fromCssColorString(mainRoad ? '#fbbf24' : '#a5f3fc');
  }
  // Adding a data source can be asynchronous; honour dam switches during it.
  await viewer.dataSources.add(layer);
  if (generation !== requestGeneration) {
    viewer.dataSources.remove(layer, true);
    return { available: false, visible: false };
  }
  roadLayer = layer;
  return { available: true, visible: false, wayCount: data.features.length,
    snapshot: data.provenance?.osmBaseTimestamp };
}

export function setRoadNetworkVisible(visible) {
  if (!roadLayer) return false;
  roadLayer.show = Boolean(visible);
  return roadLayer.show;
}
