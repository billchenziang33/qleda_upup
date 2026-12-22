import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { runInNewContext } from "node:vm";
import ts from "typescript";

// Exercise the startup function actually used by App, including its existing retry policy.
const sourceText = readFileSync(new URL("./App.tsx", import.meta.url), "utf8");
const source = ts.createSourceFile("App.tsx", sourceText, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
let startup;
function visit(node) {
  if (ts.isFunctionDeclaration(node) && node.name?.text === "loadDashboard") startup = node;
  ts.forEachChild(node, visit);
}
visit(source);
assert.ok(startup, "App must contain its real dashboard startup function");
const executable = ts.transpileModule(startup.getText(source), { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText;

function createHarness(getDashboard, initialDashboard = null) {
  const state = { errors: [], progress: [], waits: [], dashboards: [] };
  const context = {
    disposed: { current: false },
    getDashboard,
    dashboardInitialRetryDelaysMs: [0, 5000, 10000, 15000, 30000],
    isLoadingDashboardRef: { current: false },
    dashboardRef: { current: initialDashboard },
    loadedTaskFileTaskIdsRef: { current: new Set() },
    latestDashboardVersionRef: { current: "" },
    wait: async delay => { state.waits.push(delay); },
    setApiLoadProgress: value => { state.progress.push(value); },
    setError: value => { state.errors.push(value); },
    setDashboard: value => { state.dashboards.push(value); }
  };
  return { load: runInNewContext(executable + "\nloadDashboard", context), state, context };
}

test("entering the calendar stops pending teaching retries", async () => {
  let reads = 0;
  const { load, context, state } = createHarness(async () => { reads++; throw Error("cold"); });
  context.wait = async () => { context.disposed.current = true; };
  await load();
  assert.equal(reads, 1);
  assert.equal(state.dashboards.length, 0);
});

function dashboard() {
  return { version: "test-version", taskFiles: [], taskFilesLoadedTaskIds: [], tasks: [], students: [] };
}

test("a warm load reads the dashboard immediately and releases the loading guard", async () => {
  let reads = 0;
  const fixture = dashboard();
  const harness = createHarness(async () => { reads += 1; return fixture; });
  await harness.load();
  assert.equal(reads, 1);
  assert.deepEqual(harness.state.waits, []);
  assert.equal(harness.state.dashboards[0].version, fixture.version);
  assert.equal(harness.context.isLoadingDashboardRef.current, false);
});

test("a temporary startup failure retries using the existing delay and then displays data", async () => {
  let reads = 0;
  const harness = createHarness(async () => {
    if (++reads === 1) throw new Error("gateway unavailable");
    return dashboard();
  });
  await harness.load();
  assert.equal(reads, 2);
  assert.deepEqual(harness.state.waits, [5000]);
  assert.equal(harness.state.dashboards.length, 1);
  assert.equal(harness.state.progress.at(-1).percent, 100);
  assert.equal(harness.state.progress.at(-1).failed, false);
});

test("persistent startup failure finishes with the existing error and unlocks future attempts", async () => {
  let reads = 0;
  const harness = createHarness(async () => { reads += 1; throw new Error("unavailable"); });
  await harness.load();
  assert.equal(reads, 5);
  assert.deepEqual(harness.state.waits, [5000, 10000, 15000, 30000]);
  assert.equal(harness.state.progress.at(-1).failed, true);
  assert.equal(harness.state.dashboards.length, 0);
  assert.equal(harness.context.isLoadingDashboardRef.current, false);
});

test("failed background refresh preserves existing content without a blocking startup error", async () => {
  const existing = dashboard();
  const harness = createHarness(async () => { throw new Error("unavailable"); }, existing);
  await harness.load({ silent: true });
  assert.equal(harness.context.dashboardRef.current, existing);
  assert.deepEqual(harness.state.dashboards, []);
  assert.deepEqual(harness.state.errors, []);
});

test("overlapping ordinary refreshes do not issue a duplicate dashboard request", async () => {
  let release;
  let reads = 0;
  const pending = new Promise(resolve => { release = resolve; });
  const harness = createHarness(async () => { reads += 1; return pending; });
  const first = harness.load();
  await harness.load();
  assert.equal(reads, 1);
  release(dashboard());
  await first;
  assert.equal(harness.context.isLoadingDashboardRef.current, false);
});
