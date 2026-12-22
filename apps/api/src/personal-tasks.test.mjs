import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const [server, database] = await Promise.all([
  readFile(new URL("./server.ts", import.meta.url), "utf8"),
  readFile(new URL("./db.ts", import.meta.url), "utf8")
]);

test("personal task persistence is isolated from teaching tables", () => {
  assert.match(database, /CREATE TABLE IF NOT EXISTS personal_tasks/);
  assert.match(database, /idx_personal_tasks_owner_date/);
  assert.match(database, /idx_personal_tasks_owner_priority/);
  assert.match(database, /personal_test_subtasks/);
  assert.match(database, /idx_personal_test_subtasks_owner_test/);
  assert.match(database, /isPriority/);
  assert.match(database, /category/);
  assert.match(database, /ensureSqliteColumn\(db, "personal_tasks", "isPriority"/);
  assert.match(database, /\["personal_tasks", "isPriority", "TINYINT NOT NULL DEFAULT 0"\]/);
  assert.match(server, /defaultPersonalCalendarOwnerId = "bill"/);
  assert.match(server, /z\.enum\(\["bill", "kevin", "lan", "monica"\]\)/);
  assert.match(server, /app\.get\("\/api\/personal-tasks"/);
  assert.match(server, /app\.post\("\/api\/personal-tasks"/);
  assert.match(server, /app\.patch\("\/api\/personal-tasks\/:taskId"/);
  assert.match(server, /app\.delete\("\/api\/personal-tasks\/:taskId"/);
});

test("personal task mutations validate and scope records to the private owner", () => {
  assert.match(server, /personalTaskCreateSchema/);
  assert.match(server, /personalTestSubtaskCreateSchema/);
  assert.match(server, /personal-test-subtasks/);
  assert.match(server, /getOwnedTestTask/);
  assert.match(server, /personalTaskUpdateSchema = z\.object/);
  assert.doesNotMatch(server, /personalTaskCreateSchema\.partial\(\)/);
  assert.match(server, /z\.enum\(\["high", "medium", "low"\]\)/);
  assert.match(server, /personalTaskDateSchema/);
  assert.match(server, /isPriority/);
  assert.match(server, /category/);
  assert.match(server, /scope/);
  assert.match(server, /isPriority = 0/);
  assert.match(server, /isPriority = 1/);
  assert.match(server, /z\.literal\(""\)/);
  assert.match(server, /WHERE id = \? AND ownerId = \?/);
  assert.match(server, /owner: personalCalendarOwnerIdSchema\.default/);
  assert.match(database, /UPDATE personal_tasks SET ownerId/);
});

test("personal task mutations do not invalidate the unrelated teaching dashboard", () => {
  const routeStarts = [
    'app.post("/api/personal-tasks"',
    'app.patch("/api/personal-tasks/:taskId"',
    'app.post("/api/personal-test-subtasks"',
    'app.patch("/api/personal-test-subtasks/:subtaskId"',
    'app.delete("/api/personal-test-subtasks/:subtaskId"',
    'app.delete("/api/personal-tasks/:taskId"'
  ];
  for (const routeStart of routeStarts) {
    const routeIndex = server.indexOf(routeStart);
    assert.notEqual(routeIndex, -1, `route exists: ${routeStart}`);
    const nextRouteIndex = server.indexOf("\napp.", routeIndex + routeStart.length);
    const routeBody = server.slice(routeIndex, nextRouteIndex === -1 ? undefined : nextRouteIndex);
    assert.doesNotMatch(routeBody, /touchDashboardVersion\(/, `${routeStart} must not bump teaching dashboard version`);
  }
});

test("personal task calendar reads accept an inclusive bounded date range and retain the legacy month query", () => {
  assert.match(server, /startDate: z\.string\(\)\.regex\(\/\^\\d\{4\}-\\d\{2\}-\\d\{2\}\$\/\)\.optional\(\)/);
  assert.match(server, /endDate: z\.string\(\)\.regex\(\/\^\\d\{4\}-\\d\{2\}-\\d\{2\}\$\/\)\.optional\(\)/);
  assert.match(server, /date range cannot be combined with month/);
  assert.match(server, /date range must be at most 31 days/);
  assert.match(server, /date >= \? AND date <= \?/);
  assert.match(server, /ORDER BY date ASC, completed ASC, createdAt ASC/);
});

test("MySQL requests share schema initialization and retry it after initialization failure", () => {
  assert.match(database, /if \(!schemaReady\)/);
  assert.match(database, /if \(!schemaReadyPromise\)/);
  assert.match(database, /await schemaReadyPromise/);
  assert.match(database, /schemaReadyPromise = null/);
});
