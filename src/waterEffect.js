import * as Cesium from 'cesium';

/**
 * High Ground Evacuation Shelters for downstream settlements
 */
export const EVACUATION_SHELTERS = [
  {
    id: "shelter-alpha",
    villageId: "alpha",
    name: "Shelter Alpha (Targhadi Plateau)",
    coordinates: { longitude: 70.4890, latitude: 22.7360, height: 250 },
    capacity: 2500,
    elevationLabel: "Elevation: 250m MSL (+38m safe)"
  },
  {
    id: "shelter-beta",
    villageId: "beta",
    name: "Shelter Beta (Paddhari Heights)",
    coordinates: { longitude: 70.4390, latitude: 22.7610, height: 245 },
    capacity: 6500,
    elevationLabel: "Elevation: 245m MSL (+42m safe)"
  },
  {
    id: "shelter-gamma",
    villageId: "gamma",
    name: "Shelter Gamma (Khakhra Safe Ridge)",
    coordinates: { longitude: 70.4180, latitude: 22.7780, height: 240 },
    capacity: 12000,
    elevationLabel: "Elevation: 240m MSL (+45m safe)"
  },
  {
    id: "shelter-delta",
    villageId: "delta",
    name: "Shelter Delta (Rampar Safe Hub)",
    coordinates: { longitude: 70.3920, latitude: 22.8080, height: 235 },
    capacity: 20000,
    elevationLabel: "Elevation: 235m MSL (+50m safe)"
  }
];

/**
 * Main river channel centerline coordinates from Aji 4 Dam to Rampar
 */
const RIVER_CHANNEL_WAYPOINTS = [
  { longitude: 70.4846, latitude: 22.7155, height: 210 }, // Dam spillway mouth
  { longitude: 70.4828, latitude: 22.7180, height: 205 }, // Spillway chute foot
  { longitude: 70.4795, latitude: 22.7215, height: 198 },
  { longitude: 70.4755, latitude: 22.7250, height: 192 },
  { longitude: 70.4720, latitude: 22.7281, height: 186 }, // Targhadi
  { longitude: 70.4660, latitude: 22.7340, height: 180 },
  { longitude: 70.4600, latitude: 22.7400, height: 174 },
  { longitude: 70.4531, latitude: 22.7470, height: 168 }, // Paddhari
  { longitude: 70.4460, latitude: 22.7540, height: 162 },
  { longitude: 70.4390, latitude: 22.7600, height: 156 },
  { longitude: 70.4342, latitude: 22.7659, height: 150 }, // Khakhra
  { longitude: 70.4260, latitude: 22.7740, height: 144 },
  { longitude: 70.4170, latitude: 22.7820, height: 138 },
  { longitude: 70.4090, latitude: 22.7911, height: 130 }  // Rampar
];

/**
 * WaterFlowEffects
 * Visualizes:
 * 1. Spillway gate water jet & discharge torrent
 * 2. Downstream river corridor flood flow
 * 3. District water logging zones with 3-tier depth color coding (Shallow, Moderate, Deep)
 * 4. 3D depth indicators on settlements
 * 5. Emergency evacuation routes leading to elevated relief shelters
 */
export class WaterFlowEffects {
  constructor(viewer) {
    this.viewer = viewer;
    this.initialized = false;
    
    // Entities collections
    this.spillwayJetEntity = null;
    this.riverTorrentEntities = [];
    this.districtInundationEntities = new Map();
    this.depthBadgeEntities = new Map();
    this.evacuationRouteEntities = [];
    this.shelterEntities = [];

    this.currentGatePercent = 15;
    this.currentOutflow = 1275;
    this.animationPhase = 0;
  }

  init(villages) {
    if (this.initialized || !this.viewer) return;
    this.initialized = true;

    this.createSpillwayDischargeVisuals();
    this.createDistrictInundationZones(villages);
    this.createEvacuationRoutesAndShelters(villages);
  }

