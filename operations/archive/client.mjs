import { createHash, randomUUID, sign } from "node:crypto";
import { mkdir, open, readFile, rename } from "node:fs/promises";
import { extname, join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";

const endpoint = "https://qleda-api-263206-10-1437709388.sh.run.tcloudbase.com/api/internal/teaching-archive";
export const digest = bytes => createHash("sha256").update(bytes).digest("hex");
const retriable = [408, 429, 500, 502, 503, 504];

export function createClient(key, fetchImpl = fetch, wait = sleep) {
  return async operation => {
    const attempts = operation.action === "commit" ? [0] : [0, 3000, 10000, 30000];
    for (const delay of attempts) {
      if (delay) await wait(delay);
      const body = { ...operation, issuedAt: Date.now(), version: 1 };
      const signature = sign(null, Buffer.from(JSON.stringify(body)), key).toString("base64");
      let status = 0;
      try {
        const response = await fetchImpl(endpoint, {
          method: "POST", redirect: "error", cache: "no-store",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({body, signature}), signal: AbortSignal.timeout(60000)
        });
        status = response.status;
        if (!response.ok) {
          await response.body?.cancel();
          throw Error("Archive " + operation.action + " HTTP " + status);
        }
        return await response.json();
      } catch (error) {
        if (delay === attempts.at(-1) || (status >= 400 && !retriable.includes(status))) throw error;
      }
    }
  };
}

export async function durableWrite(path, bytes) {
  const handle = await open(path, "wx", 0o600);
  try {
    await handle.writeFile(bytes);
    await handle.sync();
  } finally {
    await handle.close();
  }
}

function items(snapshot, id, includeNextDay = false) {
  const {task, files, exports, audit} = snapshot;
  if (snapshot.version !== 1 || task?.id !== id || ![files,exports,audit].every(Array.isArray)) throw Error("Incomplete snapshot");
  const days = task.status === "completed" ? 2 : 5;
  const limit = new Date(Date.now()-(days-(includeNextDay ? 1 : 0))*86400000).toISOString().slice(0,10);
  if (!["not_started","in_progress","submitted","reviewed","completed"].includes(task.status) ||
      !/^[1-9]\d{3}-\d\d-\d\d$/.test(task.dueDate) || new Date(task.dueDate).toISOString().slice(0,10)!==task.dueDate ||
      task.dueDate >= limit) throw Error("Task is not expired");
  const payloads = [];
  for (const [kind,records] of [["file",files],["export",exports]]) {
    for (const [index,file] of records.entries()) {
      if (file.taskId !== id || !file.fileData || typeof file.fileData !== "string") throw Error("Missing attachment");
      const bytes = Buffer.from(file.fileData, "base64");
      if (!bytes.length || bytes.toString("base64") !== file.fileData || bytes.length !== Number(file.fileSize)) throw Error("Attachment size mismatch");
      const ext = extname(String(file.name ?? "")).toLowerCase();
      const suffix = kind === "export" ? ".svg" : /^\.(pdf|jpe?g|png|webp|docx?|xlsx?|pptx?|txt|mp3|wav|mp4|m4a)$/.test(ext) ? ext : ".bin";
      payloads.push({ name: kind + "-" + index + suffix, bytes });
    }
  }
  return payloads;
}

export async function verifyBackup(dir, entry) {
  if (!/^[0-9a-f]{64}$/.test(entry.digest)) throw Error("Invalid digest");
  const folder = join(dir, entry.digest);
  const data = await readFile(join(folder, "snapshot.json"));
  if (digest(data) !== entry.digest) throw Error("Snapshot checksum mismatch");
  const snapshot = JSON.parse(data.toString("utf8"));
  for (const {name,bytes} of items(snapshot,entry.id,entry.includeNextDay === true)) {
    if (!bytes.equals(await readFile(join(folder,name)))) throw Error("Local attachment mismatch");
  }
}

export async function archiveBatch({ root, request, apply = false, includeNextDay = false, requireReadOnly = false }) {
  if (apply && (includeNextDay || requireReadOnly)) throw Error("Backup only");
  const preview = includeNextDay ? {includeNextDay:true} : {};
  const { ids, mode } = await request({action:"list",...preview});
  if ((apply && mode !== "verified-cleanup") || (requireReadOnly && mode !== "backup-only")) throw Error("Unexpected archive mode");
  if (!Array.isArray(ids) || ids.some(id=>typeof id!=="string" || !id || id.length>80) || new Set(ids).size!==ids.length) throw Error("Invalid task list");
  const result = { serverMode:mode, includeNextDay, verified:0, committed:0, files:0, exports:0, directory:null };
  if (!ids.length) return result;

  const run = new Date().toISOString().replace(/[:.]/g,"-") + "-" + randomUUID();
  const staging = join(root,"partial-"+run);
  const entries = [];
  await mkdir(staging,{recursive:true,mode:0o700});
  for (const id of ids) {
    const response = await request({action:"snapshot",taskId:id,...preview});
    const raw = JSON.stringify(response.snapshot);
    if (!raw || digest(raw) !== response.digest) throw Error("Server digest mismatch");
    const payloads = items(response.snapshot,id,includeNextDay);
    const folder = join(staging,response.digest);
    await mkdir(folder,{mode:0o700});
    await durableWrite(join(folder,"snapshot.json"),raw);
    for (const file of payloads) await durableWrite(join(folder,file.name),file.bytes);
    entries.push({id,digest:response.digest,...preview});
    result.files += response.snapshot.files.length;
    result.exports += response.snapshot.exports.length;
  }

  // No server confirmation until every member has been written, closed and read back.
  const manifest = JSON.stringify(entries);
  await durableWrite(join(staging,"manifest.json"),manifest);
  for (const entry of entries) await verifyBackup(staging,entry);
  result.directory = "verified-"+run;
  const final = join(root,result.directory);
  await rename(staging,final);
  if (await readFile(join(final,"manifest.json"),"utf8") !== manifest) throw Error("Manifest mismatch");
  for (const entry of entries) await verifyBackup(final,entry);
  result.verified = entries.length;

  if (apply === true) {
    for (const entry of entries) {
      await verifyBackup(final,entry);
      const reply = await request({action:"commit",taskId:entry.id,digest:entry.digest});
      if (reply.committed !== entry.id || reply.digest !== entry.digest) throw Error("Archive confirmation unknown");
      await durableWrite(join(final,entry.digest,"receipt.json"),JSON.stringify(reply));
      result.committed++;
    }
  }
  return result;
}
