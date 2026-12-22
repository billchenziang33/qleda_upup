import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, writeFile, rename } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { archiveBatch, digest } from "./client.mjs";
import { checkRun } from "./check-run.mjs";

test("only a matching normal batch with intact files passes the scheduled backup check", async () => {
  const root = await mkdtemp(join(tmpdir(),"qleda-run-check-"));
  await mkdir(join(root,"logs"));
  const start = new Date(Date.now()-1000);
  const iso = start.toISOString();
  const date = start.getFullYear()+"/"+(start.getMonth()+1)+"/"+start.getDate();
  const header = "==== "+date+" "+start.toTimeString().slice(0,8)+".00 BACKUP ONLY ====";
  const snapshot = {version:1, task:{id:"t",dueDate:"2020-01-01",status:"completed"},
    files:[{taskId:"t",fileData:"YQ==",fileSize:1,name:"a.txt"}], exports:[], audit:[{entityType:"task",entityId:"t"}]};
  const result = await archiveBatch({root, requireReadOnly:true, request:async ({action}) => {
    if (action === "list") return {ids:["t"],mode:"backup-only"};
    assert.equal(action,"snapshot");
    return {snapshot,digest:digest(JSON.stringify(snapshot))};
  }});
  const time = new Date().toISOString();
  const log = (overrides={}) => writeFile(join(root,"logs","qleda_archive_old_tasks.log"),
    [header,JSON.stringify({...result,time,mode:"--backup-only",...overrides}),"ExitCode=0",""].join("\r\n"));
  const verify = () => checkRun(root,iso,iso,"0");
  for (const bad of [{includeNextDay:true},{committed:1},{verified:0},{files:0},{directory:null}]) {
    await log(bad);
    await assert.rejects(verify);
  }
  await log();
  assert.deepEqual(await verify(),{tasks:1,files:1,exports:0,audit:1,committed:0,finished:time});
  await assert.rejects(checkRun(root,iso,iso,"1"));
  const old = new Date(start.getTime()-60000).toISOString();
  await assert.rejects(checkRun(root,old,old,"0"), /Scheduler and launcher/);
  const file = join(root,result.directory,digest(JSON.stringify(snapshot)),"file-0.txt");
  await rename(file,file+".missing");
  await assert.rejects(verify,/ENOENT/);
  await rename(file+".missing",file);
  await writeFile(join(root,result.directory,digest(JSON.stringify(snapshot)),"receipt.json"),"{}");
  await assert.rejects(verify,/deletion receipt/);
});
