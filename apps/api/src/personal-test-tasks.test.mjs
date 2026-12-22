import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { parse } from "node:querystring";
import { after, beforeEach, mock, test } from "node:test";
import initSqlJs from "sql.js";

assert.ok(!process.env.MYSQL_HOST && !process.env.DATABASE_URL, "tests must not use real database credentials");
process.env.QLEDA_DISABLE_LISTEN = "true";

const require = createRequire(import.meta.url);
const SQL = await initSqlJs({ locateFile: () => require.resolve("sql.js/dist/sql-wasm.wasm") });
const database = new SQL.Database();
after(() => database.close());
database.run(`CREATE TABLE personal_tasks (
  id TEXT PRIMARY KEY, ownerId TEXT, title TEXT, description TEXT, date TEXT,
  priority TEXT, category TEXT, isPriority INTEGER, completed INTEGER, createdAt TEXT, updatedAt TEXT
)`);

const owners = ["bill", "kevin", "lan", "monica"];
const fixtures = [];
function fixture(ownerId, key, overrides = {}) {
  const row = {
    id: `${ownerId}-${key}`, ownerId, title: "No inferred category", description: "fixture description",
    date: "2026-10-15", priority: "medium", category: "test", isPriority: 0, completed: 0,
    createdAt: "2026-09-01T00:00:00.000Z", updatedAt: "2026-10-01T00:00:00.000Z",
    ...overrides
  };
  fixtures.push(row);
  database.run("INSERT INTO personal_tasks VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)", Object.values(row));
}

for (const owner of owners) {
  for (const month of ["2025-10", "2026-08", "2026-09", "2026-10", "2026-11", "2026-12", "2027-01", "2027-02"]) {
    fixture(owner, month, { date: `${month}-01` });
  }
  fixture(owner, "explicit");
  fixture(owner, "priority", { title: "Quiz", isPriority: 1 });
  fixture(owner, "undated-priority", { date: "", title: "Final", isPriority: 1 });
  for (const category of ["homework", "class", "extracurricular", "TEST", " "]) {
    fixture(owner, `explicit-${category}`, { title: "Quiz final exam", category });
  }
  for (const [kind, category] of [["null", null], ["empty", ""]]) {
    for (const [index, title] of ["MIDTERM", "qUiZ", "Final", "TEST", "Exam", "\u671f\u4e2d", "\u671f\u672b", "\u8003\u8bd5", "\u6d4b\u9a8c", "contest"].entries()) {
      fixture(owner, `${kind}-test-${index}`, { title, category });
    }
    for (const [index, title] of ["Homework", "CSC209 LEC", "Skate appointment", ""].entries()) {
      fixture(owner, `${kind}-other-${index}`, { title, category });
    }
  }
  fixture(owner, "order-z", { title: "Z quiz", date: "2026-09-12", createdAt: "2026-09-02" });
  fixture(owner, "order-a", { title: "A quiz", date: "2026-09-12", createdAt: "2026-09-03" });
  fixture(owner, "order-done", { title: "Quiz", date: "2026-09-12", completed: 1, createdAt: "2026-09-01" });
  fixture(owner, "last-day", { date: "2026-10-31" });
}

const reads = [];
let readError;
beforeEach(() => {
  reads.length = 0;
  readError = undefined;
});
const forbidden = () => { throw new Error("Unexpected database write/get or storage access"); };
mock.module(new URL("../dist/db.js", import.meta.url).href, { namedExports: {
  all: async (sql, params = []) => {
    const read = { sql, params: [...params], ids: [] };
    reads.push(read);
    if (readError) throw readError;
    assert.match(sql, /^SELECT\s/i);
    const statement = database.prepare(sql);
    try {
      statement.bind(params);
      const rows = [];
      while (statement.step()) rows.push(statement.getAsObject());
      read.ids = rows.map((row) => row.id);
      return rows;
    } finally {
      statement.free();
    }
  },
  get: forbidden, run: forbidden, runTransaction: forbidden, createId: forbidden,
  databaseType: () => "sqlite"
}});
mock.module(new URL("../dist/cloud-storage.js", import.meta.url).href, { namedExports: {
  deleteStoredFile: forbidden, readStoredFile: forbidden, writeStoredFile: forbidden
}});
const { app } = await import("../dist/server.js");

