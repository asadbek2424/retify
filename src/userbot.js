// Read-only Telegram user account that reads bank notification bots (CardXabarBot).
// A normal bot cannot read another bot's messages, so a user account (MTProto, gramjs) does it.
// This module never sends messages from the user account: it only reads and passes text to cardpay.
const QRCode = require('qrcode');
const { TelegramClient, Api } = require('telegram');
const { StringSession } = require('telegram/sessions');
const { NewMessage } = require('telegram/events');
const { Logger, LogLevel } = require('telegram/extensions/Logger');
const config = require('./config');
const S = require('./settings');
const tg = require('./telegram');

const POLL_MS = 2 * 60e3;       // safety net: re-read the last messages, duplicates are ignored by hash
const QR_LOGIN_MS = 3 * 60e3;
let client = null, state = 'off', lastError = '', me = null, pollTimer = null;
let botIds = new Map();         // user id -> username of bank bots
let loginBusy = false, pendingPassword = null, passwordChat = null;

const configured = () => !!(config.userbotApiId && config.userbotApiHash);
const newClient = (session) => new TelegramClient(new StringSession(session), config.userbotApiId, config.userbotApiHash,
  { connectionRetries: 5, autoReconnect: true, baseLogger: new Logger(LogLevel.ERROR) });

async function status() {
  if (!configured()) return { state: 'off', text: "o'chiq (TG_API_ID va TG_API_HASH env yo'q)" };
  const t = {
    off: (await S.get('userbot_session')) ? "ulanmagan" : "ulanmagan, /userbot bilan QR orqali ulang",
    connecting: 'ulanmoqda…', on: `ishlayapti${me ? ' · @' + (me.username || me.id) : ''} · ${[...botIds.values()].map((b) => '@' + b).join(', ') || "bank boti topilmadi"}`,
    unauthorized: 'sessiya bekor qilingan, /userbot bilan qayta ulang', error: 'xato: ' + lastError,
  }[state] || state;
  return { state, text: t };
}

async function processMessage(msg) {
  if (!msg || msg.out || !msg.message) return;
  const peer = msg.peerId;
  if (!peer || peer.className !== 'PeerUser' || !botIds.has(String(peer.userId))) return;
  try {
    await require('./cardpay').processBankMessage({ text: msg.message, date: msg.date * 1000, source: 'userbot' });
  } catch (e) { console.error('bank message failed', e); }
}

async function refreshBankBots() {
  if (!client || state !== 'on') return;
  const map = new Map();
  for (const name of await S.list('bank_bots')) {
    try { const ent = await client.getEntity(name); map.set(String(ent.id), name); }
    catch (e) { console.warn('bank bot not found', name, e.message); }
  }
  botIds = map;
}

/** Re-reads the last messages of every bank bot (covers restarts and missed updates). */
async function catchUp() {
  if (!client || state !== 'on') return;
  for (const id of botIds.keys()) {
    try {
      const msgs = await client.getMessages(id, { limit: 30 });
      for (const m of [...msgs].reverse()) await processMessage(m);
    } catch (e) { console.warn('catch-up failed', id, e.message); }
  }
}

async function start() {
  const session = await S.get('userbot_session');
  if (!configured() || !session || client) return;
  state = 'connecting';
  try {
    client = newClient(session);
    await client.connect();
    if (!(await client.checkAuthorization())) {
      state = 'unauthorized';
      await stopClient();
      await tg.notifyAdmins('⚠️ Userbot sessiyasi bekor qilingan. Qayta ulash: /userbot');
      return;
    }
    me = await client.getMe();
    state = 'on';
    if (!(await S.num('userbot_since'))) await S.set('userbot_since', Date.now()); // never process history from before the first start
    await refreshBankBots();
    client.addEventHandler((ev) => processMessage(ev.message), new NewMessage({ incoming: true }));
    await catchUp();
    pollTimer = setInterval(() => catchUp().catch(() => {}), POLL_MS);
    pollTimer.unref();
    console.log('Userbot on', me && me.username, [...botIds.values()]);
  } catch (e) {
    state = 'error'; lastError = e.message;
    console.error('userbot start failed', e);
    await stopClient();
  }
}

async function stopClient() {
  if (pollTimer) clearInterval(pollTimer);
  pollTimer = null;
  const c = client; client = null; me = null;
  if (c) await c.disconnect().catch(() => {});
}

