// Run: npm test  — starts the server on a temp DB and checks the money rules end to end.
const { test, before, after } = require('node:test');
const assert = require('node:assert');
const { spawn } = require('node:child_process');
const crypto = require('node:crypto');
const os = require('node:os');
const path = require('node:path');

const PORT = 3999, B = `http://localhost:${PORT}`, TOKEN = '123456:TEST_TOKEN';
const { freshDb } = require('./pgtest');
let srv, pg;

const H = (uid, extra = {}) => ({ 'x-dev-user': String(uid), 'content-type': 'application/json', ...extra });
const call = async (p, { uid = 1, method = 'GET', body, key } = {}) => {
  const r = await fetch(B + '/api' + p, { method, headers: H(uid, key ? { 'idempotency-key': key } : {}), body: body && JSON.stringify(body) });
  return { status: r.status, body: await r.json() };
};
const admin = async (text) => { const id = Number(text.split(' ')[1]); if (id) await call('/me', { uid: id }); return adminRaw(text); };
const adminRaw = (text) => fetch(B + '/tg/webhook/s3cret', { method: 'POST', headers: { 'content-type': 'application/json', 'x-telegram-bot-api-secret-token': 's3cret' },
  body: JSON.stringify({ message: { chat: { id: 1 }, from: { id: 1 }, text } }) });

function signInitData(user, token, authDate = Math.floor(Date.now() / 1000)) {
  const p = new URLSearchParams({ auth_date: String(authDate), query_id: 'q', user: JSON.stringify(user) });
  const dc = [...p.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([k, v]) => `${k}=${v}`).join('\n');
  const secret = crypto.createHmac('sha256', 'WebAppData').update(token).digest();
  p.set('hash', crypto.createHmac('sha256', secret).update(dc).digest('hex'));
  return p.toString();
}

before(async () => {
  pg = await freshDb('rentify_api');
  srv = spawn(process.execPath, ['--no-warnings', 'src/server.js'], {
    cwd: path.join(__dirname, '..'),
    env: { ...process.env, PORT: String(PORT), DATABASE_URL: pg.url, DEV_AUTH: '1', NODE_ENV: 'test', BOT_TOKEN: TOKEN, WEBHOOK_SECRET: 's3cret', ADMIN_IDS: '1', WEBAPP_URL: '' },
    stdio: 'ignore',
  });
  for (let i = 0; i < 100; i++) { try { await fetch(B + '/healthz'); return; } catch { await new Promise((r) => setTimeout(r, 100)); } }
  throw new Error('server did not start');
});
after(async () => { if (srv) { srv.kill(); await new Promise((r) => srv.once('exit', r)); } await pg.drop(); });

test('initData: valid signature accepted, forged rejected', async () => {
  const good = signInitData({ id: 777, first_name: 'Ali' }, TOKEN);
  let r = await fetch(B + '/api/me', { headers: { authorization: 'tma ' + good } });
  assert.equal(r.status, 200);
  assert.equal((await r.json()).user.id, 777);
  const forged = signInitData({ id: 778, first_name: 'X' }, 'wrong:token');
  r = await fetch(B + '/api/me', { headers: { authorization: 'tma ' + forged } });
  assert.equal(r.status, 401);
  const old = signInitData({ id: 779 }, TOKEN, Math.floor(Date.now() / 1000) - 3 * 86400);
  r = await fetch(B + '/api/me', { headers: { authorization: 'tma ' + old } });
  assert.equal(r.status, 401);
});

test('purchase: insufficient funds changes nothing', async () => {
  const r = await call('/purchase', { uid: 10, method: 'POST', body: { productId: 1 }, key: 'a1' });
  assert.equal(r.status, 402);
  const h = await call('/history?type=purchases', { uid: 10 });
  assert.equal(h.body.items.length, 0);
});

