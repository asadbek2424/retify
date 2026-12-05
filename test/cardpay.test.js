// Card auto-payment: unique amounts, bank message matching, duplicates, receipts, expiry.
// A mock Telegram Bot API (TG_API_BASE) records what the bot sends.
const { test, before, after } = require('node:test');
const assert = require('node:assert');
const http = require('node:http');
const { spawn } = require('node:child_process');
const os = require('node:os');
const path = require('node:path');

const PORT = 3997, TG_PORT = 3996, B = `http://localhost:${PORT}`;
const dbFile = path.join(os.tmpdir(), `rentify-card-${Date.now()}.db`);
process.env.DB_PATH = path.join(os.tmpdir(), `rentify-card-unit-${Date.now()}.db`); // for the parser require below
const { parseBankMessage } = require('../src/cardpay');

let srv, tgSrv, msgId = 100;
const sent = []; // { method, body }

const H = (uid, extra = {}) => ({ 'x-dev-user': String(uid), 'content-type': 'application/json', ...extra });
const call = async (p, { uid = 1, method = 'GET', body, key } = {}) => {
  const r = await fetch(B + '/api' + p, { method, headers: H(uid, key ? { 'idempotency-key': key } : {}), body: body && JSON.stringify(body) });
  return { status: r.status, body: await r.json() };
};
const hook = (update) => fetch(B + '/tg/webhook/s3cret', { method: 'POST',
  headers: { 'content-type': 'application/json', 'x-telegram-bot-api-secret-token': 's3cret' }, body: JSON.stringify(update) });
const adminSay = (text) => hook({ message: { message_id: ++msgId, chat: { id: 1 }, from: { id: 1 }, date: Math.floor(Date.now() / 1000), text } });
const bankText = (amount, { card = '4625', bal = '381 810.84', time = Date.now() } = {}) =>
  `🟢 Popolnenie scheta\n➕ ${amount.toLocaleString('ru-RU').replace(/ |,/g, ' ')}.00 UZS\n💳 ***${card}\n🕓 ${new Date(time).toISOString()}\n💵 ${bal} UZS`;
const forward = (text, { date = Date.now(), from = 'CardXabarBot' } = {}) => hook({ message: {
  message_id: ++msgId, chat: { id: 1 }, from: { id: 1 }, date: Math.floor(Date.now() / 1000), text,
  forward_origin: { type: 'user', date: Math.floor(date / 1000), sender_user: { id: 555, is_bot: true, username: from } } } });
const me = async (uid) => (await call('/me', { uid })).body.user;
const pay = async (uid, body, key) => call('/card/payments', { uid, method: 'POST', body, key: key || 'k' + Math.random() });
const sentTo = (chat, re) => sent.filter((s) => String(s.body.chat_id) === String(chat) && re.test(s.body.text || s.body.caption || ''));

before(async () => {
  tgSrv = http.createServer((req, res) => {
    let raw = '';
    req.on('data', (c) => { raw += c; });
    req.on('end', () => {
      const method = req.url.split('/').pop();
      let body = {};
      if (/json/.test(req.headers['content-type'] || '')) body = JSON.parse(raw || '{}');
      else { // multipart: pull the simple text fields
        for (const m of raw.matchAll(/name="(\w+)"\r\n\r\n([\s\S]*?)\r\n--/g)) if (m[1] !== 'photo') body[m[1]] = m[2];
      }
      sent.push({ method, body });
      const n = ++msgId;
      res.setHeader('content-type', 'application/json');
      res.end(JSON.stringify({ ok: true, result: method === 'sendPhoto' ? { message_id: n, photo: [{ file_id: 'small' }, { file_id: 'PHOTO' + n }] } : { message_id: n } }));
    });
  }).listen(TG_PORT);
  srv = spawn(process.execPath, ['--no-warnings', 'src/server.js'], {
    cwd: path.join(__dirname, '..'),
    env: { ...process.env, PORT: String(PORT), DB_PATH: dbFile, DEV_AUTH: '1', NODE_ENV: 'test', BOT_TOKEN: '1:T', WEBHOOK_SECRET: 's3cret',
      ADMIN_IDS: '1', WEBAPP_URL: '', TG_API_BASE: `http://localhost:${TG_PORT}`, CARD_NUMBER: '', SALES_CHANNEL: '@savdo', TG_API_ID: '', TG_API_HASH: '' },
    stdio: 'ignore',
  });
  for (let i = 0; i < 50; i++) { try { await fetch(B + '/healthz'); break; } catch { await new Promise((r) => setTimeout(r, 100)); } }
  await call('/me', { uid: 1 });
  await adminSay('/karta 8600 1234 5678 4625 Ali Valiyev');
});
after(() => { srv && srv.kill(); tgSrv && tgSrv.close(); });

