/** Keep population labels consistent in the settlement panel and on the globe. */
export function formatVillagePopulation(village) {
  return `${village.populationIsEstimate ? 'Est. pop.' : 'Pop.'}: ${village.population.toLocaleString('en-IN')}`;
}

export function populationDescription(village) {
  if (!village.populationIsEstimate) return 'Population used by the game scenario';
  return `${village.populationSource} ${village.populationVersion}; ${village.populationYear ?? 'reference year unspecified'}. Sum within DataMeet village boundary; not a current census count.`;
}

/** Dot area grows with population while keeping small settlements visible. */
export function populationMarkerSize(population, largestPopulation) {
  const ratio = Math.max(0, Math.min(1, (Number(population) || 0) / Math.max(1, largestPopulation)));
  return 8 + 14 * Math.sqrt(ratio);
}
