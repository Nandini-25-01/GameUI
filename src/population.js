/** Keep population labels consistent in the settlement panel and on the globe. */
export function formatVillagePopulation(village) {
  return `${village.populationIsEstimate ? 'Est. pop.' : 'Pop.'}: ${village.population.toLocaleString('en-IN')}`;
}

export function populationDescription(village) {
  if (!village.populationIsEstimate) return 'Population used by the game scenario';
  return `${village.populationSource} ${village.populationVersion}; ${village.populationYear ?? 'reference year unspecified'}. Sum within DataMeet village boundary; not a current census count.`;
}
