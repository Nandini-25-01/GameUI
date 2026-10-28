import test from 'node:test';
import assert from 'node:assert/strict';
import { DAMS_DATA } from '../src/dam.js';
import { DamSimulation } from '../src/simulation.js';
import { readFileSync } from 'node:fs';

const dam = DAMS_DATA.find(d => d.id === 'aji4');
const p = dam.parameters.verified;
const approx = (actual, expected, tolerance = 1e-8) => assert.ok(Math.abs(actual - expected) < tolerance, `${actual} ≠ ${expected}`);

test('published level references and capacities feed Aji IV without inheriting generic values', () => {
  const s = new DamSimulation(); s.reset(dam);
  assert.equal(s.fullReservoirElevation, 20.4);
  assert.equal(s.crestElevation, 24.9);
  assert.equal(s.minPoolElevation, 14.3);
  assert.equal(s.maxStorageMillionM3, 39.83);
  assert.equal(s.maxSpillwayCapacity, 18354);
  approx(s.storageMillionM3, 2.34 + 37.49 * 0.75);
  approx(s.waterElevation, 14.3 + 6.1 * 0.75);
  assert.equal(dam.parameters.pending.stageAreaStorageCurve, null);
  assert.equal(dam.parameters.pending.gateOpeningHeadDischargeTable, null);
  assert.equal(dam.parameters.capacityDiscrepancy.requiresOwnerConfirmation, true);
  assert.equal(dam.overview.installedCapacity, undefined);
  assert.deepEqual(dam.parameters, JSON.parse(readFileSync(new URL('../public/data/aji4/dam_parameters.json', import.meta.url))));
});

test('closed gates conserve water and the provisional storage-level mapping stays consistent', () => {
  const s = new DamSimulation(); s.reset(dam);
  s.setGateOpening(0);
  s.setHistoricalPrecipitation('2024-08-27', 1, 50, 1);
  const before = s.storageMillionM3;
  s.stepHydrology(60);
  assert.equal(s.outflow, 0);
  approx(s.storageMillionM3, before + 50 * 60 / 1e6);
  approx(s.waterElevation, s.minPoolElevation + (s.storageMillionM3 - s.deadStorageMillionM3) / s.reservoirAreaKm2);
  approx(s.getMetrics().fillPercent, s.storageMillionM3 / p.grossStorageMcm * 100, 0.051);
});

test('open-gate simulation cannot release unavailable storage', () => {
  const s = new DamSimulation(); s.reset(dam);
  s.setGateOpening(100);
  s.setHistoricalPrecipitation('2024-04-01', 0, 40, 0);
  for (let i = 0; i < 500; i++) {
    const before = s.storageMillionM3;
    s.stepHydrology(60);
    assert.ok(s.storageMillionM3 >= s.deadStorageMillionM3 - 1e-9);
    approx(s.storageMillionM3, before + (s.inflow - s.outflow) * 60 / 1e6);
    assert.ok(Number.isFinite(s.waterElevation));
  }
  s.reset(dam);
  approx(s.storageMillionM3, 2.34 + 37.49 * 0.75);
});

test('changing to another dam does not carry the Aji IV profile across', () => {
  const s = new DamSimulation(); s.reset(dam);
  s.reset(DAMS_DATA.find(d => d.id === 'jayakwadi'));
  assert.equal(s.parameterProfile, null);
  assert.equal(s.maxStorageMillionM3, 3280);
});
