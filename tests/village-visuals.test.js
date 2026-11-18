import test from 'node:test';
import assert from 'node:assert/strict';
import { FatalityHistory, maximumPopulation, populationDotDiameter, villageImpact } from '../src/villageVisuals.js';

test('marker area follows population, including the four selected villages', () => {
  const maximum = 3781;
  const small = populationDotDiameter(1000, maximum);
  const large = populationDotDiameter(4000, maximum);
  assert.ok(Math.abs(large ** 2 / small ** 2 - 4) < 1e-12);
  assert.equal(populationDotDiameter(maximum, maximum), 36);
  assert.equal(populationDotDiameter(0, maximum), 0);
  assert.equal(populationDotDiameter(NaN, maximum), 0);
  assert.equal(maximumPopulation([]), 1);
  assert.ok(populationDotDiameter(1285, maximum) < populationDotDiameter(3375, maximum));
});

test('visualisation preserves supplied counts and handles invalid data without producing a prediction', () => {
  assert.deepEqual(villageImpact({id:'alpha',name:'Morana',population:1285,casualties:42}),
    {id:'alpha',name:'Morana',population:1285,fatalities:42,remaining:1243,percent:42/1285*100});
  assert.equal(villageImpact({population:100,casualties:500}).fatalities, 100);
  assert.equal(villageImpact({population:0,casualties:0}).percent, 0);
  assert.equal(villageImpact({population:100,casualties:-5}).fatalities, 0);
});

test('history uses simulation time, pauses without duplicate samples and clears on replay', () => {
  const history = new FatalityHistory();
  history.record(60,2); history.record(120,5); history.record(120,5);
  assert.equal(history.samples.length, 3);
  assert.equal(history.samples.at(-1).fatalities, 5);
  history.record(0,0);
  assert.deepEqual(history.samples,[{seconds:0,fatalities:0}]);
  for (let i=1;i<1000;i++) history.record(i,i);
  assert.ok(history.samples.length <= 240);
  assert.deepEqual(history.samples[0],{seconds:0,fatalities:0});
  assert.deepEqual(history.samples.at(-1),{seconds:999,fatalities:999});
});
