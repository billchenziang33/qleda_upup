import assert from "node:assert/strict";
import { after, before, mock, test } from "node:test";
import { once } from "node:events";
import initSqlJs from "sql.js";

assert.ok(!process.env.MYSQL_HOST && !process.env.DATABASE_URL);
process.env.QLEDA_DISABLE_LISTEN="true";
const SQL=await initSqlJs();
const db=new SQL.Database();
db.run(`
CREATE TABLE users (id,name,role);
CREATE TABLE students (id,name,grade,targetScore,currentLevel,"group",teacherId,createdAt,updatedAt);
CREATE TABLE tasks (id,studentId,title,type,priority,dueDate,description,status,pinned,score,teacherComment,assistantNote,createdAt,updatedAt);
CREATE TABLE task_files (id,taskId,uploaderId,uploaderRole,name,fileType,url,fileSize,createdAt,fileData);
CREATE TABLE dashboard_versions (id, marker, updatedAt);
CREATE TABLE personal_tasks (id,ownerId,title,description,date,priority,category,isPriority,completed,createdAt,updatedAt);
INSERT INTO users VALUES ('teacher','T','teacher');
INSERT INTO dashboard_versions VALUES ('main','current','');
INSERT INTO students (id,name,teacherId) VALUES ('one','First','teacher'), ('two','Second','teacher');
INSERT INTO tasks (id,studentId,title,assistantNote) VALUES ('a','one','mine','staff-only'), ('b','two','other','private');
INSERT INTO task_files (id,taskId,name,fileType,fileData) VALUES ('fa','a','fixture.txt','text/plain','YWJj'),('fb','b','other.txt','text/plain','ZA==');
INSERT INTO personal_tasks (id,ownerId,title,date,isPriority) VALUES ('p1','bill','one','2026-12-01',0),('p2','lan','two','2026-12-02',0);
`);
const forbidden=()=>{throw Error("Unexpected write or storage access");};
const all=async (sql,args=[])=>{
  assert.match(sql,/^\s*SELECT/i);
  const stmt=db.prepare(sql);
  try{
    stmt.bind(args);
    const rows=[];
    while(stmt.step())rows.push(stmt.getAsObject());
    return rows;
  } finally {stmt.free();}
};
mock.module(new URL("../dist/db.js",import.meta.url).href,{namedExports:{
  all,get:async(sql,args)=>(await all(sql,args))[0],databaseType:()=>"sqlite",
  createId:forbidden,run:forbidden,runTransaction:forbidden
}});
mock.module(new URL("../dist/cloud-storage.js",import.meta.url).href,{namedExports:{
  deleteStoredFile:forbidden,readStoredFile:forbidden,writeStoredFile:forbidden
}});
const {createProtectedApi}=await import("../dist/server.js");
const grants=new Map([
  ["teacher",{role:"teacher"}],["assistant",{role:"assistant"}],
  ["first",{role:"student",studentId:"one"}],["second",{role:"student",studentId:"two"}],
  ["calendar",{role:"personal",owner:"bill"}],["another",{role:"personal",owner:"lan"}],
  ["unmapped",{role:"student"}]
]);
let http;
before(async()=>{
  http=createProtectedApi(async key=>{
    if (key==="offline") throw Error("fixture-private-detail");
    return grants.get(key)??null;
  }).listen(0,"127.0.0.1");
  await once(http,"listening");
});
after(async()=>{await new Promise(done=>http.close(done));db.close();});
async function request(grant,path,options={}){
  const headers=grant ? {Authorization:"Bearer "+grant} : {};
  return fetch("http://127.0.0.1:"+http.address().port+path,{...options,headers:{...headers,...options.headers}});
}

test("unknown sessions cannot read files or choose a role",async()=>{
  for(const grant of ["","invalid","unmapped"]) {
    const r=await request(grant,"/api/dashboard?role=teacher",{headers:{"X-Role":"teacher"}});
    assert.equal(r.status,401);
  }
  assert.equal((await request("","/uploads/example.txt")).status,401);
  assert.equal((await request("","/api/internal/teaching-archive",{method:"POST"})).status,403);
});

test("identity provider outages deny access without returning diagnostic data",async()=>{
  const r=await request("offline","/api/dashboard");
  assert.equal(r.status,503);
  assert.doesNotMatch(await r.text(),/fixture-private-detail/);
});

test("shared staff workspace remains available to teachers and assistants, not personal calendars",async()=>{
  for(const grant of ["teacher","assistant"]) {
    assert.equal((await request(grant,"/api/dashboard/version")).status,200);
    assert.equal((await request(grant,"/api/tasks/b/files")).status,200);
    assert.equal((await request(grant,"/api/personal-tasks?month=2026-12")).status,403);
  }
});

test("students get their own rows, teacher comments and files, never shared cache contents",async()=>{
  for(const [grant,id,task] of [["first","one","a"],["second","two","b"],["first","one","a"]]){
    const r=await request(grant,"/api/dashboard");
    assert.equal(r.status,200);
    const data=await r.json();
    assert.deepEqual(data.students.map(s=>s.id),[id]);
    assert.deepEqual(data.tasks.map(s=>s.id),[task]);
    assert.equal("assistantNote" in data.tasks[0],false);
    for(const key of ["chatMessages","auditLogs","printJobs","sharedFiles","dailyCheckEntries"])assert.deepEqual(data[key],[]);
  }
  const files=await request("first","/api/tasks/a/files");
  assert.deepEqual((await files.json()).map(f=>f.id),["fa"]);
  const mine=await request("first","/api/task-files/fa/content");
  assert.equal(await mine.text(),"abc");
  assert.match(mine.headers.get("cache-control"),/no-store/);
  for(const path of ["/api/tasks/b/files","/api/task-files/fb/content"])assert.equal((await request("first",path)).status,404);
  for(const path of ["/api/students/two/daily-feedback.pdf","/uploads/example.txt","/exports/example.svg","/api/students","/api/personal-tasks"])
    assert.equal((await request("first",path)).status,403);
  assert.equal((await request("first","/api/tasks/a",{method:"DELETE"})).status,403);
});

test("calendar grants bind both query and JSON body ownership",async()=>{
  const mine=await request("calendar","/api/personal-tasks?month=2026-12");
  assert.deepEqual((await mine.json()).map(t=>t.id),["p1"]);
  assert.equal((await request("another","/api/personal-tasks?month=2026-12")).status,403);
  assert.equal((await request("calendar","/api/personal-tasks?owner=lan")).status,403);
  assert.equal((await request("calendar","/api/dashboard")).status,403);
  const other=await request("calendar","/api/personal-test-subtasks?owner=bill",{
    method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({owner:"lan"})
  });
  assert.equal(other.status,403);
});
