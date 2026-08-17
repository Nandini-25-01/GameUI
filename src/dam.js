// List of dams supported or planned in the simulation
export const DAMS_DATA = [
  {
    id: "ranjit-sagar",
    name: "Ranjit Sagar Dam",
    alias: "Thein Dam",
    river: "Ravi River",
    location: "Punjab / Jammu & Kashmir",
    status: "active", // Only Ranjit Sagar is playable right now
    coordinates: {
      longitude: 75.72952783,
      latitude: 32.44319075,
      height: 7000,
      heading: 15,
      pitch: -35,
      roll: 0
    },
    overview: {
      type: "Earth-Core Rockfill Dam",
      height: "160 m (525 ft)",
      length: "617 m (2,024 ft)",
      catchmentArea: "6,115 km²",
      reservoirCapacity: "3,280 million m³",
      installedCapacity: "600 MW (4 x 150 MW)"
    },
    reservoirGeoJson: "/data/reservoir/reservoir.geojson",
    catchmentGeoJson: "/data/catchment/catchment.geojson"
  },
  {
    id: "tehri-dam",
    name: "Tehri Dam",
    alias: "Tehri Hydro Complex",
    river: "Bhagirathi River",
    location: "Uttarakhand",
    status: "locked",
    coordinates: {
      longitude: 78.4808,
      latitude: 30.3781,
      height: 8000
    },
    overview: {
      type: "Embankment / Earth & Rock-fill",
      height: "260.5 m (855 ft)",
      length: "575 m",
      catchmentArea: "7,511 km²",
      installedCapacity: "1,000 MW"
    }
  },
  {
    id: "bhakra-nangal",
    name: "Bhakra Nangal Dam",
    alias: "Gobind Sagar",
    river: "Sutlej River",
    location: "Himachal Pradesh / Punjab",
    status: "locked",
    coordinates: {
      longitude: 76.4384,
      latitude: 31.4104,
      height: 8000
    },
    overview: {
      type: "Concrete Gravity Dam",
      height: "226 m (741 ft)",
      length: "518 m",
      catchmentArea: "56,980 km²",
      installedCapacity: "1,325 MW"
    }
  },
  {
    id: "sardar-sarovar",
    name: "Sardar Sarovar Dam",
    alias: "Narmada Dam",
    river: "Narmada River",
    location: "Gujarat",
    status: "locked",
    coordinates: {
      longitude: 73.7483,
      latitude: 21.8317,
      height: 8000
    },
    overview: {
      type: "Concrete Gravity",
      height: "163 m (535 ft)",
      length: "1,210 m",
      catchmentArea: "88,000 km²",
      installedCapacity: "1,450 MW"
    }
  },
  {
    id: "idukki-dam",
    name: "Idukki Arch Dam",
    alias: "Idukki Reservoir",
    river: "Periyar River",
    location: "Kerala",
    status: "locked",
    coordinates: {
      longitude: 76.9744,
      latitude: 9.8497,
      height: 8000
    },
    overview: {
      type: "Double Curvature Arch Dam",
      height: "168.9 m (554 ft)",
      length: "365.8 m",
      catchmentArea: "649.3 km²",
      installedCapacity: "780 MW"
    }
  }
];
