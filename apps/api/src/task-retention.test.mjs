import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const server = await readFile(new URL("./server.ts", import.meta.url), "utf8");

test("dashboard retains its two-day display, without starting a retention delete", () => {
  assert.match(server, /oldCompletedTaskRetentionDays = completedRetentionDays/);
  assert.match(server, /countTasksWithinDays\(visibleTasks, oldCompletedTaskRetentionDays\)/);
  const maintenance = server.match(/function scheduleDashboardMaintenance\(\) \{([\s\S]*?)\n\}/)?.[1] ?? "";
  assert.match(maintenance, /await reconcileTaskEvidenceIfDue\(\)/);
  assert.doesNotMatch(maintenance, /cleanup|archive|delete|unlink/i);
  assert.doesNotMatch(server, /cleanupOld(Completed|Incomplete)Tasks|DELETE FROM tasks WHERE status/);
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
