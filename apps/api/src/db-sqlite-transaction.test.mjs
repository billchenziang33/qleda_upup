import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";

assert.ok(!process.env.MYSQL_HOST && !process.env.DATABASE_URL, "SQLite integration test must not connect to MySQL");
const { all, run, runTransaction } = await import("../dist/db.js");
const owner = "transaction-fixture";
const testTaskId = `test-${randomUUID()}`;
const subtaskId = `subtask-${randomUUID()}`;
const calendarTaskId = `calendar-${randomUUID()}`;
const rollbackSubtaskId = `rollback-${randomUUID()}`;
const timestamp = new Date().toISOString();

test("SQLite commits linked rows together and rolls back partial writes", async () => {
  await runTransaction([
    {
      sql: "INSERT INTO personal_test_subtasks (id, ownerId, testTaskId, title, completed, createdAt, updatedAt) VALUES (?, ?, ?, ?, 0, ?, ?)",
      params: [subtaskId, owner, testTaskId, "Atomic subtask", timestamp, timestamp]
    },
    {
      sql: "INSERT INTO personal_tasks (id, ownerId, title, description, date, priority, category, isPriority, completed, createdAt, updatedAt) VALUES (?, ?, ?, '', ?, 'medium', 'homework', 0, 0, ?, ?)",
      params: [calendarTaskId, owner, "Atomic subtask", "2026-10-12", timestamp, timestamp]
    }
  ]);
  assert.equal((await all("SELECT id FROM personal_test_subtasks WHERE id = ?", [subtaskId])).length, 1);
  assert.equal((await all("SELECT id FROM personal_tasks WHERE id = ? AND category = 'homework'", [calendarTaskId])).length, 1);

  const missing = new Error("missing parent");
  await assert.rejects(runTransaction([
    {sql:"SELECT id FROM personal_tasks WHERE id = ?",params:[calendarTaskId],requireRow:missing},
    {sql:"UPDATE personal_tasks SET completed = 1 WHERE id = ?",params:[calendarTaskId]},
    {sql:"SELECT id FROM personal_tasks WHERE id = ?",params:[testTaskId],requireRow:missing}
  ]), error=>error===missing);
  assert.equal((await all("SELECT completed FROM personal_tasks WHERE id = ?",[calendarTaskId]))[0].completed,0);

  await assert.rejects(runTransaction([
    {
      sql: "INSERT INTO personal_test_subtasks (id, ownerId, testTaskId, title, completed, createdAt, updatedAt) VALUES (?, ?, ?, ?, 0, ?, ?)",
      params: [rollbackSubtaskId, owner, testTaskId, "Must roll back", timestamp, timestamp]
    },
    {
      sql: "INSERT INTO personal_tasks (id, ownerId, title, description, date, priority, category, isPriority, completed, createdAt, updatedAt) VALUES (?, ?, ?, '', ?, 'medium', 'homework', 0, 0, ?, ?)",
      params: [calendarTaskId, owner, "Duplicate calendar ID", "2026-10-13", timestamp, timestamp]
    }
  ]));
  assert.equal((await all("SELECT id FROM personal_test_subtasks WHERE id = ?", [rollbackSubtaskId])).length, 0);
  assert.equal((await all("SELECT id FROM personal_tasks WHERE id = ?", [calendarTaskId])).length, 1);

  await run("DELETE FROM personal_test_subtasks WHERE id = ?", [subtaskId]);
  await run("DELETE FROM personal_tasks WHERE id = ?", [calendarTaskId]);
});
