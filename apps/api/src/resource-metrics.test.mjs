import assert from 'node:assert/strict';
import test from 'node:test';
import { tracingChannel } from 'node:diagnostics_channel';
import { setTimeout as delay } from 'node:timers/promises';
import mysql from 'mysql2/promise';
import { createResourceMetrics, observeMysqlRead, observeSql } from '../dist/resource-metrics.js';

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

async function measuredRead(ready, execute, expectedError) {
  let time = 0;
  const logs = [];
  const metrics = createResourceMetrics({ clock: () => time, emit: value => logs.push(value) });
  const listeners = {};
  const res = { statusCode: 200, once: (event, handler) => { listeners[event] = handler; } };
  await metrics.middleware({ method: 'GET', path: '/api/private-id' }, res, async () => {
    const read = observeSql(() => observeMysqlRead(ready, execute));
    if (expectedError) await assert.rejects(read, expectedError);
    else assert.equal(await read, 'PRIVATE');
    time = 60_001;
    listeners.finish();
  });
  assert.doesNotMatch(JSON.stringify(logs), /private-id|PRIVATE|closed/i);
  assert.equal(logs[0].routes[0].sqlCount, 1);
  assert.equal(logs[0].routes[0].sqlErrors, Number(Boolean(expectedError)));
  return logs[0].routes[0];
}

test('read timing separates readiness, acquisition and round trip without leaking or misclassifying missing traces', async () => {
  const trace = tracingChannel('mysql2:pool:connect');
  const execute = pool => new Promise(resolve => {
    trace.traceCallback(cb => setTimeout(() => cb(null, pool), 3), 0, { database: 'PRIVATE' }, null,
      async (_, value) => { await delay(3); resolve(value); });
  });
  const ready = async () => { await delay(3); return 'PRIVATE'; };
  const [traced, untraced] = await Promise.all([
    measuredRead(ready, execute), measuredRead(ready, async value => { await delay(3); return value; })
  ]);
  assert.ok(traced.readReadyMs > 0 && traced.readAcquireMs > 0 && traced.readExecuteMs > 0);
  assert.ok(traced.readReadyMs + traced.readAcquireMs + traced.readExecuteMs <= traced.sqlMs + 0.001);
  assert.equal(traced.readUnsplitMs, 0);
  assert.equal(untraced.readAcquireMs + untraced.readExecuteMs, 0);
  assert.ok(untraced.readUnsplitMs > 0);
});

test('readiness and real driver acquisition failures do not count as execution or change errors', async () => {
  const failure = new Error('PRIVATE');
  const init = await measuredRead(async () => { await delay(2); throw failure; }, assert.fail, e => e === failure);
  assert.ok(init.readReadyMs > 0);
  assert.equal(init.readAcquireMs + init.readExecuteMs + init.readUnsplitMs, 0);
  // Closing a never-used pool before execute exercises the actual driver without opening a connection.
  const closed = mysql.createPool({ host: 'invalid.invalid' });
  await closed.end();
  const acquisition = await measuredRead(async () => closed, p => p.execute('SELECT 1'), /Pool is closed/);
  assert.ok(acquisition.readAcquireMs > 0);
  assert.equal(acquisition.readExecuteMs + acquisition.readUnsplitMs, 0);
});

test('a queued callback can run outside the request without losing a failed query or affecting the next read', async () => {
  const trace = tracingChannel('mysql2:pool:connect');
  const failure = new Error('PRIVATE');
  let resume;
  const queued = new Promise(resolve => { resume = resolve; });
  const request = measuredRead(async () => 'PRIVATE', () => new Promise((_, reject) => {
    trace.traceCallback(cb => resume(cb), 0, {}, null, () => setTimeout(() => reject(failure), 2));
  }), error => error === failure);
  const dispatch = await queued;
  await delay(2);
  dispatch(null, {});
  const failed = await request;
  assert.ok(failed.readAcquireMs > 0 && failed.readExecuteMs > 0);
  assert.equal(failed.readUnsplitMs, 0);
  const next = await measuredRead(async () => 'PRIVATE', async value => value);
  assert.equal(next.readAcquireMs + next.readExecuteMs, 0);
});