  /**
   * 1. Spillway Gate Discharge & Torrent Channel
   */
  createSpillwayDischargeVisuals() {
    // 1A. Spillway Chute Water Ribbon (directly below the gates)
    const chutePositions = [
      Cesium.Cartesian3.fromDegrees(70.4846, 22.7155, 218),
      Cesium.Cartesian3.fromDegrees(70.4838, 22.7168, 210),
      Cesium.Cartesian3.fromDegrees(70.4828, 22.7185, 202),
      Cesium.Cartesian3.fromDegrees(70.4812, 22.7205, 196)
    ];

    this.spillwayJetEntity = this.viewer.entities.add({
      name: "Spillway Discharge Jet",
      polyline: {
        positions: chutePositions,
        width: 14,
        material: new Cesium.PolylineGlowMaterialProperty({
          glowPower: 0.35,
          taperPower: 0.6,
          color: Cesium.Color.fromCssColorString('#67e8f9')
        })
      }
    });

    // 1B. River Corridor Water Ribbon (connecting dam to settlements)
    const riverCartesians = RIVER_CHANNEL_WAYPOINTS.map(pt => 
      Cesium.Cartesian3.fromDegrees(pt.longitude, pt.latitude, pt.height)
    );

    const riverTorrent = this.viewer.entities.add({
      name: "Aji River Spillway Flood Discharge",
      corridor: {
        positions: riverCartesians,
        width: 35.0,
        cornerType: Cesium.CornerType.MITERED,
        material: new Cesium.Color(0.12, 0.45, 0.95, 0.55),
        outline: false
      }
    });
    this.riverTorrentEntities.push(riverTorrent);
  }

  /**
   * 2. District Water Logging Zones with Multi-Depth Color Gradients
   */
  createDistrictInundationZones(villages) {
    villages.forEach(v => {
      const vLon = v.coordinates?.longitude ?? 70.4846;
      const vLat = v.coordinates?.latitude ?? 22.7155;

      // Dynamic water logging elliptical cylinder for each village
      const waterLoggingEntity = this.viewer.entities.add({
        name: `${v.name} District Water Logging`,
        position: Cesium.Cartesian3.fromDegrees(vLon, vLat, 175),
        cylinder: {
          length: 0.2, // Extruded height
          topRadius: 350.0,
          bottomRadius: 350.0,
          material: Cesium.Color.fromCssColorString('#06b6d4').withAlpha(0.0),
          outline: false
        }
      });
      this.districtInundationEntities.set(v.id, waterLoggingEntity);

      // Floating 3D Water Depth Badge over the district
      const depthBadge = this.viewer.entities.add({
        name: `${v.name} Water Depth Badge`,
        position: Cesium.Cartesian3.fromDegrees(vLon, vLat, 230),
        label: {
          text: `💧 Depth: 0.0m [Safe]`,
          font: 'bold 11px -apple-system, sans-serif',
          fillColor: Cesium.Color.WHITE,
          outlineColor: Cesium.Color.BLACK,
          outlineWidth: 2,
          style: Cesium.LabelStyle.FILL_AND_OUTLINE,
          verticalOrigin: Cesium.VerticalOrigin.BOTTOM,
          pixelOffset: new Cesium.Cartesian2(0, -32),
          show: false // only show when water logging starts
        }
      });
      this.depthBadgeEntities.set(v.id, depthBadge);
    });
  }

