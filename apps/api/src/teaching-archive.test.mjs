import assert from "node:assert/strict";
import test from "node:test";
import { generateKeyPairSync, sign } from "node:crypto";
import express from "express";
import initSqlJs from "sql.js";
import { archiveHandler, eligible, openArchiveStore } from "../dist/teaching-archive.js";

const clock = () => Date.parse("2026-12-22T00:00:00Z");
const keys = generateKeyPairSync("ed25519");
const SQL = await initSqlJs();

test("strict UTC due day, not completion time; fail closed for invalid dates", () => {
  const due = (dueDate, status = "completed") => eligible({dueDate, status}, clock());
  assert.ok(due("2026-12-19"));
  assert.ok(!due("2026-12-20"));
  assert.ok(due("2026-12-16", "not_started"));
  assert.ok(!due("2026-12-17", "submitted"));
  for (const d of ["", null, "2026-02-30", "0000-00-00", "2026-13-01", "not a date"]) assert.ok(!due(d));
});

async function fixture(t) {
  const db = new SQL.Database();
  db.run("PRAGMA foreign_keys=ON");
  db.run("CREATE TABLE tasks (id TEXT PRIMARY KEY, status TEXT, dueDate TEXT, teacherComment TEXT)");
  db.run("CREATE TABLE task_files (id TEXT PRIMARY KEY, taskId TEXT REFERENCES tasks ON DELETE CASCADE, fileData TEXT, fileSize INTEGER, name TEXT)");
  db.run("CREATE TABLE parent_exports (id TEXT PRIMARY KEY, taskId TEXT REFERENCES tasks ON DELETE CASCADE, imageUrl TEXT)");
  db.run("CREATE TABLE audit_logs (id TEXT PRIMARY KEY, actor TEXT, action TEXT, entityType TEXT, entityId TEXT, detail TEXT, createdAt TEXT)");
  db.run("CREATE TABLE dashboard_versions (id TEXT PRIMARY KEY, marker TEXT, updatedAt TEXT)");
  db.run("INSERT INTO dashboard_versions VALUES ('main','unchanged','')");
  db.run("CREATE TABLE personal_tasks (id TEXT PRIMARY KEY)");
  db.run("INSERT INTO personal_tasks VALUES ('t1')");
  db.run("INSERT INTO tasks VALUES ('t1','completed','2026-12-19','ok'),('t2','not_started','2026-12-16',''),('t3','completed','2026-12-20','')");
  db.run("INSERT INTO task_files VALUES ('f1','t1','YWJj',3,'sample.pdf'),('f2','t3','eA==',1,'other.pdf')");
  db.run("INSERT INTO parent_exports VALUES ('e1','t1','/exports/test.svg')");
  db.run("INSERT INTO audit_logs VALUES ('a1','test','edit','task','t1','note','')");
  const rows = (sql, args=[]) => {
    const stmt = db.prepare(sql.replace(/ FOR UPDATE$/, ""));
    try {
      stmt.bind(args);
      const results = [];
      while (stmt.step()) results.push(stmt.getAsObject());
      return results;
    } finally { stmt.free(); }
  };
  const transaction = async work => {
    db.run("BEGIN");
    try {
      const result = await work({
        rows, write: (sql, args) => { db.run(sql,args); return db.getRowsModified(); }
      });
      db.run("COMMIT");
      return result;
    } catch (e) { db.run("ROLLBACK"); throw e; }
  };
  let exportBytes = Buffer.from("<svg/>");
  let invalidated = 0;
  const store = openArchiveStore({rows, transaction, readExport: async () => exportBytes, invalidate: () => invalidated++, clock});
  const app = express();
  app.use(express.json());
  app.post("/archive",archiveHandler(store,keys.publicKey,clock));
  const readOnly = openArchiveStore({rows, readExport: async () => exportBytes, clock});
  app.post("/backup",archiveHandler(readOnly,keys.publicKey,clock));
  app.post("/disabled",archiveHandler(store,null,clock));
  const http = app.listen(0,"127.0.0.1");
  await new Promise(resolve => http.once("listening",resolve));
  t.after(async () => { await new Promise(resolve => http.close(resolve)); db.close(); });
  async function request(payload, options={}) {
    const body = {version:1, issuedAt: clock(), ...payload};
    const signature = sign(null, Buffer.from(JSON.stringify(body)), options.key ?? keys.privateKey).toString("base64");
    const result = await fetch("http://127.0.0.1:"+http.address().port+(options.path ?? "/archive"), {
      method:"POST",headers:{"Content-Type":"application/json"},
      body:JSON.stringify({body:{...body,...options.tamper},signature})
    });
    return {status:result.status, data:await result.json()};
  }
  return {db, rows, request, invalidated:()=>invalidated, setExport:value=>{exportBytes=value;},
    backupFetch: (_, options) => fetch("http://127.0.0.1:"+http.address().port+"/backup",options),
    localFetch: (_, options) => fetch("http://127.0.0.1:"+http.address().port+"/archive",options)};
}

