import assert from "node:assert/strict";
import { mock, test } from "node:test";

assert.ok(!process.env.MYSQL_HOST && !process.env.DATABASE_URL, "tests must not use a real database");
process.env.QLEDA_DISABLE_LISTEN = "true";

const subtasks = new Map();
const calendarTasks = new Map();
const uploads = new Map();
const parentTask = {
  id: "test-parent",
  ownerId: "bill",
  title: "MAT334 Quiz",
  description: "",
  date: "2026-10-20",
  priority: "medium",
  category: "test",
  isPriority: 0,
  completed: 0,
  createdAt: "2026-10-01T00:00:00.000Z",
  updatedAt: "2026-10-01T00:00:00.000Z"
};
const secondParentTask = { ...parentTask, id: "test-parent-2", title: "CSC316 Quiz" };
const testParents = new Map([[parentTask.id, parentTask], [secondParentTask.id, secondParentTask]]);
let generatedId = "pts-fixture";

const linkedTaskId = (subtaskId) => `subtask-calendar-${subtaskId}`;
const asSubtask = (row) => ({ ...row, completed: Boolean(row.completed), date: calendarTasks.get(linkedTaskId(row.id))?.date ?? null });

async function get(sql, params = []) {
  if (sql.includes("FROM task_files") && sql.includes("UNION ALL")) {
    return uploads.get(params[0]) ?? undefined;
  }
  if (sql.includes("FROM personal_tasks") && testParents.has(params[0]) && params[1] === "bill") return { ...testParents.get(params[0]) };
  if (sql.includes("FROM personal_tasks") && params[0]?.startsWith("subtask-calendar-")) {
    return calendarTasks.get(params[0]) ? { ...calendarTasks.get(params[0]) } : undefined;
  }
  if (sql.includes("FROM personal_test_subtasks") && params[0]) {
    const row = subtasks.get(params[0]);
    return row?.ownerId === params[1] ? asSubtask(row) : undefined;
  }
  return undefined;
}

async function all(sql, params = []) {
  if (sql.includes("FROM personal_test_subtasks")) {
    if (sql.includes("LEFT JOIN personal_tasks")) {
      const [prefix, owner, ...ids] = params;
      assert.equal(prefix,"subtask-calendar-");
      return [...subtasks.values()].filter(row=>row.ownerId===owner && ids.includes(row.testTaskId)).map(asSubtask);
    }
    if (sql.includes("testTaskId IN")) {
      const requestedIds = new Set(params.slice(1));
      return [...subtasks.values()]
        .filter((row) => row.ownerId === params[0] && requestedIds.has(row.testTaskId))
        .map(asSubtask);
    }
    if (sql.includes("testTaskId = ?")) {
      return [...subtasks.values()]
        .filter((row) => row.ownerId === params[0] && row.testTaskId === params[1])
        .map(asSubtask);
    }
    return [...subtasks.values()].filter((row) => row.ownerId === params[0]);
  }
  if (sql.includes("FROM personal_tasks") && sql.includes("id IN") && sql.includes("category")) {
    return params.slice(1).map((id) => testParents.get(id)).filter((task) => task?.ownerId === params[0]).map(({ id, ownerId, title, category, isPriority }) => ({ id, ownerId, title, category, isPriority }));
  }
  if (sql.includes("FROM personal_tasks") && sql.includes("id IN")) {
    return params.slice(1).map((id) => calendarTasks.get(id)).filter(Boolean).map(({ id, date }) => ({ id, date }));
  }
  return [];
}

async function run(sql, params = []) {
  if (sql.includes("dashboard_versions")) return;
  await applyStatement(sql, params);
}

