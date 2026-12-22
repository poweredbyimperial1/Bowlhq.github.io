import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { readFileSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';
import { DownloaderError, ERRORS } from './src/errors.js';
import { getCachedEntry, resolveInstagram } from './src/instagram.js';
import { downloadAll, downloadItem, streamMedia, streamMergedPreview, streamThumb } from './src/delivery.js';
import { ROOT, cleanTempDir, ensureTempDirs, findFfmpeg, hasYtDlp, ytDlpVersion } from './src/ytdlp.js';

const PUBLIC_DIR = path.join(ROOT, 'public');
const PORT = Number(process.env.PORT) || 3000;
const HOST = process.env.HOST || '0.0.0.0';
const BODY_LIMIT = 16 * 1024;

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.txt': 'text/plain; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
};

const SECURITY_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
  'Content-Security-Policy':
    "default-src 'self'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'; object-src 'none'; img-src 'self' data: blob:; media-src 'self' blob:; font-src 'self'; style-src 'self' 'unsafe-inline'; script-src 'self'; connect-src 'self'",
};

const gzipCache = new Map();

function sendJson(res, status, payload) {
  const body = Buffer.from(JSON.stringify(payload));
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': body.length,
    'Cache-Control': 'no-store',
  });
  res.end(body);
}

function sendText(res, status, message, extraHeaders = {}) {
  const body = Buffer.from(message, 'utf8');
  res.writeHead(status, {
    'Content-Type': 'text/plain; charset=utf-8',
    'Content-Length': body.length,
    'Cache-Control': 'no-store',
    ...extraHeaders,
  });
  res.end(body);
}

function decodePathname(pathname) {
  try {
    return decodeURIComponent(pathname);
  } catch {
    return null;
  }
}

function serveStatic(req, res, rawPathname) {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    sendText(res, 405, 'Method not allowed', { Allow: 'GET, HEAD' });
    return true;
  }

  const pathname = decodePathname(rawPathname);
  if (pathname === null || pathname.includes('\0')) {
    sendText(res, 400, 'Bad request');
    return true;
  }

  if (pathname === '/favicon.ico') {
    res.writeHead(204, { 'Cache-Control': 'public, max-age=86400' });
    res.end();
    return true;
  }

  const relative = pathname === '/' ? 'index.html' : pathname.replace(/^\/+/, '');
  const filePath = path.resolve(PUBLIC_DIR, relative);
  if (filePath !== PUBLIC_DIR && !filePath.startsWith(PUBLIC_DIR + path.sep)) {
    sendText(res, 403, 'Forbidden');
    return true;
  }

  let stats;
  try {
    stats = statSync(filePath);
  } catch {
    stats = null;
  }
  if (!stats || !stats.isFile()) return false;

  const ext = path.extname(filePath).toLowerCase();
  const mime = MIME_TYPES[ext] || 'application/octet-stream';
  const etag = `"${stats.size.toString(16)}-${Math.floor(stats.mtimeMs).toString(16)}"`;
  const headers = {
    'Content-Type': mime,
    ETag: etag,
    'Last-Modified': stats.mtime.toUTCString(),
    'Cache-Control': ext === '.woff2' ? 'public, max-age=604800, immutable' : 'no-cache',
  };

  if (req.headers['if-none-match'] === etag) {
    res.writeHead(304, headers);
    res.end();
    return true;
  }

  const compressible = ['.html', '.css', '.js', '.svg', '.json', '.txt'].includes(ext);
  const wantsGzip = compressible && stats.size > 1024 && /\bgzip\b/i.test(String(req.headers['accept-encoding'] || ''));
  let body = readFileSync(filePath);

  if (wantsGzip) {
    const cacheKey = `${filePath}:${stats.mtimeMs}:${stats.size}`;
    const cached = gzipCache.get(cacheKey);
    if (cached) {
      body = cached;
    } else {
      body = gzipSync(body, { level: 6 });
      if (gzipCache.size > 40) gzipCache.clear();
      gzipCache.set(cacheKey, body);
    }
    headers['Content-Encoding'] = 'gzip';
    headers.Vary = 'Accept-Encoding';
  }
  headers['Content-Length'] = body.length;

  res.writeHead(200, headers);
  if (req.method === 'HEAD') res.end();
  else res.end(body);
  return true;
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    let settled = false;
    const chunks = [];
    req.on('data', (chunk) => {
      if (settled) return;
      size += chunk.length;
      if (size > BODY_LIMIT) {
        // Stop buffering and let the caller answer with a clean 413 instead of cutting the socket.
        settled = true;
        chunks.length = 0;
        reject(new DownloaderError('PAYLOAD_TOO_LARGE', 'Request body is too large.', 413));
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (settled) return;
      settled = true;
      try {
        const raw = Buffer.concat(chunks).toString('utf8');
        resolve(raw ? JSON.parse(raw) : {});
      } catch {
        reject(new DownloaderError('BAD_JSON', 'Invalid request body.', 400));
      }
    });
    req.on('error', (err) => {
      if (settled) return;
      settled = true;
      reject(err);
    });
  });
}

