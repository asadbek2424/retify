// Minimal Telegram Bot API client + webhook handler (payments in Stars, /start, admin commands).
const config = require('./config');
const { db, tx, move, notify, now } = require('./db');
const { HttpError } = require('./errors');
const { upsertUser } = require('./auth');

async function call(method, body) {
  if (!config.botToken) throw new HttpError(503, 'BOT_NOT_CONFIGURED', "Bot tokeni sozlanmagan (BOT_TOKEN).");
  let res;
  try {
    res = await fetch(`https://api.telegram.org/bot${config.botToken}/${method}`, {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body || {}),
    });
  } catch (e) {
    throw new HttpError(502, 'TELEGRAM_UNREACHABLE', "Telegram serveriga ulanib bo'lmadi. Keyinroq urinib ko'ring.");
  }
  const j = await res.json().catch(() => ({}));
  if (!j.ok) throw new HttpError(502, 'TELEGRAM_ERROR', j.description || 'Telegram xatosi', { method });
  return j.result;
}

const fmt = (n) => Math.round(n).toLocaleString('ru-RU').replace(/,/g, ' ');
const isAdmin = (id) => config.adminIds.includes(Number(id));

function webAppButton(text, startParam) {
  if (!config.webAppUrl) return undefined;
  const url = config.webAppUrl + (startParam ? `?tgWebAppStartParam=${encodeURIComponent(startParam)}` : '');
  return { inline_keyboard: [[{ text, web_app: { url } }]] };
}

async function send(chatId, text, extra) {
  try { await call('sendMessage', { chat_id: chatId, text, parse_mode: 'HTML', ...extra }); }
  catch (e) { console.warn('sendMessage failed', chatId, e.message); }
}

async function notifyAdmins(text) {
  await Promise.all(config.adminIds.map((id) => send(id, text)));
}

/** Credit a paid Stars invoice exactly once. */
function creditStarsPayment(payload, chargeId, totalStars) {
  return tx(() => {
    const p = db.prepare('SELECT * FROM payments WHERE payload = ?').get(payload);
    if (!p) return { ok: false, reason: 'unknown payload' };
    if (p.status === 'paid') return { ok: true, duplicate: true, p };
    if (p.stars !== totalStars) return { ok: false, reason: 'amount mismatch' };
    db.prepare("UPDATE payments SET status='paid', charge_id=?, paid_at=? WHERE id=?").run(chargeId, now(), p.id);
    const after = move(p.user_id, p.amount, 'topup', 'pay:' + p.id, `Telegram Stars · ${p.stars} ★`);
    const u = db.prepare('SELECT referrer_id FROM users WHERE id=?').get(p.user_id);
    if (u && u.referrer_id && config.referralPercent > 0) {
      const bonus = Math.floor((p.amount * config.referralPercent) / 100);
      if (bonus > 0) {
        move(u.referrer_id, bonus, 'referral', 'pay:' + p.id, "Do'stingiz to'lovidan " + config.referralPercent + '%');
        notify(u.referrer_id, 'Referal bonus', `+${fmt(bonus)} so'm — do'stingiz hisobini to'ldirdi`);
      }
    }
    notify(p.user_id, "Hisob to'ldirildi", `+${fmt(p.amount)} so'm (${p.stars} ★)`);
    return { ok: true, p, after };
  });
}

