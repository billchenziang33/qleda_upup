import { spawn, spawnSync } from "node:child_process";
import { randomBytes, randomUUID } from "node:crypto";
import { mkdtemp } from "node:fs/promises";
import { join, resolve } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { readSnapshot, importSql, readbackSql, verifyReadback } from "./restore-check.mjs";
import { durableWrite } from "./client.mjs";

function run(exe,args,options,stage) {
  const p=spawnSync(exe,args,{encoding:"utf8",windowsHide:true,timeout:90000,maxBuffer:8*1024*1024,...options});
  // MySQL errors may include data, generated passwords or user paths.
  if (p.status!==0) throw Error(stage+" failed: "+(p.error?.code??p.stderr?.match(/ERROR \d+|MY-\d+/)?.[0]??p.status));
  return {out:p.stdout,err:p.stderr};
}

async function drill(backup,basedir) {
  if (process.platform!=="win32") throw Error("Requires Windows shared memory");
  const snapshot=await readSnapshot(backup);
  const sql=importSql(snapshot.tables);
  const datadir=await mkdtemp(join(backup,"rehearsal-"));
  const server=join(basedir,"bin","mysqld.exe");
  const client=join(basedir,"bin","mysql.exe");
  const channel="QLEDA_"+randomUUID().replaceAll("-","");
  const options=["--no-defaults","--console","--basedir="+basedir,"--datadir="+datadir,
    "--skip-networking","--mysqlx=OFF","--skip-log-bin","--secure-file-priv=NULL","--local-infile=0",
    "--innodb-buffer-pool-size=32M","--innodb-redo-log-capacity=16M"];
  const env={SystemRoot:process.env.SystemRoot,TEMP:process.env.TEMP,TMP:process.env.TMP,
    MYSQL_TEST_LOGIN_FILE:join(datadir,"absent-login")};
  const init=run(server,[...options,"--initialize"],{env},"Initialize");
  let password=(init.err+init.out).match(/temporary password is generated for root@localhost: (\S+)/)?.[1];
  if (!password) throw Error("Initialization did not supply a temporary credential");
  const instance=spawn(server,[...options,"--shared-memory","--shared-memory-base-name="+channel],
    {env,windowsHide:true,stdio:["ignore","pipe","pipe"]});
  let ready=false, errorCode;
  for (const stream of [instance.stdout,instance.stderr]) stream.on("data",data=>{
    if (data.includes("ready for connections")) ready=true;
    if (data.includes("[ERROR]")) errorCode=data.toString().match(/MY-\d+/)?.[0];
  });
  const closed=new Promise(resolve=>{
    instance.on("error",()=>resolve(-1));
    instance.on("close",resolve);
  });
  const query=(input,stage)=>run(client,["--no-defaults","--protocol=MEMORY","--shared-memory-base-name="+channel,
    "--user=root","--connect-expired-password","--connect-timeout=5","--default-character-set=utf8mb4",
    "--batch","--binary-mode","--skip-column-names","--raw"],{env:{...env,MYSQL_PWD:password},input},stage).out.trim();
  try {
    for(let i=0;!ready && instance.exitCode===null && i<300;i++) await sleep(100);
    if(!ready) throw Error("Isolated server not ready: "+(errorCode??"timeout"));
    const localPassword=randomBytes(32).toString("hex")+"Az1!";
    query("ALTER USER CURRENT_USER() IDENTIFIED BY '"+localPassword+"';","Set ephemeral password");
    password=localPassword;
    // Windows MySQL 8 may expose the disabled secure_file_priv as literal 'NULL'.
    const flags=query("SELECT @@skip_networking,@@shared_memory,@@local_infile,"+
      "(@@secure_file_priv IS NULL OR BINARY @@secure_file_priv='NULL'),@@global.log_bin,@@port;","Isolation");
    if (flags!=="1\t1\t0\t1\t0\t0") throw Error("Isolation not established");
    const db="qleda_rehearsal";
    query("CREATE DATABASE "+db+";\nUSE "+db+";\n"+sql,"Restore");
    const readback=query("USE "+db+";\n"+readbackSql(snapshot.tables),"Re-read");
    verifyReadback(snapshot.tables,readback);
    const counts=query("USE "+db+";\n"+["TABLES","COLUMNS","STATISTICS","REFERENTIAL_CONSTRAINTS"].map((table,i)=>
      "SELECT COUNT(*) FROM information_schema."+table+" WHERE "+(i===3?"CONSTRAINT_SCHEMA":"TABLE_SCHEMA")+"=DATABASE();").join("\n"),"Schema").split(/\r?\n/).map(Number);
    const schema=[snapshot.tables.length,...["columns","indexes","foreignKeys"].map(k=>snapshot.tables.reduce((n,t)=>n+t[k].length,0))];
    if (counts.join()!==schema.join()) throw Error("Schema count mismatch");
    console.log(JSON.stringify({isolated:true,...snapshot.counts,schema,readback:"verified"}));
  } finally {
    if (instance.exitCode===null && ready) {
      try { query("SHUTDOWN;","Shutdown"); } catch { console.error("Normal shutdown unavailable"); }
    }
    const exited=await Promise.race([closed,sleep(12000,-1,{ref:false})]);
    if (exited!==0) {
      if (instance.exitCode===null) instance.kill();
      await closed;
      throw Error("Check rehearsal server exit");
    }
  }
  await durableWrite(join(datadir,"readback.json"),JSON.stringify({time:new Date().toISOString(),
    stopped:true,counts:snapshot.counts,sha256:snapshot.integrity}));
  console.log("Rehearsal stopped; evidence written.");
}

const [backup,basedir]=process.argv.slice(2);
if (!backup || !basedir) throw Error("Usage: restore-native.mjs PRIVATE_BACKUP MYSQL_HOME");
await drill(resolve(backup),resolve(basedir));
