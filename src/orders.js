// Purchase / rent core. Used by the API (paid from balance) and by card payments (after the money arrived).
// Functions that change data must be called inside tx().
const { q, one, move, notify, now } = require('./db');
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

const addXp = (userId, xp) => (xp > 0 ? q('UPDATE users SET xp = xp + ? WHERE id=?', [xp, userId]) : null);
const activeProduct = (id) => (Number.isSafeInteger(Number(id)) ? one('SELECT * FROM products WHERE id=? AND active', [Number(id)]) : null);
const purchasePrice = (u, p) => (isVip(u) ? Math.round(p.price * (1 - VIP_PURCHASE_DISCOUNT)) : p.price);

/** Validates a purchase and returns the price and the cleaned input, without changing anything. */
function checkPurchase(u, p, input) {
  if (!p) throw new HttpError(404, 'NOT_FOUND', 'Mahsulot topilmadi');
  if (p.stock <= 0) throw new HttpError(409, 'OUT_OF_STOCK', 'Bu mahsulot tugagan');
  let inp = null;
  if (p.needs_input === 'player_id') {
    inp = String(input || '').trim();
    if (!/^[0-9]{5,15}$/.test(inp)) throw new HttpError(400, 'BAD_INPUT', "O'yinchi ID 5–15 ta raqamdan iborat bo'lishi kerak");
  } else if (p.needs_input === 'email') {
    inp = String(input || '').trim().toLowerCase();
    if (!/^[^\s@]{1,64}@[^\s@]{1,190}\.[a-z]{2,24}$/.test(inp)) throw new HttpError(400, 'BAD_INPUT', "Email manzil noto'g'ri");
  }
  return { price: purchasePrice(u, p), input: inp };
}

async function doPurchase(u, p, input) {
  const { price, input: inp } = checkPurchase(u, p, input);
  const t = now();
  const { id: orderId } = await one("INSERT INTO orders (user_id,product_id,kind,amount,status,input,created_at,updated_at) VALUES (?,?,'purchase',?,'pending',?,?,?) RETURNING id",
    [u.id, p.id, price, inp, t, t]);
  const balance = await move(u.id, -price, 'purchase', 'order:' + orderId, p.name);
  const upd = await q('UPDATE products SET stock = stock - 1, popularity = popularity + 1 WHERE id=? AND stock > 0', [p.id]);
  if (!upd.rowCount) throw new HttpError(409, 'OUT_OF_STOCK', 'Bu mahsulot tugagan');
  await addXp(u.id, xpForSpend(price));
  await notify(u.id, 'Buyurtma qabul qilindi', `#${orderId} · ${p.name} — yetkazilmoqda`);
  const label = p.needs_input === 'email' ? 'Email' : "O'yinchi ID";
  const adminText = `🛒 Yangi buyurtma #${orderId}\n${p.name} · ${fmt(price)} so'm\nuser ${u.id} @${u.username || '-'}${inp ? `\n${label}: ${inp}` : ''}\n\nYetkazgach: /done ${orderId}`;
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

const activeRents = async (productId) => (await one("SELECT COUNT(*) n FROM orders WHERE product_id=? AND kind='rent' AND status='active'", [productId])).n;
async function checkRentAvailable(p) {
  if (await activeRents(p.id) >= p.rent_units) throw new HttpError(409, 'NOT_AVAILABLE', "Hozir bo'sh nusxa yo'q. Keyinroq urinib ko'ring.");
}

async function doRent(u, p, days) {
  const quote = rentQuote(u, p, Number(days));
  await q('SELECT id FROM products WHERE id=? FOR UPDATE', [p.id]); // two rents of the last unit wait for each other
  await checkRentAvailable(p);
  const t = now(), ends = t + quote.days * DAY;
  const { id: orderId } = await one("INSERT INTO orders (user_id,product_id,kind,amount,status,days,starts_at,ends_at,created_at,updated_at) VALUES (?,?,'rent',?,'active',?,?,?,?,?) RETURNING id",
    [u.id, p.id, quote.total, quote.days, t, ends, t, t]);
  const balance = await move(u.id, -quote.total, 'rent', 'order:' + orderId, `${p.name} · ${quote.days} kun ijara`);
  await addXp(u.id, xpForSpend(quote.total));
  await notify(u.id, 'Ijara boshlandi', `${p.name} · ${quote.days} kun`);
  const adminText = `🎁 Ijara #${orderId}\n${p.name} · ${quote.days} kun · ${fmt(quote.total)} so'm\nuser ${u.id} @${u.username || '-'}`;
  return { orderId, endsAt: ends, balance, quote, adminText };
}

/** Referrer gets REFERRAL_PERCENT of every real-money top-up (Stars or card). */
async function creditReferral(userId, amount, ref) {
  const u = await one('SELECT referrer_id FROM users WHERE id=?', [userId]);
  if (!u || !u.referrer_id || config.referralPercent <= 0) return 0;
  const bonus = Math.floor((amount * config.referralPercent) / 100);
  if (bonus <= 0) return 0;
  await move(u.referrer_id, bonus, 'referral', ref, "Do'stingiz to'lovidan " + config.referralPercent + '%');
  await notify(u.referrer_id, 'Referal bonus', `+${fmt(bonus)} so'm — do'stingiz hisobini to'ldirdi`);
  return bonus;
}

const getUser = async (id) => {
  const u = await one('SELECT * FROM users WHERE id=?', [id]);
  if (!u) throw new HttpError(404, 'NO_USER', 'Foydalanuvchi topilmadi');
  return u;
};

module.exports = {
  creditReferral, getUser, activeRents,
  DAY, VIP_PURCHASE_DISCOUNT, VIP_RENT_DISCOUNT, RENT_DAYS, xpForSpend, isVip, addXp, fmt,
  activeProduct, purchasePrice, checkPurchase, doPurchase, rentQuote, checkRentAvailable, doRent,
};
