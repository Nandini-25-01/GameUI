import test from 'node:test';
import assert from 'node:assert/strict';
import { drawChartAxes, timeTicks, zeroBasedTicks } from '../src/chartAxes.js';

test('fatality count scales use distinct whole-person ticks, even for zero or one fatality', () => {
  for (const maximum of [0, 1, 3, 125]) {
    const ticks = zeroBasedTicks(maximum, { minimumStep: 1 });
    assert.equal(ticks[0], 0);
    assert.ok(ticks.at(-1) >= maximum);
    assert.ok(ticks.every((tick, index) => Number.isInteger(tick) && (!index || tick > ticks[index - 1])));
  }
});

test('time ticks include the actual endpoints and stay inside short or fractional model ranges', () => {
  for (const [start, end] of [[0, 1], [10, 90], [32.5, 70.5], [89.5, 90]]) {
    const ticks = timeTicks(start, end);
    assert.equal(ticks[0], start);
    assert.equal(ticks.at(-1), end);
    assert.ok(ticks.slice(1).every((tick, index) => tick > ticks[index]));
  }
});

test('labels and data use the same linear scales, including for fractional flow ticks', () => {
  const labels = [];
  const noop = () => {};
  const ctx = {
    save: noop, restore: noop, beginPath: noop, stroke: noop, moveTo: noop, lineTo: noop,
    fillText: (label, x, y) => labels.push({ label, x, y })
  };
  const { x, y } = drawChartAxes(ctx, {
    left: 60, right: 300, top: 30, bottom: 150,
    xTicks: [10.5, 11.5, 12.5], yTicks: [0, 0.25, 0.5],
    xLabel: 'Model time (h)', yLabel: 'Inflow (m³/s)'
  });
  assert.deepEqual(labels.find(tick => tick.label === '11.5'), { label: '11.5', x: x(11.5), y: 157 });
  assert.deepEqual(labels.find(tick => tick.label === '0.25'), { label: '0.25', x: 53, y: y(0.25) });
  assert.equal(x(11), 120);
  assert.equal(y(0.125), 120);
});
