/** Join future hydraulic/evacuation outputs by cell ID. No loss-of-life model. */
export function assessPopulationExposure(grid, { seconds, depthByCell = {}, evacuatedByCell = {}, thresholdM } = {}) {
  if (!Number.isFinite(seconds) || seconds < 0 || !Number.isFinite(thresholdM) || thresholdM <= 0) {
    throw new Error('Supply a non-negative scenario time and positive exposure threshold in metres');
  }
  const villages = new Map();
  const cells = grid.features.map(feature => {
    const { cellId, villageId, population } = feature.properties;
    if (!Number.isFinite(population) || population <= 0) throw new Error('Invalid population cell');
    const suppliedDepth = depthByCell[cellId];
    const depthM = Number.isFinite(suppliedDepth) && suppliedDepth >= 0 ? suppliedDepth : null;
    const exposed = depthM === null ? null : depthM >= thresholdM;
    const suppliedEvacuation = evacuatedByCell[cellId];
    if (suppliedEvacuation !== undefined && suppliedEvacuation !== null &&
        (!Number.isFinite(suppliedEvacuation) || suppliedEvacuation < 0 || suppliedEvacuation > population)) {
      throw new Error(`Invalid evacuated population for ${cellId}`);
    }
    const evacuated = Number.isFinite(suppliedEvacuation) ? suppliedEvacuation : null;
    const remainingExposed = exposed === null ? null : exposed ?
      (evacuated === null ? null : population - evacuated) : 0;
    const result = { cellId, villageId, population, depthM, exposed, evacuated, remainingExposed };
    if (!villages.has(villageId)) villages.set(villageId, {
      villageId, population: 0, exposedPopulation: 0, unknownHazardPopulation: 0,
      remainingExposedPopulation: 0, unknownEvacuationExposedPopulation: 0
    });
    const sum = villages.get(villageId);
    sum.population += population;
    if (exposed === null) sum.unknownHazardPopulation += population;
    if (exposed) {
      sum.exposedPopulation += population;
      if (remainingExposed === null) sum.unknownEvacuationExposedPopulation += population;
      else sum.remainingExposedPopulation += remainingExposed;
    }
    return result;
  });
  return { seconds, thresholdM, sampling: 'native-cell-centre', cells,
    villages: [...villages.values()], fatalities: null,
    status: 'exposure_only' };
}
