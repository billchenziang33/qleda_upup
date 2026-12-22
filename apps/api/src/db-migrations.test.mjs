import assert from 'node:assert/strict';
import { mock, test } from 'node:test';
assert.ok(!process.env.MYSQL_HOST && !process.env.DATABASE_URL);
process.env.MYSQL_HOST = 'mock-only';
const sqlCalls = [];
mock.module('mysql2/promise', { defaultExport: { createPool: () => ({ execute: async sql => {
  sqlCalls.push(sql);
  if (sql.includes("'column' AS metadata_type")) return [[
    { metadata_type: 'count', table_name: 'users', item_count: 1 },
    { metadata_type: 'count', table_name: 'personal_tasks', item_count: 1 },
    { metadata_type: 'count', table_name: 'personal_test_subtasks', item_count: 1 }
  ]];
  if (sql.includes('information_schema.')) return [[]];
  if (sql.includes('legacy_count')) return [[{ table_name: 'personal_tasks', legacy_count: 1 }, { table_name: 'personal_test_subtasks', legacy_count: 1 }]];
  if (sql.includes('COUNT(*)')) return [[{ count: 1 }]];
  return [[]];
}}) }});
const { getDatabase } = await import('../dist/db.js');
test('missing-schema setup and legacy-owner migration still run only when required', async () => {
  await getDatabase();
  assert.equal(sqlCalls.filter(x => x.startsWith('CREATE TABLE')).length, 14);
  assert.equal(sqlCalls.filter(x => x.startsWith('ALTER TABLE') && x.includes('ADD COLUMN')).length, 6);
  assert.equal(sqlCalls.filter(x => x.startsWith('ALTER TABLE') && x.includes('ADD INDEX')).length, 3);
  assert.equal(sqlCalls.filter(x => x.startsWith('UPDATE personal_')).length, 2);
});

test('teaching notes support supplementary Unicode without changing nullability', () => {
  const taskSchema = sqlCalls.find(sql => sql.startsWith('CREATE TABLE IF NOT EXISTS tasks ('));
  const entrySchema = sqlCalls.find(sql => sql.startsWith('CREATE TABLE IF NOT EXISTS daily_check_entries ('));
  const taskNoteSchema = sqlCalls.find(sql => sql.startsWith('CREATE TABLE IF NOT EXISTS daily_check_task_notes ('));
  assert.match(taskSchema, /teacherComment TEXT CHARACTER SET utf8mb4 COLLATE utf8mb4_general_ci\s*[,\n]/);
  assert.match(taskSchema, /assistantNote TEXT CHARACTER SET utf8mb4 COLLATE utf8mb4_general_ci\s*[,\n]/);
  assert.match(entrySchema, /note TEXT CHARACTER SET utf8mb4 COLLATE utf8mb4_general_ci NOT NULL/);
  assert.match(taskNoteSchema, /note TEXT CHARACTER SET utf8mb4 COLLATE utf8mb4_general_ci NOT NULL/);
});
