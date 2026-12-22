import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { test } from "node:test";
import initSqlJs from "sql.js";
import { dashboardVisibleTasksSql } from "../dist/dashboard-visible-tasks.js";

const require = createRequire(import.meta.url);
const SQL = await initSqlJs({ locateFile: () => require.resolve("sql.js/dist/sql-wasm.wasm") });

test("dashboard SQL matches the previous teacher-visible task filter", () => {
  const db = new SQL.Database();
  try {
    db.run(`CREATE TABLE users (id TEXT PRIMARY KEY, role TEXT NOT NULL);
      CREATE TABLE students (id TEXT PRIMARY KEY, teacherId TEXT NOT NULL);
      CREATE TABLE tasks (id TEXT PRIMARY KEY, studentId TEXT NOT NULL, title TEXT, createdAt TEXT NOT NULL);
      CREATE INDEX idx_tasks_student ON tasks(studentId);
      INSERT INTO users VALUES ('teacher-1', 'teacher'), ('archived-1', 'archived_teacher');
      INSERT INTO students VALUES ('visible-1', 'teacher-1'), ('archived-student', 'archived-1');`);
    const insert = db.prepare("INSERT INTO tasks VALUES (?, ?, ?, ?)");
    for (let index = 0; index < 6000; index += 1) {
      const studentId = index < 30 ? "visible-1" : index < 60 ? "archived-student" : "orphan-student";
      insert.run([`task-${index}`, studentId, `task ${index}`, String(index).padStart(8, "0")]);
    }
    insert.free();

    const oldAllTasks = db.exec("SELECT * FROM tasks ORDER BY createdAt ASC")[0].values;
    const visibleStudentIds = new Set(db.exec(`SELECT students.id FROM students
      INNER JOIN users ON users.id = students.teacherId AND users.role = 'teacher'`)[0].values.map(([id]) => id));
    const oldVisibleTasks = oldAllTasks.filter(([, studentId]) => visibleStudentIds.has(studentId));
    const statement = db.prepare(dashboardVisibleTasksSql);
    const nextTasks = [];
    while (statement.step()) nextTasks.push(Object.values(statement.getAsObject()));
    statement.free();

    assert.deepEqual(nextTasks, oldVisibleTasks);
    assert.equal(oldAllTasks.length, 6000);
    assert.equal(nextTasks.length, 30);
    const plan = db.exec(`EXPLAIN QUERY PLAN ${dashboardVisibleTasksSql}`)[0].values.map((row) => row.join(" ")).join("\n");
    assert.match(plan, /idx_tasks_student/);
  } finally {
    db.close();
  }
});