async function applyStatement(sql, params) {
  if (sql.includes("INSERT INTO personal_test_subtasks")) {
    const [id, ownerId, testTaskId, title, createdAt, updatedAt] = params;
    subtasks.set(id, { id, ownerId, testTaskId, title, completed: 0, createdAt, updatedAt });
    return;
  }
  if (sql.includes("INSERT INTO personal_tasks")) {
    if (sql.includes("VALUES (?, ?, ?, '', ?")) {
      const [id, ownerId, title, date, ...rest] = params;
      const completed = rest.length === 3 ? Number(rest[0]) : 0;
      const [createdAt, updatedAt] = rest.length === 3 ? rest.slice(1) : rest;
      calendarTasks.set(id, { id, ownerId, title, description: "", date, priority: "medium", category: "homework", isPriority: 0, completed, createdAt, updatedAt });
    } else {
      const [id, ownerId, title, description, date, priority, category, isPriority, createdAt, updatedAt] = params;
      calendarTasks.set(id, { id, ownerId, title, description, date, priority, category, isPriority, completed: 0, createdAt, updatedAt });
    }
    return;
  }
  if (sql.includes("UPDATE personal_test_subtasks")) {
    const [title, completed, updatedAt, id, ownerId] = params;
    const row = subtasks.get(id);
    if (row?.ownerId === ownerId) subtasks.set(id, { ...row, title, completed, updatedAt });
    return;
  }
  if (sql.includes("UPDATE personal_tasks")) {
    if (sql.includes("description = ?")) {
      const [title, description, date, priority, category, isPriority, completed, updatedAt, id, ownerId] = params;
      const row = calendarTasks.get(id);
      if (row?.ownerId === ownerId) calendarTasks.set(id, { ...row, title, description, date, priority, category, isPriority, completed, updatedAt });
    } else if (sql.includes("SET title = ?, completed = ?")) {
      const [title, completed, updatedAt, id, ownerId] = params;
      const row = calendarTasks.get(id);
      if (row?.ownerId === ownerId) calendarTasks.set(id, { ...row, title, completed, updatedAt });
    } else {
      const [title, date, completed, updatedAt, id, ownerId] = params;
      const row = calendarTasks.get(id);
      if (row?.ownerId === ownerId) calendarTasks.set(id, { ...row, title, date, completed, updatedAt });
    }
    return;
  }
  if (sql.includes("DELETE FROM personal_test_subtasks")) {
    if (sql.includes("testTaskId = ?")) {
      for (const [id,child] of subtasks) if (child.ownerId===params[0] && child.testTaskId===params[1]) subtasks.delete(id);
      return;
    }
    const [id, ownerId] = params;
    if (subtasks.get(id)?.ownerId === ownerId) subtasks.delete(id);
    return;
  }
  if (sql.includes("DELETE FROM personal_tasks")) {
    if (sql.includes("SELECT CONCAT")) {
      for (const child of subtasks.values()) {
        const linked = params[1]+child.id;
        if (child.ownerId===params[2] && child.testTaskId===params[3] && calendarTasks.get(linked)?.ownerId===params[0]) calendarTasks.delete(linked);
      }
      return;
    }
    const ownerId = sql.includes("id IN") ? params[0] : params[1];
    const ids = sql.includes("id IN") ? params.slice(1) : [params[0]];
    for (const id of ids) {
      if (calendarTasks.get(id)?.ownerId === ownerId) calendarTasks.delete(id);
    }
  }
}

async function runTransaction(statements) {
  const savedSubtasks = new Map(subtasks);
  const savedCalendarTasks = new Map(calendarTasks);
  try {
    for (const statement of statements) await applyStatement(statement.sql, statement.params ?? []);
  } catch (error) {
    subtasks.clear();
    calendarTasks.clear();
    for (const [id, row] of savedSubtasks) subtasks.set(id, row);
    for (const [id, row] of savedCalendarTasks) calendarTasks.set(id, row);
    throw error;
  }
}

mock.module(new URL("../dist/db.js", import.meta.url).href, { namedExports: {
  all,
  createId: () => generatedId,
  databaseType: () => "sqlite",
  get,
  run,
  runTransaction
}});

const { app } = await import("../dist/server.js");

test("missing legacy upload URLs recover exact database-backed bytes", async () => {
  const url = "/uploads/recovered-shared-guide.pdf";
  const originalBytes = Buffer.from("exact persistent upload bytes");
  uploads.set(url, { fileData: originalBytes.toString("base64"), fileType: "application/pdf" });
  const server = app.listen(0, "127.0.0.1");
  await new Promise((resolve) => server.once("listening", resolve));
  const baseUrl = `http://127.0.0.1:${server.address().port}`;
  try {
    const response = await fetch(`${baseUrl}${url}`);
    assert.equal(response.status, 200);
    assert.match(response.headers.get("content-type") ?? "", /application\/pdf/);
    assert.deepEqual(Buffer.from(await response.arrayBuffer()), originalBytes);

    const noPersistentCopy = await fetch(`${baseUrl}/uploads/unrecoverable-print.pdf`);
    assert.equal(noPersistentCopy.status, 404);
  } finally {
    await new Promise((resolve) => server.close(resolve));
    uploads.clear();
  }
});

