// Services: Stars/Premium (Marketapp, manual TON mode), SMM panel (Nakrutka/TG Pro), virtual numbers, card payment.
// One mock HTTP server plays Telegram, Marketapp, the SMM panel and the SMS provider.
const { test, before, after } = require('node:test');
const assert = require('node:assert');
const http = require('node:http');
const { spawn } = require('node:child_process');
const path = require('node:path');
const { freshDb } = require('./pgtest');

const PORT = 3995, MOCK = 3994, B = `http://localhost:${PORT}`;
let srv, mock, pg, msgId = 1;
const sent = [];
const smmState = { status: 'In progress', remains: 0, added: [] };
const smsState = { status: 'STATUS_WAIT_CODE', set: [] };

const H = (uid, extra = {}) => ({ 'x-dev-user': String(uid), 'content-type': 'application/json', ...extra });
const call = async (p, { uid = 1, method = 'GET', body, key } = {}) => {
  const r = await fetch(B + '/api' + p, { method, headers: H(uid, method === 'POST' ? { 'idempotency-key': key || 'k' + Math.random() } : {}), body: body && JSON.stringify(body) });
  return { status: r.status, body: await r.json() };
};
const hook = (update) => fetch(B + '/tg/webhook/s3cret', { method: 'POST',
  headers: { 'content-type': 'application/json', 'x-telegram-bot-api-secret-token': 's3cret' }, body: JSON.stringify(update) });
const adminSay = (text) => hook({ message: { message_id: ++msgId, chat: { id: 1 }, from: { id: 1 }, date: Math.floor(Date.now() / 1000), text } });
const balance = async (uid) => (await call('/me', { uid })).body.user.balance;
const topup = async (uid, amt) => { await call('/me', { uid }); await adminSay(`/add ${uid} ${amt}`); };
const order = (uid, body) => call('/services/orders', { uid, method: 'POST', body });
const getOrder = async (uid, id) => (await call('/services/orders/' + id, { uid })).body.order;
const waitFor = async (fn, ms = 5000) => { const end = Date.now() + ms; for (;;) { const v = await fn(); if (v || Date.now() > end) return v; await new Promise((r) => setTimeout(r, 100)); } };
const lastText = (chat) => [...sent].reverse().find((s) => String(s.body.chat_id) === String(chat))?.body.text || '';

