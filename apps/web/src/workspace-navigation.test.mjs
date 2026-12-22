import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { runInNewContext } from "node:vm";
import ts from "typescript";

function extract(name, first, end, context) {
  const source = readFileSync(new URL("./"+name+".tsx",import.meta.url),"utf8");
  const start = source.indexOf(first);
  const stop = source.indexOf(end,start);
  assert.ok(start >= 0 && stop > start);
  const js = ts.transpileModule(source.slice(start,stop), {
    compilerOptions:{target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.React}
  }).outputText;
  return runInNewContext(js,context);
}

test("calendar entry uses the existing document and responds to both history directions", () => {
  const win = new EventTarget();
  const visits = [];
  win.location = {search:"", assign:()=>assert.fail("reloaded")};
  win.history = {pushState:(_,__,path)=>{win.location.search=new URL(path,"https://example.org").search;}};
  win.scrollTo = () => {};
  let cleanup;
  const context = {window:win, Event, App:()=>{}, React:{createElement:(_,props)=>props.key},
    useState:value=>[value,x=>visits.push(x)], useEffect:f=>{cleanup=f();}};
  extract("App","function openBillCalendar()", "function App()",context);
  assert.equal(context.PortalRoot(),"");
  context.openBillCalendar();
  const url = "?personal=1&owner=bill";
  for(const search of ["",url]) {
    win.location.search=search;
    win.dispatchEvent(new Event("popstate"));
  }
  cleanup();
  win.dispatchEvent(new Event("popstate"));
  assert.deepEqual(visits,[url,"",url]);
});

test("only the latest week can render; overlapping edits defer one replacement read", async () => {
  const calls=[], shown=[], results=[];
  const context = {
    useRef:current=>({current}),useCallback:f=>f, ownerId:"bill",setIsLoading:()=>{},
    setRefreshResult:r=>results.push(r),setError:()=>{},setCalendarTasks:t=>shown.push(t),
    setPriorityTasks:()=>{},getThreeWeekDates:d=>[d,d],
    getPersonalWorkspace:week=>new Promise(resolve=>calls.push({week,resolve}))
  };
  extract("PersonalWorkspacePage","const refreshId =","useEffect(() =>",context);
  const run = code=>runInNewContext(code,context);
  const old = run('refresh("past")');
  const fresh = run('refresh("now")');
  calls[1].resolve({calendar:"new"});
  await fresh;
  calls[0].resolve({calendar:"late"});
  await old;
  const overlapping=run('refresh("now",true)');
  run("activeWrites.current+=2");
  calls[2].resolve({calendar:"stale"});
  await overlapping;
  run("finishWrite()");
  assert.equal(calls.length,3);
  run("finishWrite()");
  assert.equal(calls.length,4);
  calls[3].resolve({calendar:"saved"});
  await new Promise(resolve=>setImmediate(resolve));
  assert.deepEqual(shown,["new","saved"]);
  assert.equal(results.at(-1),"success");
});