  /**
   * 3. Evacuation Routes & High-Ground Relief Shelters
   */
  createEvacuationRoutesAndShelters(villages) {
    EVACUATION_SHELTERS.forEach(shelter => {
      const village = villages.find(v => v.id === shelter.villageId);
      if (!village || !village.coordinates) return;

      // 3A. Evacuation Route Polyline
      // Route originates in village center, weaves through safe terrain to high-ground shelter
      const midLng = (village.coordinates.longitude + shelter.coordinates.longitude) / 2 + 0.002;
      const midLat = (village.coordinates.latitude + shelter.coordinates.latitude) / 2 + 0.003;

      const routePositions = [
        Cesium.Cartesian3.fromDegrees(village.coordinates.longitude, village.coordinates.latitude, 195),
        Cesium.Cartesian3.fromDegrees(midLng, midLat, 215),
        Cesium.Cartesian3.fromDegrees(shelter.coordinates.longitude, shelter.coordinates.latitude, shelter.coordinates.height)
      ];

      const evacRoute = this.viewer.entities.add({
        name: `${village.name} Emergency Evacuation Route`,
        polyline: {
          positions: routePositions,
          width: 5.5,
          material: new Cesium.PolylineGlowMaterialProperty({
            glowPower: 0.25,
            taperPower: 0.7,
            color: Cesium.Color.SPRINGGREEN
          })
        }
      });
      this.evacuationRouteEntities.push(evacRoute);

      // 3B. Relief Shelter 3D Marker Pin
      const shelterPin = this.viewer.entities.add({
        name: shelter.name,
        position: Cesium.Cartesian3.fromDegrees(
          shelter.coordinates.longitude, 
          shelter.coordinates.latitude, 
          shelter.coordinates.height + 15
        ),
        point: {
          pixelSize: 11,
          color: Cesium.Color.fromCssColorString('#10b981'),
          outlineColor: Cesium.Color.WHITE,
          outlineWidth: 2
        },
        label: {
          text: `⛺ ${shelter.name}\n${shelter.elevationLabel}`,
          font: 'bold 11px -apple-system, sans-serif',
          fillColor: Cesium.Color.fromCssColorString('#a7f3d0'),
          outlineColor: Cesium.Color.BLACK,
          outlineWidth: 3,
          style: Cesium.LabelStyle.FILL_AND_OUTLINE,
          verticalOrigin: Cesium.VerticalOrigin.BOTTOM,
          pixelOffset: new Cesium.Cartesian2(0, -14)
        }
      });
      this.shelterEntities.push(shelterPin);
    });
  }

