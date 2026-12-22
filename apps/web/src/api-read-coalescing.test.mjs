import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { setImmediate as nextTurn } from "node:timers/promises";
import test from "node:test";
import ts from "typescript";

function harness(fetch, timers = {}) {
  const modules = new Map();
  function load(name) {
    if (modules.has(name)) return modules.get(name).exports;
    const module = { exports: {} };
    modules.set(name, module);
    const source = readFileSync(new URL(`./${name}.ts`, import.meta.url), "utf8").replaceAll("import.meta.env", "__env");
    const code = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
    runInNewContext(code, { module, exports: module.exports, require: dependency => {
      assert.match(dependency, /^\.\//);
      return load(dependency.slice(2));
    }, __env: { PROD: false }, fetch, Headers, FormData, URLSearchParams, AbortSignal, AbortController, setTimeout, clearTimeout, console, ...timers });
    return module.exports;
  }
  return load("api");
}

function deferred() {
  let resolve, reject;
  const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}
const response = value => ({ ok: true, status: 200, json: async () => value });

const range = ["2026-12-14", "2027-01-03", "bill"];
test("workspace timeout cancels the first read and a later manual refresh is independent", async () => {
  let expire, calls=0;
  const api=harness(async (_, {signal}) => {
    if (++calls > 1) return response({calendar:[],priority:[]});
    return new Promise((_,reject)=>signal.addEventListener("abort",()=>reject(signal.reason)));
  },{setTimeout:(fn,ms)=>{assert.equal(ms,30000);expire=fn;},clearTimeout:()=>{}});
  const pending=api.getPersonalWorkspace(...range);
  await nextTurn();
  expire();
  await assert.rejects(pending,{name:"AbortError"});
  await api.getPersonalWorkspace(...range);
  assert.equal(calls,2);
});
test("one workspace GET per refresh, no persisted cache or preflight headers; legacy API fetches priority once", async () => {
  for (const legacy of [false, true]) {
    const urls = [];
    const data = { calendar: [{id:"day"}], priority: [{id:"priority"}] };
    const api = harness(async (url, init) => {
      urls.push(url);
      assert.equal(init.cache, "no-store");
      assert.equal(init.headers.has("Content-Type"), false);
      assert.equal(init.method, undefined);
      if (url.includes("scope=priority")) return response(data.priority);
      assert.match(url, /startDate=2026-12-14&endDate=2027-01-03&owner=bill&includePriority=1/);
      return response(legacy ? data.calendar : data);
    });
    for (let i=0; i<10; i++) {
      const [a,b]=await Promise.all([api.getPersonalWorkspace(...range),api.getPersonalWorkspace(...range)]);
      assert.equal(JSON.stringify(a), JSON.stringify(data));
      assert.notEqual(a.calendar,b.calendar);
    }
    assert.equal(urls.length, legacy ? 20 : 10);
  }
});

test("temporary gateway failure gets one retry; invalid data and authorization errors are not retried", async () => {
  for (const status of [503, 403, 200]) {
    let n = 0;
    const api = harness(async () => ++n === 1 ? {ok:status===200,status,json:async()=>({})} : response({calendar:[],priority:[]}));
    if (status===503) await api.getPersonalWorkspace(...range);
    else await assert.rejects(api.getPersonalWorkspace(...range));
    assert.equal(n,status===503?2:1);
  }
});

test("simultaneous identical version checks share one fetch, with independent JSON results", async () => {
  const gate = deferred();
  let reads = 0;
  const api = harness(async () => { reads++; return gate.promise; });
  const pending = Array.from({ length: 20 }, () => api.getDashboardVersion());
  await nextTurn();
  assert.equal(reads, 1);
  gate.resolve(response({ version: "same", nested: { value: 1 } }));
  const values = await Promise.all(pending);
  values[0].nested.value = 2;
  assert.equal(values[1].nested.value, 1);
  assert.ok(values.every(value => value.version === "same"));
  console.log(JSON.stringify({ simultaneousVersionEvents: 20, actualRequests: reads }));
});

test("settled reads are never cached and failed reads can immediately recover", async () => {
  let calls = 0;
  const api = harness(async () => {
    calls++;
    if (calls === 1) throw new Error("temporary network error");
    return response({ version: `v${calls}` });
  });
  await assert.rejects(api.getDashboardVersion(), /temporary/);
  assert.equal((await api.getDashboardVersion()).version, "v2");
  assert.equal((await api.getDashboardVersion()).version, "v3");
});

test("owners, scopes, ranges, and cancellation-bearing reads remain independent", async () => {
  const gates = [];
  const api = harness(async (url, init) => {
    const gate = deferred();
    gates.push({ url, init, gate });
    return gate.promise;
  });
  const signal = new AbortController().signal;
  const reads = [
    api.getPersonalTasks("2026-10", "calendar", "bill"),
    api.getPersonalTasks("2026-10", "calendar", "bill"),
    api.getPersonalTasks("2026-10", "calendar", "kevin"),
    api.getPersonalTasks(undefined, "priority", "bill"),
    api.getPersonalTasksInRange("2026-10-01", "2026-10-21", "bill"),
    api.getPersonalTasks("2026-10", "calendar", "bill", signal),
    api.getPersonalTasks("2026-10", "calendar", "bill", signal)
  ];
  await nextTurn();
  assert.equal(gates.length, 6);
  assert.equal(gates.filter(item => item.init.signal === signal).length, 2);
  for (const { gate } of gates) gate.resolve(response([]));
  await Promise.all(reads);
});

test("writes fence pre-write reads and completion fences reads started during a write", async () => {
  const gates = [];
  const api = harness(async (url, init) => {
    const gate = deferred(); gates.push({ url, method: init?.method ?? "GET", gate });
    return gate.promise;
  });
  const before = api.getDashboardVersion();
  await nextTurn();
  const write = api.updateTask("test-only", { teacherComment: "same original note" });
  await nextTurn();
  const during = api.getDashboardVersion();
  await nextTurn();
  assert.equal(gates.length, 3);
  gates[1].gate.resolve(response({ id: "test-only" }));
  await write;
  const after = api.getDashboardVersion();
  await nextTurn();
  assert.equal(gates.length, 4);
  gates[0].gate.resolve(response({ version: "old" }));
  await before;
  const joinAfter = api.getDashboardVersion();
  await nextTurn();
  assert.equal(gates.length, 4, "a late old finalizer cannot remove the new in-flight read");
  gates[2].gate.resolve(response({ version: "during" }));
  gates[3].gate.resolve(response({ version: "after" }));
  assert.equal((await during).version, "during");
  assert.equal((await after).version, "after");
  assert.equal((await joinAfter).version, "after");
});

test("direct DELETE and failed writes also invalidate pending reads without retrying writes", async () => {
  for (const remove of [api => api.deletePersonalTask("fixture"), api => api.deletePersonalTestSubtask("fixture"), api => api.deleteTask("fixture")]) {
    const gates = [];
    const api = harness(async (url, init) => {
      const gate = deferred(); gates.push({ url, init, gate }); return gate.promise;
    });
    const old = api.getDashboardVersion();
    await nextTurn();
    const deleting = remove(api);
    await nextTurn();
    gates[1].gate.resolve({ ok: false, status: 503 });
    await assert.rejects(deleting, /503/);
    const fresh = api.getDashboardVersion();
    await nextTurn();
    assert.equal(gates.length, 3);
    assert.equal(gates.filter(item => item.init.method === "DELETE").length, 1);
    gates[0].gate.resolve(response({ version: "old" }));
    gates[2].gate.resolve(response({ version: "fresh" }));
    await old;
    assert.equal((await fresh).version, "fresh");
  }
});

test("request headers, cache mode, write bodies, and nonshared dashboard reads stay unchanged", async () => {
  const calls = [];
  const api = harness(async (url, init) => { calls.push({ url, init }); return response({ version: "ok" }); });
  await api.getDashboardVersion();
  await api.updateTask("fixture", { teacherComment: "备注 📘" });
  assert.equal(calls[0].init.headers.has("Content-Type"), false);
  assert.equal(calls[0].init.cache, "no-store");
  assert.equal(calls[1].init.headers.get("Content-Type"), "application/json");
  assert.equal(calls[1].init.body, JSON.stringify({ teacherComment: "备注 📘" }));
  await Promise.all([api.getDashboard(), api.getDashboard()]);
  assert.equal(calls.filter(call => call.url === "/api/dashboard").length, 2);
});

test("upcoming tests omit months and split large subtask reads at the API limit",async()=>{
  const urls=[];
  const api=harness(async url=>{
    urls.push(url);
    const ids=new URL(url,"http://localhost").searchParams.get("testTaskIds");
    return response(ids ? Object.fromEntries(ids.split(",").map(id=>[id,[]])) : []);
  });
  await api.getPersonalTestTasks(undefined,"bill","2026-12-31");
  assert.equal(urls[0],"/api/personal-test-tasks?owner=bill&fromDate=2026-12-31");
  const ids=Array.from({length:201},(_,i)=>"test-"+i);
  const result=await api.getPersonalTestSubtasksBatch(ids,"bill");
  assert.deepEqual(Object.keys(result),ids);
  assert.ok(urls.slice(1).every(url=>new URL(url,"http://localhost").searchParams.get("owner")==="bill"));
  assert.deepEqual(urls.slice(1).map(url=>new URL(url,"http://localhost").searchParams.get("testTaskIds").split(",").length),[100,100,1]);
});

test("semester test reads preserve months/owner and share only the identical in-flight URL", async () => {
  const calls = [];
  const gate = deferred();
  const api = harness(async (url, init) => { calls.push({ url, init }); return gate.promise; });
  assert.equal(typeof api.getPersonalTestTasks, "function");
  const reads = [api.getPersonalTestTasks(["2026-09", "2026-12"], "bill"), api.getPersonalTestTasks(["2026-09", "2026-12"], "bill"), api.getPersonalTestTasks(["2026-09", "2026-12"], "lan")];
  await nextTurn();
  assert.equal(calls.length, 2);
  assert.equal(calls[0].url, "/api/personal-test-tasks?months=2026-09%2C2026-12&owner=bill");
  assert.equal(calls[0].init.headers.has("Content-Type"), false);
  gate.resolve(response([]));
  await Promise.all(reads);
});