test("batch subtask loading returns owner-scoped results grouped by test task", async () => {
  subtasks.set("pts-batch-1", { id: "pts-batch-1", ownerId: "bill", testTaskId: parentTask.id, title: "Review week 1", completed: 0, createdAt: "2026-10-02T00:00:00.000Z", updatedAt: "2026-10-02T00:00:00.000Z" });
  subtasks.set("pts-batch-2", { id: "pts-batch-2", ownerId: "bill", testTaskId: secondParentTask.id, title: "Review lab 2", completed: 1, createdAt: "2026-10-03T00:00:00.000Z", updatedAt: "2026-10-03T00:00:00.000Z" });
  subtasks.set("pts-other-owner", { id: "pts-other-owner", ownerId: "kevin", testTaskId: parentTask.id, title: "Private subtask", completed: 0, createdAt: "2026-10-04T00:00:00.000Z", updatedAt: "2026-10-04T00:00:00.000Z" });
  calendarTasks.set(linkedTaskId("pts-batch-1"), { id: linkedTaskId("pts-batch-1"), ownerId: "bill", date: "2026-10-12" });
  const server = app.listen(0, "127.0.0.1");
  await new Promise((resolve) => server.once("listening", resolve));
  const baseUrl = `http://127.0.0.1:${server.address().port}`;
  try {
    const response = await fetch(`${baseUrl}/api/personal-test-subtasks?testTaskIds=${parentTask.id},${secondParentTask.id}&owner=bill`);
    assert.equal(response.status, 200);
    const result = await response.json();
    assert.deepEqual(Object.keys(result).sort(), [parentTask.id, secondParentTask.id].sort());
    assert.deepEqual(result[parentTask.id].map(({ id, date }) => ({ id, date })), [{ id: "pts-batch-1", date: "2026-10-12" }]);
    assert.equal(result[secondParentTask.id][0].completed, true);
    assert.equal(result[parentTask.id].some((item) => item.id === "pts-other-owner"), false);

    const legacy = await fetch(`${baseUrl}/api/personal-test-subtasks?testTaskId=${parentTask.id}&owner=bill`);
    assert.equal(legacy.status, 200);
    assert.equal((await legacy.json()).some((item) => item.id === "pts-batch-1"), true);
  } finally {
    await new Promise((resolve) => server.close(resolve));
    subtasks.clear();
    calendarTasks.clear();
  }
});

test("batch subtask loading rejects test tasks owned by another calendar owner", async () => {
  const server = app.listen(0, "127.0.0.1");
  await new Promise((resolve) => server.once("listening", resolve));
  const baseUrl = `http://127.0.0.1:${server.address().port}`;
  try {
    const response = await fetch(`${baseUrl}/api/personal-test-subtasks?testTaskIds=${parentTask.id}&owner=kevin`);
    assert.equal(response.status, 404);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

test("a dated subtask creates and synchronizes its owner-scoped homework calendar task", async () => {
  const server = app.listen(0, "127.0.0.1");
  await new Promise((resolve) => server.once("listening", resolve));
  const baseUrl = `http://127.0.0.1:${server.address().port}`;
  try {
    const createdResponse = await fetch(`${baseUrl}/api/personal-test-subtasks`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ owner: "bill", testTaskId: parentTask.id, title: "Review chapter notes", date: "2026-10-12" })
    });
    assert.equal(createdResponse.status, 201);
    const created = await createdResponse.json();
    assert.equal(created.date, "2026-10-12");
    const calendarId = linkedTaskId(created.id);
    assert.deepEqual(calendarTasks.get(calendarId), {
      id: calendarId,
      ownerId: "bill",
      title: "Review chapter notes",
      description: "",
      date: "2026-10-12",
      priority: "medium",
      category: "homework",
      isPriority: 0,
      completed: 0,
      createdAt: created.createdAt,
      updatedAt: created.updatedAt
    });
    const listed = await fetch(`${baseUrl}/api/personal-test-subtasks?testTaskId=${parentTask.id}&owner=bill`);
    assert.equal(listed.status, 200);
    assert.equal((await listed.json()).find((subtask) => subtask.id === created.id).date, "2026-10-12");

    const subtaskUpdate = await fetch(`${baseUrl}/api/personal-test-subtasks/${created.id}?owner=bill`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ title: "Review chapter 2", completed: true })
    });
    assert.equal(subtaskUpdate.status, 200);
    assert.equal(calendarTasks.get(calendarId).title, "Review chapter 2");
    assert.equal(calendarTasks.get(calendarId).completed, 1);

    const calendarUpdate = await fetch(`${baseUrl}/api/personal-tasks/${calendarId}?owner=bill`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ date: "2026-10-13", completed: false })
    });
    assert.equal(calendarUpdate.status, 200);
    const syncedSubtask = await calendarUpdate.json();
    assert.equal(subtasks.get(created.id).completed, 0);
    assert.equal(syncedSubtask.date, "2026-10-13");

    const deletedResponse = await fetch(`${baseUrl}/api/personal-test-subtasks/${created.id}?owner=bill`, { method: "DELETE" });
    assert.equal(deletedResponse.status, 204);
    assert.equal(subtasks.has(created.id), false);
    assert.equal(calendarTasks.has(calendarId), false);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

