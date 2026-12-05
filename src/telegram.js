// Minimal Telegram Bot API client + webhook handler (payments in Stars, /start, admin commands).
const config = require('./config');
const { q: dbq, one, all, tx, move, notify, now } = require('./db');
const { HttpError } = require('./errors');
const { upsertUser } = require('./auth');
const { creditReferral } = require('./orders');
const S = require('./settings');
// cardpay and userbot require this module, so they are loaded lazily inside functions.
const cardpay = () => require('./cardpay');
const userbot = () => require('./userbot');
const services = () => require('./services/core');

async function call(method, body) {
  if (!config.botToken) throw new HttpError(503, 'BOT_NOT_CONFIGURED', "Bot tokeni sozlanmagan (BOT_TOKEN).");
  let res;
  try {
    const multipart = body instanceof FormData;
    res = await fetch(`${config.telegramApi}/bot${config.botToken}/${method}`, {
      method: 'POST', headers: multipart ? {} : { 'content-type': 'application/json' }, body: multipart ? body : JSON.stringify(body || {}),
    });
  } catch (e) {
    throw new HttpError(502, 'TELEGRAM_UNREACHABLE', "Telegram serveriga ulanib bo'lmadi. Keyinroq urinib ko'ring.");
  }
  const j = await res.json().catch(() => ({}));
  if (!j.ok) throw new HttpError(502, 'TELEGRAM_ERROR', j.description || 'Telegram xatosi', { method });
  return j.result;
}

const fmt = (n) => Math.round(n).toLocaleString('ru-RU').replace(/,/g, ' ');
const escHtml = (s) => String(s ?? '').replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));
const isAdmin = (id) => config.adminIds.includes(Number(id));

function webAppButton(text, startParam) {
  if (!config.webAppUrl) return undefined;
  const url = `${config.webAppUrl}/?v=${config.build}` + (startParam ? `&tgWebAppStartParam=${encodeURIComponent(startParam)}` : '');
  return { inline_keyboard: [[{ text, web_app: { url } }]] };
}

async function send(chatId, text, extra) {
  try { await call('sendMessage', { chat_id: chatId, text, parse_mode: 'HTML', ...extra }); }
  catch (e) { console.warn('sendMessage failed', chatId, e.message); }
}

async function notifyAdmins(text) {
  await Promise.all(config.adminIds.map((id) => send(id, escHtml(text))));
}

/** photo: a file_id string, or { buf, mime } to upload. Returns the sent Message. */
async function sendPhoto(chatId, photo, extra = {}) {
  if (typeof photo === 'string') return call('sendPhoto', { chat_id: chatId, photo, ...extra });
  const fd = new FormData();
  fd.append('chat_id', String(chatId));
  for (const [k, v] of Object.entries(extra)) fd.append(k, typeof v === 'string' ? v : JSON.stringify(v));
  const ext = /png/.test(photo.mime) ? 'png' : /webp/.test(photo.mime) ? 'webp' : 'jpg';
  fd.append('photo', new Blob([photo.buf], { type: photo.mime || 'image/jpeg' }), 'photo.' + ext);
  return call('sendPhoto', fd);
}

/** Credit a paid Stars invoice exactly once. */
function creditStarsPayment(payload, chargeId, totalStars) {
  return tx(async () => {
    const p = await one('SELECT * FROM payments WHERE payload = ? FOR UPDATE', [payload]);
    if (!p) return { ok: false, reason: 'unknown payload' };
    if (p.status === 'paid') return { ok: true, duplicate: true, p };
    if (p.stars !== totalStars) return { ok: false, reason: 'amount mismatch' };
    await dbq("UPDATE payments SET status='paid', charge_id=?, paid_at=? WHERE id=?", [chargeId, now(), p.id]);
    const after = await move(p.user_id, p.amount, 'topup', 'pay:' + p.id, `Telegram Stars · ${p.stars} ★`);
    await creditReferral(p.user_id, p.amount, 'pay:' + p.id);
    await notify(p.user_id, "Hisob to'ldirildi", `+${fmt(p.amount)} so'm (${p.stars} ★)`);
    return { ok: true, p, after };
  });
}