// Exercise the registered handlers without a socket, disk DB, or startup side effects.
async function request(path) {
  const url = new URL(path, "http://localhost");
  const layer = app.router.stack.find((entry) => entry.route?.path === url.pathname && entry.route.methods.get);
  const response = { statusCode: 200, body: undefined,
    status(code) { this.statusCode = code; return this; },
    json(body) { this.body = body; return this; }
  };
  if (!layer) return response.status(404);
  const req = { query: parse(url.search.slice(1)) };
  const errorHandler = app.router.stack.findLast((entry) => entry.handle.length === 4).handle;
  await layer.route.stack[0].handle(req, response, (error) => errorHandler(error, req, response, forbidden));
  return response;
}

const query = (months, owner) => `/api/personal-test-tasks?${new URLSearchParams({ months, ...(owner === undefined ? {} : { owner }) })}`;
const mapTask = ({ ownerId, ...row }) => ({ ...row, isPriority: Boolean(row.isPriority), completed: Boolean(row.completed) });
const frontendIsTest = (row) => (row.category || (/midterm|quiz|final|test|exam|\u671f\u4e2d|\u671f\u672b|\u8003\u8bd5|\u6d4b\u9a8c/i.test(row.title) ? "test" : "homework")) === "test";
const dbOrder = (a, b) => a.date.localeCompare(b.date) || a.completed - b.completed || a.createdAt.localeCompare(b.createdAt);
const expected = (months, owner = "bill") => fixtures
  .filter((row) => row.ownerId === owner && row.isPriority === 0 && months.includes(row.date.slice(0, 7)) && frontendIsTest(row))
  .sort(dbOrder).map(mapTask);

test("four month reads become one parameterized SELECT with the same frontend test membership", async () => {
  const months = ["2026-09", "2026-10", "2026-12", "2027-01"];
  const oldTasks = [];
  let oldJsonBytes = 0;
  for (const month of months) {
    const result = await request(`/api/personal-tasks?month=${month}&owner=bill`);
    assert.equal(result.statusCode, 200);
    oldJsonBytes += Buffer.byteLength(JSON.stringify(result.body));
    oldTasks.push(...result.body.filter(frontendIsTest));
  }
  assert.equal(reads.length, 4);
  const result = await request(query(months.join(","), "bill"));
  assert.equal(result.statusCode, 200);
  assert.equal(reads.length, 5, "the new route adds exactly one SELECT, not four");
  assert.deepEqual(result.body, oldTasks.sort(dbOrder));
  assert.deepEqual(result.body, expected(months));
  const { sql, params, ids } = reads[4];
  assert.deepEqual(params, ["bill", ...months.map((month) => `${month}%`)]);
  assert.equal((sql.match(/\?/g) ?? []).length, params.length);
  assert.match(sql, /WHERE ownerId = \? AND isPriority = 0/);
  assert.match(sql, /\(date LIKE \?(?: OR date LIKE \?){3}\)/);
  assert.match(sql, /\(category = 'test' OR category IS NULL OR category = ''\)/);
  assert.match(sql, /ORDER BY date ASC, completed ASC, createdAt ASC/);
  for (const value of ["bill", ...months]) assert.ok(!sql.includes(value), "values are bound, never interpolated");
  assert.ok(!ids.some((id) => id.includes("explicit-homework") || id.includes("explicit-class") || id.includes("explicit-extracurricular")), "unrelated explicit categories never leave SQL");
  assert.ok(ids.includes("bill-null-other-0"), "SQL returns legacy rows for JS classification");
  console.log(JSON.stringify({
    scenario: "same synthetic semester, identical displayed tests",
    oldParentRequests: 4, newParentRequests: 1,
    oldSqlRows: reads.slice(0, 4).reduce((count, read) => count + read.ids.length, 0),
    newSqlRows: ids.length, oldJsonBytes,
    newJsonBytes: Buffer.byteLength(JSON.stringify(result.body)),
    displayedTests: result.body.length
  }));
});

