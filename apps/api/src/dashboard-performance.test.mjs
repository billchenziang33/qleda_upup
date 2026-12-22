import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const [server, database] = await Promise.all([
  readFile(new URL("./server.ts", import.meta.url), "utf8"),
  readFile(new URL("./db.ts", import.meta.url), "utf8")
]);

test("dashboard version uses one marker query instead of table-wide counts", () => {
  const versionReader = server.match(/async function readDashboardVersion\(\) \{([\s\S]*?)\n\}/)?.[1] ?? "";
  assert.match(versionReader, /readDashboardVersionMarker\(\)/);
  assert.doesNotMatch(versionReader, /SELECT COUNT\(\*\)/);
  assert.doesNotMatch(versionReader, /Promise\.all/);
});

test("dashboard derives correction status from already-loaded task files", () => {
  const dashboardReader = server.match(/app\.get\("\/api\/dashboard"[\s\S]*?(?=\napp\.|\nconst )/)?.[0] ?? "";
  assert.match(dashboardReader, /taskFiles\s*\.filter\([\s\S]*?uploaderRole === "assistant"[\s\S]*?fileType\.toLowerCase\(\)\.startsWith\("image\/"\)/);
  assert.doesNotMatch(dashboardReader, /SELECT DISTINCT taskId\s+FROM task_files/i);
});

test("database initialization is single-flight across concurrent requests", () => {
  assert.match(database, /let schemaReadyPromise: Promise<void> \| null = null/);
  assert.match(database, /schemaReadyPromise = \(async \(\) => \{/);
  assert.match(database, /await schemaReadyPromise/);
});

test("dashboard loads both daily check collections with one indexed-date read", () => {
  const dashboardReader = server.match(/app\.get\("\/api\/dashboard"[\s\S]*?(?=\napp\.|\nconst )/)?.[0] ?? "";
  assert.match(dashboardReader, /FROM daily_check_entries WHERE dateKey = \?/);
  assert.match(dashboardReader, /UNION ALL[\s\S]*FROM daily_check_task_notes WHERE dateKey = \?/);
  assert.match(dashboardReader, /dailyCheckRows\s*\.filter\([\s\S]*recordType === "entry"/);
  assert.match(dashboardReader, /dailyCheckRows\s*\.filter\([\s\S]*recordType === "note"/);
  assert.doesNotMatch(dashboardReader, /all<DailyCheck(?:Entry|TaskNote)Row>\("SELECT \* FROM daily_check_/);
});