async function handleUpdate(u) {
  if (u.pre_checkout_query) {
    const q = u.pre_checkout_query;
    const p = await one('SELECT * FROM payments WHERE payload = ?', [q.invoice_payload]);
    const ok = !!p && p.status === 'created' && p.user_id === q.from.id && p.stars === q.total_amount && q.currency === 'XTR';
    await call('answerPreCheckoutQuery', ok ? { pre_checkout_query_id: q.id, ok: true }
      : { pre_checkout_query_id: q.id, ok: false, error_message: "To'lov topilmadi yoki eskirgan. Ilovadan qayta urinib ko'ring." });
    return;
  }
  if (u.callback_query) return handleCallback(u.callback_query);
  const m = u.message;
  if (!m) return;
  if (m.successful_payment) {
    const sp = m.successful_payment;
    const r = await creditStarsPayment(sp.invoice_payload, sp.telegram_payment_charge_id, sp.total_amount);
    if (r.ok && !r.duplicate) await send(m.chat.id, `✅ Hisobingiz <b>${fmt(r.p.amount)} so'm</b>ga to'ldirildi.`);
    if (!r.ok) await notifyAdmins(`⚠️ To'lovni hisoblab bo'lmadi: ${r.reason}\npayload ${sp.invoice_payload}\ncharge ${sp.telegram_payment_charge_id}`);
    return;
  }
  const text = (m.text || '').trim();
  const from = m.from;
  if (text.startsWith('/start')) {
    const param = text.split(/\s+/)[1] || '';
    await upsertUser(from, param);
    await send(m.chat.id, "🎁 <b>Rentify</b>ga xush kelibsiz!\nTelegram sovg'alarini sotib oling, ijaraga oling va bonus yig'ing.",
      { reply_markup: webAppButton('Rentify ilovasini ochish') });
    return;
  }
  if (!isAdmin(from.id)) return;
  if (isForward(m)) return handleForwardedBankMessage(m);
  // Userbot QR login waits for the 2FA password: plain text from this admin chat is the password.
  if (text && !text.startsWith('/') && userbot().awaitingPassword(m.chat.id)) {
    call('deleteMessage', { chat_id: m.chat.id, message_id: m.message_id }).catch(() => {});
    userbot().providePassword(text);
    return send(m.chat.id, 'Parol qabul qilindi va xabaringiz o\'chirildi. Tekshirilmoqda…');
  }
  const [cmd0, a1, a2, ...rest] = text.split(/\s+/);
  const cmd = (cmd0 || '').replace(/@\w+$/, '');
  try {
    if (await handleCardCommand(m, cmd, a1, [a2, ...rest].filter(Boolean).join(' '))) return;
    if (await services().adminCommand(m.chat.id, cmd, a1, a2, rest)) return;
    if (cmd === '/add') { // /add <user_id> <amount> [izoh]  — manual top-up after you received the money
      const id = Number(a1), amt = Math.round(Number(a2));
      if (!id || !amt) return send(m.chat.id, 'Foydalanish: /add USER_ID SUMMA [izoh]');
      const after = await tx(() => move(id, amt, amt > 0 ? 'topup' : 'admin', 'admin:' + from.id, rest.join(' ') || 'Admin orqali'));
      await notify(id, amt > 0 ? "Hisob to'ldirildi" : 'Balans tuzatildi', `${amt > 0 ? '+' : ''}${fmt(amt)} so'm`);
      await send(m.chat.id, `OK. ${id} balansi: ${fmt(after)} so'm`);
      if (amt > 0) await send(id, `✅ Hisobingiz <b>${fmt(amt)} so'm</b>ga to'ldirildi.`);
    } else if (cmd === '/orders') {
      const rows = await all(`SELECT o.id,o.user_id,o.amount,o.input,o.created_at,p.name FROM orders o JOIN products p ON p.id=o.product_id
        WHERE o.status='pending' ORDER BY o.id LIMIT 30`);
      await send(m.chat.id, rows.length ? rows.map((r) => `#${r.id} · ${r.name} · ${fmt(r.amount)} so'm · user ${r.user_id}${r.input ? ' · ID ' + r.input : ''}`).join('\n') : "Kutilayotgan buyurtma yo'q.");
    } else if (cmd === '/done') {
      const o = Number.isSafeInteger(Number(a1)) && await one("UPDATE orders SET status='completed', updated_at=? WHERE id=? AND status='pending' RETURNING *", [now(), Number(a1)]);
      if (!o) return send(m.chat.id, 'Buyurtma topilmadi yoki allaqachon yopilgan.');
      await notify(o.user_id, 'Buyurtma yetkazildi', `#${o.id} yetkazildi.`);
      await send(m.chat.id, `#${o.id} yetkazildi deb belgilandi.`);
      await send(o.user_id, `✅ Buyurtmangiz #${o.id} yetkazildi.`);
    } else if (cmd === '/refund') {
      const o = Number.isSafeInteger(Number(a1)) && await tx(async () => {
        const o = await one("UPDATE orders SET status='cancelled', updated_at=? WHERE id=? AND status IN ('pending','active') RETURNING *", [now(), Number(a1)]);
        if (!o) return null;
        if (o.kind === 'purchase') await dbq('UPDATE products SET stock = stock + 1 WHERE id=?', [o.product_id]);
        await move(o.user_id, o.amount, 'refund', 'order:' + o.id, `#${o.id} qaytarildi`);
        await notify(o.user_id, 'Pul qaytarildi', `#${o.id} bekor qilindi, +${fmt(o.amount)} so'm`);
        return o;
      });
      if (!o) return send(m.chat.id, 'Buyurtma topilmadi yoki qaytarib bo\'lmaydi.');
      await send(m.chat.id, `#${o.id} bekor qilindi, pul qaytarildi.`);
    } else if (cmd === '/help') {
      await send(m.chat.id, HELP + '\n\n' + services().ADMIN_HELP);
    }
  } catch (e) { await send(m.chat.id, 'Xato: ' + e.message); }
}

