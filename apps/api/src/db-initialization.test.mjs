import assert from 'node:assert/strict';
import { mock, test } from 'node:test';
import { readFileSync } from 'node:fs';
assert.ok(!process.env.MYSQL_HOST && !process.env.DATABASE_URL);
process.env.MYSQL_HOST = 'mock-only';
let release, fail = true, creating = 0, metadataActive = 0, metadataPeak = 0;
const gate = new Promise(resolve => { release = resolve; });
const statements = [];
const tables = [...readFileSync(new URL('./db.ts', import.meta.url), 'utf8').matchAll(/`CREATE TABLE IF NOT EXISTS (\w+)/g)].map(x => x[1]);
let poolOptions;
const pool = { execute: async sql => {
  statements.push(sql);
  const metadataRead = sql.includes("'column' AS metadata_type");
  if (metadataRead) {
    metadataActive++;
    metadataPeak = Math.max(metadataPeak, metadataActive);
    await new Promise(resolve => setTimeout(resolve, 0));
    metadataActive--;
  }
  if (fail) { await gate; throw new Error('initialization failed'); }
  if (sql.includes('information_schema.TABLES')) return [tables.map(TABLE_NAME => ({ TABLE_NAME }))];
  if (metadataRead) return [[
    ...['task_files','shared_files'].flatMap(table_name => ['fileData','fileSize'].map(item_name => ({ metadata_type: 'column', table_name, item_name, item_count: null }))),
    ...['category','isPriority'].map(item_name => ({ metadata_type: 'column', table_name: 'personal_tasks', item_name, item_count: null })),
    ...[['tasks','idx_tasks_status_due'],['task_files','idx_task_files_task_role_type'],['audit_logs','idx_audit_logs_entity']].map(([table_name,item_name]) => ({ metadata_type: 'index', table_name, item_name, item_count: null })),
    { metadata_type: 'count', table_name: 'users', item_name: null, item_count: 1 },
    { metadata_type: 'count', table_name: 'personal_tasks', item_name: null, item_count: 0 },
    { metadata_type: 'count', table_name: 'personal_test_subtasks', item_name: null, item_count: 0 }
  ]];
  if (sql.includes('COUNT(*)')) return [[{ count: 1 }]];
  return [[]];
}};
mock.module('mysql2/promise', { defaultExport: { createPool: options => { creating++; poolOptions = options; return pool; } } });
const { getDatabase } = await import('../dist/db.js');

test('concurrent callers wait for initialization failure; retry shares a read-only ready-schema fast path', async () => {
  const first = getDatabase();
  assert.equal(poolOptions.maxIdle, 2);
  assert.equal(poolOptions.idleTimeout, 60000);
  assert.equal(poolOptions.connectionLimit, 10);
  let settled = false;
  const second = getDatabase().finally(() => { settled = true; });
  const outcome = Promise.allSettled([first, second]);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(settled, false, 'a pool object is not proof of readiness');
  release();
  assert.deepEqual((await outcome).map(x => x.status), ['rejected','rejected']);
  fail = false;
  statements.length = 0;
  const recovered = await Promise.all(Array.from({ length: 20 }, () => getDatabase()));
  assert.ok(recovered.every(x => x === pool));
  assert.equal(creating, 1);
  assert.ok(statements.every(sql => /^\s*SELECT\b/i.test(sql)), 'an existing ready database needs no startup writes');
  assert.equal(statements.length, 2, 'table discovery plus one combined read-only metadata query');
  assert.equal(metadataPeak, 1, 'all metadata and legacy counts use one query');
  console.log(JSON.stringify({ concurrentInitializers: 20, startupChecks: statements.length, metadataQueries: metadataPeak, startupWrites: 0 }));
});