test("truthy categories win and NULL/empty legacy rows use exactly the frontend title inference", async () => {
  const result = await request(query("2026-10"));
  assert.equal(result.statusCode, 200);
  assert.deepEqual(result.body, expected(["2026-10"]));
  for (const kind of ["null", "empty"]) {
    for (let index = 0; index < 10; index++) {
      assert.ok(result.body.some((row) => row.id === `bill-${kind}-test-${index}`));
    }
  }
  assert.ok(!result.body.some((row) => row.id.includes("other-") || row.id.includes("priority") || row.id.includes("explicit-")));
  assert.equal(result.body.find((row) => row.id === "bill-null-test-0").category, null);
  assert.equal(result.body.find((row) => row.id === "bill-empty-test-0").category, "");
});

for (const owner of owners) {
  test(`new endpoint isolates ${owner} and preserves mapped response fields`, async () => {
    const result = await request(query("2026-09,2026-10", owner));
    assert.equal(result.statusCode, 200);
    assert.deepEqual(result.body, expected(["2026-09", "2026-10"], owner));
    assert.equal(reads.length, 1);
    assert.equal(reads[0].params[0], owner);
    assert.ok(result.body.every((row) => !Object.hasOwn(row, "ownerId") && typeof row.completed === "boolean" && row.isPriority === false));
  });
}

test("omitting owner retains bill as the default", async () => {
  const result = await request(query("2026-09"));
  assert.equal(result.statusCode, 200);
  assert.deepEqual(result.body, expected(["2026-09"]));
  assert.equal(reads[0].params[0], "bill");
});

test("nonconsecutive cross-year months exclude gaps and other years", async () => {
  const months = ["2027-01", "2026-09", "2026-12"];
  const result = await request(query(months.join(",")));
  assert.equal(result.statusCode, 200);
  assert.deepEqual(result.body, expected(months));
  assert.equal(reads.length, 1);
});

test("database date/completed/createdAt order is retained, not frontend title order", async () => {
  const result = await request(query("2026-10,2026-09"));
  assert.equal(result.statusCode, 200);
  assert.deepEqual(result.body, expected(["2026-09", "2026-10"]));
  assert.deepEqual(result.body.filter((row) => row.date === "2026-09-12").map((row) => row.id), ["bill-order-z", "bill-order-a", "bill-order-done"]);
});

test("duplicate month tokens are deduplicated before binding", async () => {
  const result = await request(query("2026-09,2026-10,2026-09"));
  assert.equal(result.statusCode, 200);
  assert.deepEqual(result.body, expected(["2026-09", "2026-10"]));
  assert.deepEqual(reads[0].params, ["bill", "2026-09%", "2026-10%"]);
});

test("exactly twelve unique months are accepted with bounded SQL parameters", async () => {
  const months = Array.from({ length: 12 }, (_, index) => `2026-${String(index + 1).padStart(2, "0")}`);
  const result = await request(query(months.join(",")));
  assert.equal(result.statusCode, 200);
  assert.deepEqual(result.body, expected(months));
  assert.equal(reads.length, 1);
  assert.equal(reads[0].params.length, 13);
});

test("an inclusive start date without months crosses terms in one owner-scoped read",async()=>{
  const result=await request("/api/personal-test-tasks?fromDate=2026-12-01&owner=lan");
  assert.equal(result.statusCode,200);
  assert.deepEqual(result.body,expected(["2026-12","2027-01","2027-02"],"lan"));
  assert.deepEqual(reads[0].params,["lan","2026-12-01"]);
  assert.equal(reads.length,1);
  assert.match(reads[0].sql,/date >= \?/);
  assert.equal((await request("/api/personal-test-tasks?fromDate=2028-02-29")).statusCode,200);
});