/* ================= card auto-payment: admin side ================= */
const HELP = `<b>Buyurtmalar</b>
/add USER_ID SUMMA [izoh] — balansni qo'lda to'ldirish
/orders — yetkazilishi kutilayotganlar
/done ORDER_ID — yetkazildi
/refund ORDER_ID — bekor qilish va pulni qaytarish

<b>Karta orqali avto to'lov</b>
/sozlamalar — hozirgi sozlamalar
/karta 8600123412344625 [Ism Familiya] — do'kon kartasi
/qoshimcha 99 — noyob qo'shimcha (0 = o'chiq)
/muddat 30 — to'lash uchun daqiqa
/bankbot CardXabarBot,BoshqaBot — bank xabari botlari
/kanal @kanal — savdo e'lonlari (- = o'chiq)
/kutilmoqda — ochiq to'lovlar
/tolandi ID — to'lovni qo'lda tasdiqlash
/rad ID — to'lovni rad etish
/userbot — QR orqali userbot ulash
/userbot holat · /userbot ochir
/2fa PAROL — userbot 2 bosqichli paroli

Bank xabarini shu botga forward qilsangiz ham to'lov tasdiqlanadi.`;

const isForward = (m) => !!(m.forward_origin || m.forward_date || m.forward_from);

async function handleForwardedBankMessage(m) {
  const text = m.text || m.caption || '';
  const o = m.forward_origin || {};
  const fromName = (o.sender_user && o.sender_user.username) || (m.forward_from && m.forward_from.username) || '';
  const bots = (await S.list('bank_bots')).map((b) => b.toLowerCase());
  // A hidden sender has no username: the admin is trusted to forward only real bank messages.
  if (fromName && !bots.includes(fromName.toLowerCase())) {
    return send(m.chat.id, `Bu xabar bank botidan emas (@${escHtml(fromName)}). Ro'yxat: ${escHtml(bots.join(', ') || '-')}. O'zgartirish: /bankbot`);
  }
  const date = ((o.date || m.forward_date || m.date) * 1000) || Date.now();
  const r = await cardpay().processBankMessage({ text, date, source: 'forward' });
  const msg = {
    matched: r.p ? `✅ To'lov #${r.p.id} tasdiqlandi: ${fmt(r.p.amount)} so'm, user ${r.p.user_id}.` : "✅ Tasdiqlandi.",
    duplicate: "Bu bank xabari avval ishlangan, pul qayta yozilmadi.",
    ignored: `E'tiborsiz qoldirildi: ${escHtml(r.reason || '')}.`,
    unmatched: null, // admins already got the "not matched" message
  }[r.status];
  if (msg) await send(m.chat.id, msg);
}