async function handleUpdate(u) {
  if (u.pre_checkout_query) {
    const q = u.pre_checkout_query;
    const p = db.prepare('SELECT * FROM payments WHERE payload = ?').get(q.invoice_payload);
    const ok = !!p && p.status === 'created' && p.user_id === q.from.id && p.stars === q.total_amount && q.currency === 'XTR';
    await call('answerPreCheckoutQuery', ok ? { pre_checkout_query_id: q.id, ok: true }
      : { pre_checkout_query_id: q.id, ok: false, error_message: "To'lov topilmadi yoki eskirgan. Ilovadan qayta urinib ko'ring." });
    return;
  }
  const m = u.message;
  if (!m) return;
  if (m.successful_payment) {
    const sp = m.successful_payment;
    const r = creditStarsPayment(sp.invoice_payload, sp.telegram_payment_charge_id, sp.total_amount);
    if (r.ok && !r.duplicate) await send(m.chat.id, `✅ Hisobingiz <b>${fmt(r.p.amount)} so'm</b>ga to'ldirildi.`);
    if (!r.ok) await notifyAdmins(`⚠️ To'lovni hisoblab bo'lmadi: ${r.reason}\npayload ${sp.invoice_payload}\ncharge ${sp.telegram_payment_charge_id}`);
    return;
  }
  const text = (m.text || '').trim();
  const from = m.from;
  if (text.startsWith('/start')) {
    const param = text.split(/\s+/)[1] || '';
    upsertUser(from, param);
    await send(m.chat.id, "🎁 <b>Rentify</b>ga xush kelibsiz!\nTelegram sovg'alarini sotib oling, ijaraga oling va bonus yig'ing.",
      { reply_markup: webAppButton('Rentify ilovasini ochish') });
    return;
  }
  if (!isAdmin(from.id)) return;
  const [cmd, a1, a2, ...rest] = text.split(/\s+/);
  try {
    if (cmd === '/add') { // /add <user_id> <amount> [izoh]  — manual top-up after you received the money
      const id = Number(a1), amt = Math.round(Number(a2));
      if (!id || !amt) return send(m.chat.id, 'Foydalanish: /add USER_ID SUMMA [izoh]');
      const after = tx(() => move(id, amt, amt > 0 ? 'topup' : 'admin', 'admin:' + from.id, rest.join(' ') || 'Admin orqali'));
      notify(id, amt > 0 ? "Hisob to'ldirildi" : 'Balans tuzatildi', `${amt > 0 ? '+' : ''}${fmt(amt)} so'm`);
      await send(m.chat.id, `OK. ${id} balansi: ${fmt(after)} so'm`);
      if (amt > 0) await send(id, `✅ Hisobingiz <b>${fmt(amt)} so'm</b>ga to'ldirildi.`);
    } else if (cmd === '/orders') {
      const rows = db.prepare(`SELECT o.id,o.user_id,o.amount,o.input,o.created_at,p.name FROM orders o JOIN products p ON p.id=o.product_id
        WHERE o.status='pending' ORDER BY o.id LIMIT 30`).all();
      await send(m.chat.id, rows.length ? rows.map((r) => `#${r.id} · ${r.name} · ${fmt(r.amount)} so'm · user ${r.user_id}${r.input ? ' · ID ' + r.input : ''}`).join('\n') : "Kutilayotgan buyurtma yo'q.");
    } else if (cmd === '/done') {
      const o = db.prepare("SELECT * FROM orders WHERE id=? AND status='pending'").get(Number(a1));
      if (!o) return send(m.chat.id, 'Buyurtma topilmadi yoki allaqachon yopilgan.');
      db.prepare("UPDATE orders SET status='completed', updated_at=? WHERE id=?").run(now(), o.id);
      notify(o.user_id, 'Buyurtma yetkazildi', `#${o.id} yetkazildi.`);
      await send(m.chat.id, `#${o.id} yetkazildi deb belgilandi.`);
      await send(o.user_id, `✅ Buyurtmangiz #${o.id} yetkazildi.`);
    } else if (cmd === '/refund') {
      const o = db.prepare("SELECT * FROM orders WHERE id=? AND status IN ('pending','active')").get(Number(a1));
      if (!o) return send(m.chat.id, 'Buyurtma topilmadi yoki qaytarib bo\'lmaydi.');
      tx(() => {
        db.prepare("UPDATE orders SET status='cancelled', updated_at=? WHERE id=?").run(now(), o.id);
        if (o.kind === 'purchase') db.prepare('UPDATE products SET stock = stock + 1 WHERE id=?').run(o.product_id);
        move(o.user_id, o.amount, 'refund', 'order:' + o.id, `#${o.id} qaytarildi`);
        notify(o.user_id, 'Pul qaytarildi', `#${o.id} bekor qilindi, +${fmt(o.amount)} so'm`);
      });
      await send(m.chat.id, `#${o.id} bekor qilindi, pul qaytarildi.`);
    } else if (cmd === '/help') {
      await send(m.chat.id, '/add USER_ID SUMMA [izoh]\n/orders\n/done ORDER_ID\n/refund ORDER_ID');
    }
  } catch (e) { await send(m.chat.id, 'Xato: ' + e.message); }
}

module.exports = { call, send, notifyAdmins, handleUpdate, creditStarsPayment, isAdmin, fmt };
