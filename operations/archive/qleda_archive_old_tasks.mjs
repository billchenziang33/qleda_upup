import { fileURLToPath } from "node:url";
import { backupOnly } from "./qleda_archive_runtime_20261222/backup-only.mjs";

const root = fileURLToPath(new URL("./qleda_task_archive_auto/", import.meta.url));
try {
  console.log(JSON.stringify(await backupOnly(root)));
} catch (error) {
  const reason = /^HTTP \d+$/.test(error.message) ? error.message : "backup or verification error";
  console.error("Archive incomplete; no cleanup requested:", reason);
  process.exitCode = 1;
}
