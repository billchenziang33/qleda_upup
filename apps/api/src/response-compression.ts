import { gzip as gzipCallback } from "node:zlib";
import type { RequestHandler } from "express";

function gzip(body: Buffer) {
  return new Promise<Buffer>((resolve, reject) => {
    gzipCallback(body, (error, compressed) => error ? reject(error) : resolve(compressed));
  });
}

export function createJsonCompressionMiddleware(threshold = 1024): RequestHandler {
  return (req, res, next) => {
    const end = res.end.bind(res);
    res.end = ((...args: Parameters<typeof res.end>) => {
      const [chunk, encodingOrCallback, callback] = args as [
        string | Uint8Array | undefined,
        BufferEncoding | (() => void) | undefined,
        (() => void) | undefined
      ];
      const contentType = String(res.getHeader("Content-Type") ?? "").split(";", 1)[0].trim().toLowerCase();
      if (contentType !== "application/json") return end(...args);

      res.vary("Accept-Encoding");
      const cacheControl = String(res.getHeader("Cache-Control") ?? "");
      const contentEncoding = res.getHeader("Content-Encoding");
      const body = chunk == null ? Buffer.alloc(0) : Buffer.isBuffer(chunk)
        ? chunk
        : typeof chunk === "string"
          ? Buffer.from(chunk, typeof encodingOrCallback === "string" ? encodingOrCallback : "utf8")
          : Buffer.from(chunk);
      const canCompress = req.method !== "HEAD" && res.statusCode !== 204 && res.statusCode !== 304 &&
        req.acceptsEncodings("gzip") !== false && !contentEncoding && !/no-transform/i.test(cacheControl) &&
        body.length >= threshold;
      if (!canCompress) return end(...args);

      const endCallback = typeof encodingOrCallback === "function" ? encodingOrCallback : callback;
      void gzip(body).then((compressed) => {
        res.setHeader("Content-Encoding", "gzip");
        res.setHeader("Content-Length", String(compressed.length));
        end(compressed, endCallback);
      }).catch(next);
      return res;
    }) as typeof res.end;
    next();
  };
}
