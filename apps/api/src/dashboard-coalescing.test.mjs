import assert from 'node:assert/strict';
import { mock, test } from 'node:test';

process.env.QLEDA_DISABLE_LISTEN = 'true';
let userReads = 0, title = 'old', dashboardVersionWrites = 0;
let release;
let blockFirst = true;
const gate = new Promise(resolve => { release = resolve; });
const retentionQueries = [];
const personal = { id: 'p', ownerId: 'bill', title: 'Test', description: '', date: '2026-10-08', priority: 'high', category: 'test', isPriority: 0, completed: 0, createdAt: '', updatedAt: '' };
const all = async sql => {
  if (/SELECT id FROM tasks WHERE status/.test(sql)) retentionQueries.push(sql);
  if (sql.startsWith('SELECT * FROM users')) {
    userReads++;
    if (blockFirst) { blockFirst = false; await gate; }
    return [{ id: 'teacher', name: 'Teacher', role: 'teacher', createdAt: '' }];
  }
  if (!sql.includes('FROM tasks') && sql.includes('FROM students') && sql.includes('INNER JOIN users')) return [{ id: 'student', teacherId: 'teacher', name: 'Student' }];
  if (sql.includes('FROM tasks') && sql.includes('ORDER BY createdAt ASC')) return [{ id: 'task', studentId: 'student', title, type: 'reading', priority: 'high', dueDate: '', status: 'not_started', requiresParentExport: 0, createdAt: '', updatedAt: '' }];
  return [];
};
const run = async sql => { if (sql.includes('dashboard_versions')) dashboardVersionWrites++; };
mock.module(new URL('../dist/db.js', import.meta.url).href, { namedExports: {
  all, get: async sql => sql.includes('personal_tasks') ? personal : { marker: 'marker', updatedAt: '' },
  run,
  runTransaction: async statements => { for (const statement of statements) await run(statement.sql); },
  createId: () => 'fixture', databaseType: () => 'sqlite'
}});
const { app } = await import('../dist/server.js');

test('dashboard requests share a build and personal task writes do not invalidate unrelated dashboard data', async () => {
  const server = app.listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  const url = `http://127.0.0.1:${server.address().port}`;
  try {
    const pending = Array.from({ length: 10 }, () => fetch(url + '/api/dashboard').then(r => r.json()));
    await new Promise(resolve => setTimeout(resolve, 100));
    assert.equal(userReads, 1, 'one dashboard SQL batch for ten overlapping requests');
    const changed = await fetch(url + '/api/personal-tasks/p?owner=bill', { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ completed: true }) });
    assert.equal(changed.status, 200);
    release();
    const initial = await Promise.all(pending);
    assert.equal(initial[0].tasks[0].title, 'old');
    const cached = await fetch(url + '/api/dashboard').then(r => r.json());
    assert.equal(cached.tasks[0].title, 'old');
    assert.equal(userReads, 1);
    assert.equal(dashboardVersionWrites, 0);
    assert.deepEqual(retentionQueries, [], "neither a dashboard build nor a cache hit runs expiry cleanup");
  } finally { release(); await new Promise(resolve => server.close(resolve)); }
});
