// Card payments confirmed automatically from bank notification messages (CardXabar etc.).
//
// 1. The client gets a unique amount: price + 1..unique_max so'm, never equal to another open payment.
// 2. The bank bot posts "➕ 50 037.00 UZS" to our userbot (or an admin forwards it to the bot).
// 3. The amount is matched to exactly one open payment -> paid -> top-up credited, order executed.
// Every bank message is stored by hash, so the same message never credits money twice.
const crypto = require('crypto');
const config = require('./config');
const { q, one, all, tx, lock, move, notify, now } = require('./db');
const { HttpError } = require('./errors');
const S = require('./settings');
const O = require('./orders');
const tg = require('./telegram');
const svc = () => require('./services/core'); // services require cardpay's neighbours; load lazily

const OPEN = "('pending','review')";
const MATCH_GRACE_MS = 2 * 60e3;   // clock difference between the bank, Telegram and us
const MAX_OPEN_PER_USER = 3;
const fmt = O.fmt;

/* ---------- bank message parsing ---------- */
/** Reads "➕ 50 037.00 UZS" (the incoming amount). The "💵" balance line is never used. */
function parseBankMessage(text) {
  const t = String(text || '').replace(/[   ]/g, ' ');
  const card = /\*{2,}\s*(\d{4})/.exec(t);
  const m = /➕️?\s*([0-9][0-9 .,]*[0-9])\s*(?:UZS|so['ʻ’]?m|сум)?/i.exec(t);
  if (!m) return { incoming: false, card4: card ? card[1] : null };
  let s = m[1].replace(/ /g, '');
  let frac = 0;
  const d = /[.,](\d{1,2})$/.exec(s);
  if (d) { frac = Number(d[1].padEnd(2, '0')); s = s.slice(0, -d[0].length); }
  const whole = Number(s.replace(/[.,]/g, ''));
  if (!Number.isFinite(whole)) return { incoming: false, card4: card ? card[1] : null };
  return { incoming: true, amount: whole + frac / 100, card4: card ? card[1] : null };
}
const messageHash = (text) => crypto.createHash('sha256').update(String(text).replace(/\s+/g, ' ').trim()).digest('hex');

/* ---------- helpers ---------- */
const cardDigits = async () => (await S.get('card_number')).replace(/\D/g, '');
const cardEnabled = async () => (await cardDigits()).length >= 12;
const formatCard = (d) => d.replace(/(\d{4})(?=\d)/g, '$1 ');
const getPayment = (id) => (Number.isSafeInteger(Number(id)) ? one('SELECT * FROM card_payments WHERE id=?', [Number(id)]) : null);

async function publicPayment(p) {
  const prod = p.product_id ? await one('SELECT name, image FROM products WHERE id=?', [p.product_id]) : null;
  const open = p.status === 'pending' || p.status === 'review';
  return {
    id: p.id, kind: p.kind, status: p.status, amount: p.amount, baseAmount: p.base_amount, extra: p.amount - p.base_amount,
    days: p.days, input: p.input, product: prod, service: p.details ? svc().describe(p.details) : null,
    orderId: p.order_id, cancelReason: p.cancel_reason,
    createdAt: p.created_at, expiresAt: p.expires_at, paidAt: p.paid_at, hasReceipt: !!p.receipt_file_id,
    card: open ? { number: formatCard(await cardDigits()), holder: await S.get('card_holder') } : null,
  };
}

/* ---------- create ---------- */
async function createPayment(userId, body) {
  await expirePayments();
  if (!(await cardEnabled())) throw new HttpError(503, 'CARD_OFF', "Karta orqali to'lov hali sozlanmagan.");
  const kind = String(body.kind || 'topup');
  const max = Math.max(0, Math.floor(await S.num('unique_max')));
  const timeoutMin = Math.max(1, await S.num('pay_timeout_min'));
  // price checks may call external APIs (service quotes), so they run before the transaction
  const u0 = await O.getUser(userId);
  let base, productId = null, days = null, input = null, details = null;
  if (kind === 'topup') {
    base = Math.round(Number(body.amount));
    if (!Number.isFinite(base) || base < 1000 || base > 20000000) throw new HttpError(400, 'BAD_AMOUNT', "Summa 1 000 dan 20 000 000 so'mgacha bo'lishi kerak");
  } else if (kind === 'purchase') {
    const p = await O.activeProduct(body.productId);
    const c = O.checkPurchase(u0, p, body.input);
    base = c.price; productId = p.id; input = c.input;
  } else if (kind === 'rent') {
    const p = await O.activeProduct(body.productId);
    const qt = O.rentQuote(u0, p, Number(body.days));
    await O.checkRentAvailable(p);
    base = qt.total; productId = p.id; days = qt.days;
  } else if (kind === 'service') {
    const qt = await svc().quote(u0, body.service || {});
    base = qt.amount; details = qt.request;
  } else throw new HttpError(400, 'BAD_KIND', "Noto'g'ri to'lov turi");

  return tx(async () => {
    await lock('card-amounts'); // amounts are chosen one payment at a time
    const open = (await one(`SELECT COUNT(*) n FROM card_payments WHERE user_id=? AND status IN ${OPEN}`, [userId])).n;
    if (open >= MAX_OPEN_PER_USER) throw new HttpError(429, 'TOO_MANY_OPEN', "Sizda to'lanmagan to'lovlar bor. Avval ularni yakunlang yoki bekor qiling.");
    let amount = base;
    if (max > 0) {
      const taken = new Set((await all(`SELECT amount FROM card_payments WHERE status IN ${OPEN} AND amount BETWEEN ? AND ?`, [base + 1, base + max])).map((r) => r.amount));
      const free = [];
      for (let x = 1; x <= max; x++) if (!taken.has(base + x)) free.push(base + x);
      if (!free.length) throw new HttpError(409, 'AMOUNT_BUSY', "Hozir bu summaga navbat ko'p. Bir daqiqadan keyin urinib ko'ring.");
      amount = free[crypto.randomInt(free.length)];
    }
    const t = now(), exp = t + timeoutMin * 60e3;
    const r = await one(`INSERT INTO card_payments (user_id,kind,base_amount,amount,status,product_id,days,input,details,created_at,expires_at,updated_at)
      VALUES (?,?,?,?,'pending',?,?,?,?,?,?,?) RETURNING *`, [userId, kind, base, amount, productId, days, input, details && JSON.stringify(details), t, exp, t]);
    return publicPayment(r);
  });
}

/* ---------- settle (inside tx) ---------- */
async function settle(id, via, bankMessageId) {
  const p = await one('SELECT * FROM card_payments WHERE id=? FOR UPDATE', [Number(id)]);
  if (!p) throw new HttpError(404, 'NOT_FOUND', "To'lov topilmadi");
  if (p.status === 'paid') return { already: true, p };
  const t = now();
  const paid = await one("UPDATE card_payments SET status='paid', paid_at=?, paid_via=?, bank_message_id=?, cancel_reason=NULL, updated_at=? WHERE id=? RETURNING *",
    [t, via, bankMessageId || null, t, p.id]);
  const balance = await move(p.user_id, p.amount, 'topup', 'card:' + p.id, "Karta orqali");
  await O.creditReferral(p.user_id, p.amount, 'card:' + p.id);
  if (p.kind === 'topup') await notify(p.user_id, "Hisob to'ldirildi", `+${fmt(p.amount)} so'm (karta)`);
  return { p: paid, balance };
}

/** After the money is on the balance: run the order, tell the client, the admins and the sales channel. */
async function afterPaid(res, via) {
  if (!res || res.already) return res;
  const p = res.p;
  let order = null, orderError = null;
  if (p.kind === 'service') {
    // the service order is paid from the balance the card payment just filled, then sent to the provider
    try {
      const so = await svc().placeOrder(p.user_id, p.details, { cardPaymentId: p.id });
      await q('UPDATE card_payments SET order_id=?, updated_at=? WHERE id=?', [so.id, now(), p.id]);
      order = { orderId: so.id, service: true, product: { name: svc().describe(p.details).title }, price: so.amount };
    } catch (e) {
      orderError = e.message;
      await notify(p.user_id, "To'lov qabul qilindi", `${fmt(p.amount)} so'm balansingizda. Xizmat bajarilmadi: ${e.message}`);
    }
  } else if (p.kind !== 'topup') {
    try {
      order = await tx(async () => {
        const u = await one('SELECT * FROM users WHERE id=?', [p.user_id]);
        const prod = await O.activeProduct(p.product_id);
        const o = p.kind === 'purchase' ? await O.doPurchase(u, prod, p.input) : await O.doRent(u, prod, p.days);
        await q('UPDATE card_payments SET order_id=?, updated_at=? WHERE id=?', [o.orderId, now(), p.id]);
        return { ...o, product: prod };
      });
    } catch (e) {
      orderError = e.message;
      await notify(p.user_id, "To'lov qabul qilindi", `${fmt(p.amount)} so'm balansingizda. Buyurtma bajarilmadi: ${e.message}`);
    }
  }
  const viaLabel = { bank: 'bank xabari', forward: 'forward qilingan bank xabari', admin: 'admin' }[via] || via;
  if (p.kind === 'topup') {
    await tg.send(p.user_id, `✅ Karta orqali to'lov qabul qilindi: <b>+${fmt(p.amount)} so'm</b>.`);
  } else if (order) {
    await tg.send(p.user_id, `✅ To'lov qabul qilindi. ${p.kind === 'rent' ? 'Ijara boshlandi' : 'Buyurtma qabul qilindi'}: <b>#${order.orderId}</b> · ${tg.escHtml(order.product.name)}.`);
  } else if (p.kind === 'service' && !orderError) {
    // nothing more to say
  } else {
    await tg.send(p.user_id, `✅ To'lov qabul qilindi, <b>${fmt(p.amount)} so'm</b> balansingizga tushdi.\n⚠️ Buyurtma bajarilmadi: ${tg.escHtml(orderError)}`);
  }
  await tg.notifyAdmins(`💳 To'lov #${p.id} tasdiqlandi (${viaLabel}): ${fmt(p.amount)} so'm, user ${p.user_id}`
    + (order && order.adminText ? `\n\n${order.adminText}` : orderError ? `\n⚠️ Buyurtma bajarilmadi: ${orderError}. Pul balansda qoldi.` : ''));
  const channel = await S.get('sales_channel');
  if (order && channel && !order.service) {
    const what = p.kind === 'rent' ? `${p.days} kunlik ijara` : 'xarid';
    await tg.send(channel, `🛍 <b>${tg.escHtml(order.product.name)}</b> — ${what}\n💰 ${fmt(p.kind === 'rent' ? order.quote.total : order.price)} so'm`);
  }
  return { ...res, order, orderError };
}

/* ---------- bank messages ---------- */
/**
 * text: the bank bot message, date: when Telegram got it (ms), source: 'userbot' | 'forward'.
 * Returns { status: 'matched' | 'unmatched' | 'ignored' | 'duplicate' | 'old', ... }
 */
async function processBankMessage({ text, date, source }) {
  const msgDate = Number(date) || now();
  if (source === 'userbot' && msgDate < await S.num('userbot_since')) return { status: 'old' };
  const parsed = parseBankMessage(text);
  const hash = messageHash(text);
  const card = await cardDigits();
  let reason = null;
  const r = await tx(async () => {
    await lock('bank:' + hash);
    if (await one('SELECT 1 FROM bank_messages WHERE hash=?', [hash])) return { status: 'duplicate' };
    let status = 'unmatched', payment = null;
    if (!parsed.incoming) { status = 'ignored'; reason = 'kirim emas'; }
    else if (card && parsed.card4 && !card.endsWith(parsed.card4)) { status = 'ignored'; reason = 'boshqa karta'; }
    else if (!Number.isInteger(parsed.amount)) reason = "summa tiyinli, buyurtmalar butun so'mda";
    else {
      const c = await all(`SELECT * FROM card_payments WHERE amount=? AND created_at <= ? AND expires_at >= ?
        AND (status IN ${OPEN} OR (status='cancelled' AND cancel_reason='timeout'))`,
      [parsed.amount, msgDate + MATCH_GRACE_MS, msgDate - MATCH_GRACE_MS]);
      if (c.length === 1) { status = 'matched'; payment = c[0]; }
      else reason = c.length ? `${c.length} ta to'lov shu summaga mos` : "mos to'lov topilmadi";
    }
    const ins = await one('INSERT INTO bank_messages (hash,source,text,amount,card4,msg_date,status,payment_id,created_at) VALUES (?,?,?,?,?,?,?,?,?) RETURNING id',
      [hash, source, String(text).slice(0, 2000), parsed.incoming ? Math.round(parsed.amount) : null, parsed.card4, msgDate, status, payment ? payment.id : null, now()]);
    if (status !== 'matched') return { status, reason };
    return { status, settled: await settle(payment.id, source === 'forward' ? 'forward' : 'bank', ins.id) };
  });
  if (r.status === 'matched') return { ...r, ...(await afterPaid(r.settled, source === 'forward' ? 'forward' : 'bank')) };
  if (r.status === 'unmatched') {
    await tg.notifyAdmins(`⚠️ Bank xabari avtomatik tasdiqlanmadi\n➕ ${fmt(parsed.amount)} so'm${parsed.card4 ? ' · ***' + parsed.card4 : ''}\nSabab: ${reason}\n\nOchiq to'lovlar: /kutilmoqda\nQo'lda tasdiqlash: /tolandi TO'LOV_ID`);
  }
  return r;
}

/* ---------- manual paths ---------- */
async function adminConfirm(id) {
  const p = await getPayment(id);
  if (!p) throw new HttpError(404, 'NOT_FOUND', "To'lov topilmadi");
  if (p.status === 'paid') return { already: true, p };
  return afterPaid(await tx(() => settle(p.id, 'admin')), 'admin');
}

async function reject(id, reason = 'rejected') {
  const p = await getPayment(id);
  if (!p) throw new HttpError(404, 'NOT_FOUND', "To'lov topilmadi");
  if (p.status !== 'pending' && p.status !== 'review') return { skipped: true, p };
  const ch = await q("UPDATE card_payments SET status='cancelled', cancel_reason=?, updated_at=? WHERE id=? AND status IN ('pending','review')", [reason, now(), p.id]);
  if (!ch.rowCount) return { skipped: true, p: await getPayment(p.id) };
  if (reason === 'rejected') {
    await notify(p.user_id, "To'lov rad etildi", `#${p.id} · ${fmt(p.amount)} so'm. Savol bo'lsa administratorga yozing.`);
    await tg.send(p.user_id, `❌ To'lov #${p.id} (${fmt(p.amount)} so'm) tasdiqlanmadi. Savol bo'lsa administratorga yozing.`);
  }
  return { p: await getPayment(p.id) };
}

async function cancelByUser(userId, id) {
  const p = await getPayment(id);
  if (!p || p.user_id !== userId) throw new HttpError(404, 'NOT_FOUND', "To'lov topilmadi");
  if (p.status !== 'pending') throw new HttpError(409, 'NOT_PENDING', "Bu to'lovni bekor qilib bo'lmaydi");
  await q("UPDATE card_payments SET status='cancelled', cancel_reason='user', updated_at=? WHERE id=? AND status='pending'", [now(), p.id]);
  return publicPayment(await getPayment(p.id));
}

/** Client uploaded a receipt: payment goes to review, admins get the photo with ✅ / ❌ buttons. */
async function attachReceipt(userId, id, buf, mime) {
  await expirePayments();
  const p = await getPayment(id);
  if (!p || p.user_id !== userId) throw new HttpError(404, 'NOT_FOUND', "To'lov topilmadi");
  if (p.status !== 'pending' && p.status !== 'review') throw new HttpError(409, 'NOT_PENDING', "Bu to'lov uchun chek yuklab bo'lmaydi");
  if (!buf || !buf.length) throw new HttpError(400, 'NO_FILE', 'Rasm yuborilmadi');
  if (!config.adminIds.length) throw new HttpError(503, 'NO_ADMIN', 'Administrator sozlanmagan');
  const u = (await one('SELECT username, first_name FROM users WHERE id=?', [userId])) || {};
  const prod = p.product_id ? await one('SELECT name FROM products WHERE id=?', [p.product_id]) : null;
  const what = p.kind === 'topup' ? "balans to'ldirish" : p.kind === 'service' ? svc().describe(p.details).title : (prod ? prod.name : '') + (p.kind === 'rent' ? ` · ${p.days} kun ijara` : '');
  const caption = `🧾 Chek · to'lov #${p.id}\n${fmt(p.amount)} so'm · ${what}\nuser ${userId} @${u.username || '-'} ${u.first_name || ''}`;
  const keyboard = { inline_keyboard: [[{ text: '✅ Tasdiqlash', callback_data: `cp:ok:${p.id}` }, { text: '❌ Rad etish', callback_data: `cp:no:${p.id}` }]] };
  let fileId = null;
  for (const admin of config.adminIds) {
    try {
      const m = await tg.sendPhoto(admin, fileId || { buf, mime }, { caption, reply_markup: keyboard });
      if (!fileId && m && m.photo && m.photo.length) fileId = m.photo[m.photo.length - 1].file_id;
    } catch (e) { console.warn('receipt to admin failed', admin, e.message); }
  }
  if (!fileId) throw new HttpError(502, 'RECEIPT_NOT_SENT', "Chekni administratorga yuborib bo'lmadi. Qayta urinib ko'ring.");
  await q("UPDATE card_payments SET status='review', receipt_file_id=?, updated_at=? WHERE id=? AND status IN ('pending','review')", [fileId, now(), p.id]);
  await notify(userId, 'Chek yuborildi', `#${p.id} tekshirilmoqda`);
  return publicPayment(await getPayment(p.id));
}

/** pending + time is up -> cancelled. Receipts under review wait for the admin. */
async function expirePayments() {
  const due = await all("UPDATE card_payments SET status='cancelled', cancel_reason='timeout', updated_at=? WHERE status='pending' AND expires_at < ? RETURNING id, user_id, amount", [now(), now()]);
  for (const p of due) await notify(p.user_id, "To'lov vaqti tugadi", `#${p.id} · ${fmt(p.amount)} so'm bekor qilindi`);
  return due.length;
}

async function userPayments(userId) {
  return Promise.all((await all('SELECT * FROM card_payments WHERE user_id=? ORDER BY id DESC LIMIT 20', [userId])).map(publicPayment));
}
const openPayments = () => all(`SELECT * FROM card_payments WHERE status IN ${OPEN} ORDER BY id LIMIT 40`);

module.exports = {
  parseBankMessage, messageHash, processBankMessage, createPayment, publicPayment, getPayment, adminConfirm, reject,
  cancelByUser, attachReceipt, expirePayments, userPayments, openPayments, cardEnabled, formatCard, cardDigits,
};
