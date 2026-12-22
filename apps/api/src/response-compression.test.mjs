import assert from 'node:assert/strict';
import { gunzipSync } from 'node:zlib';
import test from 'node:test';
import { createJsonCompressionMiddleware } from '../dist/response-compression.js';

function makeResponse({ contentType = 'application/json; charset=utf-8', cacheControl = 'no-store', statusCode = 200, acceptEncoding = 'gzip' } = {}) {
  const headers = new Map([['Content-Type', contentType], ['Cache-Control', cacheControl]]);
  let finish;
  const finished = new Promise(resolve => { finish = resolve; });
  const res = {
    statusCode,
    getHeader(name) { return headers.get(name); },
    setHeader(name, value) { headers.set(name, value); },
    vary(value) {
      const previous = headers.get('Vary');
      if (!previous) headers.set('Vary', value);
      else if (!previous.split(/,\s*/).includes(value)) headers.set('Vary', `${previous}, ${value}`);
    },
    end(chunk, encodingOrCallback, callback) {
      finish({ chunk, callback: typeof encodingOrCallback === 'function' ? encodingOrCallback : callback });
      return this;
    }
  };
  const req = { method: 'GET', acceptsEncodings: value => value === 'gzip' && acceptEncoding.includes('gzip') };
  return { req, res, headers, finished };
}

test('gzips eligible JSON, sets Vary and a matching encoded content length', async () => {
  const { req, res, headers, finished } = makeResponse();
  headers.set('Vary', 'Origin');
  createJsonCompressionMiddleware()(req, res, () => {});
  const payload = Buffer.from(JSON.stringify({ value: 'x'.repeat(3000) }));
  res.end(payload);
  const response = await finished;
  assert.equal(headers.get('Content-Encoding'), 'gzip');
  assert.equal(headers.get('Vary'), 'Origin, Accept-Encoding');
  assert.equal(headers.get('Vary').split(/,\s*/).filter(value => value.toLowerCase() === 'accept-encoding').length, 1);
  assert.equal(Number(headers.get('Content-Length')), response.chunk.length);
  assert.deepEqual(gunzipSync(response.chunk), payload);
  assert.equal(headers.get('Cache-Control'), 'no-store');
});

test('leaves non-JSON, small JSON, unsupported gzip and no-transform responses untouched', async () => {
  for (const options of [
    { contentType: 'application/pdf' },
    { contentType: 'application/json', acceptEncoding: 'identity' },
    { contentType: 'application/json', cacheControl: 'private, no-transform' }
  ]) {
    const { req, res, headers, finished } = makeResponse(options);
    createJsonCompressionMiddleware()(req, res, () => {});
    const payload = Buffer.from(options.contentType === 'application/pdf' ? 'pdf' : 'small');
    res.end(payload);
    const response = await finished;
    assert.equal(response.chunk, payload);
    assert.equal(headers.has('Content-Encoding'), false);
    if (options.contentType !== 'application/pdf') assert.equal(headers.get('Vary'), 'Accept-Encoding');
  }

  const small = makeResponse({ contentType: 'application/json' });
  createJsonCompressionMiddleware()(small.req, small.res, () => {});
  const payload = Buffer.from('{}');
  small.res.end(payload);
  assert.equal((await small.finished).chunk, payload);
});