test('parser: takes the ➕ amount, never the balance line', () => {
  assert.deepEqual(parseBankMessage('🟢 Popolnenie scheta\n➕ 50 037.00 UZS\n💳 ***4625\n🕓 05.12.26 14:34\n💵 381 810.84 UZS'), { incoming: true, amount: 50037, card4: '4625' });
  assert.equal(parseBankMessage('➕ 1 250 000,00 UZS').amount, 1250000);
  assert.equal(parseBankMessage('➕️ 2 500.50 UZS').amount, 2500.5);
  assert.equal(parseBankMessage('🔴 Spisanie\n➖ 10 000.00 UZS\n💵 5 000.00 UZS').incoming, false);
});

test('card is required, then amounts are unique among open payments', async () => {
  const cfg = await (await fetch(B + '/api/config')).json();
  assert.equal(cfg.payments.card, true);
  const a = (await pay(30, { kind: 'topup', amount: 50000 })).body.payment;
  const b = (await pay(31, { kind: 'topup', amount: 50000 })).body.payment;
  assert.ok(a.amount > 50000 && a.amount <= 50099);
  assert.notEqual(a.amount, b.amount);
  assert.equal(a.card.number, '8600 1234 5678 4625');
  assert.equal(a.card.holder, 'Ali Valiyev');
  await call(`/card/payments/${a.id}/cancel`, { uid: 30, method: 'POST' });
  await call(`/card/payments/${b.id}/cancel`, { uid: 31, method: 'POST' });
});