test("older clients can still create subtasks without a calendar date", async () => {
  generatedId = "pts-legacy";
  const server = app.listen(0, "127.0.0.1");
  await new Promise((resolve) => server.once("listening", resolve));
  try {
    const response = await fetch(`http://127.0.0.1:${server.address().port}/api/personal-test-subtasks`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ owner: "bill", testTaskId: parentTask.id, title: "Legacy no-date subtask" })
    });
    assert.equal(response.status, 201);
    const saved = await response.json();
    assert.equal(saved.date, null);
    assert.equal(calendarTasks.has(linkedTaskId("pts-legacy")), false);
    const update = await fetch(`http://127.0.0.1:${server.address().port}/api/personal-test-subtasks/pts-legacy?owner=bill`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ completed: true })
    });
    assert.equal(update.status, 200);
    assert.equal(subtasks.get("pts-legacy").completed, 1);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

test("deleting the linked homework task from the calendar also removes its Test Schedule subtask", async () => {
  generatedId = "pts-calendar-delete";
  const server = app.listen(0, "127.0.0.1");
  await new Promise((resolve) => server.once("listening", resolve));
  const baseUrl = `http://127.0.0.1:${server.address().port}`;
  try {
    const created = await fetch(`${baseUrl}/api/personal-test-subtasks`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ owner: "bill", testTaskId: parentTask.id, title: "Calendar-side deletion", date: "2026-10-14" })
    }).then((response) => response.json());
    const calendarId = linkedTaskId(created.id);
    const removed = await fetch(`${baseUrl}/api/personal-tasks/${calendarId}?owner=bill`, { method: "DELETE" });
    assert.equal(removed.status, 204);
    assert.equal(calendarTasks.has(calendarId), false);
    assert.equal(subtasks.has(created.id), false);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

test("deleting a Test Schedule parent removes its linked calendar subtasks", async () => {
  generatedId = "pts-parent-delete";
  const server = app.listen(0, "127.0.0.1");
  await new Promise((resolve) => server.once("listening", resolve));
  const baseUrl = `http://127.0.0.1:${server.address().port}`;
  try {
    const created = await fetch(`${baseUrl}/api/personal-test-subtasks`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ owner: "bill", testTaskId: parentTask.id, title: "Child cleanup", date: "2026-10-15" })
    }).then((response) => response.json());
    const calendarId = linkedTaskId(created.id);
    const removed = await fetch(`${baseUrl}/api/personal-tasks/${parentTask.id}?owner=bill`, { method: "DELETE" });
    assert.equal(removed.status, 204);
    assert.equal(calendarTasks.has(calendarId), false);
    assert.equal(subtasks.has(created.id), false);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

test("a different owner cannot create a subtask against Bill's test task", async () => {
  generatedId = "pts-wrong-owner";
  const server = app.listen(0, "127.0.0.1");
  await new Promise((resolve) => server.once("listening", resolve));
  try {
    const response = await fetch(`http://127.0.0.1:${server.address().port}/api/personal-test-subtasks`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ owner: "kevin", testTaskId: parentTask.id, title: "Cross-owner", date: "2026-10-16" })
    });
    assert.equal(response.status, 404);
    assert.equal(subtasks.has("pts-wrong-owner"), false);
    assert.equal(calendarTasks.has(linkedTaskId("pts-wrong-owner")), false);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});