async function handleCallback(q) {
  const [ns, action, id] = String(q.data || '').split(':');
  if (ns !== 'cp') return call('answerCallbackQuery', { callback_query_id: q.id }).catch(() => {});
  if (!isAdmin(q.from.id)) return call('answerCallbackQuery', { callback_query_id: q.id, text: "Ruxsat yo'q" }).catch(() => {});
  let note;
  try {
    if (action === 'ok') {
      const r = await cardpay().adminConfirm(Number(id));
      note = r.already ? "Allaqachon to'langan" : '✅ Tasdiqlandi';
    } else if (action === 'no') {
      const r = await cardpay().reject(Number(id), 'rejected');
      note = r.skipped ? `Holati: ${r.p.status}, o'zgartirilmadi` : '❌ Rad etildi';
    }
  } catch (e) { note = 'Xato: ' + e.message; }
  await call('answerCallbackQuery', { callback_query_id: q.id, text: note }).catch(() => {});
  if (q.message) {
    const who = q.from.username ? '@' + q.from.username : q.from.id;
    await call('editMessageCaption', { chat_id: q.message.chat.id, message_id: q.message.message_id,
      caption: `${q.message.caption || ''}\n\n${note} · ${who}`.slice(0, 1024) }).catch(() => {});
  }
}

