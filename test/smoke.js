'use strict';
// 서버를 띄워 SSE 수신 + 전송 + 채널 고정 + 접속 현황을 확인하는 스모크 테스트
const { spawn } = require('child_process');
const path = require('path');
const assert = require('assert');

const PORT = 3999;
const B = `http://127.0.0.1:${PORT}`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function subscribe(channel, sink) {
  const res = await fetch(`${B}/events?channel=${encodeURIComponent(channel)}`);
  if (!res.ok) return res.status;
  (async () => {
    const dec = new TextDecoder();
    for await (const chunk of res.body) sink.text += dec.decode(chunk);
  })().catch(() => {});
  return res.status;
}
const post = (url, body) =>
  fetch(`${B}${url}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
const send = (body) => post('/api/send', body);

(async () => {
  const srv = spawn('node', [path.join(__dirname, '..', 'server.js')], {
    env: { ...process.env, PORT },
    stdio: 'ignore',
  });
  try {
    await sleep(800);
    assert.strictEqual((await fetch(`${B}/healthz`)).status, 200);

    // 허용되지 않은 채널은 거부 (1ch~5ch만 가능)
    assert.strictEqual(await subscribe('../x', { text: '' }), 400);
    assert.strictEqual(await subscribe('6ch', { text: '' }), 400);
    assert.strictEqual(await subscribe('room1', { text: '' }), 400);
    assert.strictEqual((await send({ channel: '6ch', text: 'x' })).status, 400);

    const a = { text: '' }, b = { text: '' }, ab = { text: '' };
    assert.strictEqual(await subscribe('1ch', a), 200);
    assert.strictEqual(await subscribe('2ch', b), 200);
    assert.strictEqual(await subscribe('1ch, 2ch', ab), 200); // 다중 채널 구독
    await sleep(200);

    // 현황: 항상 1ch~5ch 전체를 반환
    const st = await (await fetch(`${B}/api/status`)).json();
    assert.deepStrictEqual(st.channels, ['1ch', '2ch', '3ch', '4ch', '5ch']);
    assert.strictEqual(st.receivers.total, 3);
    assert.strictEqual(st.receivers.by['1ch'], 2);
    assert.strictEqual(st.receivers.by['5ch'], 0);

    // 송신자 접속 현황 (presence)
    assert.strictEqual((await post('/api/presence', { channels: '1ch', id: 'x' })).status, 400); // id 형식 오류
    await post('/api/presence', { channels: '1ch, 2ch', id: 'sender-0001', name: '홍길동' });
    const p = await (await post('/api/presence', { channels: '1ch', id: 'sender-0002' })).json();
    assert.strictEqual(p.senders.total, 2);
    assert.deepStrictEqual(p.senders.by['1ch'], { count: 2, names: ['홍길동'], anonymous: 1 });
    assert.strictEqual(p.senders.by['2ch'].count, 1);
    assert.strictEqual(p.receivers.by['1ch'], 2);
    await post('/api/presence', { id: 'sender-0001', leave: true });
    const p2 = await (await fetch(`${B}/api/status`)).json();
    assert.strictEqual(p2.senders.total, 1);
    assert.strictEqual(p2.senders.by['2ch'].count, 0);

    // 단일 채널 전송: 1ch 구독자(a, ab)만 수신
    let r = await (await send({ channel: '1ch', text: '안녕' })).json();
    assert.strictEqual(r.delivered, 2);
    assert.strictEqual((await send({ channel: '1ch', text: '' })).status, 400);
    await sleep(200);
    assert.ok(a.text.includes('안녕'), '1ch 수신');
    assert.ok(!b.text.includes('event: speak'), '2ch는 수신하면 안 됨');
    assert.strictEqual((ab.text.match(/event: speak/g) || []).length, 1);

    // 다중 채널 전송: 두 채널을 모두 구독한 ab는 한 번만 수신
    r = await (await send({ channel: '1ch, 2ch', text: '동시' })).json();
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
