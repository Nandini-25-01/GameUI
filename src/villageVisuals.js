/** Presentation helpers only. These functions do not estimate loss of life. */
export function maximumPopulation(villages = []) {
  return Math.max(1, ...villages.map(v => Number.isFinite(v.population) ? Math.max(0, v.population) : 0));
}

// Dot AREA is proportional to population: diameter follows its square root.
export function populationDotDiameter(population, maximum = 4000, largestDiameter = 36) {
  if (!Number.isFinite(population) || population <= 0) return 0;
  return largestDiameter * Math.sqrt(population / Math.max(1, maximum));
}

export function villageImpact(village) {
  const population = Number.isFinite(village.population) ? Math.max(0, Math.round(village.population)) : 0;
  const fatalities = Math.min(population, Math.max(0, Math.round(Number.isFinite(village.casualties) ? village.casualties : 0)));
  return { id: village.id, name: village.name, population, fatalities,
    remaining: population - fatalities, percent: population ? fatalities / population * 100 : 0 };
}

export class FatalityHistory {
  constructor() { this.reset(); }
  reset() { this.samples = [{ seconds: 0, fatalities: 0 }]; }
  record(seconds, fatalities) {
    const time = Number.isFinite(seconds) ? Math.max(0, seconds) : 0;
    const count = Number.isFinite(fatalities) ? Math.max(0, Math.round(fatalities)) : 0;
    const last = this.samples.at(-1);
    if (time < last.seconds) this.reset();
    if (time === this.samples.at(-1).seconds) this.samples[this.samples.length - 1] = { seconds: time, fatalities: count };
    else this.samples.push({ seconds: time, fatalities: count });
    // Retain start, latest, and a bounded set of intermediate samples.
    if (this.samples.length > 240) this.samples = this.samples.filter((_, i, all) => i === 0 || i === all.length - 1 || i % 2 === 0);
    return this.samples;
  }
}
