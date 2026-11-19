import test from 'node:test';
import assert from 'node:assert/strict';
import { ServerSimulation } from '../src/serverSimulation.js';
import { DAMS_DATA } from '../src/dam.js';
const dam = DAMS_DATA.find(d => d.id === 'aji4');
const state = version => ({ version, phase: 'OBSERVATION', paused: false });
const response = value => ({ ok: true, json: async () => value });

test('a potentially committed network failure stops automatic retries until state reconciliation', async t => {
  const original = globalThis.fetch; t.after(() => { globalThis.fetch = original; });
  let calls = 0;
  globalThis.fetch = async () => { calls++; return response({runId:'test', state:state(0)}); };
  const simulation = await ServerSimulation.create(dam, 'S303');
  globalThis.fetch = async () => { calls++; throw new Error('Connection lost after server commit'); };
  simulation.pendingAction = {execute:true};
  await simulation.flush();
  assert.match(simulation.error, /Reconnect/);
  const failedCalls = calls;
  simulation.update(2); simulation.update(2);
  assert.equal(calls, failedCalls);
  globalThis.fetch = async url => {
    assert.ok(url.endsWith('/runs/test'));
    return response({runId:'test',state:state(1)});
  };
  await simulation.reconnect();
  assert.equal(simulation.state.version, 1);
  assert.equal(simulation.error, null);
  assert.deepEqual(simulation.pendingAction, {});
  assert.equal(simulation.pendingSeconds, 0);
});

test('requests serialize while actions arriving during a request are preserved for the next version', async t => {
  const original = globalThis.fetch; t.after(() => { globalThis.fetch = original; });
  const simulation = new ServerSimulation(dam); simulation.runId='test'; simulation.state=state(0);
  let resolveRequest; let calls = 0;
  globalThis.fetch = async (url, options) => {
    calls++;
    assert.equal(JSON.parse(options.body).expectedVersion, 0);
    return new Promise(resolve => { resolveRequest = resolve; });
  };
  const pending = simulation.flush();
  simulation.chooseGroups(2); simulation.update(1);
  assert.equal(calls, 1);
  resolveRequest(response({state:state(1)})); await pending;
  assert.equal(simulation.state.version, 1);
  assert.deepEqual(simulation.pendingAction, {gateGroups:2});
  globalThis.fetch = async (url, options) => {
    const body = JSON.parse(options.body);
    assert.equal(body.expectedVersion, 1);
    assert.equal(body.action.gateGroups, 2);
    return response({state:state(2)});
  };
  await simulation.flush(); assert.equal(simulation.state.version, 2);
});

test('leaving a run prevents an old response from replacing the current client state', async t => {
  const original = globalThis.fetch; t.after(() => { globalThis.fetch = original; });
  const simulation = new ServerSimulation(dam); simulation.runId='test'; simulation.state=state(0);
  let resolveRequest;
  globalThis.fetch = async () => new Promise(resolve => { resolveRequest = resolve; });
  const pending = simulation.flush(); simulation.dispose();
  resolveRequest(response({state:state(1)})); await pending;
  assert.equal(simulation.state.version, 0);
});