/* ----------------------------- rate limiting ----------------------------- */

const buckets = new Map();

function clientIp(req) {
  const socketIp = req.socket.remoteAddress || 'unknown';
  const isLoopback = socketIp === '127.0.0.1' || socketIp === '::1' || socketIp === '::ffff:127.0.0.1';
  // The optional Cloudflare quick tunnel connects from loopback and identifies visitors via CF-Connecting-IP.
  if (isLoopback) {
    const cf = req.headers['cf-connecting-ip'];
    if (typeof cf === 'string' && cf.trim()) return cf.trim();
    const xff = req.headers['x-forwarded-for'];
    if (typeof xff === 'string' && xff.trim()) return xff.split(',')[0].trim();
  }
  return socketIp;
}

function hitBucket(key, windowMs, limit, now) {
  let entry = buckets.get(key);
  if (!entry || entry.resetAt <= now) {
    entry = { count: 0, resetAt: now + windowMs };
    buckets.set(key, entry);
  }
  entry.count += 1;
  return { allowed: entry.count <= limit, retryAfter: Math.max(1, Math.ceil((entry.resetAt - now) / 1000)) };
}

function checkResolveLimit(req) {
  const now = Date.now();
  const ip = clientIp(req);
  const perMinute = hitBucket(`resolve:m:${ip}`, 60_000, 12, now);
  const perTenMinutes = hitBucket(`resolve:t:${ip}`, 10 * 60_000, 60, now);
  if (!perMinute.allowed || !perTenMinutes.allowed) {
    return { allowed: false, retryAfter: !perMinute.allowed ? perMinute.retryAfter : perTenMinutes.retryAfter };
  }
  return { allowed: true };
}

setInterval(() => {
  const now = Date.now();
  for (const [key, entry] of buckets) {
    if (entry.resetAt <= now) buckets.delete(key);
  }
  if (buckets.size > 5000) buckets.clear();
}, 60_000).unref();

/* --------------------------------- routes --------------------------------- */

async function handleResolve(req, res) {
  if (req.method !== 'POST') {
    sendJson(res, 405, { error: { code: 'METHOD_NOT_ALLOWED', message: 'Use POST for this endpoint.' } });
    return;
  }

  const limit = checkResolveLimit(req);
  if (!limit.allowed) {
    res.setHeader('Retry-After', String(limit.retryAfter));
    throw ERRORS.tooMany();
  }

  let body;
  try {
    body = await readJsonBody(req);
  } catch (err) {
    if (err instanceof DownloaderError) {
      if (err.status === 413) res.setHeader('Connection', 'close');
      throw err;
    }
    throw new DownloaderError('BAD_REQUEST', 'Could not read the request.', 400);
  }

  const url = typeof body?.url === 'string' ? body.url : '';
  const result = await resolveInstagram(url);
  sendJson(res, 200, result);
}

async function handleDelivery(req, res, pathname) {
  let match;

  if ((match = pathname.match(/^\/api\/thumb\/([A-Za-z0-9_-]+)\/(\d{1,2})$/))) {
    if (req.method !== 'GET') return sendText(res, 405, 'Method not allowed', { Allow: 'GET' });
    const entry = getCachedEntry(match[1]);
    if (!entry) throw ERRORS.expired();
    const item = entry.items[Number(match[2])];
    if (!item) throw ERRORS.expired();
    await streamThumb(req, res, entry, item);
    return;
  }

  if ((match = pathname.match(/^\/api\/media\/([A-Za-z0-9_-]+)\/(\d{1,2})$/))) {
    if (req.method !== 'GET') return sendText(res, 405, 'Method not allowed', { Allow: 'GET' });
    const entry = getCachedEntry(match[1]);
    if (!entry) throw ERRORS.expired();
    const item = entry.items[Number(match[2])];
    if (!item) throw ERRORS.expired();
    if (item.type === 'image') {
      await streamMedia(req, res, {
        url: item.image.url,
        headers: item.image.headers,
        inline: true,
        contentType: item.image.ext === 'png' ? 'image/png' : 'image/jpeg',
      });
    } else if (item.fast) {
      // Progressive MP4 previews stream straight from Instagram's CDN (Range requests supported).
      await streamMedia(req, res, {
        url: item.fast.url,
        headers: item.fast.headers,
        inline: true,
        contentType: 'video/mp4',
      });
    } else {
      // DASH-only video: mux once, then serve the cached MP4 inline.
      await streamMergedPreview(req, res, entry, item);
    }
    return;
  }

  if ((match = pathname.match(/^\/api\/download\/([A-Za-z0-9_-]+)\/(\d{1,2})$/))) {
    if (req.method !== 'GET') return sendText(res, 405, 'Method not allowed', { Allow: 'GET' });
    const entry = getCachedEntry(match[1]);
    if (!entry) throw ERRORS.expired();
    const item = entry.items[Number(match[2])];
    if (!item) throw ERRORS.expired();
    const url = new URL(req.url, 'http://localhost');
    const quality = url.searchParams.get('quality') === 'hd' ? 'hd' : 'fast';
    await downloadItem(req, res, entry, item, quality);
    return;
  }

  if ((match = pathname.match(/^\/api\/download-all\/([A-Za-z0-9_-]+)$/))) {
    if (req.method !== 'GET') return sendText(res, 405, 'Method not allowed', { Allow: 'GET' });
    const entry = getCachedEntry(match[1]);
    if (!entry) throw ERRORS.expired();
    await downloadAll(req, res, entry);
    return;
  }

  sendJson(res, 404, { error: { code: 'NOT_FOUND', message: 'Not found.' } });
}