before(async () => {
  pg = await freshDb('rentify_svc');
  mock = http.createServer((req, res) => {
    let raw = '';
    req.on('data', (c) => { raw += c; });
    req.on('end', () => {
      const u = new URL(req.url, 'http://x');
      const json = (code, o) => { res.statusCode = code; res.setHeader('content-type', 'application/json'); res.end(JSON.stringify(o)); };
      if (u.pathname.startsWith('/tg/')) { const body = JSON.parse(raw || '{}'); sent.push({ method: u.pathname.split('/').pop(), body }); return json(200, { ok: true, result: { message_id: ++msgId } }); }
      if (u.pathname.startsWith('/ma/')) {
        if (req.headers.authorization !== 'MA_TOKEN') return json(401, { detail: 'bad token' });
        const body = JSON.parse(raw || '{}');
        if (/recipient/.test(u.pathname)) return body.username === 'nobody_here' ? json(404, { detail: 'not found' }) : json(200, { name: 'Ali Valiyev', photo: null });
        if (/stars\/price/.test(u.pathname)) return json(200, { ton: 3.1, gram: 3.1, usd: 15 });
        return json(400, { detail: 'unexpected' });
      }
      if (u.pathname === '/smm') {
        const f = Object.fromEntries(new URLSearchParams(raw));
        if (f.key !== 'SMM_KEY') return json(200, { error: 'Invalid API key' });
        if (f.action === 'services') return json(200, [
          { service: 1, name: 'Telegram Members [Real]', type: 'Default', category: 'Telegram', rate: '1.50', min: '100', max: '50000' },
          { service: 2, name: 'Telegram Post Views', type: 'Default', category: 'Telegram', rate: '0.05', min: '100', max: '1000000' },
        ]);
        if (f.action === 'add') { smmState.added.push(f); return json(200, { order: 9001 }); }
        if (f.action === 'status') return json(200, { status: smmState.status, remains: String(smmState.remains), charge: '1', currency: 'USD' });
        if (f.action === 'balance') return json(200, { balance: '10.00', currency: 'USD' });
      }
      if (u.pathname === '/sms') {
        const a = u.searchParams.get('action');
        const text = (t) => { res.end(t); };
        if (u.searchParams.get('api_key') !== 'SMS_KEY') return text('BAD_KEY');
        if (a === 'getCountries') return json(200, { 0: { id: 0, eng: 'Russia' }, 6: { id: 6, eng: 'Indonesia' } });
        if (a === 'getPrices') return json(200, { 0: { tg: { cost: 40, count: 10 } }, 6: { tg: { cost: 20, count: 3 } }, 7: { tg: { cost: 5, count: 0 } } });
        if (a === 'getNumber') return text('ACCESS_NUMBER:555:6281234567');
        if (a === 'getStatus') return text(smsState.status);
        if (a === 'setStatus') { smsState.set.push(u.searchParams.get('status')); return text(u.searchParams.get('status') === '8' ? 'ACCESS_CANCEL' : 'ACCESS_READY'); }
      }
      json(404, {});
    });
  }).listen(MOCK);
  srv = spawn(process.execPath, ['--no-warnings', 'src/server.js'], {
    cwd: path.join(__dirname, '..'),
    env: { ...process.env, PORT: String(PORT), DATABASE_URL: pg.url, DEV_AUTH: '1', NODE_ENV: 'test', BOT_TOKEN: '1:T', WEBHOOK_SECRET: 's3cret',
      ADMIN_IDS: '1', WEBAPP_URL: '', TG_API_BASE: `http://localhost:${MOCK}/tg`, TG_API_ID: '', TG_API_HASH: '', CARD_NUMBER: '',
      MARKETAPP_TOKEN: 'MA_TOKEN', MARKETAPP_API: `http://localhost:${MOCK}/ma`, TON_MNEMONIC: '',
      SMM_API_URL: `http://localhost:${MOCK}/smm`, SMM_API_KEY: 'SMM_KEY', SMS_API_URL: `http://localhost:${MOCK}/sms`, SMS_API_KEY: 'SMS_KEY',
      SERVICE_POLL_MS: '300' },
    stdio: 'ignore',
  });
  for (let i = 0; i < 100; i++) { try { await fetch(B + '/healthz'); break; } catch { await new Promise((r) => setTimeout(r, 100)); } }
  await call('/me', { uid: 1 });
});
after(async () => { mock && mock.close(); if (srv) { srv.kill(); await new Promise((r) => srv.once('exit', r)); } await pg.drop(); });

test('availability and prices', async () => {
  const s = (await call('/services')).body;
  assert.equal(s.stars, true);
  assert.equal(s.auto, false);          // no TON wallet -> manual delivery
  assert.equal(s.numbers, true);
  assert.equal(s.nakrutka, false);      // nothing enabled yet
  assert.equal(s.starsPrice, 230);
  assert.deepEqual(s.premium.map((p) => p.months), [3, 6, 12]);
});