test("an old client may provide both a start date and months",async()=>{
  const result=await request(query("2026-10,2026-12")+"&fromDate=2026-10-31");
  assert.deepEqual(result.body,expected(["2026-10","2026-12"]).filter(row=>row.date>="2026-10-31"));
});

const invalidQueries = [
  ["impossible date", "/api/personal-test-tasks?fromDate=2027-02-29"],
  ["invalid day plus months", query("2027-01")+"&fromDate=2026-12-32"],
  ["missing months", "/api/personal-test-tasks"],
  ["empty months", query("")],
  ["whitespace", query(" ")],
  ["empty token", query("2026-09,,2026-10")],
  ["leading comma", query(",2026-09")],
  ["trailing comma", query("2026-09,")],
  ["month zero", query("2026-00")],
  ["month thirteen", query("2026-13")],
  ["unpadded month", query("2026-9")],
  ["invalid year", query("26-09")],
  ["date instead of month", query("2026-09-01")],
  ["mixed valid and invalid", query("2026-09,nope")],
  ["SQL injection", query("2026-09%' OR 1=1 --")],
  ["thirteen unique months", query(`${Array.from({ length: 12 }, (_, index) => `2026-${String(index + 1).padStart(2, "0")}`).join(",")},2027-01`)],
  ["oversized input", query("2026-09,".repeat(1000))],
  ["repeated query parameter", "/api/personal-test-tasks?months=2026-09&months=2026-10"],
  ["empty owner", query("2026-09", "")],
  ["unknown owner", query("2026-09", "other")],
  ["owner injection", query("2026-09", "bill' OR 1=1 --")],
  ["repeated owner", `${query("2026-09", "bill")}&owner=kevin`]
];
for (const [name, path] of invalidQueries) {
  test(`rejects ${name} before querying`, async () => {
    const result = await request(path);
    assert.equal(result.statusCode, 400);
    assert.equal(result.body.message, "Invalid request");
    assert.ok(result.body.issues.length > 0);
    assert.equal(reads.length, 0);
  });
}

test("valid months with no matching tasks return an empty array from one SELECT", async () => {
  const result = await request(query("2030-06"));
  assert.equal(result.statusCode, 200);
  assert.deepEqual(result.body, []);
  assert.equal(reads.length, 1);
});

test("database errors are forwarded to the existing error handler, not hidden as empty results", async () => {
  readError = new Error("fixture read failure");
  const errors = [];
  const log = mock.method(console, "error", (error) => errors.push(error));
  try {
    const result = await request(query("2026-09"));
    assert.equal(result.statusCode, 500);
    assert.deepEqual(result.body, { message: "Internal server error" });
    assert.deepEqual(errors, [readError]);
    assert.equal(reads.length, 1);
  } finally {
    log.mock.restore();
  }
});

test("legacy month/range/Priority reads retain their SQL, categories, and owner semantics", async () => {
  const cases = [
    ["month=2026-10", "bill", "isPriority = 0 AND date LIKE ?", ["bill", "2026-10%"], (row) => row.isPriority === 0 && row.date.startsWith("2026-10")],
    ["startDate=2026-09-30&endDate=2026-10-30&owner=lan", "lan", "isPriority = 0 AND date >= ? AND date <= ?", ["lan", "2026-09-30", "2026-10-30"], (row) => row.isPriority === 0 && row.date >= "2026-09-30" && row.date <= "2026-10-30"],
    ["scope=priority&owner=monica", "monica", "isPriority = 1", ["monica"], (row) => row.isPriority === 1]
  ];
  for (const [search, owner, where, params, include] of cases) {
    const result = await request(`/api/personal-tasks?${search}`);
    assert.equal(result.statusCode, 200);
    assert.deepEqual(result.body, fixtures.filter((row) => row.ownerId === owner && include(row)).sort(dbOrder).map(mapTask));
    const read = reads.at(-1);
    assert.ok(read.sql.includes(`WHERE ownerId = ? AND ${where}`));
    assert.deepEqual(read.params, params);
    assert.ok(!read.sql.includes("category ="), "legacy reads still include all categories");
  }
  assert.equal(reads.length, 3);
});
