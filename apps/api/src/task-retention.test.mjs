import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const server = await readFile(new URL("./server.ts", import.meta.url), "utf8");

test("completed teacher/student tasks retain the existing two-day rule", () => {
  assert.match(server, /oldCompletedTaskRetentionDays = 2/);
  assert.match(server, /status = 'completed' AND dueDate <> '' AND dueDate < \?/);
});

test("unfinished teacher/student tasks are cleaned only after five due-date days", () => {
  assert.match(server, /oldIncompleteTaskRetentionDays = 5/);
  const cleanup = server.match(/async function cleanupOldIncompleteTasks\(\) \{([\s\S]*?)\n\}/)?.[1] ?? "";
  assert.match(cleanup, /status <> 'completed' AND dueDate <> '' AND dueDate < \?/);
  assert.match(cleanup, /DELETE FROM task_files/);
  assert.match(cleanup, /DELETE FROM parent_exports/);
  assert.match(cleanup, /DELETE FROM tasks/);
  assert.doesNotMatch(cleanup, /personal_tasks/);
  assert.match(server, /await cleanupOldIncompleteTasks\(\)/);
  const maintenance = server.match(/dashboardMaintenancePromise = \(async \(\) => \{([\s\S]*?)\n  \}\)\(\)/)?.[1] ?? "";
  const completedCleanupIndex = maintenance.indexOf("await cleanupOldCompletedTasks()");
  const evidenceReconciliationIndex = maintenance.indexOf("await reconcileTaskEvidenceIfDue()");
  const incompleteCleanupIndex = maintenance.indexOf("await cleanupOldIncompleteTasks()");
  assert.ok(completedCleanupIndex >= 0 && completedCleanupIndex < evidenceReconciliationIndex);
  assert.ok(evidenceReconciliationIndex >= 0 && evidenceReconciliationIndex < incompleteCleanupIndex);
});

test("task-evidence fallback reconciliation is throttled while task writes still update status immediately", () => {
  assert.match(server, /taskEvidenceReconciliationIntervalMs = 12 \* 60 \* 60 \* 1000/);
  const reconciliation = server.match(/async function reconcileTaskEvidenceIfDue\(\) \{([\s\S]*?)\n\}/)?.[1] ?? "";
  assert.match(reconciliation, /startedAt - taskEvidenceReconciliationAt < taskEvidenceReconciliationIntervalMs/);
  assert.match(reconciliation, /await markTasksWithTaskEvidenceCompleted\(\)/);

  const maintenance = server.match(/dashboardMaintenancePromise = \(async \(\) => \{([\s\S]*?)\n  \}\)\(\)/)?.[1] ?? "";
  assert.doesNotMatch(maintenance, /await markTasksWithTaskEvidenceCompleted\(\)/);
  assert.match(server, /await run\("UPDATE tasks SET status = 'completed', updatedAt = \? WHERE id = \?", \[timestamp, task\.id\]\)/);
  assert.match(server, /const nextStatus = payload\.status \?\? \(hasTeacherComment \? "completed" : existing\.status\)/);
});
