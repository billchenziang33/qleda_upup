import { createHash, createPublicKey, randomUUID, verify, type KeyObject } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import type { RequestHandler } from "express";
import { z } from "zod";

type Row = Record<string, string | number | null>;
type Read = (sql: string, args: string[]) => Promise<Row[]>;
export type ArchiveTx = {
  rows: Read;
  write: (sql: string, args: string[]) => Promise<number>;
};
type Dependencies = {
  rows: Read;
  transaction?: <T>(work: (tx: ArchiveTx) => Promise<T>) => Promise<T>;
  readExport: (name: string) => Promise<Buffer | null>;
  invalidate?: () => void;
  clock?: () => number;
};

class HoldTask extends Error {}

export const completedRetentionDays = 2;
const incompleteRetentionDays = 5;

function cutoff(now: number, days: number) {
  return new Date(now - days * 86400000).toISOString().slice(0, 10);
}

export function eligible(task: Row, now: number) {
  const date = task.dueDate;
  if (typeof date !== "string" || !/^[1-9]\d{3}-\d\d-\d\d$/.test(date)) return false;
  const time = Date.parse(date);
  if (!Number.isFinite(time) || new Date(time).toISOString().slice(0, 10) !== date) return false;
  if (typeof task.status !== "string" || !["completed", "not_started", "in_progress", "submitted", "reviewed"].includes(task.status)) return false;
  return date < cutoff(now, task.status === "completed" ? completedRetentionDays : incompleteRetentionDays);
}

export function openArchiveStore({ rows, transaction, readExport, invalidate, clock = Date.now }: Dependencies) {
  async function list(includeNextDay = false) {
    const now = clock() + (includeNextDay ? 86400000 : 0);
    const candidates = await rows(
      "SELECT id, status, dueDate FROM tasks WHERE dueDate <> '' AND " +
      "((status = 'completed' AND dueDate < ?) OR (status <> 'completed' AND dueDate < ?)) ORDER BY dueDate, id",
      [cutoff(now, completedRetentionDays), cutoff(now, incompleteRetentionDays)]
    );
    return candidates.filter(task => eligible(task, now)).map(task => task.id);
  }

  async function snapshot(taskId: string, tx?: ArchiveTx, includeNextDay = false) {
    const read = tx?.rows ?? rows;
    const lock = tx ? " FOR UPDATE" : "";
    // The parent lock also prevents concurrent child inserts through the existing InnoDB foreign keys.
    const [task] = await read("SELECT * FROM tasks WHERE id = ?" + lock, [taskId]);
    // A preview can include tomorrow's batch, never a transaction.
    const now = clock() + (!tx && includeNextDay ? 86400000 : 0);
    if (!task || task.id !== taskId || !eligible(task, now)) throw new HoldTask();
    const files = await read("SELECT * FROM task_files WHERE taskId = ? ORDER BY id" + lock, [taskId]);
    const exports = await read("SELECT * FROM parent_exports WHERE taskId = ? ORDER BY id" + lock, [taskId]);
    const audit = await read("SELECT * FROM audit_logs WHERE entityType = 'task' AND entityId = ? ORDER BY id" + lock, [taskId]);
    for (const file of files) {
      if (file.taskId !== taskId || typeof file.fileData !== "string" || !file.fileData) throw new HoldTask();
      const bytes = Buffer.from(file.fileData, "base64");
      if (bytes.length !== Number(file.fileSize) || bytes.toString("base64") !== file.fileData) throw new HoldTask();
    }
    const exportsWithContents = [];
    for (const row of exports) {
      if (row.taskId !== taskId || typeof row.imageUrl !== "string" || !row.imageUrl.startsWith("/exports/")) throw new HoldTask();
      const name = decodeURIComponent(row.imageUrl.slice("/exports/".length));
      if (!name || name === "." || name === ".." || /[/\\\x00-\x1f]/.test(name)) throw new HoldTask();
      const bytes = await readExport(name);
      if (!bytes?.length) throw new HoldTask();
      exportsWithContents.push({ ...row, fileSize: bytes.length, fileData: bytes.toString("base64") });
    }
    const data = { version: 1, task, files, exports: exportsWithContents, audit };
    const digest = createHash("sha256").update(JSON.stringify(data)).digest("hex");
    return { snapshot: data, digest };
  }

  async function commit(taskId: string, receipt: string) {
    if (!transaction || !invalidate) throw new HoldTask();
    await transaction(async tx => {
      const current = await snapshot(taskId, tx);
      if (current.digest !== receipt) throw new HoldTask();
      const { task, audit, files, exports } = current.snapshot;
      // Bound each operation to rows whose complete bytes were in the signed snapshot.
      for (const row of audit) {
        if (row.entityId !== taskId || typeof row.id !== "string" ||
            await tx.write("DELETE FROM audit_logs WHERE id = ? AND entityType = 'task' AND entityId = ?", [row.id, taskId]) !== 1) throw new HoldTask();
      }
      if (await tx.write("DELETE FROM parent_exports WHERE taskId = ?", [taskId]) !== exports.length) throw new HoldTask();
      if (await tx.write("DELETE FROM task_files WHERE taskId = ?", [taskId]) !== files.length) throw new HoldTask();
      if (await tx.write("DELETE FROM tasks WHERE id = ?", [taskId]) !== 1) throw new HoldTask();
      const timestamp = new Date(clock()).toISOString();
      const action = task.status === "completed" ? "old_completed_tasks_cleaned" : "old_incomplete_tasks_cleaned";
      await tx.write("INSERT INTO audit_logs (id, actor, action, entityType, entityId, detail, createdAt) VALUES (?, 'system', ?, 'task', ?, ?, ?)",
        [randomUUID(), action, taskId, "Archived 1 task and " + files.length + " related files; SHA256 " + receipt, timestamp]);
      if (await tx.write("UPDATE dashboard_versions SET marker = ?, updatedAt = ? WHERE id = 'main'", [randomUUID(), timestamp]) !== 1) throw new HoldTask();
    });
    invalidate();
  }
  return { list, snapshot, commit: transaction && invalidate ? commit : undefined };
}

