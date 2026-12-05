// Purchase / rent core. Used by the API (paid from balance) and by card payments (after the money arrived).
// Every function here must be called inside tx().
const { db, move, notify, now } = require('./db');
const { HttpError } = require('./errors');
const config = require('./config');

const DAY = 864e5;
const VIP_PURCHASE_DISCOUNT = 0.05;   // VIP: −5% on purchases
const VIP_RENT_DISCOUNT = 0.10;       // VIP: −10% on rent
const RENT_DAYS = [1, 3, 7, 14, 30];
const rentDurationDiscount = (d) => (d >= 30 ? 0.2 : d >= 14 ? 0.15 : d >= 7 ? 0.1 : 0);
const xpForSpend = (soum) => Math.floor(soum / 100);
const isVip = (u) => u.vip_until > now();
const fmt = (n) => Math.round(n).toLocaleString('ru-RU').replace(/,/g, ' ');

function addXp(userId, xp) { if (xp > 0) db.prepare('UPDATE users SET xp = xp + ? WHERE id=?').run(xp, userId); }
const activeProduct = (id) => db.prepare('SELECT * FROM products WHERE id=? AND active=1').get(Number(id));
const purchasePrice = (u, p) => (isVip(u) ? Math.round(p.price * (1 - VIP_PURCHASE_DISCOUNT)) : p.price);

/** Validates a purchase and returns the price and the cleaned input, without changing anything. */
function checkPurchase(u, p, input) {
  if (!p) throw new HttpError(404, 'NOT_FOUND', 'Mahsulot topilmadi');
  if (p.stock <= 0) throw new HttpError(409, 'OUT_OF_STOCK', 'Bu mahsulot tugagan');
  let inp = null;
  if (p.needs_input === 'player_id') {
    inp = String(input || '').trim();
    if (!/^[0-9]{5,15}$/.test(inp)) throw new HttpError(400, 'BAD_INPUT', "O'yinchi ID 5–15 ta raqamdan iborat bo'lishi kerak");
  }
  return { price: purchasePrice(u, p), input: inp };
}

function doPurchase(u, p, input) {
  const { price, input: inp } = checkPurchase(u, p, input);
  const t = now();
  const o = db.prepare("INSERT INTO orders (user_id,product_id,kind,amount,status,input,created_at,updated_at) VALUES (?,?,?,?,'pending',?,?,?)")
    .run(u.id, p.id, 'purchase', price, inp, t, t);
  const orderId = Number(o.lastInsertRowid);
  const balance = move(u.id, -price, 'purchase', 'order:' + orderId, p.name);
  db.prepare('UPDATE products SET stock = stock - 1, popularity = popularity + 1 WHERE id=?').run(p.id);
  addXp(u.id, xpForSpend(price));
  notify(u.id, 'Buyurtma qabul qilindi', `#${orderId} · ${p.name} — yetkazilmoqda`);
  const adminText = `🛒 Yangi buyurtma #${orderId}\n${p.name} · ${fmt(price)} so'm\nuser ${u.id} @${u.username || '-'}${inp ? "\nO'yinchi ID: " + inp : ''}\n\nYetkazgach: /done ${orderId}`;
  return { orderId, price, balance, input: inp, adminText };
}

function rentQuote(u, p, days) {
  if (!p || !p.rent_day) throw new HttpError(404, 'NOT_RENTABLE', 'Bu sovg\'ani ijaraga olib bo\'lmaydi');
  if (!RENT_DAYS.includes(days)) throw new HttpError(400, 'BAD_DAYS', "Muddat noto'g'ri");
  const base = p.rent_day * days;
  const durDisc = rentDurationDiscount(days);
  const vipDisc = isVip(u) ? VIP_RENT_DISCOUNT : 0;
  const total = Math.round((base * (1 - durDisc) * (1 - vipDisc)) / 100) * 100;
  return { days, perDay: p.rent_day, base, durationDiscount: durDisc, vipDiscount: vipDisc, total };
}

function checkRentAvailable(p) {
  const active = db.prepare("SELECT COUNT(*) n FROM orders WHERE product_id=? AND kind='rent' AND status='active'").get(p.id).n;
  if (active >= p.rent_units) throw new HttpError(409, 'NOT_AVAILABLE', "Hozir bo'sh nusxa yo'q. Keyinroq urinib ko'ring.");
}

function doRent(u, p, days) {
  const q = rentQuote(u, p, Number(days));
  checkRentAvailable(p);
  const t = now(), ends = t + q.days * DAY;
  const o = db.prepare("INSERT INTO orders (user_id,product_id,kind,amount,status,days,starts_at,ends_at,created_at,updated_at) VALUES (?,?,'rent',?,'active',?,?,?,?,?)")
    .run(u.id, p.id, q.total, q.days, t, ends, t, t);
  const orderId = Number(o.lastInsertRowid);
  const balance = move(u.id, -q.total, 'rent', 'order:' + orderId, `${p.name} · ${q.days} kun ijara`);
  addXp(u.id, xpForSpend(q.total));
  notify(u.id, 'Ijara boshlandi', `${p.name} · ${q.days} kun`);
  const adminText = `🎁 Ijara #${orderId}\n${p.name} · ${q.days} kun · ${fmt(q.total)} so'm\nuser ${u.id} @${u.username || '-'}`;
  return { orderId, endsAt: ends, balance, quote: q, adminText };
}

/** Referrer gets REFERRAL_PERCENT of every real-money top-up (Stars or card). */
function creditReferral(userId, amount, ref) {
  const u = db.prepare('SELECT referrer_id FROM users WHERE id=?').get(userId);
  if (!u || !u.referrer_id || config.referralPercent <= 0) return 0;
  const bonus = Math.floor((amount * config.referralPercent) / 100);
  if (bonus <= 0) return 0;
  move(u.referrer_id, bonus, 'referral', ref, "Do'stingiz to'lovidan " + config.referralPercent + '%');
  notify(u.referrer_id, 'Referal bonus', `+${fmt(bonus)} so'm — do'stingiz hisobini to'ldirdi`);
  return bonus;
}

module.exports = {
  creditReferral,
  DAY, VIP_PURCHASE_DISCOUNT, VIP_RENT_DISCOUNT, RENT_DAYS, xpForSpend, isVip, addXp, fmt,
  activeProduct, purchasePrice, checkPurchase, doPurchase, rentQuote, checkRentAvailable, doRent,
};