test('purchase: same idempotency key runs once, balance + stock updated', async () => {
  await admin('/add 11 200000 test');
  const stock0 = (await call('/products/1', { uid: 11 })).body.product.inStock;
  const [a, b] = await Promise.all([
    call('/purchase', { uid: 11, method: 'POST', body: { productId: 1 }, key: 'same' }),
    call('/purchase', { uid: 11, method: 'POST', body: { productId: 1 }, key: 'same' }),
  ]);
  const oks = [a, b].filter((x) => x.status === 200);
  assert.ok(oks.length >= 1);
  const again = await call('/purchase', { uid: 11, method: 'POST', body: { productId: 1 }, key: 'same' });
  assert.equal(again.body.orderId, oks[0].body.orderId);
  const me = (await call('/me', { uid: 11 })).body;
  assert.equal(me.user.balance, 200000 - 89000);
  assert.equal((await call('/products/1', { uid: 11 })).body.product.inStock, stock0 - 1);
  assert.equal((await call('/history?type=purchases', { uid: 11 })).body.items.length, 1);
  assert.equal(me.myGifts, 1);
});

test('rent: price computed on server, availability enforced', async () => {
  await admin('/add 12 1000000 test');
  const q = await call('/rent/quote?productId=5&days=7', { uid: 12 }); // Sapphire: 5900/day, 2 units
  assert.equal(q.body.quote.total, Math.round((5900 * 7 * 0.9) / 100) * 100);
  for (const k of ['r1', 'r2']) assert.equal((await call('/rent', { uid: 12, method: 'POST', body: { productId: 5, days: 7 }, key: k })).status, 200);
  const third = await call('/rent', { uid: 12, method: 'POST', body: { productId: 5, days: 7 }, key: 'r3' });
  assert.equal(third.status, 409);
  assert.equal(third.body.error.code, 'NOT_AVAILABLE');
  const bad = await call('/rent', { uid: 12, method: 'POST', body: { productId: 5, days: 2 }, key: 'r4' });
  assert.equal(bad.status, 400);
});

test('spin: server decides, daily limit holds across new keys', async () => {
  const s1 = await call('/spin', { uid: 13, method: 'POST', key: 's1' });
  assert.equal(s1.status, 200);
  assert.ok(Number.isInteger(s1.body.segment));
  const s2 = await call('/spin', { uid: 13, method: 'POST', key: 's2' });
  assert.equal(s2.status, 429);
  assert.equal((await call('/spin', { uid: 13 })).body.left, 0);
});

test('tasks: reward only once', async () => {
  await admin('/add 14 100000 test');
  await call('/purchase', { uid: 14, method: 'POST', body: { productId: 6 }, key: 'p' }); // first purchase task
  const t = (await call('/tasks', { uid: 14 })).body.tasks.find((x) => x.kind === 'first_purchase');
  assert.equal(t.ready, true);
  assert.equal((await call(`/tasks/${t.id}/claim`, { uid: 14, method: 'POST', key: 'c1' })).status, 200);
  const again = await call(`/tasks/${t.id}/claim`, { uid: 14, method: 'POST', key: 'c2' });
  assert.equal(again.status, 409);
});

test('vip: plan bought, vip flag on, spin limit raised', async () => {
  await admin('/add 15 200000 test');
  const plans = (await call('/vip/plans', { uid: 15 })).body.plans;
  const r = await call('/vip', { uid: 15, method: 'POST', body: { planId: plans[0].id }, key: 'v' });
  assert.equal(r.status, 200);
  const me = (await call('/me', { uid: 15 })).body;
  assert.equal(me.user.vip, true);
  assert.equal(me.spin.limit, 2);
});

test('referral: start param links new user to referrer', async () => {
  await call('/me', { uid: 20 });
  await fetch(B + '/api/me', { headers: { 'x-dev-user': '21', 'x-dev-start': 'ref_20' } });
  const r = (await call('/referrals', { uid: 20 })).body;
  assert.equal(r.invited, 1);
});

test('webhook: wrong secret rejected, non-admin commands ignored', async () => {
  const bad = await fetch(B + '/tg/webhook/nope', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' });
  assert.equal(bad.status, 403);
  await fetch(B + '/tg/webhook/s3cret', { method: 'POST', headers: { 'content-type': 'application/json', 'x-telegram-bot-api-secret-token': 's3cret' },
    body: JSON.stringify({ message: { chat: { id: 99 }, from: { id: 99 }, text: '/add 99 100000' } }) });
  assert.equal((await call('/me', { uid: 99 })).body.user.balance, 0);
});
