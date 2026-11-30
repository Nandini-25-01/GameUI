import test from 'node:test';
import assert from 'node:assert/strict';
import { visibleHydrographRows, hydraulicReferenceLabel, peakExposureSummary } from '../src/trainingPresentation.js';

test('the hydraulic chart never reveals future actuals before the debrief', () => {
  const rows = [{hour:10}, {hour:10.5}, {hour:90}];
  assert.deepEqual(visibleHydrographRows(rows, {phase:'OBSERVATION',modelHour:10}), [rows[0]]);
  assert.deepEqual(visibleHydrographRows(rows, {phase:'RESOLUTION',modelHour:10.5}), rows.slice(0,2));
  assert.deepEqual(visibleHydrographRows(rows, {phase:'DEBRIEF',modelHour:90}), rows);
  assert.deepEqual(visibleHydrographRows(rows, null), rows);
});

test('challenge identity stays hidden until the debrief; practice can name the case', () => {
  const state = {exerciseMode:'challenge',scenarioId:'S303_3gates',modelHour:10,phase:'OBSERVATION'};
  assert.doesNotMatch(hydraulicReferenceLabel(state), /S303/);
  assert.doesNotMatch(hydraulicReferenceLabel({...state,phase:'RESOLUTION'}), /S303/);
  assert.match(hydraulicReferenceLabel({...state,phase:'DEBRIEF'}), /S303/);
  assert.match(hydraulicReferenceLabel({...state,exerciseMode:'practice'}), /S303/);
});

test('the village distribution uses the same global peak and rounding reconciles to the headline', () => {
  const villages = [10.4,20.4,30.4,40.4].map((value,i) => ({id:String(i),name:`Village ${i}`,
    exposedAtPeakPopulation:value,peakExposedPopulation:100,unknownPopulation:i===0?null:0}));
  const state = {gateGroups:2,comparison:[{gateGroups:2,peakExposedPopulation:101.6,villages}]};
  const result = peakExposureSummary(state);
  assert.equal(result.total,102);
  assert.equal(result.rows.reduce((sum,row)=>sum+row.exposed,0),102);
  assert.equal(result.rows[0].outsideModel,null);
  assert.ok(result.rows.every((row,i)=>Math.abs(row.exposed-villages[i].exposedAtPeakPopulation)<1));
  assert.equal(peakExposureSummary({...state,gateGroups:1}),null);
  assert.equal(peakExposureSummary({gateGroups:2,comparison:[{gateGroups:2,peakExposedPopulation:100,villages}]}),null);
  assert.equal(peakExposureSummary({gateGroups:2,comparison:[{gateGroups:2,peakExposedPopulation:0,villages:[{name:'Unassessed'}]}]}),null);
});
