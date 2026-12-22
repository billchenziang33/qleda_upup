import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import test from "node:test";
import ts from "typescript";

const source = ts.createSourceFile("TestSchedulePage.tsx", readFileSync(new URL("./TestSchedulePage.tsx", import.meta.url), "utf8"), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
let load;
function find(node) {
  if (ts.isFunctionDeclaration(node) && node.name?.text === "load") load = node;
  ts.forEachChild(node, find);
}
find(source);
assert.ok(load);
const code = ts.transpileModule(load.getText(source), { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText;
const fixture = [
  { id: "t1", title: "Z Quiz", category: "test", date: "2026-09-01", isPriority: false },
  { id: "t2", title: "A Quiz", category: "test", date: "2026-09-01", isPriority: false },
  { id: "legacy", title: "期中", category: null, date: "2026-12-02", isPriority: false },
  { id: "other", title: "Quiz homework", category: "homework", date: "2026-10-01", isPriority: false },
  { id: "priority", title: "Quiz priority", category: "test", date: "2026-10-02", isPriority: true }
];

function harness({ reject = false, tasks = fixture, today = "2026-08-01" } = {}) {
  const state = { parents: [], subtasks: [], reads: [], batches: [], errors: [], loading: [] };
  const getPersonalTaskCategory = task => task.category || (/quiz|期中/i.test(task.title) ? "test" : "homework");
  const context = {
    cancelled: false, ownerId: "bill", semesterMonths: ["2026-09", "2026-10", "2026-11", "2026-12"],
    getLocalDateKey: () => today,
    getPersonalTaskCategory,
    loadCalendarTasks: async (month, owner) => { state.reads.push({ month, owner }); if (reject) throw new Error("offline"); return tasks.filter(task => task.date.startsWith(month)); },
    loadSemesterTestTasks: async (months, owner, fromDate) => { state.reads.push({ months: [...months], owner, fromDate }); if (reject) throw new Error("offline"); return tasks.filter(task => !task.isPriority && task.date >= fromDate && getPersonalTaskCategory(task) === "test"); },
    loadTestSubtasksBatch: async (ids, owner) => { state.batches.push({ ids: [...ids], owner }); return { t1: [{ id: "sub", date: "2026-10-25", completed: true }] }; },
    setIsLoading: value => state.loading.push(value), setError: value => state.errors.push(value),
    setCalendarTasks: value => state.parents.push(value), setSubtasks: value => state.subtasks.push(value)
  };
  return { context, state, run: runInNewContext(code + "\nload", context) };
}

test("Test Schedule performs one parent read and the existing one subtask batch, preserving sort and fields", async () => {
  const h = harness();
  await h.run();
  assert.equal(h.state.reads.length, 1);
  assert.deepEqual(h.state.reads[0].months, ["2026-09", "2026-10", "2026-11", "2026-12"]);
  assert.equal(h.state.reads[0].owner, "bill");
  assert.equal(h.state.reads[0].fromDate, "2026-08-01");
  assert.deepEqual(Array.from(h.state.parents[0], task => task.id), ["t2", "t1", "legacy"]);
  assert.deepEqual(JSON.parse(JSON.stringify(h.state.parents[0][0])), fixture[1]);
  assert.deepEqual(Array.from(h.state.batches[0].ids), ["t2", "t1", "legacy"]);
  assert.equal(h.state.batches[0].owner, "bill");
  assert.equal(h.state.subtasks[0].t1[0].completed, true);
  assert.equal(h.state.subtasks[0].t1[0].date, "2026-10-25");
});

test("Test Schedule keeps today's tests through the day and hides older tests without deleting calendar records", async () => {
  const tasks = [
    { id: "past", title: "MAT344 Quiz 5", category: "test", date: "2026-11-12", isPriority: false },
    { id: "today", title: "CSC316 Quiz 4", category: "test", date: "2026-11-13", isPriority: false },
    { id: "future", title: "CSC209 Term Test 2", category: "test", date: "2026-11-14", isPriority: false }
  ];
  const h = harness({ tasks, today: "2026-11-13" });
  await h.run();

  assert.deepEqual(Array.from(h.state.parents[0], task => task.id), ["today", "future"]);
  assert.equal(h.state.reads[0].fromDate, "2026-11-13");
  assert.deepEqual(Array.from(h.state.batches[0].ids), ["today", "future"]);
  assert.deepEqual(Array.from(tasks, task => task.id), ["past", "today", "future"]);
  assert.equal(h.state.reads.length, 1);
});

test("empty semesters keep the existing empty view without an unnecessary subtask request", async () => {
  const h = harness({ tasks: [] });
  await h.run();
  assert.equal(h.state.reads.length, 1);
  assert.equal(h.state.batches.length, 0);
  assert.equal(h.state.parents[0].length, 0);
  assert.equal(h.state.loading.at(-1), false);
});

test("failed reads keep the existing error and finish loading, not a successful empty response", async () => {
  const h = harness({ reject: true });
  await h.run();
  assert.equal(h.state.errors.at(-1), "Test Schedule could not be loaded. Please try again.");
  assert.equal(h.state.parents.length, 0);
  assert.equal(h.state.batches.length, 0);
  assert.equal(h.state.loading.at(-1), false);
});

test("an unmounted schedule never applies a late read", async () => {
  const h = harness();
  h.context.cancelled = true;
  await h.run();
  assert.equal(h.state.parents.length, 0);
  assert.equal(h.state.subtasks.length, 0);
});
