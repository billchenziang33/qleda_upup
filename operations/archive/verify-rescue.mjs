import { readFile } from "node:fs/promises";
import { extname, join, resolve } from "node:path";
import { digest, durableWrite } from "./client.mjs";
import { pathToFileURL } from "node:url";

// Independent, read-only MCP snapshot. Never used as a deletion receipt.
export async function verifyRescue(root, extract=false) {
  const json=async file=>JSON.parse(await readFile(join(root,file+".json"),"utf8"));
  const check=await json("check");
  const {tasks,files,audit,exports}=await json("records");
  if (!check.unchanged || check.authorizeDeletion!==false || tasks.length!==check.observedTasks ||
      files.length!==check.observedFiles || exports.length!==0) throw Error("Incomplete capture");
  const ids=new Set(tasks.map(task=>task.id));
  if (ids.size!==tasks.length || new Set(files.map(file=>file.id)).size!==files.length ||
      audit.some(row=>!ids.has(row.entityId) || row.entityType!=="task")) throw Error("Invalid references");
  let bytes=0;
  for(const [i,ref] of files.entries()){
    const file=await json("file-"+i);
    const raw=Buffer.from(file.fileData,"base64");
    if (!ids.has(ref.taskId) || file.id!==ref.id || file.taskId!==ref.taskId ||
        raw.length===0 || raw.length!==Number(ref.fileSize) || raw.length!==Number(file.fileSize) ||
        raw.toString("base64")!==file.fileData || digest(raw)!==ref.hash || file.backupSha256!==ref.hash)
      throw Error("Database checksum mismatch: "+i);
    const ext=extname(file.name).toLowerCase();
    const path=join(root,"attachment-"+i+(/^\.(pdf|jpe?g|png|webp|docx?|xlsx?|mp3|wav|mp4|m4a)$/.test(ext)?ext:".bin"));
    if (extract) await durableWrite(path,raw);
    const local=await readFile(path);
    if (digest(local)!==ref.hash) throw Error("Disk checksum mismatch: "+i);
    bytes+=local.length;
  }
  return {tasks:tasks.length, files:files.length, checkedBytes:bytes, auditRows:audit.length, canAuthorizeDeletion:false};
}

if (process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href) {
  const [mode,root]=process.argv.slice(2);
  if (!root || !["--extract","--verify"].includes(mode)) throw Error("Expected --extract or --verify and rescue directory");
  console.log(await verifyRescue(resolve(root),mode==="--extract"));
}
