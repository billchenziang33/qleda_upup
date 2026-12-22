import assert from "node:assert/strict";
import test from "node:test";
import {mkdtemp,readFile,readdir} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {backupOnly} from "./backup-only.mjs";

test("v124 fallback retries 503 and uses read-only routes, never dashboard",async()=>{
  const dir=await mkdtemp(join(tmpdir(),"qleda-legacy-test-"));
  const calls=[];
  const fetchImpl=async(url,options)=>{
    const path=new URL(url).pathname;
    calls.push(path);
    assert.equal(options.method,"GET");
    if(calls.length===1) return new Response(null,{status:503});
    if(path==="/api/tasks") return Response.json([
      {id:"t1",status:"completed",dueDate:"2026-12-19"},
      {id:"t2",status:"submitted",dueDate:"2026-12-16"},
      {id:"t3",status:"completed",dueDate:"2026-12-20"}]);
    if(path==="/api/tasks/t1/files") return Response.json([{taskId:"t1",id:"f1",name:"hello.pdf"}]);
    if(path==="/api/tasks/t2/files") return Response.json([]);
    if(path==="/api/task-files/f1/content") return new Response("abc");
    throw Error("Unexpected route");
  };
  const result=await backupOnly(dir,fetchImpl,async()=>{},Date.parse("2026-12-22T01:00:00Z"));
  assert.equal(result.taskCount,2);
  assert.equal(result.downloadedFiles,1);
  assert.equal(result.canAuthorizeDeletion,false);
  assert.deepEqual(calls,["/api/tasks","/api/tasks","/api/tasks/t1/files","/api/task-files/f1/content","/api/tasks/t2/files"]);
  const [name]=await readdir(dir);
  assert.equal(await readFile(join(dir,name,"task-0/file-0.pdf"),"utf8"),"abc");
});

test("persistent list outage leaves no empty success folder",async()=>{
  const dir=await mkdtemp(join(tmpdir(),"qleda-legacy-test-"));
  let calls=0;
  await assert.rejects(backupOnly(dir,async()=>{calls++;return new Response(null,{status:503})},async()=>{}),/503/);
  assert.equal(calls,4);
  assert.deepEqual(await readdir(dir),[]);
});
