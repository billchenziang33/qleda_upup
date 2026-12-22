import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const dockerfile = await readFile(new URL("../../../Dockerfile.api", import.meta.url), "utf8");
const dockerignore = await readFile(new URL("../../../.dockerignore", import.meta.url), "utf8");

test("CloudRun runtime image excludes build tools, frontend dependencies, and local data", () => {
  assert.match(dockerfile, /FROM node:22-bookworm-slim AS build/);
  assert.match(dockerfile, /FROM node:22-bookworm-slim AS runtime/);
  assert.match(dockerfile, /npm ci --omit=dev --workspace=apps\/api --include-workspace-root=false/);
  assert.match(dockerfile, /COPY --from=build \/app\/apps\/api\/dist/);
  assert.match(dockerfile, /COPY --from=build \/app\/apps\/api\/assets/);
  assert.doesNotMatch(dockerfile, /COPY apps\/api apps\/api/);
  assert.match(dockerignore, /apps\/api\/data/);
  assert.match(dockerfile, /PORT=4000/);
  assert.match(dockerfile, /apps\/api\/dist\/server\.js/);
});
