'use strict';
// 서버를 띄워 SSE 수신 + 전송 + 인증 + 채널 분리를 확인하는 스모크 테스트
const { spawn } = require('child_process');
const path = require('path');
const assert = require('assert');

const PORT = 3999;
const B = `http://127.0.0.1:${PORT}`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function subscribe(channel, sink) {
  const res = await fetch(`${B}/events?channel=${channel}`);
  if (!res.ok) return res.status;
  (async () => {
    const dec = new TextDecoder();
    for await (const chunk of res.body) sink.text += dec.decode(chunk);
  })().catch(() => {});
  return res.status;
}
const send = (body) =>
  fetch(`${B}/api/send`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });

(async () => {
  const srv = spawn('node', [path.join(__dirname, '..', 'server.js')], {
    env: { ...process.env, PORT },
    stdio: 'ignore',
  });
  try {
    await sleep(800);
    assert.strictEqual((await fetch(`${B}/healthz`)).status, 200);
    assert.strictEqual(await subscribe('../x', { text: '' }), 400);

    const a = { text: '' }, b = { text: '' };
    assert.strictEqual(await subscribe('a', a), 200);
    assert.strictEqual(await subscribe('b', b), 200);
    await sleep(200);

    const r = await (await send({ channel: 'a', text: '안녕' })).json();
    assert.strictEqual(r.delivered, 1);
    assert.strictEqual((await send({ channel: 'a', text: '' })).status, 400);
    await sleep(200);

    assert.ok(a.text.includes('event: speak') && a.text.includes('안녕'), 'a가 수신해야 함');
    assert.ok(!b.text.includes('event: speak'), 'b는 수신하면 안 됨');
    console.log('smoke test OK');
  } catch (e) {
    console.error('smoke test FAILED:', e.message);
    process.exitCode = 1;
  } finally {
    srv.kill();
  }
})();