  /**
   * Updates water flow visuals every tick based on gate percent, outflow, and village flood depths
   */
  update(metrics) {
    if (!this.initialized || !this.viewer || !metrics) return;

    const { gatePercent, outflow, villages } = metrics;
    this.currentGatePercent = gatePercent;
    this.currentOutflow = outflow;
    this.animationPhase = (this.animationPhase + 0.04) % (Math.PI * 2);

    // 1. Update Spillway Water Jet
    if (this.spillwayJetEntity && this.spillwayJetEntity.polyline) {
      if (gatePercent > 0) {
        this.spillwayJetEntity.polyline.show = true;
        const normalizedFlow = gatePercent / 100;
        this.spillwayJetEntity.polyline.width = 8 + normalizedFlow * 24;
        
        // Foaming bright aqua to deep river blue
        const glowFactor = 0.25 + 0.15 * Math.sin(this.animationPhase * 2);
        this.spillwayJetEntity.polyline.material = new Cesium.PolylineGlowMaterialProperty({
          glowPower: glowFactor,
          taperPower: 0.6,
          color: gatePercent > 70 
            ? Cesium.Color.fromCssColorString('#e0f2fe') 
            : Cesium.Color.fromCssColorString('#38bdf8')
        });
      } else {
        this.spillwayJetEntity.polyline.show = false;
      }
    }

    // 2. Update River Torrent Width & Opacity
    this.riverTorrentEntities.forEach(river => {
      if (river && river.corridor) {
        const flowFactor = Math.min(1.0, outflow / 6000);
        river.corridor.width = 25 + flowFactor * 70; // Expands with discharge
        const alpha = 0.35 + flowFactor * 0.45;
        river.corridor.material = new Cesium.Color(0.08, 0.38, 0.88, alpha);
      }
    });

    // 3. Update District Water Logging & Depth Visuals
    villages.forEach(v => {
      const waterEntity = this.districtInundationEntities.get(v.id);
      const depthBadge = this.depthBadgeEntities.get(v.id);
      const depth = v.floodDepth || 0;

      if (waterEntity && waterEntity.cylinder) {
        if (depth > 0) {
          // Dynamic radius and height based on depth
          const radius = Math.min(1600, 450 + depth * 350);
          waterEntity.cylinder.topRadius = radius;
          waterEntity.cylinder.bottomRadius = radius;
          waterEntity.cylinder.length = Math.max(2, depth * 18);

          // Multi-depth color gradient logic:
          // Tier 1: Shallow (< 0.5m) -> Cyan sheen
          // Tier 2: Moderate (0.5m - 1.5m) -> Royal river blue
          // Tier 3: Severe (> 1.5m) -> Deep Navy with danger intensity
          let waterColor;
          let alpha;
          if (depth < 0.5) {
            waterColor = Cesium.Color.fromCssColorString('#06b6d4'); // Cyan
            alpha = Math.min(0.65, 0.35 + depth * 0.4);
          } else if (depth <= 1.5) {
            waterColor = Cesium.Color.fromCssColorString('#2563eb'); // Royal Blue
            alpha = 0.65 + (depth - 0.5) * 0.15;
          } else {
            // Critical / Deep: Dark Navy
            waterColor = Cesium.Color.fromCssColorString('#1e1b4b'); // Deep Navy
            alpha = 0.85;
          }

          waterEntity.cylinder.material = waterColor.withAlpha(alpha);

          // Update floating 3D depth badge
          if (depthBadge && depthBadge.label) {
            depthBadge.label.show = true;
            let tierText = depth < 0.5 ? 'SHALLOW' : depth <= 1.5 ? 'MODERATE' : 'CRITICAL';
            let icon = depth < 0.5 ? '🟡' : depth <= 1.5 ? '🟠' : '🔴';
            depthBadge.label.text = `${icon} Water Depth: ${depth}m [${tierText}]`;
            depthBadge.label.fillColor = depth < 0.5 
              ? Cesium.Color.fromCssColorString('#67e8f9')
              : depth <= 1.5 
              ? Cesium.Color.fromCssColorString('#facc15')
              : Cesium.Color.fromCssColorString('#f87171');
          }
        } else {
          // No flooding
          waterEntity.cylinder.length = 0.1;
          waterEntity.cylinder.material = Cesium.Color.DEEPSKYBLUE.withAlpha(0.0);
          if (depthBadge && depthBadge.label) {
            depthBadge.label.show = false;
          }
        }
      }
    });

    // 4. Update Evacuation Routes (Pulse during WARNING/FLOODED)
    this.evacuationRouteEntities.forEach((route, idx) => {
      const village = villages[idx];
      if (!village || !route.polyline) return;

      if (village.status === "FLOODED") {
        // High alert pulsating amber/crimson route
        const pulse = 0.35 + 0.25 * Math.sin(this.animationPhase * 4);
        route.polyline.width = 7.5;
        route.polyline.material = new Cesium.PolylineGlowMaterialProperty({
          glowPower: pulse,
          taperPower: 0.6,
          color: Cesium.Color.fromCssColorString('#f59e0b') // Amber alert
        });
      } else if (village.status === "WARNING") {
        // Warning green-yellow
        route.polyline.width = 6.0;
        route.polyline.material = new Cesium.PolylineGlowMaterialProperty({
          glowPower: 0.3,
          taperPower: 0.6,
          color: Cesium.Color.fromCssColorString('#a3e635') // Lime
        });
      } else {
        // Safe clear green
        route.polyline.width = 5.0;
        route.polyline.material = new Cesium.PolylineGlowMaterialProperty({
          glowPower: 0.2,
          taperPower: 0.7,
          color: Cesium.Color.SPRINGGREEN
        });
      }
    });
  }

  destroy() {
    if (this.viewer) {
      if (this.spillwayJetEntity) this.viewer.entities.remove(this.spillwayJetEntity);
      this.riverTorrentEntities.forEach(e => this.viewer.entities.remove(e));
      this.districtInundationEntities.forEach(e => this.viewer.entities.remove(e));
      this.depthBadgeEntities.forEach(e => this.viewer.entities.remove(e));
      this.evacuationRouteEntities.forEach(e => this.viewer.entities.remove(e));
      this.shelterEntities.forEach(e => this.viewer.entities.remove(e));
    }
    this.riverTorrentEntities = [];
    this.districtInundationEntities.clear();
    this.depthBadgeEntities.clear();
    this.evacuationRouteEntities = [];
    this.shelterEntities = [];
    this.initialized = false;
  }
}