async function handleRequest(req, res) {
  for (const [key, value] of Object.entries(SECURITY_HEADERS)) res.setHeader(key, value);

  let url;
  try {
    url = new URL(req.url, 'http://localhost');
  } catch {
    sendText(res, 400, 'Bad request');
    return;
  }
  const pathname = url.pathname;

  try {
    if (pathname === '/api/health') {
      sendJson(res, 200, {
        ok: true,
        name: 'ReelCrate',
        engine: ytDlpVersion(),
        ffmpeg: Boolean(findFfmpeg()),
        uptimeSec: Math.round(process.uptime()),
      });
      return;
    }

    if (pathname === '/api/resolve') {
      await handleResolve(req, res);
      return;
    }

    if (pathname.startsWith('/api/')) {
      await handleDelivery(req, res, pathname);
      return;
    }

    if (serveStatic(req, res, pathname)) return;
    sendText(res, 404, 'Page not found');
  } catch (err) {
    if (res.headersSent) {
      if (!res.destroyed) res.destroy();
      return;
    }
    if (err instanceof DownloaderError) {
      // Delivery endpoints are opened directly by the browser; plain text is friendlier than raw JSON there.
      if (pathname.startsWith('/api/') && pathname !== '/api/resolve') {
        sendText(res, err.status, err.message);
      } else {
        sendJson(res, err.status, { error: { code: err.code, message: err.message } });
      }
      return;
    }
    console.error('[server] Unhandled error:', err);
    if (pathname === '/api/resolve') {
      sendJson(res, 500, { error: { code: 'INTERNAL', message: 'Something went wrong on the server. Check the server window for details.' } });
    } else {
      sendText(res, 500, 'Something went wrong.');
    }
  }
}

/* --------------------------------- startup -------------------------------- */

export function createServer() {
  const server = http.createServer(handleRequest);
  server.keepAliveTimeout = 65_000;
  server.headersTimeout = 70_000;
  return server;
}

function lanAddresses() {
  const addresses = [];
  for (const interfaces of Object.values(os.networkInterfaces())) {
    for (const info of interfaces || []) {
      if (info.family === 'IPv4' && !info.internal) addresses.push(info.address);
    }
  }
  return addresses;
}

export function startServer({ port = PORT, host = HOST } = {}) {
  ensureTempDirs();
  cleanTempDir();
  const server = createServer();

  server.on('error', (err) => {
    if (err.code === 'EADDRINUSE') {
      console.error(`\nPort ${port} is already in use. Either ReelCrate is already running (open http://localhost:${port})`);
      console.error(`or another app is using it. Start on a different port with:  set PORT=3001 && npm start\n`);
    } else {
      console.error('Server error:', err.message);
    }
    process.exit(1);
  });

  server.listen(port, host, () => {
    const engine = ytDlpVersion();
    const ffmpeg = findFfmpeg();
    const lines = [];
    lines.push('');
    lines.push('  ┌─────────────────────────────────────────────────────────┐');
    lines.push('  │  ReelCrate · self-hosted Instagram downloader           │');
    lines.push('  └─────────────────────────────────────────────────────────┘');
    lines.push('');
    lines.push(`  On this PC     http://localhost:${port}`);
    for (const ip of lanAddresses()) {
      lines.push(`  On your Wi-Fi  http://${ip}:${port}`);
    }
    lines.push('');
    lines.push(`  Engine         yt-dlp ${engine || 'NOT INSTALLED — run "npm run setup"'}`);
    lines.push(`  HD muxing      ${ffmpeg ? `ffmpeg ready (${ffmpeg})` : 'ffmpeg not found — standard MP4 downloads still work'}`);
    lines.push('');
    lines.push('  Public link    Run "npm run share" (or double-click share.bat) in another window.');
    lines.push('  Stop server    Press Ctrl+C in this window.');
    lines.push('');
    console.log(lines.join('\n'));
  });

  const shutdown = () => {
    server.close(() => {
      cleanTempDir();
      process.exit(0);
    });
    setTimeout(() => {
      cleanTempDir();
      process.exit(0);
    }, 1500).unref();
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
  return server;
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  if (!hasYtDlp()) {
    console.error('\n[!] yt-dlp is missing. Run "npm run setup" (or start.bat) before starting the server.\n');
  }
  startServer();
}