test('bank message credits the exact payment once; a repeat changes nothing', async () => {
  const p = (await pay(32, { kind: 'topup', amount: 100000 })).body.payment;
  const text = bankText(p.amount);
  await forward(text);
  assert.equal((await me(32)).balance, p.amount);
  const st = (await call(`/card/payments/${p.id}`, { uid: 32 })).body.payment;
  assert.equal(st.status, 'paid');
  assert.equal(st.card, null);
  await forward(text);
  assert.equal((await me(32)).balance, p.amount);
  assert.ok(sentTo(32, /to'lov qabul qilindi/i).length === 1);
});

test('order paid by card runs the purchase; extra so\'m stays on balance; sales channel gets a post', async () => {
  const p = (await pay(33, { kind: 'purchase', productId: 4 }, 'o1')).body.payment; // Star Sign 79 000
  assert.equal(p.baseAmount, 79000);
  await forward(bankText(p.amount));
  const hist = (await call('/history?type=purchases', { uid: 33 })).body.items;
  assert.equal(hist.length, 1);
  assert.equal((await me(33)).balance, p.amount - 79000);
  assert.ok(sentTo('@savdo', /Star Sign/).length >= 1);
  const rentP = (await pay(33, { kind: 'rent', productId: 6, days: 3 }, 'o2')).body.payment;
  await forward(bankText(rentP.amount, { bal: '1' }));
  assert.equal((await call('/history?type=rentals', { uid: 33 })).body.items.length, 1);
});

test('unknown amount, other card, wrong sender and old messages are not credited', async () => {
  const p = (await pay(34, { kind: 'topup', amount: 20000 })).body.payment;
  const before = sent.length;
  await forward(bankText(777777));
  assert.ok(sent.slice(before).some((s) => /avtomatik tasdiqlanmadi/.test(s.body.text || '')));
  await forward(bankText(p.amount, { card: '9999' }));
  await forward(bankText(p.amount, { bal: '2' }), { from: 'SomeoneElse' });
  await forward(bankText(p.amount, { bal: '3' }), { date: Date.now() - 3600e3 }); // sent before the payment existed
  assert.equal((await me(34)).balance, 0);
  await forward(bankText(p.amount, { bal: '4' }));
  assert.equal((await me(34)).balance, p.amount);
});

test('non-admin forwards are ignored', async () => {
  const p = (await pay(35, { kind: 'topup', amount: 30000 })).body.payment;
  await hook({ message: { message_id: ++msgId, chat: { id: 35 }, from: { id: 35 }, date: Math.floor(Date.now() / 1000), text: bankText(p.amount),
    forward_origin: { type: 'user', date: Math.floor(Date.now() / 1000), sender_user: { id: 555, is_bot: true, username: 'CardXabarBot' } } } });
  assert.equal((await me(35)).balance, 0);
});

test('receipt -> review -> admin ✅ pays; only admins can press', async () => {
  const p = (await pay(36, { kind: 'topup', amount: 40000 })).body.payment;
  const png = Buffer.from('89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d4944415478da6364f8ffbf1e0005fe02fea7d6a4a00000000049454e44ae426082', 'hex');
  const up = await fetch(`${B}/api/card/payments/${p.id}/receipt`, { method: 'POST', headers: { 'x-dev-user': '36', 'content-type': 'image/png' }, body: png });
  assert.equal(up.status, 200);
  assert.equal((await up.json()).payment.status, 'review');
  const photo = sent.find((s) => s.method === 'sendPhoto' && /to'lov #/.test(s.body.caption || '') && s.body.caption.includes('#' + p.id));
  assert.ok(photo);
  const cb = (from) => hook({ callback_query: { id: 'q' + msgId, from: { id: from }, data: `cp:ok:${p.id}`, message: { message_id: 5, chat: { id: from }, caption: 'x' } } });
  await cb(36); // the client himself
  assert.equal((await me(36)).balance, 0);
  await cb(1);
  assert.equal((await me(36)).balance, p.amount);
  await cb(1); // second press
  assert.equal((await me(36)).balance, p.amount);
});

test('time is up -> cancelled; bank message sent in time still matches, a later one does not', async () => {
  const { DatabaseSync } = require('node:sqlite');
  const p = (await pay(37, { kind: 'topup', amount: 60000 })).body.payment;
  const q = (await pay(38, { kind: 'topup', amount: 60000 })).body.payment;
  const raw = new DatabaseSync(dbFile);
  raw.exec('PRAGMA busy_timeout=3000');
  const past = Date.now() - 10 * 60e3; // well outside the 2-minute grace
  raw.prepare('UPDATE card_payments SET created_at=?, expires_at=? WHERE id IN (?,?)').run(past - 10 * 60e3, past, p.id, q.id);
  raw.close();
  const st = (await call(`/card/payments/${p.id}`, { uid: 37 })).body.payment;
  assert.equal(st.status, 'cancelled');
  assert.equal(st.cancelReason, 'timeout');
  await forward(bankText(p.amount), { date: past - 5 * 60e3 });  // paid before the deadline, processed late
  assert.equal((await me(37)).balance, p.amount);
  await forward(bankText(q.amount), { date: Date.now() });       // paid after the deadline
  assert.equal((await me(38)).balance, 0);
});

test('admin settings commands', async () => {
  await adminSay('/qoshimcha 0');
  const a = (await pay(39, { kind: 'topup', amount: 15000 })).body.payment;
  assert.equal(a.amount, 15000);
  await adminSay('/qoshimcha 99');
  await adminSay('/muddat 45');
  const b = (await pay(40, { kind: 'topup', amount: 15000 })).body.payment;
  assert.ok(b.amount > 15000);
  assert.ok(Math.abs(b.expiresAt - b.createdAt - 45 * 60e3) < 1000);
  const before = sent.length;
  await adminSay('/sozlamalar');
  assert.ok(sent.slice(before).some((s) => /8600 1234 5678 4625/.test(s.body.text || '')));
});
