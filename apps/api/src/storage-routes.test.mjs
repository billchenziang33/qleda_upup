import assert from "node:assert/strict";
import { mock, test } from "node:test";

process.env.QLEDA_DISABLE_LISTEN = "true";

const printName = "stage1-storage-route-fixture.pdf";
const exportName = "stage1-storage-route-fixture.svg";
const storedObjects = new Map([
  [`print-jobs/${printName}`, Buffer.from("persistent pdf bytes")],
  [`exports/${exportName}`, Buffer.from("<svg>persistent export</svg>")]
]);

async function get(sql, params = []) {
  if (sql.includes("FROM task_files") && sql.includes("UNION ALL")) return undefined;
  if (sql.includes("FROM print_jobs") && params[0] === `/uploads/${printName}`) {
    return { fileType: "application/pdf" };
  }
  if (sql.includes("FROM parent_exports") && params[0] === `/exports/${exportName}`) {
    return { imageUrl: `/exports/${exportName}` };
  }
  return undefined;
}

mock.module(new URL("../dist/db.js", import.meta.url).href, {
  namedExports: {
    all: async () => [],
    createId: () => "storage-route-test",
    databaseType: () => "sqlite",
    get,
    run: async () => undefined,
    runTransaction: async () => undefined
  }
});

mock.module(new URL("../dist/cloud-storage.js", import.meta.url).href, {
  namedExports: {
    deleteStoredFile: async () => true,
    readStoredFile: async (kind, name) => storedObjects.get(`${kind}/${name}`) ?? null,
    writeStoredFile: async () => true
  }
});

const { app } = await import("../dist/server.js");

test("registered legacy upload and export URLs read exact bytes from persistent storage", async () => {
  const server = app.listen(0, "127.0.0.1");
  await new Promise((resolve) => server.once("listening", resolve));
  const baseUrl = `http://127.0.0.1:${server.address().port}`;

  try {
    const upload = await fetch(`${baseUrl}/uploads/${printName}`);
    assert.equal(upload.status, 200);
    assert.match(upload.headers.get("content-type") ?? "", /application\/pdf/);
    assert.deepEqual(Buffer.from(await upload.arrayBuffer()), storedObjects.get(`print-jobs/${printName}`));

    const unregistered = await fetch(`${baseUrl}/uploads/unregistered-storage-file.pdf`);
    assert.equal(unregistered.status, 404);

    const exported = await fetch(`${baseUrl}/exports/${exportName}`);
    assert.equal(exported.status, 200);
    assert.match(exported.headers.get("content-type") ?? "", /image\/svg\+xml/);
    assert.deepEqual(Buffer.from(await exported.arrayBuffer()), storedObjects.get(`exports/${exportName}`));

    const unregisteredExport = await fetch(`${baseUrl}/exports/unregistered-storage-file.svg`);
    assert.equal(unregisteredExport.status, 404);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});