test("a backup-only deployment refuses even valid signed commits; early copies stay read-only", async t => {
  t.mock.timers.enable({apis:["Date"], now:clock()});
  const {request,backupFetch,rows}=await fixture(t);
  const {createClient,archiveBatch}=await import("../../../operations/archive/client.mjs");
  const {mkdtemp}=await import("node:fs/promises");
  const {tmpdir}=await import("node:os");
  const {join}=await import("node:path");
  const root=await mkdtemp(join(tmpdir(),"qleda-archive-preview-"));
  const api=createClient(keys.privateKey,backupFetch);
  const ordinary=await api({action:"list"});
  assert.equal(ordinary.mode,"backup-only");
  assert.deepEqual(ordinary.ids.sort(),["t1","t2"]);
  const snapshot=await api({action:"snapshot",taskId:"t1"});
  const receipt={action:"commit",taskId:"t1",digest:snapshot.digest};
  assert.equal((await request(receipt,{path:"/backup"})).status,403);
  assert.equal((await request({action:"snapshot",taskId:"t3"},{path:"/backup"})).status,409);
  const preview=await archiveBatch({root,request:api,includeNextDay:true});
  assert.equal(preview.verified,3);
  assert.equal(preview.committed,0);
  await assert.rejects(archiveBatch({root,request:api,apply:true,includeNextDay:true}));
  await assert.rejects(archiveBatch({root,request:api,apply:true}));
  assert.equal(rows("SELECT * FROM tasks").length,3);
  assert.equal(rows("SELECT * FROM task_files").length,2);
  assert.equal(rows("SELECT * FROM audit_logs").length,1);
  assert.equal(rows("SELECT marker FROM dashboard_versions")[0].marker,"unchanged");
});

test("end to end: a verified local batch gates both retention windows", async t => {
  t.mock.timers.enable({apis:["Date"], now:clock()});
  const {localFetch, rows}=await fixture(t);
  const {createClient, archiveBatch, verifyBackup}=await import("../../../operations/archive/client.mjs");
  const {mkdtemp,readFile}=await import("node:fs/promises");
  const {tmpdir}=await import("node:os");
  const {join}=await import("node:path");
  const request=createClient(keys.privateKey,localFetch);
  const root=await mkdtemp(join(tmpdir(),"qleda-archive-integration-"));
  const backupOnly=await archiveBatch({root,request});
  assert.equal(backupOnly.verified,2);
  assert.equal(backupOnly.committed,0);
  assert.equal(rows("SELECT * FROM tasks").length,3);
  const confirmed=await archiveBatch({root,request,apply:true});
  assert.equal(confirmed.committed,2);
  const dir=join(root,confirmed.directory);
  const manifest=JSON.parse(await readFile(join(dir,"manifest.json"),"utf8"));
  for(const item of manifest){
    await verifyBackup(dir,item);
    const receipt=JSON.parse(await readFile(join(dir,item.digest,"receipt.json"),"utf8"));
    assert.equal(receipt.digest,item.digest);
    assert.equal(receipt.committed,item.id);
  }
  assert.deepEqual(rows("SELECT id FROM tasks"),[{id:"t3"}]);
  assert.equal(rows("SELECT * FROM personal_tasks").length,1);
  assert.equal(rows("SELECT * FROM task_files")[0].id,"f2");
  assert.equal((await archiveBatch({root,request,apply:true})).verified,0);
});

