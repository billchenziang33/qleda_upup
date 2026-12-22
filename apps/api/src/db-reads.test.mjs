import assert from 'node:assert/strict';
import { mock, test } from 'node:test';

assert.ok(!process.env.MYSQL_HOST && !process.env.DATABASE_URL, 'Mock tests must not inherit a real database');
process.env.MYSQL_HOST = 'mock-only';
let calls = 0;
let value = 'initial';
let wait = null;
let fail = false;
const pool = { execute: async (sql, params = []) => {
  if (sql.includes('fixture_reads')) {
    calls++;
    const result = [{ owner: params[0], value }];
    if (wait) await wait;
    if (fail) throw new Error('transient');
    return [result];
  }
  if (sql.startsWith('UPDATE fixture_writes')) { value = params[0]; return [{}]; }
  if (/COUNT\(\*\)/.test(sql)) return [[{ count: 1 }]];
  return [[]];
}};
mock.module('mysql2/promise', { defaultExport: { createPool: () => pool } });
const { all, run, getDatabase } = await import('../dist/db.js');
await getDatabase();

test('real all() executes one SQL for 20 reads and gives independent rows', async () => {
  calls = 0;
  const results = await Promise.all(Array.from({ length: 20 }, () => all('SELECT * FROM fixture_reads WHERE owner = ?', ['bill'])));
  assert.equal(calls, 1);
  results[0][0].value = 'mutated';
  assert.equal(results[1][0].value, 'initial');
  assert.equal((await all('SELECT * FROM fixture_reads WHERE owner = ?', ['kevin']))[0].owner, 'kevin');
  assert.equal(calls, 2);
});
test('real write invalidates a pending read and completion cannot rejoin stale data', async () => {
  let release;
  wait = new Promise(resolve => { release = resolve; });
  const before = all('SELECT * FROM fixture_reads WHERE owner = ?', ['bill']);
  await new Promise(resolve => setImmediate(resolve));
  await run('UPDATE fixture_writes SET value = ?', ['after']);
  const after = all('SELECT * FROM fixture_reads WHERE owner = ?', ['bill']);
  release(); wait = null;
  assert.equal((await before)[0].value, 'initial');
  assert.equal((await after)[0].value, 'after');
  assert.equal((await all('SELECT * FROM fixture_reads WHERE owner = ?', ['bill']))[0].value, 'after');
});
test('real failed reads recover and locking queries are never shared', async () => {
  fail = true;
  await assert.rejects(all('SELECT * FROM fixture_reads WHERE owner = ?', ['bill']));
  fail = false;
  assert.equal((await all('SELECT * FROM fixture_reads WHERE owner = ?', ['bill']))[0].value, 'after');
  calls = 0;
  await Promise.all(Array.from({ length: 3 }, () => all('SELECT * FROM fixture_reads WHERE owner = ? FOR UPDATE', ['bill'])));
  assert.equal(calls, 3);
});
