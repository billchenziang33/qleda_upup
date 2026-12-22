import assert from 'node:assert/strict';
import test from 'node:test';
import { createReadSingleFlight } from '../dist/read-single-flight.js';
const deferred = () => { let resolve, reject; const promise = new Promise((a,b) => { resolve=a; reject=b; }); return { promise, resolve, reject }; };

test('20 identical concurrent reads execute once; sequential reads stay fresh', async () => {
  const reads = createReadSingleFlight();
  const gate = deferred();
  let calls = 0;
  const operation = () => { calls++; return gate.promise; };
  const pending = Array.from({ length: 20 }, () => reads.read('bill:range', operation));
  await Promise.resolve();
  assert.equal(calls, 1);
  gate.resolve('value');
  assert.deepEqual(await Promise.all(pending), Array(20).fill('value'));
  assert.equal(await reads.read('bill:range', async () => { calls++; return 'new'; }), 'new');
  assert.equal(calls, 2);
});
test('owners, ranges and parameters never share reads', async () => {
  const reads = createReadSingleFlight();
  assert.deepEqual(await Promise.all(['bill:range1','kevin:range1','bill:range2'].map(k => reads.read(k, async () => k))), ['bill:range1','kevin:range1','bill:range2']);
});
test('a write invalidates old reads and old finalizers cannot remove new reads', async () => {
  const reads = createReadSingleFlight();
  const old = deferred(), next = deferred();
  const before = reads.read('key', () => old.promise);
  reads.invalidate();
  const after = reads.read('key', () => next.promise);
  old.resolve('old');
  assert.equal(await before, 'old');
  const joined = reads.read('key', () => { throw new Error('should join the new read'); });
  next.resolve('new');
  assert.deepEqual(await Promise.all([after, joined]), ['new', 'new']);
});
test('failed reads are removed and can recover; capacity is bounded', async () => {
  const reads = createReadSingleFlight(1);
  await assert.rejects(reads.read('failed', async () => { throw new Error('fail'); }));
  assert.equal(await reads.read('failed', async () => 'recovered'), 'recovered');
  const gate = deferred();
  const pending = reads.read('one', () => gate.promise);
  let calls = 0;
  await Promise.all([reads.read('two', async () => ++calls), reads.read('two', async () => ++calls)]);
  assert.equal(calls, 2);
  gate.resolve(); await pending;
});
