import assert from "node:assert/strict";
import test from "node:test";

const { createStoredFileStore, getCloudPath } = await import("../dist/cloud-storage.js");

test("stored files use stable private storage paths and preserve exact bytes", async () => {
  const objects = new Map();
  const driver = {
    async upload(path, bytes) {
      objects.set(path, Buffer.from(bytes));
    },
    async download(path) {
      return objects.has(path) ? Buffer.from(objects.get(path)) : null;
    },
    async delete(path) {
      objects.delete(path);
    }
  };
  const store = createStoredFileStore(driver);
  const bytes = Buffer.from([0, 37, 80, 68, 70, 45, 255]);
  const name = "p-1780823471612-f0fa70cdd3c1b-qleda-teacher-guide.pdf";

  assert.equal(getCloudPath("print-jobs", name), `qleda/print-jobs/${name}`);
  await store.write("print-jobs", name, bytes);
  assert.deepEqual(await store.read("print-jobs", name), bytes);
  await store.delete("print-jobs", name);
  assert.equal(await store.read("print-jobs", name), null);
});

test("stored file path rejects names that could escape their storage category", () => {
  assert.throws(() => getCloudPath("uploads", "../outside.pdf"), /Invalid stored file name/);
  assert.throws(() => getCloudPath("uploads", "folder\\outside.pdf"), /Invalid stored file name/);
});
