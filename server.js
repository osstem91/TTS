'use strict';
/**
 * TTS 중계 서버 (의존성 없음, Node 18+)
 *  - GET  /events?channel=NAME             수신자가 SSE로 구독
 *  - POST /api/send  {channel,text,interrupt?,action?}  송신
 *  - GET  /api/status?channel=NAME         현재 수신자 수
 *  - /  /send  /receive                    정적 페이지
 *
 * 환경변수: PORT(기본 3000), MAX_LEN(기본 500), RATE_PER_MIN(기본 60), TRUST_PROXY(1이면 X-Forwarded-For 사용)
 */
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const PORT = Number(process.env.PORT) || 3000;
const MAX_LEN = Number(process.env.MAX_LEN) || 500;
const RATE_PER_MIN = Number(process.env.RATE_PER_MIN) || 60;
const TRUST_PROXY = process.env.TRUST_PROXY === '1';
const PUBLIC_DIR = path.join(__dirname, 'public');

const PAGES = { '/': 'index.html', '/send': 'send.html', '/receive': 'receive.html' };

/** channel name -> Set<ServerResponse> */
const channels = new Map();
/** ip -> {count, reset} */
const rates = new Map();

const validChannel = (c) => typeof c === 'string' && /^[A-Za-z0-9_-]{1,32}$/.test(c);

function clientIp(req) {
  if (TRUST_PROXY) {
    const xff = req.headers['x-forwarded-for'];
    if (xff) return String(xff).split(',')[0].trim();
  }
  return req.socket.remoteAddress || 'unknown';
}

function rateLimited(ip) {
  const now = Date.now();
  let r = rates.get(ip);
  if (!r || now > r.reset) {
    r = { count: 0, reset: now + 60_000 };
    rates.set(ip, r);
  }
  r.count += 1;
  return r.count > RATE_PER_MIN;
}
setInterval(() => {
  const now = Date.now();
  for (const [ip, r] of rates) if (now > r.reset) rates.delete(ip);
}, 60_000).unref();

function json(res, status, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'Content-Length': Buffer.byteLength(body),
  });
  res.end(body);
}

function readBody(req, limit = 8 * 1024) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (c) => {
      size += c.length;
      if (size > limit) {
        reject(Object.assign(new Error('too large'), { status: 413 }));
        req.destroy();
        return;
      }
      chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

function broadcast(channel, event, data) {
  const set = channels.get(channel);
  if (!set) return 0;
  const payload = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
  let n = 0;
  for (const res of set) {
    try {
      res.write(payload);
      n += 1;
    } catch (_) {
      /* 끊어진 연결은 close 이벤트에서 정리 */
    }
  }
  return n;
}

function handleEvents(req, res, url) {
  const channel = url.searchParams.get('channel');
  if (!validChannel(channel)) return json(res, 400, { error: 'invalid channel' });

  res.writeHead(200, {
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-cache, no-transform',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no',
  });
  res.write('retry: 2000\n\n');

  let set = channels.get(channel);
  if (!set) channels.set(channel, (set = new Set()));
  set.add(res);
  res.write(`event: hello\ndata: ${JSON.stringify({ channel, listeners: set.size })}\n\n`);

  req.on('close', () => {
    set.delete(res);
    if (set.size === 0) channels.delete(channel);
  });
}

async function handleSend(req, res) {
  if (rateLimited(clientIp(req))) return json(res, 429, { error: 'too many requests' });

  let body;
  try {
    body = JSON.parse((await readBody(req)) || '{}');
  } catch (e) {
    return json(res, e.status || 400, { error: e.status === 413 ? 'payload too large' : 'invalid json' });
  }
  if (!validChannel(body.channel)) return json(res, 400, { error: 'invalid channel' });

  if (body.action === 'stop') {
    const delivered = broadcast(body.channel, 'stop', { at: Date.now() });
    return json(res, 200, { ok: true, delivered });
  }

  const text = typeof body.text === 'string' ? body.text.trim() : '';
  if (!text) return json(res, 400, { error: 'empty text' });
  if (text.length > MAX_LEN) return json(res, 400, { error: `text too long (max ${MAX_LEN})` });

  const delivered = broadcast(body.channel, 'speak', {
    id: crypto.randomUUID(),
    text,
    interrupt: body.interrupt === true,
    at: Date.now(),
  });
  json(res, 200, { ok: true, delivered });
}

function serveStatic(res, file) {
  fs.readFile(path.join(PUBLIC_DIR, file), (err, data) => {
    if (err) return json(res, 404, { error: 'not found' });
    res.writeHead(200, {
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': 'no-cache',
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'no-referrer',
    });
    res.end(data);
  });
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost');
  try {
    if (req.method === 'GET' && url.pathname === '/events') return handleEvents(req, res, url);
    if (req.method === 'POST' && url.pathname === '/api/send') return await handleSend(req, res);
    if (req.method === 'GET' && url.pathname === '/api/status') {
      const channel = url.searchParams.get('channel');
      if (!validChannel(channel)) return json(res, 400, { error: 'invalid channel' });
      return json(res, 200, { channel, listeners: channels.get(channel)?.size || 0 });
    }
    if (req.method === 'GET' && url.pathname === '/healthz') return json(res, 200, { ok: true });
    if (req.method === 'GET' && PAGES[url.pathname]) return serveStatic(res, PAGES[url.pathname]);
    json(res, 404, { error: 'not found' });
  } catch (e) {
    console.error(e);
    if (!res.headersSent) json(res, 500, { error: 'server error' });
  }
});

// SSE 연결 유지를 위한 주기적 ping (프록시 idle timeout 방지)
setInterval(() => {
  for (const set of channels.values()) for (const res of set) {
    try { res.write(': ping\n\n'); } catch (_) { /* ignore */ }
  }
}, 20_000).unref();

server.listen(PORT, () => {
  console.log(`TTS relay listening on http://0.0.0.0:${PORT}`);
  console.log('  송신: /send   수신: /receive');
});