test("no key, forged, tampered, expired or missing receipt cannot delete", async t => {
  const {request, rows} = await fixture(t);
  assert.equal((await request({action:"list"}, {path:"/disabled"})).status,403);
  assert.equal((await request({action:"list"}, {key:generateKeyPairSync("ed25519").privateKey})).status,403);
  assert.equal((await request({action:"list",issuedAt:clock()-200000})).status,403);
  assert.equal((await request({action:"snapshot",taskId:"t1"},{tamper:{taskId:"t2"}})).status,403);
  assert.equal((await request({action:"commit",taskId:"t1"})).status,400);
  assert.equal((await request({action:"snapshot",taskId:"t3"})).status,409);
  assert.equal(rows("SELECT * FROM tasks").length,3);
});

test("receipt invalidated by task, audit, file, additional file or export changes", async t => {
  const {request, db, rows, setExport} = await fixture(t);
  const snap = async () => (await request({action:"snapshot",taskId:"t1"})).data;
  const commit = digest => request({action:"commit",taskId:"t1",digest});
  for(const sql of [
    "UPDATE tasks SET teacherComment='new' WHERE id='t1'",
    "UPDATE task_files SET fileData='ZGVm' WHERE id='f1'",
    "INSERT INTO task_files VALUES ('f3','t1','YQ==',1,'another.txt')",
    "UPDATE audit_logs SET detail='changed' WHERE id='a1'"
  ]){
    const {digest}=await snap();
    db.run(sql);
    assert.equal((await commit(digest)).status,409);
  }
  const {digest}=await snap();
  setExport(Buffer.from("<svg>changed</svg>"));
  assert.equal((await commit(digest)).status,409);
  setExport(null);
  assert.equal((await request({action:"snapshot",taskId:"t1"})).status,409);
  setExport(Buffer.from("<svg/>"));
  db.run("UPDATE task_files SET fileData=NULL WHERE id='f1'");
  assert.equal((await request({action:"snapshot",taskId:"t1"})).status,409);
  assert.equal(rows("SELECT * FROM tasks").length,3);
});

test("only the acknowledged expired task is removed; errors roll back, replay fails", async t => {
  const {db, request, rows, invalidated}=await fixture(t);
  const list=await request({action:"list"});
  assert.deepEqual(list.data.ids.sort(),["t1","t2"]);
  const snap=await request({action:"snapshot",taskId:"t1"});
  assert.equal(snap.data.snapshot.files[0].fileData,"YWJj");
  const commit={action:"commit",taskId:"t1",digest:snap.data.digest};
  db.run("CREATE TRIGGER test_failure BEFORE INSERT ON audit_logs BEGIN SELECT RAISE(ABORT,'fixture failure'); END");
  assert.equal((await request(commit)).status,503);
  assert.equal(rows("SELECT * FROM tasks").length,3);
  assert.equal(rows("SELECT * FROM task_files").length,2);
  assert.equal(rows("SELECT * FROM parent_exports").length,1);
  assert.equal(rows("SELECT * FROM audit_logs")[0].id,"a1");
  assert.equal(invalidated(),0);
  db.run("DROP TRIGGER test_failure");
  assert.equal((await request(commit)).status,200);
  assert.equal((await request(commit)).status,409);
  assert.equal(invalidated(),1);
  assert.deepEqual(rows("SELECT id FROM tasks ORDER BY id"),[{id:"t2"},{id:"t3"}]);
  assert.equal(rows("SELECT * FROM task_files")[0].id,"f2");
  assert.equal(rows("SELECT * FROM personal_tasks").length,1);
  assert.notEqual(rows("SELECT marker FROM dashboard_versions")[0].marker,"unchanged");
});