const base = { version: z.literal(1), issuedAt: z.number().int() };
const taskId = z.string().min(1).max(80);
const operation = z.discriminatedUnion("action", [
  z.object({ ...base, action: z.literal("list"), includeNextDay: z.boolean().optional() }).strict(),
  z.object({ ...base, action: z.literal("snapshot"), taskId, includeNextDay: z.boolean().optional() }).strict(),
  z.object({ ...base, action: z.literal("commit"), taskId, digest: z.string().regex(/^[0-9a-f]{64}$/) }).strict()
]);

export function archiveVerifier() {
  const file = new URL("../assets/archive-verifier.pem", import.meta.url);
  if (!existsSync(file)) return null;
  try {
    const key = createPublicKey(readFileSync(file));
    return key.asymmetricKeyType === "ed25519" ? key : null;
  } catch {
    console.error("Invalid archive verifier; archive operations are disabled");
    return null;
  }
}

export function archiveHandler(store: ReturnType<typeof openArchiveStore>, key: KeyObject | null, clock = Date.now): RequestHandler {
  return async (req, res) => {
    res.set("Cache-Control", "no-store");
    const { body, signature } = req.body ?? {};
    if (!key || key.type !== "public" || key.asymmetricKeyType !== "ed25519" ||
        !body || typeof body.issuedAt !== "number" || typeof signature !== "string" || signature.length !== 88 ||
        Math.abs(clock() - body.issuedAt) > 90000 ||
        !verify(null, Buffer.from(JSON.stringify(body)), key, Buffer.from(signature, "base64"))) {
      res.status(403).json({ error: "Archive access denied" });
      return;
    }
    const parsed = operation.safeParse(body);
    if (!parsed.success) { res.status(400).json({ error: "Invalid archive request" }); return; }
    const op = parsed.data;
    try {
      if (op.action === "list") {
        res.json({ mode: store.commit ? "verified-cleanup" : "backup-only", ids: await store.list(op.includeNextDay) });
      } else if (op.action === "snapshot") {
        res.json(await store.snapshot(op.taskId, undefined, op.includeNextDay));
      } else if (!store.commit) {
        res.status(403).json({ error: "Backup only" });
      } else {
        await store.commit(op.taskId, op.digest);
        res.json({ committed: op.taskId, digest: op.digest });
      }
    } catch (error) {
      if (error instanceof HoldTask) res.status(409).json({ error: "Task changed, incomplete or not eligible" });
      else {
        console.error("Archive operation failed:", op.action);
        res.status(503).json({ error: "Archive operation failed" });
      }
    }
  };
}
