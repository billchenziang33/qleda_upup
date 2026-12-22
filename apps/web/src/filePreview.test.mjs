import assert from "node:assert/strict";
import { afterEach, mock, test } from "node:test";
import { loadPdfPreviewUrl } from "./filePreview.ts";

afterEach(() => mock.restoreAll());

test("PDF preview uses an unchanged local blob when the gateway forces attachment download", async () => {
  const original = Buffer.from("%PDF-1.4\nQLEDA preview fixture\n%%EOF");
  let previewBlob;
  mock.method(globalThis, "fetch", async (_url, options) => {
    assert.ok(options.signal instanceof AbortSignal);
    return new Response(original, { headers: { "content-type": "application/pdf", "content-disposition": "attachment" } });
  });
  mock.method(URL, "createObjectURL", blob => {
    previewBlob = blob;
    return "blob:qleda-preview";
  });
  assert.equal(await loadPdfPreviewUrl("https://api.example.test/file", new AbortController().signal), "blob:qleda-preview");
  assert.equal(previewBlob.type, "application/pdf");
  assert.deepEqual(Buffer.from(await previewBlob.arrayBuffer()), original);
});

test("a failed PDF read does not produce an empty successful preview", async () => {
  mock.method(globalThis, "fetch", async () => new Response("unavailable", { status: 503 }));
  await assert.rejects(loadPdfPreviewUrl("https://api.example.test/file", new AbortController().signal), /503/);
});

test("closing the preview during loading does not allocate a stale blob URL", async () => {
  const controller = new AbortController();
  mock.method(globalThis, "fetch", async () => {
    controller.abort();
    return new Response("%PDF-1.4\n%%EOF");
  });
  const createUrl = mock.method(URL, "createObjectURL", () => "blob:unexpected");
  await assert.rejects(loadPdfPreviewUrl("https://api.example.test/file", controller.signal), { name: "AbortError" });
  assert.equal(createUrl.mock.callCount(), 0);
});
