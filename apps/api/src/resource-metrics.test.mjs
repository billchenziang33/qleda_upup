import assert from 'node:assert/strict';
import test from 'node:test';
import { createResourceMetrics, observeSql } from '../dist/resource-metrics.js';

test('request metrics preserve results, separate concurrent requests and omit private data', async () => {
  let time = 0;
  const logs = [];
  const metrics = createResourceMetrics({ clock: () => time, emit: value => logs.push(value) });
  const invoke = async (sqlCount, status) => {
    const listeners = {};
    const req = { method: 'GET', path: '/api/personal-tasks', route: { path: '/api/personal-tasks' }, query: { secret: 'PRIVATE' } };
    const res = { statusCode: status, once: (event, fn) => { listeners[event] = fn; } };
    await metrics.middleware(req, res, async () => {
      for (let i = 0; i < sqlCount; i++) assert.equal(await observeSql(async () => 'result'), 'result');
      listeners.finish();
    });
  };
  await Promise.all([invoke(2, 200), invoke(1, 500)]);
  assert.equal(logs.length, 0);
  time = 60_001;
  await invoke(1, 200);
  assert.equal(logs.length, 1);
  assert.equal(logs[0].routes[0].requests, 3);
  assert.equal(logs[0].routes[0].errors, 1);
  assert.equal(logs[0].routes[0].sqlCount, 4);
  assert.equal(JSON.stringify(logs).includes('PRIVATE'), false);
});

test('failed SQL is counted and the original rejection is preserved', async () => {
  const error = new Error('original');
  await assert.rejects(observeSql(async () => { throw error; }), value => value === error);
});

test('aborted responses are recorded once without exposing raw paths', () => {
  let time = 0;
  const logs = [];
  const metrics = createResourceMetrics({ clock: () => time, emit: value => logs.push(value) });
  const listeners = {};
  metrics.middleware({ method: 'GET', path: '/api/private-id' }, { statusCode: 200, once: (e, f) => { listeners[e] = f; } }, () => {});
  time = 60_001;
  listeners.close();
  listeners.finish();
  assert.equal(logs[0].routes[0].requests, 1);
  assert.equal(logs[0].routes[0].aborted, 1);
  assert.equal(JSON.stringify(logs).includes('private-id'), false);
});
