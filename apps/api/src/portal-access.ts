import type { RequestHandler } from "express";
import { z } from "zod";
import { all, get } from "./db.js";

const principal = z.discriminatedUnion("role", [
  z.object({role:z.literal("teacher")}).strict(),
  z.object({role:z.literal("assistant")}).strict(),
  z.object({role:z.literal("student"), studentId:z.string().min(1).max(80)}).strict(),
  z.object({role:z.literal("personal"), owner:z.enum(["bill","kevin","lan","monica"])}).strict()
]);

// The host must verify the token and map the subject to a server-side grant.
// Neither the query/body nor a browser-supplied role is an identity source.
export type VerifyPortalSession = (token: string) => Promise<z.infer<typeof principal> | null>;

async function studentDashboard(id: string, readVersion: () => Promise<string>) {
  const student = await get<{id:string;teacherId:string;teacherName:string}>(
    `SELECT s.id, s.name, s.grade, s.targetScore, s.currentLevel, s.\`group\` AS \`group\`,
            s.teacherId, u.name AS teacherName, s.createdAt, s.updatedAt
     FROM students s INNER JOIN users u ON u.id=s.teacherId AND u.role='teacher' WHERE s.id=?`,[id]);
  if (student?.id !== id) return null;
  const [rows,version] = await Promise.all([
    all<{pinned:number;status:string}>(
      `SELECT id, studentId, title, type, priority, dueDate, description, status, pinned, score,
              teacherComment, createdAt, updatedAt
       FROM tasks WHERE studentId = ? ORDER BY createdAt ASC`, [id]),
    readVersion()
  ]);
  // Do not read or modify the shared staff dashboard cache. The student view
  // already loads attachment metadata on demand for visible tasks.
  return {
    version, students:[student], users:[{id:student.teacherId,name:student.teacherName,role:"teacher"}],
    tasks:rows.map(row=>({...row,pinned:Boolean(row.pinned)})),
    taskFiles:[], taskFilesLoadedTaskIds:[], tasksWithCorrection:[], parentExports:[],
    printJobs:[], auditLogs:[], chatMessages:[], sharedFiles:[], dailyCheckEntries:[], dailyCheckTaskNotes:[],
    summary:{studentCount:1, activeTasks:rows.length, pendingReview:0, pendingPrintJobs:0}
  };
}

export function portalAccess(verify: VerifyPortalSession, readVersion: () => Promise<string>): RequestHandler {
  return async (req,res,next) => {
    const path=req.path;
    if ((req.method==="GET" && path==="/health") ||
        (req.method==="POST" && path==="/api/internal/teaching-archive")) return next();
    const token=/^Bearer ([^\s,]+)$/i.exec(req.get("authorization")??"")?.[1];
    if (!token) {res.sendStatus(401);return;}
    let identity;
    try {
      identity=await verify(token);
    } catch {
      res.status(503).json({message:"Session validation unavailable"});
      return;
    }
    const session=principal.safeParse(identity);
    if (!session.success) {res.sendStatus(401);return;}
    const actor=session.data;
    res.set("Cache-Control","private, no-store");
    res.vary("Authorization");
    const personal=/^\/api\/personal-(tasks|test-tasks|test-subtasks)(?:\/[^/]+)?$/.test(path);
    if (actor.role==="personal") {
      const owner=req.method==="POST" ? req.body?.owner : req.query.owner;
      if (personal && (owner===undefined ? "bill" : owner)===actor.owner) return next();
    } else if (actor.role==="teacher" || actor.role==="assistant") {
      if (/^\/(?:uploads\/|exports\/|api\/(?:dashboard|students|student-groups|teachers|tasks|task-files|daily-check-entries|daily-check-task-notes|chat-messages|print-jobs|shared-files|audit-logs)(?:\/|$))/.test(path)) return next();
    } else if (req.method==="GET") {
      if (path==="/api/dashboard") {
        const data=await studentDashboard(actor.studentId,readVersion);
        if (!data) {res.sendStatus(404);return;}
        res.json(data);
        return;
      }
      if (path==="/api/dashboard/version" ||
          path==="/api/students/"+encodeURIComponent(actor.studentId)+"/daily-feedback.pdf" ||
          /^\/api\/(?:tasks\/[^/]+\/files|task-files\/[^/]+\/content)$/.test(path)) {
        res.locals.portalStudentId=actor.studentId;
        return next();
      }
    }
    res.sendStatus(403);
  };
}