async function handleCardCommand(m, cmd, a1, restText) {
  const chat = m.chat.id;
  const cp = cardpay();
  switch (cmd) {
    case '/sozlamalar': {
      const ub = await userbot().status();
      const holder = await S.get('card_holder'), um = await S.num('unique_max');
      await send(chat, `<b>Avto to'lov sozlamalari</b>
Karta: ${(await cp.cardEnabled()) ? cp.formatCard(await cp.cardDigits()) : "yo'q (/karta)"}${holder ? ' · ' + escHtml(holder) : ''}
Noyob qo'shimcha: ${um > 0 ? '1–' + um + " so'm" : "o'chiq"}
To'lash muddati: ${Math.max(1, await S.num('pay_timeout_min'))} daqiqa
Bank botlari: ${escHtml((await S.list('bank_bots')).map((b) => '@' + b).join(', ') || '-')}
Savdo kanali: ${escHtml((await S.get('sales_channel')) || "o'chiq")}
Userbot: ${escHtml(ub.text)}`);
      return true;
    }
    case '/karta': {
      // "/karta 8600 1234 1234 4625 Ism Familiya": digit groups form the number, the rest is the holder
      const words = [a1 || '', restText].join(' ').trim().split(/\s+/).filter(Boolean);
      const card = words.filter((w) => /^[\d-]+$/.test(w)).join('').replace(/\D/g, '');
      const holder = words.filter((w) => !/^[\d-]+$/.test(w)).join(' ');
      if (card.length < 12 || card.length > 19) { await send(chat, 'Foydalanish: /karta 8600123412344625 [Ism Familiya]'); return true; }
      await S.set('card_number', card); if (holder) await S.set('card_holder', holder);
      await send(chat, `✅ Karta: ${cp.formatCard(card)}${holder ? ' · ' + escHtml(holder) : ''}`);
      return true;
    }
    case '/qoshimcha': {
      const n = Number(a1);
      if (!Number.isInteger(n) || n < 0 || n > 999) { await send(chat, "Foydalanish: /qoshimcha 99  (0 = o'chiq)"); return true; }
      await S.set('unique_max', n);
      await send(chat, n ? `✅ Noyob qo'shimcha: 1–${n} so'm` : "⚠️ Noyob qo'shimcha o'chirildi. Bir xil summali to'lovlar avtomatik tasdiqlanmaydi, adminga yuboriladi.");
      return true;
    }
    case '/muddat': {
      const n = Number(a1);
      if (!Number.isInteger(n) || n < 1 || n > 1440) { await send(chat, 'Foydalanish: /muddat 30  (daqiqa, 1–1440)'); return true; }
      await S.set('pay_timeout_min', n);
      await send(chat, `✅ To'lash muddati: ${n} daqiqa`);
      return true;
    }
    case '/bankbot': {
      const v = [a1, restText].filter(Boolean).join(',').split(/[\s,]+/).map((x) => x.replace(/^@/, '')).filter(Boolean);
      if (!v.length) { await send(chat, 'Foydalanish: /bankbot CardXabarBot,BoshqaBot'); return true; }
      await S.set('bank_bots', v.join(','));
      userbot().refreshBankBots().catch(() => {});
      await send(chat, `✅ Bank botlari: ${escHtml(v.map((b) => '@' + b).join(', '))}`);
      return true;
    }
    case '/kanal': {
      if (!a1) { await send(chat, "Foydalanish: /kanal @kanal  (- = o'chiq). Botni kanalga admin qiling."); return true; }
      await S.set('sales_channel', a1 === '-' ? '' : a1);
      await send(chat, a1 === '-' ? "✅ Savdo e'lonlari o'chirildi" : `✅ Savdo kanali: ${escHtml(a1)}`);
      return true;
    }
    case '/kutilmoqda': {
      const rows = await cp.openPayments();
      await send(chat, rows.length ? rows.map((p) => `#${p.id} · <b>${fmt(p.amount)}</b> so'm · ${p.kind} · user ${p.user_id} · ${p.status === 'review' ? '🧾 tekshiruvda' : '⏳ ' + Math.max(0, Math.ceil((p.expires_at - Date.now()) / 60e3)) + ' daq'}`).join('\n')
        : "Ochiq to'lov yo'q.");
      return true;
    }
    case '/tolandi': {
      const r = await cp.adminConfirm(Number(a1));
      await send(chat, r.already ? "Bu to'lov allaqachon tasdiqlangan." : `✅ #${r.p.id} tasdiqlandi.`);
      return true;
    }
    case '/rad': {
      const r = await cp.reject(Number(a1), 'rejected');
      await send(chat, r.skipped ? `O'zgartirilmadi, holati: ${r.p.status}` : `❌ #${r.p.id} rad etildi.`);
      return true;
    }
    case '/userbot': {
      if (a1 === 'holat') await send(chat, 'Userbot: ' + escHtml((await userbot().status()).text));
      else if (a1 === 'ochir') { await userbot().logout(); await send(chat, "Userbot o'chirildi, sessiya o'chirildi."); }
      else userbot().qrLogin(chat).catch((e) => send(chat, 'Userbot xatosi: ' + escHtml(e.message)));
      return true;
    }
    case '/2fa': {
      call('deleteMessage', { chat_id: chat, message_id: m.message_id }).catch(() => {});
      const ok = userbot().providePassword([a1, restText].filter(Boolean).join(' '));
      await send(chat, ok ? 'Parol qabul qilindi, tekshirilmoqda…' : "Hozir parol kutilmayapti. Avval /userbot yuboring.");
      return true;
    }
    default: return false;
  }
}

module.exports = { call, send, sendPhoto, notifyAdmins, handleUpdate, creditStarsPayment, isAdmin, fmt, escHtml };