async function logout() {
  if (client && state === 'on') await client.invoke(new Api.auth.LogOut()).catch(() => {});
  await stopClient();
  await S.set('userbot_session', '');
  state = 'off';
}

/** Admin sent the 2FA password (with or without /2fa) while the QR login waits for it. */
function providePassword(pw) {
  if (!pendingPassword || !pw) return false;
  pendingPassword(pw); pendingPassword = null; passwordChat = null;
  return true;
}
const awaitingPassword = (chatId) => !!pendingPassword && String(passwordChat) === String(chatId);

/** /userbot: shows a login QR to the admin; scan it in Telegram -> Settings -> Devices -> Link Desktop Device. */
async function qrLogin(chatId) {
  if (!configured()) return tg.send(chatId, "Userbot uchun TG_API_ID va TG_API_HASH kerak (my.telegram.org → API development tools). Ularni env ga qo'shib, serverni qayta ishga tushiring.");
  if (loginBusy) return tg.send(chatId, 'QR orqali ulanish allaqachon ketmoqda.');
  loginBusy = true;
  await stopClient();
  state = 'connecting';
  const c = newClient('');
  let qrMsgId = null, timer;
  try {
    await c.connect();
    const login = c.signInUserWithQrCode({ apiId: config.userbotApiId, apiHash: config.userbotApiHash }, {
      qrCode: async ({ token }) => {
        const png = await QRCode.toBuffer('tg://login?token=' + Buffer.from(token).toString('base64url'), { width: 512, margin: 2 });
        if (qrMsgId) tg.call('deleteMessage', { chat_id: chatId, message_id: qrMsgId }).catch(() => {});
        const m = await tg.sendPhoto(chatId, { buf: png, mime: 'image/png' }, {
          caption: "Userbot qilinadigan akkauntda: Telegram → Sozlamalar → Qurilmalar → «Qurilmani ulash» va shu QR ni skanerlang.\nQR 30 soniyada yangilanadi, 3 daqiqa amal qiladi.\n\nBu akkaunt CardXabarBot xabarlarini oladigan akkaunt bo'lishi kerak." });
        qrMsgId = m && m.message_id;
      },
      password: async (hint) => {
        await tg.send(chatId, `Akkauntda 2 bosqichli parol bor${hint ? ` (ishora: ${tg.escHtml(hint)})` : ''}. 3 daqiqa ichida parolni shu chatga yozing.\nXabaringiz darhol o'chiriladi.`);
        return new Promise((resolve, reject) => {
          pendingPassword = resolve; passwordChat = chatId;
          setTimeout(() => { if (pendingPassword === resolve) { pendingPassword = null; reject(new Error("Parol kelmadi")); } }, QR_LOGIN_MS);
        });
      },
      onError: async (err) => { lastError = err.message; return true; },
    });
    const user = await Promise.race([login, new Promise((_, rej) => { timer = setTimeout(() => rej(new Error('QR vaqti tugadi. /userbot ni qayta yuboring.')), QR_LOGIN_MS); })]);
    await S.set('userbot_session', c.session.save());
    await S.set('userbot_since', Date.now());
    if (qrMsgId) tg.call('deleteMessage', { chat_id: chatId, message_id: qrMsgId }).catch(() => {});
    await c.disconnect().catch(() => {});
    state = 'off';
    await start();
    await tg.send(chatId, `✅ Userbot ulandi: ${tg.escHtml(user && user.username ? '@' + user.username : String(user && user.id))}.\nU faqat bank botlari xabarlarini o'qiydi va hech narsa yubormaydi.\nHolat: ${tg.escHtml((await status()).text)}`);
  } catch (e) {
    state = 'error'; lastError = e.message;
    await c.disconnect().catch(() => {});
    if (qrMsgId) tg.call('deleteMessage', { chat_id: chatId, message_id: qrMsgId }).catch(() => {});
    await tg.send(chatId, '❌ Userbot ulanmadi: ' + tg.escHtml(e.message));
  } finally {
    clearTimeout(timer); loginBusy = false; pendingPassword = null; passwordChat = null;
  }
}

module.exports = { start, status, qrLogin, logout, providePassword, awaitingPassword, refreshBankBots, catchUp };
