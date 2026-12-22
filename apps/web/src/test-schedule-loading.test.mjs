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
    cancelled: false, ownerId: "bill",
    getLocalDateKey: () => today,
    getPersonalTaskCategory,
    loadCalendarTasks: async (month, owner) => { state.reads.push({ month, owner }); if (reject) throw new Error("offline"); return tasks.filter(task => task.date.startsWith(month)); },
    loadUpcomingTestTasks: async (fromDate, owner) => { state.reads.push({ owner, fromDate }); if (reject) throw new Error("offline"); return tasks; },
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
  assert.equal(h.state.reads[0].months, undefined);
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

test("December through January and later terms have no hard-coded upper bound", async () => {
  const tasks=["2026-12-30","2026-12-31","2027-01-01","2028-02-29"].map(date=>({...fixture[0],id:date,date}));
  const h=harness({tasks,today:"2026-12-31"});
  await h.run();
  assert.deepEqual(Array.from(h.state.batches[0].ids),["2026-12-31","2027-01-01","2028-02-29"]);
  assert.equal(tasks.length,4);
});

test("an open schedule advances at local midnight and rechecks on tab resume without polling",()=>{
  let updateEffect;
  function visit(node) {
    if (ts.isCallExpression(node) && node.expression.getText(source)==="useEffect" &&
        node.arguments[0].getText(source).includes("visibilitychange")) updateEffect=node.arguments[0];
    ts.forEachChild(node,visit);
  }
  visit(source);
  assert.ok(updateEffect);
  const js=ts.transpileModule("const effect="+updateEffect.getText(source), {compilerOptions:{target:ts.ScriptTarget.ES2022}}).outputText;
  let time=new Date(2026,11,31,23,59,59).getTime();
  let timer, delay, resume;
  const days=[];
  const dispose=runInNewContext(js+"\neffect()",{
    Date:class extends Date { constructor(...args){super(...(args.length?args:[time]));} },
    getLocalDateKey:now=>[now.getFullYear(),now.getMonth()+1,now.getDate()].join("/"),
    setVisibleFrom:day=>days.push(day),
    window:{clearTimeout:()=>{timer=null;},setTimeout:(cb,ms)=>{timer=cb;delay=ms;return 1;}},
    document:{addEventListener:(event,cb)=>{if(event==="visibilitychange")resume=cb;},
      removeEventListener:(event,cb)=>{if(event==="visibilitychange"&&cb===resume)resume=null;}}
  });
  assert.equal(delay,1000);
  time+=delay;
  timer();
  time+=2*86400000;
  resume();
  assert.deepEqual(days,["2026/12/31","2027/1/1","2027/1/3"]);
  dispose();
  assert.equal(timer,null);
  assert.equal(resume,null);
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
