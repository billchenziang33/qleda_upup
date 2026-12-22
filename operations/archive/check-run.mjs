import { readFile, readdir } from "node:fs/promises";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { verifyBackup } from "./client.mjs";

// Correlate the last launcher invocation with independently obtained scheduler
// evidence. A manual launch or an old successful invocation is not enough.
export async function checkRun(root, scheduled, started, exitCode) {
  const due = Date.parse(scheduled);
  const start = Date.parse(started);
  if (![scheduled, started].every(x => typeof x === "string" && x.endsWith("Z")) ||
      !Number.isFinite(due) || !Number.isFinite(start) || start < due || start >= due + 86400000 ||
      start > Date.now() || exitCode !== "0") throw Error("No successful scheduler run in window");
  const log = await readFile(join(root, "logs", "qleda_archive_old_tasks.log"), "utf8");
  const lines = log.trimEnd().split(/\r?\n/).map(line => line.trim()).filter(Boolean);
  const header = /^==== .*?(\d{4})[/-](\d{1,2})[/-](\d{1,2})\s+(\d{1,2}):(\d\d):(\d\d)[.,]\d+ BACKUP ONLY ====$/.exec(lines.at(-3));
  if (!header || lines.at(-1) !== "ExitCode=0")
    throw Error("Incomplete launcher log");
  const [,year,month,day,hour,minute,second] = header.map(Number);
  const launched = new Date(year,month-1,day,hour,minute,second).getTime();
  if (Math.abs(launched - start) > 30000) throw Error("Scheduler and launcher differ");
  const result = JSON.parse(lines.at(-2));
  const end = Date.parse(result.time);
  const name = result.directory;
  const stamp = /^verified-(\d{4}-\d\d-\d\dT\d\d)-(\d\d)-(\d\d)-(\d{3})Z-[a-f0-9-]{36}$/.exec(name);
  if (!stamp || !Number.isFinite(end) || end > Date.now() || end >= due + 86400000 ||
      result.mode !== "--backup-only" || result.serverMode !== "backup-only" ||
      result.includeNextDay !== false || result.committed !== 0) throw Error("No completed ordinary backup");
  const created = Date.parse(stamp[1]+":"+stamp[2]+":"+stamp[3]+"."+stamp[4]+"Z");
  if (!(created >= start && created <= end)) throw Error("Batch outside run");
  const dir = join(root, name);
  const entries = JSON.parse(await readFile(join(dir, "manifest.json"), "utf8"));
  if (!Array.isArray(entries) || !entries.length || entries.length !== result.verified ||
      new Set(entries.map(e => e.id)).size !== entries.length) throw Error("Manifest count or identity mismatch");
  const contents = await readdir(dir, {withFileTypes:true});
  if (contents.length !== entries.length + 1 || contents.some(f => f.isSymbolicLink()))
    throw Error("Unexpected backup contents");
  let files = 0, exports = 0, audit = 0;
  for (const entry of entries) {
    if (!entry.id || typeof entry.id !== "string" || "includeNextDay" in entry) throw Error("Unexpected manifest entry");
    await verifyBackup(dir, entry);
    const snap = JSON.parse(await readFile(join(dir, entry.digest, "snapshot.json"), "utf8"));
    const saved = await readdir(join(dir,entry.digest), {withFileTypes:true});
    if (saved.length !== 1 + snap.files.length + snap.exports.length ||
        saved.some(f => !f.isFile() || f.name.toLowerCase() === "receipt.json"))
      throw Error("Unexpected task files or deletion receipt");
    if (snap.audit.some(a => a.entityType !== "task" || a.entityId !== entry.id)) throw Error("Audit mismatch");
    files += snap.files.length;
    exports += snap.exports.length;
    audit += snap.audit.length;
  }
  if (files !== result.files || exports !== result.exports) throw Error("File count mismatch");
  return {tasks:entries.length, files, exports, audit, committed:0, finished:result.time};
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  try {
    console.log(JSON.stringify(await checkRun(...process.argv.slice(2))));
  } catch {
    console.error("Backup not verified. Check scheduler, latest log and manifest locally.");
    process.exitCode = 1;
  }
}
