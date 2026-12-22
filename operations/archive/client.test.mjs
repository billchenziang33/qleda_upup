import test from "node:test";
import assert from "node:assert/strict";
import { generateKeyPairSync, verify } from "node:crypto";
import { mkdtemp, readFile, writeFile, readdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { archiveBatch, createClient, digest, verifyBackup } from "./client.mjs";

const {privateKey,publicKey}=generateKeyPairSync("ed25519");
const temp=()=>mkdtemp(join(tmpdir(),"qleda-synthetic-"));
const fixture = id => ({
  version:1, task:{id,status:"completed",dueDate:"2026-01-01",teacherComment:"example"},
  files:[{id:"f1",taskId:id,fileData:"YWJj",fileSize:3,name:"../../outside.pdf"}],
  exports:[{id:"e1",taskId:id,fileData:"Yg==",fileSize:1}], audit:[]
});

function mock(batch, fail=false) {
  const committed=[];
  const request=async op=>{
    if (op.action==="list") return {mode:"verified-cleanup",ids:["a","b"]};
    if (op.action==="snapshot"){
      if (op.taskId==="b" && fail) throw Error("simulated 503");
      const snapshot=fixture(op.taskId);
      return {snapshot,digest:digest(JSON.stringify(snapshot))};
    }
    const path=join(batch,(await readdir(batch)).find(f=>f.startsWith("verified-")));
    const manifest=JSON.parse(await readFile(join(path,"manifest.json"),"utf8"));
    assert.equal(manifest.length,2);
    for(const item of manifest) await verifyBackup(path,item);
    assert.equal(op.digest,manifest.find(x=>x.id===op.taskId).digest);
    committed.push(op.taskId);
    return {committed:op.taskId,digest:op.digest};
  };
  return {request,committed};
}

test("all summaries and bytes exist before any commit, and no untrusted filenames",async()=>{
  const root=await temp();
  const {request,committed}=mock(root);
  const result=await archiveBatch({root,request,apply:true});
  assert.deepEqual(committed,["a","b"]);
  assert.equal(result.verified,2);
  assert.equal(result.committed,2);
  assert.deepEqual(await readdir(root),[result.directory]);
});

test("default is backup only; corrupt or missing local bytes are never accepted",async()=>{
  const root=await temp();
  const {request,committed}=mock(root);
  const run=await archiveBatch({root,request});
  assert.deepEqual(committed,[]);
  const path=join(root,run.directory);
  const [a,b]=JSON.parse(await readFile(join(path,"manifest.json"),"utf8"));
  await writeFile(join(path,a.digest,"file-0.pdf"),"xyz");
  await assert.rejects(verifyBackup(path,a));
  await writeFile(join(path,b.digest,"snapshot.json"),"{}");
  await assert.rejects(verifyBackup(path,b));
});

test("503 on another item, bad remote bytes, digest mismatch or failed directory blocks commit",async()=>{
  for(const error of ["network","wrongBytes","wrongDigest","disk","missingFile","empty","recent"]){
    const root=await temp();
    const simulated=mock(root,error==="network");
    const request=async op=>{
      const value=await simulated.request(op);
      if(op.action!=="snapshot"||op.taskId!=="b") return value;
      if(error==="wrongBytes") value.snapshot.files[0].fileSize++;
      if(error==="missingFile") value.snapshot.files[0].fileData=null;
      if(error==="empty") value.snapshot.files[0].fileData="";
      if(error==="recent") value.snapshot.task.dueDate="2099-01-01";
      value.digest=error==="wrongDigest" ? "0".repeat(64) : digest(JSON.stringify(value.snapshot));
      return value;
    };
    const target=error==="disk"?join(root,"not-a-folder"):root;
    if(error==="disk") await writeFile(target,"blocked");
    await assert.rejects(archiveBatch({root:target,request,apply:true}));
    assert.deepEqual(simulated.committed,[]);
  }
});

test("scheduled backup stops on a missing or unexpected server mode",async()=>{
  for (const mode of [undefined,"verified-cleanup"]) {
    const operations=[];
    const request=async op=>{ operations.push(op.action); return {mode,ids:["a"]}; };
    await assert.rejects(archiveBatch({request,requireReadOnly:true}),/Unexpected archive mode/);
    assert.deepEqual(operations,["list"]);
  }
});

test("HTTP 503 gets retried with a new signed read. No retry on 403 or ambiguous commit",async()=>{
  for (const [action,code,attempts] of [["list",503,2],["list",403,1],["commit",503,1]]) {
    let calls=0;
    const request=createClient(privateKey,async(url,opts)=>{
      calls++;
      const {body,signature}=JSON.parse(opts.body);
      assert.ok(verify(null,Buffer.from(JSON.stringify(body)),publicKey,Buffer.from(signature,"base64")));
      return calls===1 ? new Response(null,{status:code}) : Response.json({ids:[]});
    },async()=>{});
    if(attempts===2) assert.deepEqual(await request({action}),{ids:[]});
    else await assert.rejects(request({action}));
    assert.equal(calls,attempts);
  }
});
