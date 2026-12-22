// Preserve the shipped winter artwork and UI until the original web source is recovered.
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { createHash } from "node:crypto";
import { join } from "node:path";
import assert from "node:assert/strict";
import { transformSync } from "esbuild";

const base = new URL("./web-20261211/",import.meta.url);
const dest = process.argv[2];
const sha = s => createHash("sha256").update(s).digest("hex");
const old = "index-5eee786a73f7.js";
const html = readFileSync(new URL("index.html",base),"utf8");
let js = readFileSync(new URL("assets/"+old,base),"utf8");
assert.equal(sha(js),"5eee786a73f772be14695262bf128a628f957120285b60252b43c3bba311d9be");
function replace(a,b,count=1) {
  assert.equal(js.split(a).length-1,count,a.slice(0,60));
  js=js.replaceAll(a,()=>b);
}
function slice(s,a,b) {
  const i=s.indexOf(a), end=s.indexOf(b,i);
  assert.ok(i>=0 && end>i,a);
  return s.slice(i,end);
}
function source(file,a,b) {
  return slice(readFileSync(new URL("../apps/web/src/"+file,import.meta.url),"utf8"),a,b).replace(/^export /gm,"");
}
const compile = code => transformSync(code,{loader:"tsx",jsxFactory:"j.createElement",target:"es2020",minifyWhitespace:true}).code;
const route = source("App.tsx","function openBillCalendar()", "function App()");
const request = source("api.ts","export function getPersonalWorkspace(", "export function getPersonalTestTasks(");
const taps = source("winterSceneMotion.ts","export function createCalendarTaps()", "export function getWinterScenePoint(");
const refresh = source("PersonalWorkspacePage.tsx","const refreshId =", "function openCreate(");
const helpers = compile(`
const QledaRelease=(()=>{
  const {useState,useEffect,useRef,useCallback}=j;
  const App=U1, pendingJsonReads=Bo, apiBaseUrl=Ta, request=et, getPersonalTasks=gp, getThreeWeekDates=Zo;
  ${route}
  ${request}
  ${taps}
  function useRefresh(ownerId,weekStart,isTestScheduleView,setIsLoading,setError,refreshResult,setRefreshResult,setCalendarTasks,setPriorityTasks) {
    ${refresh}
    return [refresh,activeWrites,finishWrite];
  }
  return {PortalRoot,openBillCalendar,createCalendarTaps,useRefresh};
})();`);
replace('wy.createRoot(document.getElementById("root"))',helpers+'wy.createRoot(document.getElementById("root"))');
replace('s.jsx(U1,{})','s.jsx(QledaRelease.PortalRoot,{})');
replace('onSecretLongPress:()=>window.location.assign("/?personal=1&owner=bill")','onCalendarEntry:QledaRelease.openBillCalendar',2);
replace('onSecretLongPress:r','onCalendarEntry:r');
replace('w=j.useRef(null),g=j.useRef(!1),[G,x]=j.useState(!1)','[calendarTaps]=j.useState(QledaRelease.createCalendarTaps),[G,x]=j.useState(!1)');
const handlers=source("CurtainBrandHero.tsx","function enterCalendar()", "const rootClassName =");
replace(slice(js,"function M(){w.current!==null&&(window.clearTimeout(w.current)","const ie=[\"curtain-brand-hero\""),
  compile("const onCalendarEntry=r,setFanPressed=v;"+handlers));
replace('onPointerDown:_,onPointerUp:O,onPointerCancel:()=>O(),onPointerLeave:()=>O(),',
  'onPointerDown:handleFanPointerDown,onPointerUp:handleFanPointerEnd,onPointerCancel:()=>handleFanPointerEnd(),onPointerLeave:e=>{if(e.buttons)handleFanPointerEnd()},onClick:e=>{if(e.detail===0&&calendarTaps.tap(e.timeStamp))enterCalendar()},');
replace('炉火暖冬，进入个人日历','炉火暖冬，连点五次进入个人日历');
replace('function U1(){const[u,r]', 'function U1(){const disposed=j.useRef(false);const[u,r]');
replace('Nm()||Ue()},[])','disposed.current=false;Nm()||Ue();return()=>{disposed.current=true}},[])');
replace('const le=await pp(),ae=new Set(le.taskFilesLoadedTaskIds','if(disposed.current)return;const le=await pp();if(disposed.current)return;const ae=new Set(le.taskFilesLoadedTaskIds');
replace('if(X===E.length-1)throw new Error("Dashboard load failed")','if(disposed.current)return;if(X===E.length-1)throw new Error("Dashboard load failed")');
replace('if(!g.ok)throw new Error(`Request failed: ${g.status}`);return g.json()', 'if(!g.ok)throw Object.assign(new Error(`Request failed: ${g.status}`),{status:g.status});return g.json()');
replace(slice(js,'$=j.useCallback(async(A,H=!1)=>{H&&ie(null)','function U(A,H=!1){se(null)'), '[$,activeWrites,finishWrite]=QledaRelease.useRefresh(r,S,o,_,oe,O,ie,G,v);');
replace('async function ye(A){B(!0),oe("")','async function ye(A){activeWrites.current++;B(!0),oe("")');
replace('finally{B(!1)}}async function y(A){const H=A.isPriority','finally{finishWrite();B(!1)}}async function y(A){activeWrites.current++;const H=A.isPriority');
replace('previous state was restored.")}}function R(A){L(A)}async function J(){if(!pe)return;', 'previous state was restored.")}finally{finishWrite()}}function R(A){L(A)}async function J(){if(!pe)return;activeWrites.current++;');
replace('finally{ee(!1)}}return o?s.jsx(x1,','finally{finishWrite();ee(!1)}}return o?s.jsx(x1,');
transformSync(js,{loader:"js",format:"esm"});
const name="index-"+sha(js).slice(0,12)+".js";
mkdirSync(join(dest,"assets"),{recursive:true});
writeFileSync(join(dest,"assets",name),js);
writeFileSync(join(dest,"index.html"),html.replace(old,name));
console.log(name);
