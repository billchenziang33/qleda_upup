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

test("database initialization is single-flight across concurrent requests", () => {
  assert.match(database, /let schemaReadyPromise: Promise<void> \| null = null/);
  assert.match(database, /schemaReadyPromise = \(async \(\) => \{/);
  assert.match(database, /await schemaReadyPromise/);
});
