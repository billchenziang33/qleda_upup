import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const server = await readFile(new URL("./server.ts", import.meta.url), "utf8");

test("daily feedback PDF cache is checked before loading image fileData", () => {
  const routeStart = server.indexOf('app.get("/api/students/:studentId/daily-feedback.pdf"');
  const routeEnd = server.indexOf("\napp.use((error:", routeStart);
  assert.notEqual(routeStart, -1);
  const route = server.slice(routeStart, routeEnd);
  const cacheLookup = route.indexOf("getDailyFeedbackPdf(cacheKey");
  const imageLoad = route.indexOf("attachDailyFeedbackImageData(taskFiles)");
  assert.ok(cacheLookup >= 0, "route should use the cached PDF builder");
  assert.ok(imageLoad > cacheLookup, "image fileData lookup must happen only after a cache miss");
  assert.match(route, /createDailyFeedbackCacheKey\(\{ student, tasks, taskFiles, date \}\)/);
});

test("concurrent PDF requests share the cache-miss generation", () => {
  assert.match(server, /dailyFeedbackPdfBuilds\.read\(cacheKey/);
});
