import aji4Villages from '../data/aji4/villages_metadata.json' with { type: 'json' };
import aji4Parameters from '../data/aji4/dam_parameters.json' with { type: 'json' };
import aji4Scenarios from '../Aji4_cesium_starter_6Nov/scenarios.json' with { type: 'json' };

// List of dams supported in the simulation with authentic geographic coordinates and downstream settlements
export const DAMS_DATA = [
  {
    id: "aji4",
    name: "Aji 4 Dam",
    alias: "Aji-IV Reservoir",
    river: "Aji River",
    location: "Saurashtra / Gujarat, India",
    status: "active",
    coordinates: {
      longitude: 70.48465074,
      latitude: 22.71558032,
      height: 450,
      heading: 25,
      pitch: -25,
      roll: 0
    },
    overview: {
      type: "Composite dam · Irrigation",
      height: `${aji4Parameters.verified.heightAboveLowestFoundationM} m above lowest foundation`,
      length: `${aji4Parameters.verified.damLengthM} m (CWC register)`,
      catchmentArea: "1,789.34 km² (repository GIS)",
      reservoirCapacity: `${aji4Parameters.verified.grossStorageMcm} million m³ (state report)`
    },
    parameters: aji4Parameters,
    roadsGeoJson: '/data/aji4/roads.geojson',
    populationGridUrl: '/data/aji4/population-grid.geojson',
    roadsSummaryJson: '/data/aji4/roads_summary.json',
    roadsGraphJson: '/data/aji4/roads_graph.json',
    reservoirGeoJson: "/data/reservoir/reservoir.geojson",
    catchmentGeoJson: "/data/aji4/catchment.geojson",
    catchmentAreaKm2: 1789.34,
    precipitationCsv: "/data/aji4/Aji_4_precipitation_2024_2025.csv",
    precipitationJson: "/data/aji4/precipitation_timeseries.json",
    villagesGeoJson: "/data/aji4/villages.geojson",
    inundationGeoJson: "/data/aji4/inundation_mask.geojson",
    inundationBounds: aji4Scenarios.rectangle_degrees,
    villages: aji4Villages
  },
  {
    id: "jayakwadi",
    name: "Jayakwadi Dam",
    alias: "Nath Sagar Reservoir",
    river: "Godavari River",
    location: "Paithan / Maharashtra, India",
    status: "active",
    coordinates: {
      longitude: 75.3900,
      latitude: 19.4850,
      height: 520,
      heading: 45,
      pitch: -25,
      roll: 0
    },
    overview: {
      type: "Earthen & Concrete Gravity Dam",
      height: "41.3 m (135 ft)",
      length: "9,998 m (32,802 ft)",
      catchmentArea: "21,750 km²",
      reservoirCapacity: "2,909 million m³",
      installedCapacity: "12 MW"
    },
    catchmentGeoJson: "/data/jayakwadi/catchment.geojson",
    catchmentAreaKm2: 21750.0,
    precipitationCsv: "/data/jayakwadi/jayakwadi_precipitation_2024_2025.csv",
    precipitationJson: "/data/jayakwadi/precipitation_timeseries.json",
    villages: [
      { id: "alpha", name: "Paithan Town", distanceKm: 2.5, population: 42000, safeCapacityM3s: 3500, offsetLon: 0.021, offsetLat: -0.014 },
      { id: "beta", name: "Shevgaon Valley", distanceKm: 6.0, population: 18500, safeCapacityM3s: 5000, offsetLon: 0.052, offsetLat: -0.028 },
      { id: "gamma", name: "Georai Belt", distanceKm: 11.0, population: 31000, safeCapacityM3s: 6800, offsetLon: 0.088, offsetLat: -0.042 },
      { id: "delta", name: "Majalgaon Reach", distanceKm: 18.0, population: 54000, safeCapacityM3s: 8500, offsetLon: 0.135, offsetLat: -0.065 }
    ]
  },
  {
    id: "bhakra-nangal",
    name: "Bhakra Nangal Dam",
    alias: "Gobind Sagar",
    river: "Sutlej River",
    location: "Bilaspur / Himachal Pradesh, India",
    status: "active",
    coordinates: {
      longitude: 76.4384,
      latitude: 31.4104,
      height: 750,
      heading: 30,
      pitch: -25,
      roll: 0
    },
    overview: {
      type: "Concrete Gravity Dam",
      height: "226 m (741 ft)",
      length: "518 m (1,700 ft)",
      catchmentArea: "56,980 km²",
      reservoirCapacity: "9,620 million m³",
      installedCapacity: "1,325 MW"
    },
    catchmentGeoJson: "/data/bhakra-nangal/catchment.geojson",
    catchmentAreaKm2: 56980.0,
    precipitationCsv: "/data/bhakra-nangal/bhakra-nangal_precipitation_2024_2025.csv",
    precipitationJson: "/data/bhakra-nangal/precipitation_timeseries.json",
    villages: [
      { id: "alpha", name: "Nangal Township", distanceKm: 3.0, population: 48000, safeCapacityM3s: 4500, offsetLon: -0.025, offsetLat: -0.022 },
      { id: "beta", name: "Anandpur Sahib", distanceKm: 8.5, population: 26000, safeCapacityM3s: 6200, offsetLon: -0.048, offsetLat: -0.055 },
      { id: "gamma", name: "Ropar Gorge", distanceKm: 15.0, population: 65000, safeCapacityM3s: 8000, offsetLon: -0.075, offsetLat: -0.095 },
      { id: "delta", name: "Phillaur Plains", distanceKm: 24.0, population: 92000, safeCapacityM3s: 11000, offsetLon: -0.115, offsetLat: -0.145 }
    ]
  },
  {
    id: "sardar-sarovar",
    name: "Sardar Sarovar Dam",
    alias: "Narmada Reservoir",
    river: "Narmada River",
    location: "Navagam / Gujarat, India",
    status: "active",
    coordinates: {
      longitude: 73.7483,
      latitude: 21.8317,
      height: 550,
      heading: 55,
      pitch: -25,
      roll: 0
    },
    overview: {
      type: "Concrete Gravity Dam",
      height: "163 m (535 ft)",
      length: "1,210 m (3,970 ft)",
      catchmentArea: "88,000 km²",
      reservoirCapacity: "9,500 million m³",
      installedCapacity: "1,450 MW"
    },
    catchmentGeoJson: "/data/sardar-sarovar/catchment.geojson",
    catchmentAreaKm2: 88000.0,
    precipitationCsv: "/data/sardar-sarovar/sardar-sarovar_precipitation_2024_2025.csv",
    precipitationJson: "/data/sardar-sarovar/precipitation_timeseries.json",
    villages: [
      { id: "alpha", name: "Kevadia Colony", distanceKm: 2.0, population: 14000, safeCapacityM3s: 6000, offsetLon: -0.022, offsetLat: 0.015 },
      { id: "beta", name: "Garudeshwar", distanceKm: 6.5, population: 19500, safeCapacityM3s: 9000, offsetLon: -0.054, offsetLat: 0.032 },
      { id: "gamma", name: "Tilakwada", distanceKm: 12.0, population: 33000, safeCapacityM3s: 12500, offsetLon: -0.098, offsetLat: 0.058 },
      { id: "delta", name: "Bharuch Lowlands", distanceKm: 25.0, population: 120000, safeCapacityM3s: 16000, offsetLon: -0.175, offsetLat: 0.095 }
    ]
  },
  {
    id: "idukki-dam",
    name: "Idukki Arch Dam",
    alias: "Idukki Reservoir",
    river: "Periyar River",
    location: "Idukki / Kerala, India",
    status: "active",
    coordinates: {
      longitude: 76.9744,
      latitude: 9.8497,
      height: 780,
      heading: 15,
      pitch: -25,
      roll: 0
    },
    overview: {
      type: "Double Curvature Concrete Arch",
      height: "168.9 m (554 ft)",
      length: "365.8 m (1,200 ft)",
      catchmentArea: "649.3 km²",
      reservoirCapacity: "2,000 million m³",
      installedCapacity: "780 MW"
    },
    catchmentGeoJson: "/data/idukki-dam/catchment.geojson",
    catchmentAreaKm2: 649.3,
    precipitationCsv: "/data/idukki-dam/idukki-dam_precipitation_2024_2025.csv",
    precipitationJson: "/data/idukki-dam/precipitation_timeseries.json",
    villages: [
      { id: "alpha", name: "Cheruthoni Gorge", distanceKm: 1.8, population: 8500, safeCapacityM3s: 1200, offsetLon: -0.014, offsetLat: -0.012 },
      { id: "beta", name: "Karimban Valley", distanceKm: 4.5, population: 14200, safeCapacityM3s: 2000, offsetLon: -0.032, offsetLat: -0.028 },
      { id: "gamma", name: "Chelachuvadu", distanceKm: 8.0, population: 22000, safeCapacityM3s: 3200, offsetLon: -0.058, offsetLat: -0.048 },
      { id: "delta", name: "Aluva Riverbank", distanceKm: 16.0, population: 45000, safeCapacityM3s: 4800, offsetLon: -0.095, offsetLat: -0.075 }
    ]
  }
];
