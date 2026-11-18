import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DAMS_DATA } from '../src/dam.js';
import { DamSimulation } from '../src/simulation.js';
import { formatVillagePopulation, populationDescription, populationMarkerSize } from '../src/population.js';

const readJson = path => JSON.parse(readFileSync(new URL(path, import.meta.url)));
const metadata = readJson('../data/aji4/villages_metadata.json');
const geo = readJson('../public/data/aji4/villages.geojson');
const dam = DAMS_DATA.find(d => d.id === 'aji4');

test('Aji IV uses the same four sourced villages in configuration, simulation and public boundaries', () => {
  assert.deepEqual(metadata.map(v => v.name), ['Morana', 'Tarana', 'Madhapar', 'Balambha']);
  assert.deepEqual(dam.villages, metadata);
  assert.deepEqual(geo.features.map(f => f.properties), metadata);
  assert.deepEqual(geo, readJson('../data/aji4/villages.geojson'));
  const simulation = new DamSimulation();
  simulation.reset(dam);
  for (const [i, v] of simulation.villages.entries()) {
    assert.equal(v.population, Math.round(metadata[i].populationEstimate));
    assert.deepEqual(v.coordinates, metadata[i].coordinates);
    assert.ok(v.population > 0 && v.populatedPixelCount > 0);
    assert.equal(v.populationYear, null);
    assert.equal(v.district, 'Jamnagar');
    assert.match(v.censusCode2011, /^\d{6}$/);
    assert.match(formatVillagePopulation(v), /^Est\. pop\.:/);
    assert.match(populationDescription(v), /reference year unspecified/);
  }
});

test('flood casualties respect imported population and resets preserve the source data', () => {
  const simulation = new DamSimulation();
  simulation.reset(dam);
  simulation.setGateOpening(100);
  for (let step = 0; step < 240; step++) simulation.stepHydrology(60);
  assert.ok(simulation.villages.some(v => v.casualties > 0));
  for (const v of simulation.villages) {
    assert.ok(v.casualties >= 0 && v.casualties <= v.population);
  }
  assert.equal(simulation.totalKillCount, simulation.villages.reduce((sum, v) => sum + v.casualties, 0));
  simulation.reset(dam);
  assert.ok(simulation.villages.every(v => v.casualties === 0));
  assert.deepEqual(dam.villages, metadata);
});

test('other dam scenarios retain their own populations and labels', () => {
  const simulation = new DamSimulation();
  for (const other of DAMS_DATA.filter(d => d.id !== 'aji4')) {
    simulation.reset(other);
    assert.deepEqual(simulation.villages.map(v => v.population), other.villages.map(v => v.population));
    assert.ok(simulation.villages.every(v => !v.populationIsEstimate));
    assert.match(formatVillagePopulation(simulation.villages[0]), /^Pop\.:/);
  }
});

test('settlement dots grow with population without hiding small villages', () => {
  const largest = Math.max(...metadata.map(v => v.population));
  const sizes = metadata.map(v => populationMarkerSize(v.population, largest));
  assert.ok(sizes.every(size => size >= 8 && size <= 22));
  assert.ok(sizes[1] > sizes[0]);
  assert.ok(sizes[3] > sizes[2]);
});
