# QLEDA PDF Preview

Mozilla PDF.js 6.4.299 legacy rendering library, Apache-2.0 (see LICENSE).

- Upstream: https://github.com/mozilla/pdf.js/releases/tag/v6.4.299
- Distribution: pdfjs-6.4.299-legacy-dist.zip
- Download SHA-256: c894bce53b2f4c3e13141e088c89cc051a1f7118ba4a2c02ec058798ae1303d1
- Source maps and the sample PDF are omitted; runtime assets and language/font resources are retained.
- The library renders PDF pages inside QLEDA's existing file-preview modal.

The existing preview modal fetches a PDF from the existing API and renders the unchanged bytes from a same-origin blob. This avoids relying on native PDF plugins or CloudBase's forced attachment response headers. No file is uploaded to a third-party PDF service.
