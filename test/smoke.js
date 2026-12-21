'use strict';
// 서버를 띄워 SSE 수신 + 전송 + 인증 + 채널 분리를 확인하는 스모크 테스트
const { spawn } = require('child_process');
const path = require('path');
const assert = require('assert');

const PORT = 3999;
const B = `http://127.0.0.1:${PORT}`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function subscribe(channel, sink, name = '') {
  const res = await fetch(`${B}/events?channel=${encodeURIComponent(channel)}` + (name ? `&name=${encodeURIComponent(name)}` : ''));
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

    const a = { text: '' }, b = { text: '' }, ab = { text: '' };
    assert.strictEqual(await subscribe('a', a), 200);
    assert.strictEqual(await subscribe('b', b), 200);
    assert.strictEqual(await subscribe('a, b', ab, '홍길동'), 200); // 다중 채널 구독
    await sleep(200);

    const st = await (await fetch(`${B}/api/status?channel=a,b`)).json();
    assert.strictEqual(st.listeners, 3);
    assert.strictEqual(st.by.a, 2);
    assert.deepStrictEqual(st.names, ['홍길동']);
    assert.strictEqual(st.unnamed, 2);

    // 단일 채널 전송: a, ab만 수신
    let r = await (await send({ channel: 'a', text: '안녕' })).json();
    assert.strictEqual(r.delivered, 2);
    assert.strictEqual((await send({ channel: 'a', text: '' })).status, 400);
    assert.strictEqual((await send({ channel: 'a,../x', text: 'x' })).status, 400);
    await sleep(200);
    assert.ok(a.text.includes('안녕'), 'a 수신');
    assert.ok(!b.text.includes('event: speak'), 'b는 수신하면 안 됨');
    assert.strictEqual((ab.text.match(/event: speak/g) || []).length, 1);

    // 다중 채널 전송: a,b 동시 -> 두 채널을 모두 구독한 ab는 한 번만 수신
    r = await (await send({ channel: 'a, b', text: '동시' })).json();
    assert.strictEqual(r.delivered, 3);
    await sleep(200);
    assert.strictEqual((ab.text.match(/동시/g) || []).length, 1, '중복 수신 없어야 함');
    assert.ok(b.text.includes('동시'));
    console.log('smoke test OK');
  } catch (e) {
    console.error('smoke test FAILED:', e.message);
    process.exitCode = 1;
  } finally {
    srv.kill();
  }
})();