test('stars: recipient check, bad input, balance charged, manual refund', async () => {
  let r = await call('/services/recipient', { method: 'POST', body: { service: 'stars', username: '@ali_v' } });
  assert.equal(r.body.name, 'Ali Valiyev');
  r = await call('/services/recipient', { method: 'POST', body: { service: 'stars', username: 'nobody_here' } });
  assert.equal(r.status, 404);
  assert.equal((await order(50, { service: 'stars', username: 'a b', quantity: 100 })).status, 400);
  assert.equal((await order(50, { service: 'stars', username: 'ali_v', quantity: 10 })).status, 400);
  assert.equal((await order(50, { service: 'stars', username: 'ali_v', quantity: 100 })).status, 402);
  await topup(50, 50000);
  r = await order(50, { service: 'stars', username: '@ali_v', quantity: 100 });
  assert.equal(r.status, 200);
  assert.equal(r.body.order.amount, 23000);
  assert.equal(r.body.order.status, 'pending');
  assert.equal(r.body.balance, 27000);
  assert.ok(await waitFor(() => sent.some((s) => s.body.chat_id === 1 && /qo'lda bajariladi/.test(s.body.text || ''))));
  await adminSay(`/xrefund ${r.body.order.id} test`);
  assert.equal(await balance(50), 50000);
  assert.equal((await getOrder(50, r.body.order.id)).status, 'refunded');
  await adminSay(`/xrefund ${r.body.order.id}`);   // twice -> nothing more
  assert.equal(await balance(50), 50000);
});

test('smm: admin syncs and enables, client orders, partial refund', async () => {
  await adminSay('/smm sync');
  await adminSay('/smm on 1 nakrutka Telegram obunachi');
  const list = (await call('/services/smm?section=nakrutka')).body.items;
  assert.equal(list.length, 1);
  assert.equal(list[0].title, 'Telegram obunachi');
  assert.equal(list[0].per1000, 28800);   // 1.50 $ * 12 800 * 1.5
  assert.equal((await call('/services')).body.nakrutka, true);
  await topup(51, 100000);
  assert.equal((await order(51, { service: 'smm', serviceId: 2, link: 'https://t.me/x', quantity: 1000 })).status, 404); // not enabled
  assert.equal((await order(51, { service: 'smm', serviceId: 1, link: 'https://t.me/x', quantity: 50 })).status, 400);  // below min
  const r = await order(51, { service: 'smm', serviceId: 1, link: 'https://t.me/mychannel', quantity: 1000 });
  assert.equal(r.body.order.amount, 28800);
  assert.equal(r.body.order.status, 'processing');
  assert.equal(smmState.added[0].link, 'https://t.me/mychannel');
  smmState.status = 'Partial'; smmState.remains = 250;
  const done = await waitFor(async () => (await getOrder(51, r.body.order.id)).status === 'partial');
  assert.ok(done);
  assert.equal(await balance(51), 100000 - 28800 + 7200);
});

test('numbers: list, buy, code arrives; cancel refunds', async () => {
  const items = (await call('/services/numbers')).body.items;
  assert.deepEqual(items.map((c) => c.id), ['6', '0']);     // sorted by price, empty countries hidden
  assert.equal(items[0].price, 4200);                        // 20 * 140 * 1.5
  await topup(52, 20000);
  const r = await order(52, { service: 'number', country: '6' });
  assert.equal(r.body.order.phone, '6281234567');
  assert.equal(r.body.balance, 15800);
  smsState.status = 'STATUS_OK:54321';
  const o = await waitFor(async () => { const x = await getOrder(52, r.body.order.id); return x.status === 'completed' && x; });
  assert.equal(o.code, '54321');
  assert.ok(sent.some((s) => s.body.chat_id === 52 && /54321/.test(s.body.text || '')));
  smsState.status = 'STATUS_WAIT_CODE';
  const r2 = await order(52, { service: 'number', country: '6' });
  const c = await call(`/services/orders/${r2.body.order.id}/cancel`, { uid: 52, method: 'POST' });
  assert.equal(c.body.order.status, 'refunded');
  assert.equal(await balance(52), 15800);
});

test('premium paid by card creates the service order', async () => {
  await adminSay('/karta 8600 1234 5678 4625 Ali Valiyev');
  const p = (await call('/card/payments', { uid: 53, method: 'POST', body: { kind: 'service', service: { service: 'premium', username: 'ali_v', months: 3 } } })).body.payment;
  assert.equal(p.baseAmount, 180000);
  assert.match(p.service.title, /Premium · 3 oy/);
  const text = `🟢 Popolnenie\n➕ ${p.amount.toLocaleString('ru-RU').replace(/\s|,/g, ' ')}.00 UZS\n💳 ***4625\n💵 1 000.00 UZS`;
  await hook({ message: { message_id: ++msgId, chat: { id: 1 }, from: { id: 1 }, date: Math.floor(Date.now() / 1000), text,
    forward_origin: { type: 'user', date: Math.floor(Date.now() / 1000), sender_user: { id: 9, is_bot: true, username: 'CardXabarBot' } } } });
  const hist = (await call('/history?type=services', { uid: 53 })).body.items;
  assert.equal(hist.length, 1);
  assert.equal(hist[0].service, 'premium');
  assert.equal(await balance(53), p.amount - 180000);
});
