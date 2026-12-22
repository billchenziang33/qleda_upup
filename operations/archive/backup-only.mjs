import { randomUUID } from "node:crypto";
import { mkdir, readFile, rename } from "node:fs/promises";
import { extname, join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { digest, durableWrite } from "./client.mjs";

const base = "https://qleda-api-263206-10-1437709388.sh.run.tcloudbase.com/api/";

// Transitional v124 client. Its read routes cannot produce a signed receipt.
// In particular never ask the dashboard to start maintenance.
export async function backupOnly(root, fetchImpl = fetch, wait = sleep, now = Date.now()) {
  async function read(path, binary=false) {
    for (const delay of [0,3000,10000,30000]) {
      if (delay) await wait(delay);
      let code=0;
      try {
        const r=await fetchImpl(base+path,{ method:"GET", redirect:"error", signal:AbortSignal.timeout(90000) });
        code=r.status;
        if (!r.ok) {
          await r.body?.cancel();
          throw Error("HTTP "+code);
        }
        if (!binary) return await r.json();
        const bytes=Buffer.from(await r.arrayBuffer());
        const length=Number(r.headers.get("content-length"));
        if (!bytes.length || (!r.headers.has("content-encoding") && length>0 && bytes.length!==length)) throw Error("Invalid length");
        return bytes;
      } catch(error) {
        if (delay===30000 || (code>=400 && code<500 && code!==429 && code!==408)) throw error;
      }
    }
  }

  const cutoff=days=>new Date(now-days*86400000).toISOString().slice(0,10);
  const tasks=await read("tasks");
  if (!Array.isArray(tasks)) throw Error("No task list");
  const due=tasks.filter(task=>/^[1-9]\d{3}-\d\d-\d\d$/.test(task.dueDate) &&
    task.dueDate < cutoff(task.status==="completed"?2:5));
  const summary={mode:"backup-only", runTime:new Date(now).toISOString(), taskCount:due.length,
    downloadedFiles:0, cleanupTriggered:false, canAuthorizeDeletion:false};
  if (!due.length) return summary;
  const run=summary.runTime.replace(/[:.]/g,"-")+"-"+randomUUID();
  const staging=join(root,"partial-"+run);
  await mkdir(staging,{recursive:true,mode:0o700});
  async function save(path, data) {
    await durableWrite(path,data);
    const sha256=digest(data);
    if (digest(await readFile(path))!==sha256) throw Error("Verification failed");
    return sha256;
  }
  await save(join(staging,"tasks_metadata.json"),JSON.stringify(due));
  for (const [i,task] of due.entries()) {
    if (typeof task.id!=="string" || !task.id) throw Error("Invalid task id");
    const dir=join(staging,"task-"+i);
    await mkdir(dir);
    await save(join(dir,"task.json"),JSON.stringify(task));
    const files=await read("tasks/"+encodeURIComponent(task.id)+"/files");
    if (!Array.isArray(files)) throw Error("Missing file metadata");
    for (const [index,file] of files.entries()) {
      if (!file.id || file.taskId!==task.id) throw Error("Wrong attachment");
      const bytes=await read("task-files/"+encodeURIComponent(file.id)+"/content",true);
      if (file.fileSize!=null && Number(file.fileSize)!==bytes.length) throw Error("Size mismatch");
      const ext=extname(String(file.name??"")).toLowerCase();
      file.savedAs="file-"+index+(/^\.(jpg|png|jpeg|pdf|docx?|webp|mp3|mp4)$/.test(ext)?ext:".bin");
      file.sha256=await save(join(dir,file.savedAs),bytes);
      file.savedBytes=bytes.length;
      summary.downloadedFiles++;
    }
    await save(join(dir,"files_metadata.json"),JSON.stringify(files));
  }
  await save(join(staging,"archive_summary.json"),JSON.stringify(summary));
  await rename(staging,join(root,"backup-only-"+run));
  return summary;
}

if (process.argv[1]===fileURLToPath(import.meta.url)) {
  if (!process.argv[2]) throw Error("Provide a private local backup directory");
  backupOnly(process.argv[2]).then(result=>console.log(JSON.stringify(result))).catch(error=>{
    console.error(/^HTTP \d+$/.test(error.message) ? error.message : "Backup-only job failed; no cleanup requested");
    process.exitCode=1;
  });
}
