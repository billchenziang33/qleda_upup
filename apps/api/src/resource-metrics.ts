import { AsyncLocalStorage } from "node:async_hooks";
import { performance } from "node:perf_hooks";
import type { RequestHandler } from "express";

type SqlObservation = { sqlCount: number; sqlMs: number; sqlErrors: number };
type RouteObservation = SqlObservation & { route: string; requests: number; errors: number; aborted: number; durationMs: number; maxMs: number };
const requestSql = new AsyncLocalStorage<SqlObservation>();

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
    const sql = { sqlCount: 0, sqlMs: 0, sqlErrors: 0 };
    let recorded = false;
    const record = (aborted: boolean) => {
      if (recorded) return;
      recorded = true;
      // Route templates, never URLs, parameters, bodies or database contents.
      const route = `${req.method} ${typeof req.route?.path === "string" ? req.route.path : "/unmatched"}`;
      const key = routes.has(route) || routes.size < 100 ? route : "other";
      const entry = routes.get(key) ?? { route: key, requests: 0, errors: 0, aborted: 0, durationMs: 0, maxMs: 0, sqlCount: 0, sqlMs: 0, sqlErrors: 0 };
      const elapsed = Math.max(0, clock() - started);
      entry.requests++;
      entry.errors += Number(res.statusCode >= 500);
      entry.aborted += Number(aborted);
      entry.durationMs += elapsed;
      entry.maxMs = Math.max(entry.maxMs, elapsed);
      entry.sqlCount += sql.sqlCount;
      entry.sqlMs += sql.sqlMs;
      entry.sqlErrors += sql.sqlErrors;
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
