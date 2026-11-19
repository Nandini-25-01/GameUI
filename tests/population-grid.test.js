import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { assessPopulationExposure } from '../src/populationExposure.js';
const read = path => JSON.parse(readFileSync(new URL(path, import.meta.url)));
const grid = read('../public/data/aji4/population-grid.geojson');
const villages = read('../data/aji4/villages_metadata.json');

test('exported native cells conserve each existing village estimate without per-cell rounding', () => {
  assert.equal(new Set(grid.features.map(f => f.id)).size, grid.features.length);
  for (const village of villages) {
    const cells = grid.features.filter(f => f.properties.villageId === village.id);
    assert.equal(cells.length, village.populatedPixelCount);
    const total = cells.reduce((sum, f) => sum + f.properties.population, 0);
    assert.ok(Math.abs(total - village.populationEstimate) < 0.00001);
    assert.equal(Math.round(total), village.population);
    for (const cell of cells) {
      const ring = cell.geometry.coordinates[0];
      const p = cell.properties;
      assert.ok(p.longitude > ring[0][0] && p.longitude < ring[1][0]);
      assert.ok(p.latitude < ring[0][1] && p.latitude > ring[2][1]);
      assert.ok(Math.abs(ring[1][0] - ring[0][0] - 1 / 3600) < 1e-10);
    }
  }
  assert.equal(grid.provenance.populationReferenceYear, null);
});

const example = { features: [
  { properties: { cellId: 'a', villageId: 'v', population: 12.5 } },
  { properties: { cellId: 'b', villageId: 'v', population: 7.25 } },
  { properties: { cellId: 'c', villageId: 'v', population: 3 } }
] };

test('flood and evacuation joins retain unknowns and never infer fatalities', () => {
  const result = assessPopulationExposure(example, { seconds: 3600, thresholdM: 0.3,
    depthByCell: { a: 0.5, b: 0 }, evacuatedByCell: { a: 5 } });
  assert.equal(result.cells[0].remainingExposed, 7.5);
  assert.equal(result.cells[1].remainingExposed, 0);
  assert.equal(result.cells[2].depthM, null);
  assert.equal(result.cells[2].remainingExposed, null);
  assert.equal(result.villages[0].exposedPopulation, 12.5);
  assert.equal(result.villages[0].unknownHazardPopulation, 3);
  assert.equal(result.villages[0].remainingExposedPopulation, 7.5);
  assert.equal(result.fatalities, null);
  const missing = assessPopulationExposure(example, { seconds: 0, thresholdM: 0.3, depthByCell: { a: 1 } });
  assert.equal(missing.cells[0].remainingExposed, null);
  assert.equal(missing.villages[0].unknownEvacuationExposedPopulation, 12.5);
});

test('invalid timing, thresholds and evacuation totals cannot silently become valid outcomes', () => {
  assert.throws(() => assessPopulationExposure(example, { seconds: -1, thresholdM: 0.3 }));
  assert.throws(() => assessPopulationExposure(example, { seconds: 0, thresholdM: 0 }));
  assert.throws(() => assessPopulationExposure(example, { seconds: 0, thresholdM: 0.3, evacuatedByCell: { a: 13 } }));
  assert.throws(() => assessPopulationExposure(example, { seconds: 0, thresholdM: 0.3, evacuatedByCell: { a: -1 } }));
});
