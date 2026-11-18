import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile, readdir, stat } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { interpolatedDepthCm, planInundationEstimate } from '../src/inundationSelection.js';

const root = resolve('Aji4_cesium_starter_6Nov');

test('supplied Aji IV package contains all 10 × 3 timed scenarios', async () => {
  const manifest = JSON.parse(await readFile(join(root, 'scenarios.json'), 'utf8'));
  const floods = new Set(manifest.scenarios.map(s => s.flood));
  assert.equal(floods.size, 10);
  assert.equal(manifest.scenarios.length, 30);
  assert.equal(manifest.n_frames, 181);
  assert.equal(manifest.time_step_hours, 0.5);

  for (const flood of floods) {
    assert.deepEqual(
      manifest.scenarios.filter(s => s.flood === flood).map(s => s.gates_open).sort(),
      [1, 2, 3]
    );
  }

  for (const scenario of manifest.scenarios) {
    const frames = await readdir(join(root, scenario.folder, 'frames'));
    assert.equal(frames.length, manifest.n_frames, `${scenario.id} frame count`);
    assert.ok(frames.includes('frame_000.png'));
    assert.ok(frames.includes('frame_180.png'));
    assert.ok((await stat(join(root, scenario.max_depth_png))).size > 0);
    assert.equal((await stat(join(root, scenario.depth_bin))).size, manifest.n_frames * manifest.n_cells * 2);
    const rows = (await readFile(join(root, scenario.hydrograph_csv), 'utf8')).trim().split(/\r?\n/);
    assert.equal(rows.length, manifest.n_frames + 1, `${scenario.id} hydrograph rows`);
    assert.equal(Number(rows[1].split(',')[0]), 0);
    assert.equal(Number(rows.at(-1).split(',')[0]), manifest.last_hour);
  }
});

test('flood estimate blends the four surrounding raw depth runs', async () => {
  const manifest = JSON.parse(await readFile(join(root, 'scenarios.json'), 'utf8'));
  const lower = manifest.scenarios.find(s => s.flood === 'S053');
  const upper = manifest.scenarios.find(s => s.flood === 'S156');
  const midwayFlow = (lower.inflow_peak_m3s + upper.inflow_peak_m3s) / 2;
  const plan = planInundationEstimate(manifest, { inflow: midwayFlow, gatePercent: 50 });
  assert.equal(plan.cases.length, 4);
  assert.ok(plan.cases.every(item => Math.abs(item.weight - 0.25) < 1e-9));
  assert.ok(Math.abs(plan.cases.reduce((sum, item) => sum + item.weight, 0) - 1) < 1e-9);

  const frame = 120;
  const buffers = await Promise.all(plan.cases.map(item => readFile(join(root, item.scenario.depth_bin))));
  const cell = 1000;
  const values = buffers.map(buffer => buffer.readUInt16LE((frame * manifest.n_cells + cell) * 2));
  const estimate = interpolatedDepthCm(plan.cases.map((item, index) => ({
    weight: item.weight,
    depth: { [frame * manifest.n_cells + cell]: values[index] }
  })), cell, frame, manifest.n_cells);
  assert.equal(estimate, values.reduce((sum, value) => sum + value, 0) / 4);

  const exact = planInundationEstimate(manifest, { inflow: lower.inflow_peak_m3s, gatePercent: 100 });
  assert.deepEqual(exact.cases.map(item => [item.scenario.id, item.weight]), [['S053_3gates', 1]]);
  assert.equal(planInundationEstimate(manifest, { inflow: 100, gatePercent: 100 }), null);
  assert.equal(planInundationEstimate(manifest, { inflow: 2100, gatePercent: 0 }), null);
  assert.equal(planInundationEstimate(manifest, { inflow: 50000, gatePercent: 100 }).flowClamped, true);
});
