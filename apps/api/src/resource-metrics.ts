import { AsyncLocalStorage } from "node:async_hooks";
import { tracingChannel } from "node:diagnostics_channel";
import { performance } from "node:perf_hooks";
import type { RequestHandler } from "express";

function emptySql() {
  return { sqlCount: 0, sqlMs: 0, sqlErrors: 0, readReadyMs: 0, readAcquireMs: 0, readExecuteMs: 0, readUnsplitMs: 0 };
}
type SqlObservation = ReturnType<typeof emptySql>;
type RouteObservation = SqlObservation & { route: string; requests: number; errors: number; aborted: number; durationMs: number; maxMs: number };
const requestSql = new AsyncLocalStorage<SqlObservation>();

// A queued callback may run in the releasing request's context. Pair it by the
// driver's event object instead; never log connection metadata or SQL.
type ReadTiming = { acquiredAt?: number; failed?: boolean };
const activeRead = new AsyncLocalStorage<ReadTiming>();
const pendingAcquires = new WeakMap<object, ReadTiming>();
const poolConnect = tracingChannel("mysql2:pool:connect");
poolConnect.start.subscribe(context => {
  const timing = activeRead.getStore();
  if (timing && context && typeof context === "object") pendingAcquires.set(context, timing);
});
poolConnect.asyncStart.subscribe(context => {
  if (!context || typeof context !== "object") return;
  const timing = pendingAcquires.get(context);
  if (!timing) return;
  pendingAcquires.delete(context);
  timing.acquiredAt = performance.now();
  timing.failed = "error" in context && Boolean(context.error);
});

export async function observeMysqlRead<P, T>(ready: () => Promise<P>, execute: (pool: P) => Promise<T>): Promise<T> {
  const sql = requestSql.getStore();
  if (!sql) return execute(await ready());
  const started = performance.now();
  let pool: P;
  try {
    pool = await ready();
  } finally {
    sql.readReadyMs += performance.now() - started;
  }
  const reading = performance.now();
  const timing: ReadTiming = {};
  try {
    return await activeRead.run(timing, execute, pool);
  } finally {
    const end = performance.now();
    if (timing.acquiredAt === undefined) {
      sql.readUnsplitMs += end - reading;
    } else if (timing.failed) {
      sql.readAcquireMs += end - reading;
    } else {
      sql.readAcquireMs += timing.acquiredAt - reading;
      // Driver round trip, including result transfer and decoding, not server CPU time.
      sql.readExecuteMs += end - timing.acquiredAt;
    }
  }
}

export async function observeSql<T>(operation: () => Promise<T>): Promise<T> {
  const observation = requestSql.getStore();
  const started = performance.now();
  if (observation) observation.sqlCount++;
  try {
    return await operation();
  } catch (error) {
    if (observation) observation.sqlErrors++;
    throw error;
  } finally {
    if (observation) observation.sqlMs += performance.now() - started;
  }
}

export function createResourceMetrics(options: {
  clock?: () => number;
  emit?: (value: { event: string; windowMs: number; rssMiB: number; routes: RouteObservation[] }) => void;
} = {}) {
  const clock = options.clock ?? Date.now;
  const emit = options.emit ?? ((value) => console.log(JSON.stringify(value)));
  let windowStarted = clock();
  const routes = new Map<string, RouteObservation>();
  const middleware: RequestHandler = (req, res, next) => {
    if (!req.path.startsWith("/api/") && req.path !== "/health") return next();
    const started = clock();
    const sql = emptySql();
    let recorded = false;
    const record = (aborted: boolean) => {
      if (recorded) return;
      recorded = true;
      // Route templates, never URLs, parameters, bodies or database contents.
      const route = `${req.method} ${typeof req.route?.path === "string" ? req.route.path : "/unmatched"}`;
      const key = routes.has(route) || routes.size < 100 ? route : "other";
      const entry = routes.get(key) ?? { route: key, requests: 0, errors: 0, aborted: 0, durationMs: 0, maxMs: 0, ...emptySql() };
      const elapsed = Math.max(0, clock() - started);
      entry.requests++;
      entry.errors += Number(res.statusCode >= 500);
      entry.aborted += Number(aborted);
      entry.durationMs += elapsed;
      entry.maxMs = Math.max(entry.maxMs, elapsed);
      entry.sqlCount += sql.sqlCount;
      entry.sqlMs += sql.sqlMs;
      entry.sqlErrors += sql.sqlErrors;
      entry.readReadyMs += sql.readReadyMs;
      entry.readAcquireMs += sql.readAcquireMs;
      entry.readExecuteMs += sql.readExecuteMs;
      entry.readUnsplitMs += sql.readUnsplitMs;
      routes.set(key, entry);
      if (clock() - windowStarted >= 60_000) {
        emit({ event: "qleda_resource_metrics", windowMs: clock() - windowStarted,
          rssMiB: Math.round(process.memoryUsage().rss / 1024 / 1024), routes: Array.from(routes.values()) });
        routes.clear();
        windowStarted = clock();
      }
    };
    res.once("finish", () => record(false));
    res.once("close", () => record(true));
    return requestSql.run(sql, next);
  };
  return { middleware };
}
