import { createReadStream } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { gzip, createGzip } from 'node:zlib';
import { promisify } from 'node:util';
import { createHash } from 'node:crypto';

const gzipAsync = promisify(gzip);
const MIN_GZIP_BYTES = 1024;
const MAX_BUFFERED_FILE_BYTES = 32_000_000;
const MAX_CACHE_BYTES = 16_000_000;
const MAX_CACHE_FILES = 16;
const compressible = type => /^(?:text\/|application\/(?:json|javascript)(?:;|$))/i.test(type);

function acceptsGzip(req) {
  if (req.headers.range) return false;
  const encodings = new Map(String(req.headers['accept-encoding'] ?? '').toLowerCase().split(',').map(value => {
    const [name, ...parameters] = value.trim().split(';');
    const quality = parameters.map(part => /^\s*q\s*=\s*(\d*(?:\.\d+)?)\s*$/.exec(part)).find(Boolean);
    const weight = quality ? Number(quality[1]) : 1;
    return [name, Number.isFinite(weight) && weight >= 0 && weight <= 1 ? weight : 0];
  }));
  return (encodings.get('gzip') ?? encodings.get('*') ?? 0) > 0;
}

function notModified(req, res, etag) {
  res.setHeader('ETag', etag);
  if (!['GET', 'HEAD'].includes(req.method)) return false;
  const candidates = String(req.headers['if-none-match'] ?? '').split(',').map(value => value.trim().replace(/^W\//, ''));
  if (!candidates.includes('*') && !candidates.includes(etag.replace(/^W\//, ''))) return false;
  res.writeHead(304);
  res.end();
  return true;
}

function varyEncoding(res) {
  const values = String(res.getHeader('Vary') ?? '').split(',').map(value => value.trim()).filter(Boolean);
  if (!values.some(value => value.toLowerCase() === 'accept-encoding' || value === '*')) values.push('Accept-Encoding');
  res.setHeader('Vary', values.join(', '));
}

/** Compression runs on zlib's worker pool. Cache only the public catalog and static files;
 * authenticated responses stay per-request, and raster/media streams are untouched. */
export function createHttpResponses() {
  let catalogCache;
  const fileCache = new Map();
  let fileCacheBytes = 0;

  function removeFile(key) {
    const entry = fileCache.get(key);
    if (entry) fileCacheBytes -= entry.bytes;
    fileCache.delete(key);
  }

  async function sendPayload(res, status, payload) {
    const req = res.req;
    varyEncoding(res);
    let bytes = payload.identity, encoded = false;
    if (bytes.length >= MIN_GZIP_BYTES && acceptsGzip(req)) {
      // Concurrent catalog requests share this promise; never gzip synchronously per request.
      payload.gzip ??= gzipAsync(bytes, { level: 4 }).catch(() => null);
      const compressed = await payload.gzip;
      if (compressed && compressed.length < bytes.length) { bytes = compressed; encoded = true; }
    }
    if (res.destroyed) return;
    res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store',
      'Content-Length': bytes.length, ...(encoded ? { 'Content-Encoding': 'gzip' } : {}) });
    res.end(req.method === 'HEAD' ? undefined : bytes);
  }

  function json(res, status, data) {
    return sendPayload(res, status, { identity: Buffer.from(JSON.stringify(data)) });
  }

  function cachedJson(res, status, revision, getData) {
    // A single revision-scoped public snapshot bounds memory and invalidates on admin edits.
    if (!catalogCache || catalogCache.revision !== revision) {
      const identity = Buffer.from(JSON.stringify(getData()));
      // Hash the content, not only the database revision: a restart can load new builtins
      // or a restored database with the same revision. A weak tag covers gzip and identity.
      const etag = `W/"${createHash('sha256').update(identity).digest('hex')}"`;
      catalogCache = { revision, identity, etag };
    }
    res.setHeader('Cache-Control', 'no-store');
    varyEncoding(res);
    if (status === 200 && notModified(res.req, res, catalogCache.etag)) return;
    return sendPayload(res, status, catalogCache);
  }

  function compressedFile(file, signature) {
    const previous = fileCache.get(file);
    if (previous?.signature === signature) return previous.promise;
    removeFile(file);
    const entry = { signature, bytes: 0, promise: null };
    entry.promise = readFile(file).then(bytes => gzipAsync(bytes, { level: 4 })).then(bytes => {
      if (fileCache.get(file) === entry) {
        entry.bytes = bytes.length;
        fileCacheBytes += bytes.length;
        while (fileCacheBytes > MAX_CACHE_BYTES || fileCache.size > MAX_CACHE_FILES) removeFile(fileCache.keys().next().value);
      }
      return bytes;
    }).catch(error => { if (fileCache.get(file) === entry) removeFile(file); throw error; });
    fileCache.set(file, entry);
    while (fileCache.size > MAX_CACHE_FILES) removeFile(fileCache.keys().next().value);
    return entry.promise;
  }

  async function file(req, res, target, stats, type) {
    const text = compressible(type);
    if (text) varyEncoding(res);
    const signature = `${stats.dev}:${stats.ino}:${stats.size}:${stats.mtimeMs}:${stats.ctimeMs}`;
    res.setHeader('Cache-Control', 'no-cache');
    if (notModified(req, res, `W/"${signature}"`)) return;
    const compressed = text && stats.size >= MIN_GZIP_BYTES && acceptsGzip(req);
    const headers = { 'Content-Type': type };
    if (compressed && stats.size <= MAX_BUFFERED_FILE_BYTES) {
      const bytes = await compressedFile(target, signature);
      if (res.destroyed) return;
      res.writeHead(200, { ...headers, 'Content-Encoding': 'gzip', 'Content-Length': bytes.length });
      res.end(req.method === 'HEAD' ? undefined : bytes);
      return;
    }
    res.writeHead(200, { ...headers, ...(compressed ? { 'Content-Encoding': 'gzip' } : { 'Content-Length': stats.size }) });
    if (req.method === 'HEAD') { res.end(); return; }
    const stream = createReadStream(target);
    stream.on('error', () => res.destroy());
    res.on('close', () => stream.destroy());
    if (compressed) {
      const encoder = createGzip({ level: 4 });
      encoder.on('error', () => res.destroy());
      res.on('close', () => encoder.destroy());
      stream.pipe(encoder).pipe(res);
    } else stream.pipe(res);
  }

  return { json, cachedJson, file };
}
