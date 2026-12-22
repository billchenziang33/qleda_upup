import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { mock, test } from "node:test";

assert.ok(!process.env.MYSQL_HOST && !process.env.DATABASE_URL);
process.env.MYSQL_HOST = "mock-only";
const events = [];
let failOn = "";
const tableNames = [...readFileSync(new URL("./db.ts", import.meta.url), "utf8").matchAll(/`CREATE TABLE IF NOT EXISTS (\w+)/g)].map((match) => match[1]);
const connection = {
  beginTransaction: async () => events.push("begin"),
  execute: async (sql) => {
    events.push(sql);
    if (sql === failOn) throw new Error("fixture failure");
    if (sql.includes("information_schema.TABLES")) return [tableNames.map((TABLE_NAME) => ({ TABLE_NAME }))];
    if (sql.includes("information_schema.COLUMNS") && !sql.includes("COUNT(*)")) return [[
      ...["task_files", "shared_files"].flatMap((TABLE_NAME) => ["fileData", "fileSize"].map((COLUMN_NAME) => ({ TABLE_NAME, COLUMN_NAME }))),
      ...["category", "isPriority"].map((COLUMN_NAME) => ({ TABLE_NAME: "personal_tasks", COLUMN_NAME }))
    ]];
    if (sql.includes("information_schema.STATISTICS") && !sql.includes("COUNT(*)")) return [[
      { TABLE_NAME: "tasks", INDEX_NAME: "idx_tasks_status_due" },
      { TABLE_NAME: "task_files", INDEX_NAME: "idx_task_files_task_role_type" },
      { TABLE_NAME: "audit_logs", INDEX_NAME: "idx_audit_logs_entity" }
    ]];
    if (sql.includes("legacy_count")) return [[
      { table_name: "personal_tasks", legacy_count: 0 },
      { table_name: "personal_test_subtasks", legacy_count: 0 }
    ]];
    if (sql.includes("COUNT(*)")) return [[{ count: 1 }]];
    return [[]];
  },
  commit: async () => events.push("commit"),
  rollback: async () => events.push("rollback"),
  release: () => events.push("release")
};
mock.module("mysql2/promise", { defaultExport: { createPool: () => ({
  execute: connection.execute,
  getConnection: async () => connection
}) } });
const { getDatabase, runTransaction } = await import("../dist/db.js");
await getDatabase();
events.length = 0;

test("transaction commits all writes on one database connection", async () => {
  await runTransaction([
    { sql: "INSERT INTO personal_test_subtasks VALUES (?, ?)", params: ["subtask-1", "bill"] },
    { sql: "INSERT INTO personal_tasks VALUES (?, ?)", params: ["calendar-1", "bill"] }
  ]);
  assert.deepEqual(events, [
    "begin",
    "INSERT INTO personal_test_subtasks VALUES (?, ?)",
    "INSERT INTO personal_tasks VALUES (?, ?)",
    "commit",
    "release"
  ]);
});

test("a missing parent locks and rolls back before inserting a child", async () => {
  events.length = 0;
  const stale = new Error("stale parent");
  await assert.rejects(runTransaction([
    {sql:"SELECT id FROM personal_tasks WHERE id = ?",params:["gone"],requireRow:stale},
    {sql:"INSERT INTO personal_test_subtasks VALUES (?, ?)",params:["stale","bill"]}
  ]), error=>error===stale);
  assert.deepEqual(events,["begin","SELECT id FROM personal_tasks WHERE id = ? FOR UPDATE","rollback","release"]);
});

test("transaction rolls back and releases the connection after a failed write", async () => {
  events.length = 0;
  failOn = "INSERT INTO personal_tasks VALUES (?, ?)";
  await assert.rejects(runTransaction([
    { sql: "INSERT INTO personal_test_subtasks VALUES (?, ?)", params: ["subtask-2", "bill"] },
    { sql: failOn, params: ["calendar-2", "bill"] }
  ]), /fixture failure/);
  assert.deepEqual(events, [
    "begin",
    "INSERT INTO personal_test_subtasks VALUES (?, ?)",
    failOn,
    "rollback",
    "release"
  ]);
});
