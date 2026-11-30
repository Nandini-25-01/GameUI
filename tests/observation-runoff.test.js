import test from 'node:test';
import assert from 'node:assert/strict';
import { PREVIEW_DURATION_SECONDS, samplePreviewRunoff } from '../src/observationRunoff.js';

const forecast = {
  startHour: 0, arrivalHour: 2, peakHour: 3, endHour: 4, peakM3s: 100,
  points: [
    { hour: 0, inflowM3s: 0, rainMmHr: 30 },
    { hour: 1, inflowM3s: 0, rainMmHr: 60 },
    { hour: 2, inflowM3s: 25, rainMmHr: 15 },
    { hour: 3, inflowM3s: 100, rainMmHr: 0 },
    { hour: 4, inflowM3s: 15, rainMmHr: 0 },
  ],
};

test('preview runoff arrives at the gate after seven seconds', () => {
  assert.equal(samplePreviewRunoff(forecast, 0).progress, 0);
  const travelling = samplePreviewRunoff(forecast, 3.5);
  assert.equal(travelling.progress, .5);
  assert.equal(travelling.rainMmHr, 60);
  assert.ok(travelling.flowSeconds > 3.5);
  assert.equal(samplePreviewRunoff(forecast, 7).progress, 1);
  assert.equal(samplePreviewRunoff(forecast, 7).inflowM3s, 25);
});

test('preview follows the model peak and recession', () => {
  const rising = samplePreviewRunoff(forecast, 10);
  assert.equal(rising.inflowM3s, 62.5);
  const peak = samplePreviewRunoff(forecast, 13);
  assert.equal(peak.inflowM3s, 100);
  assert.equal(peak.strength, 1);
  assert.equal(peak.rainMmHr, 0);
  assert.equal(samplePreviewRunoff(forecast, PREVIEW_DURATION_SECONDS).inflowM3s, 15);
  assert.equal(samplePreviewRunoff(forecast, PREVIEW_DURATION_SECONDS + 1).hour, forecast.endHour);
});
