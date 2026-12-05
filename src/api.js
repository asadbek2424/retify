// REST API used by the Mini App. Every money operation runs here, never in the browser.
const crypto = require('crypto');
const express = require('express');
const config = require('./config');
const { q, one, all, tx, move, notify, now } = require('./db');
const { HttpError } = require('./errors');
const { authMiddleware } = require('./auth');
const tg = require('./telegram');
const O = require('./orders');
const cardpay = require('./cardpay');
const services = require('./services/routes');

const r = express.Router();
const fmt = tg.fmt;
const DAY = O.DAY;

/* ---------- rules (one place to tune the economy) ---------- */
// Purchase/rent prices and discounts live in src/orders.js
const { VIP_PURCHASE_DISCOUNT, VIP_RENT_DISCOUNT, RENT_DAYS, xpForSpend, isVip, addXp, rentQuote, getUser } = O;
const SPINS_PER_DAY = 1, VIP_SPINS_PER_DAY = 2;
// Six wheel segments, clockwise from the top. weight = chance; amount in so'm.
const SEGMENTS = [
  { key: 'gift', label: "5 000 so'm", amount: 5000, xp: 0, weight: 2, image: 'gifts/gift-box-hero.png' },
  { key: 'boltcoins', label: "1 000 so'm", amount: 1000, xp: 0, weight: 12, image: 'spin-wheel/prize-boltcoins.png' },
  { key: 'gem', label: "2 000 so'm", amount: 2000, xp: 0, weight: 6, image: 'spin-wheel/prize-gem2.png' },
  { key: 'coins', label: "500 so'm", amount: 500, xp: 0, weight: 25, image: 'spin-wheel/prize-coins.png' },
  { key: 'bolt', label: '+50 XP', amount: 0, xp: 50, weight: 30, image: 'spin-wheel/prize-bolt.png' },
  { key: 'gem-small', label: "300 so'm", amount: 300, xp: 0, weight: 25, image: 'spin-wheel/prize-gem.png' },
];

/* ---------- helpers ---------- */
function level(xp) {
  const lv = Math.floor(Math.sqrt(xp / 100)) + 1;
  return { level: lv, xp, from: 100 * (lv - 1) ** 2, to: 100 * lv ** 2 };
}
function tashkentDay(t = now()) {
  const d = new Date(t + config.timezoneOffsetMin * 6e4);
  return d.toISOString().slice(0, 10);
}
async function spinState(u) {
  const limit = isVip(u) ? VIP_SPINS_PER_DAY : SPINS_PER_DAY;
  const used = (await one('SELECT COUNT(*) n FROM spins WHERE user_id=? AND day=?', [u.id, tashkentDay()])).n;
  return { limit, used, left: Math.max(0, limit - used) };
}
function publicUser(u) {
  return {
    id: u.id, firstName: u.first_name, lastName: u.last_name, username: u.username, photoUrl: u.photo_url,
    balance: u.balance, vip: isVip(u), vipUntil: u.vip_until || null, level: level(u.xp), notifyRent: !!u.notify_rent,
  };
}
async function productOut(p, u) {
  const rents = p.rent_day ? await O.activeRents(p.id) : 0;
  const vip = u && isVip(u);
  return {
    id: p.id, type: p.type, name: p.name, description: p.description, category: p.category, image: p.image,
    price: p.price, vipPrice: vip ? Math.round(p.price * (1 - VIP_PURCHASE_DISCOUNT)) : null, oldPrice: p.old_price,
    rentDay: p.rent_day, inStock: p.stock, rentAvailable: p.rent_day ? Math.max(0, p.rent_units - rents) : 0,
    isNew: !!p.is_new, isPopular: p.popularity >= 75, isSale: !!p.old_price && p.old_price > p.price, needsInput: p.needs_input,
  };
}
const productsOut = (rows, u) => Promise.all(rows.map((p) => productOut(p, u)));

/* ---------- idempotency: same Idempotency-Key => same answer, operation runs once ---------- */
function idempotent(handler) {
  return async (req, res, next) => {
    const key = req.get('idempotency-key');
    if (!key || key.length > 80) return next(new HttpError(400, 'NO_IDEMPOTENCY_KEY', "So'rov kaliti yo'q"));
    // reserve the key first so a parallel duplicate gets 409 instead of running twice
    const ins = await q('INSERT INTO idem (user_id,key,status,body,created_at) VALUES (?,?,0,\'\',?) ON CONFLICT DO NOTHING', [req.userId, key, now()]);
    if (!ins.rowCount) {
      const prev = await one('SELECT status, body FROM idem WHERE user_id=? AND key=?', [req.userId, key]);
      if (prev && prev.status) return res.status(prev.status).type('json').send(prev.body);
      return next(new HttpError(409, 'IN_PROGRESS', "So'rov bajarilmoqda, kuting"));
    }
    try {
      const out = await handler(req);
      const body = JSON.stringify(out);
      await q('UPDATE idem SET status=200, body=? WHERE user_id=? AND key=?', [body, req.userId, key]);
      res.type('json').send(body);
    } catch (err) {
      await q('DELETE FROM idem WHERE user_id=? AND key=?', [req.userId, key]).catch(() => {}); // allow a retry after an error
      next(err);
    }
  };
}

/* ---------- per-user rate limit ---------- */
const hits = new Map();
function rateLimit(req, _res, next) {
  const k = req.userId, t = now(), w = hits.get(k) || [];
  const recent = w.filter((x) => t - x < 10000); recent.push(t); hits.set(k, recent);
  if (recent.length > 60) return next(new HttpError(429, 'TOO_MANY', "Juda ko'p so'rov. Biroz kuting."));
  next();
}
setInterval(() => { const t = now(); for (const [k, w] of hits) if (!w.length || t - w[w.length - 1] > 10000) hits.delete(k); }, 60e3).unref();

/* ================= public config ================= */
r.get('/config', async (_req, res) => res.json({
  botUsername: config.botUsername, supportUsername: config.supportUsername, starRate: config.starRateUzs, referralPercent: config.referralPercent,
  payments: { stars: !!config.botToken, card: await cardpay.cardEnabled() }, rentDays: RENT_DAYS, devAuth: config.devAuth,
}));

r.use(authMiddleware, rateLimit);

/* ================= me / home ================= */
r.get('/me', async (req, res) => {
  const u = await getUser(req.userId);
  const unread = (await one('SELECT COUNT(*) n FROM notifications WHERE user_id=? AND NOT read', [u.id])).n;
  const gifts = (await one("SELECT COUNT(*) n FROM orders o JOIN products p ON p.id=o.product_id WHERE o.user_id=? AND o.kind='purchase' AND p.type='gift' AND o.status IN ('pending','completed')", [u.id])).n;
  res.json({ user: publicUser(u), spin: await spinState(u), unread, myGifts: gifts });
});

r.get('/home', async (req, res) => {
  const u = await getUser(req.userId);
  const banners = await all('SELECT id,title,subtitle,image,target FROM banners WHERE active ORDER BY sort');
  const featured = await productsOut(await all("SELECT * FROM products WHERE active AND type='gift' ORDER BY popularity DESC LIMIT 4"), u);
  res.json({ banners, featured, services: await services.availability() });
});

r.post('/settings', async (req, res) => {
  const v = req.body && req.body.notifyRent;
  if (typeof v !== 'boolean') throw new HttpError(400, 'BAD_INPUT', "Noto'g'ri qiymat");
  await q('UPDATE users SET notify_rent=? WHERE id=?', [v, req.userId]);
  res.json({ ok: true, notifyRent: v });
});

/* ================= catalog ================= */
r.get('/catalog', async (req, res) => {
  const u = await getUser(req.userId);
  const type = ['game', 'sub'].includes(req.query.type) ? req.query.type : 'gift';
  const where = ['active', 'type=?']; const args = [type];
  if (req.query.category) { where.push('category=?'); args.push(String(req.query.category)); }
  if (req.query.q) { where.push('name ILIKE ?'); args.push('%' + String(req.query.q).slice(0, 40).replace(/[%_\\]/g, '\\$&') + '%'); }
  if (req.query.tag === 'new') where.push('is_new');
  if (req.query.tag === 'popular') where.push('popularity>=75');
  if (req.query.tag === 'sale') where.push('old_price IS NOT NULL AND old_price>price');
  if (req.query.rentable === '1') where.push('rent_day IS NOT NULL');
  const order = { available: 'stock DESC, popularity DESC', price_asc: 'price ASC', price_desc: 'price DESC', new: 'is_new DESC, id DESC', popular: 'popularity DESC' }[req.query.sort] || 'sort ASC, id ASC';
  const rows = await all(`SELECT * FROM products WHERE ${where.join(' AND ')} ORDER BY ${order}`, args);
  const categories = await all('SELECT category, COUNT(*) n FROM products WHERE active AND type=? GROUP BY category', [type]);
  res.json({ items: await productsOut(rows, u), categories });
});

r.get('/products/:id', async (req, res) => {
  const p = await O.activeProduct(req.params.id);
  if (!p) throw new HttpError(404, 'NOT_FOUND', 'Mahsulot topilmadi');
  res.json({ product: await productOut(p, await getUser(req.userId)) });
});

/* ================= purchase ================= */
r.post('/purchase', idempotent(async (req) => {
  const { productId, input } = req.body || {};
  const out = await tx(async () => {
    const u = await getUser(req.userId);
    const p = await O.activeProduct(productId);
    const o = await O.doPurchase(u, p, input);
    return { o, u, p };
  });
  tg.notifyAdmins(out.o.adminText);
  const fresh = await one('SELECT * FROM products WHERE id=?', [out.p.id]);
  return { ok: true, orderId: out.o.orderId, status: 'pending', balance: out.o.balance, product: await productOut(fresh, out.u) };
}));

/* ================= rent ================= */
r.get('/rent/quote', async (req, res) => {
  const u = await getUser(req.userId);
  const p = await O.activeProduct(req.query.productId);
  const quote = rentQuote(u, p, Number(req.query.days));
  res.json({ quote, product: await productOut(p, u) });
});
r.post('/rent', idempotent(async (req) => {
  const { productId, days } = req.body || {};
  const o = await tx(async () => O.doRent(await getUser(req.userId), await O.activeProduct(productId), days));
  tg.notifyAdmins(o.adminText);
  return { ok: true, orderId: o.orderId, endsAt: o.endsAt, balance: o.balance, quote: o.quote };
}));

/** Called every minute from server.js */
async function expireRentals() {
  const due = await all(`SELECT o.*, p.name, u.notify_rent FROM orders o JOIN products p ON p.id=o.product_id JOIN users u ON u.id=o.user_id
    WHERE o.kind='rent' AND o.status='active' AND o.ends_at <= ?`, [now()]);
  for (const o of due) {
    const ch = await q("UPDATE orders SET status='expired', updated_at=? WHERE id=? AND status='active'", [now(), o.id]);
    if (!ch.rowCount) continue;
    await notify(o.user_id, 'Ijara tugadi', `${o.name} ijarasi yakunlandi`);
    if (o.notify_rent) tg.send(o.user_id, `⏰ <b>${tg.escHtml(o.name)}</b> ijarasi tugadi. Rahmat!`);
    tg.notifyAdmins(`⏰ Ijara #${o.id} tugadi: ${o.name}, user ${o.user_id}. Sovg'ani qaytarib oling.`);
  }
  return due.length;
}

/* ================= spin (server decides the prize) ================= */
r.get('/spin', async (req, res) => {
  const u = await getUser(req.userId);
  res.json({ ...(await spinState(u)), segments: SEGMENTS.map(({ key, label, image }) => ({ key, label, image: '/assets/rentify/' + image })) });
});
r.post('/spin', idempotent((req) => tx(async () => {
  await q('SELECT id FROM users WHERE id=? FOR UPDATE', [req.userId]); // one spin at a time per user
  const u = await getUser(req.userId);
  const s = await spinState(u);
  if (s.left <= 0) throw new HttpError(429, 'SPIN_LIMIT', "Bugungi aylantirish imkoniyati tugadi. Ertaga qaytib keling!");
  const total = SEGMENTS.reduce((a, x) => a + x.weight, 0);
  let roll = crypto.randomInt(total), idx = 0;
  while (roll >= SEGMENTS[idx].weight) { roll -= SEGMENTS[idx].weight; idx++; }
  const seg = SEGMENTS[idx];
  await q('INSERT INTO spins (user_id,day,segment,amount,xp,created_at) VALUES (?,?,?,?,?,?)', [u.id, tashkentDay(), idx, seg.amount, seg.xp, now()]);
  let balance = u.balance;
  if (seg.amount) balance = await move(u.id, seg.amount, 'spin', 'spin', 'Kundalik spin');
  await addXp(u.id, seg.xp);
  return { ok: true, segment: idx, prize: { key: seg.key, label: seg.label, amount: seg.amount, xp: seg.xp }, balance, ...(await spinState(await getUser(u.id))) };
})));

/* ================= VIP ================= */
r.get('/vip/plans', async (req, res) => {
  const u = await getUser(req.userId);
  const plans = (await all('SELECT id, months, price FROM vip_plans WHERE active ORDER BY months'))
    .map((p) => ({ ...p, perMonth: Math.round(p.price / p.months) }));
  res.json({ plans, vip: isVip(u), vipUntil: u.vip_until || null,
    perks: [`Xaridlarda −${VIP_PURCHASE_DISCOUNT * 100}%`, `Ijarada qo'shimcha −${VIP_RENT_DISCOUNT * 100}%`, `Kuniga ${VIP_SPINS_PER_DAY} ta spin`, 'Profilda VIP belgisi'] });
});
r.post('/vip', idempotent((req) => tx(async () => {
  await q('SELECT id FROM users WHERE id=? FOR UPDATE', [req.userId]);
  const u = await getUser(req.userId);
  const p = await one('SELECT * FROM vip_plans WHERE id=? AND active', [Number((req.body || {}).planId) || 0]);
  if (!p) throw new HttpError(404, 'NOT_FOUND', 'Tarif topilmadi');
  const t = now(), start = Math.max(t, u.vip_until || 0);
  const until = start + p.months * 30 * DAY;
  const o = await one("INSERT INTO orders (user_id,kind,amount,status,days,starts_at,ends_at,created_at,updated_at) VALUES (?,'vip',?,'completed',?,?,?,?,?) RETURNING id",
    [u.id, p.price, p.months * 30, start, until, t, t]);
  const balance = await move(u.id, -p.price, 'vip', 'order:' + o.id, `VIP · ${p.months} oy`);
  await q('UPDATE users SET vip_until=? WHERE id=?', [until, u.id]);
  await addXp(u.id, xpForSpend(p.price));
  await notify(u.id, 'VIP faollashdi', `${new Date(until).toLocaleDateString('ru-RU')} gacha`);
  return { ok: true, vipUntil: until, balance };
})));

/* ================= tasks ================= */
async function taskDone(u, t) {
  if (t.kind === 'first_purchase') {
    return !!(await one("SELECT 1 FROM orders WHERE user_id=? AND kind IN ('purchase','rent') AND status!='cancelled' LIMIT 1", [u.id])
      || await one("SELECT 1 FROM service_orders WHERE user_id=? AND status IN ('processing','completed','partial') LIMIT 1", [u.id]));
  }
  if (t.kind === 'invite') return (await one('SELECT COUNT(*) n FROM users WHERE referrer_id=?', [u.id])).n >= Number(t.target);
  return null; // channel: checked live via Telegram
}
r.get('/tasks', async (req, res) => {
  const u = await getUser(req.userId);
  const claimed = new Set((await all('SELECT task_id FROM task_claims WHERE user_id=?', [u.id])).map((x) => x.task_id));
  const invited = (await one('SELECT COUNT(*) n FROM users WHERE referrer_id=?', [u.id])).n;
  const tasks = await Promise.all((await all('SELECT * FROM tasks WHERE active ORDER BY sort')).map(async (t) => ({
    id: t.id, kind: t.kind, title: t.title, target: t.target, reward: t.reward, xp: t.xp, claimed: claimed.has(t.id),
    ready: t.kind === 'channel' ? null : await taskDone(u, t),
    progress: t.kind === 'invite' ? { value: Math.min(invited, Number(t.target)), max: Number(t.target) } : null,
    link: t.kind === 'channel' ? 'https://t.me/' + String(t.target).replace(/^@/, '') : null,
  })));
  res.json({ tasks });
});
r.post('/tasks/:id/claim', idempotent(async (req) => {
  const u = await getUser(req.userId);
  const t = await one('SELECT * FROM tasks WHERE id=? AND active', [Number(req.params.id) || 0]);
  if (!t) throw new HttpError(404, 'NOT_FOUND', 'Vazifa topilmadi');
  if (await one('SELECT 1 FROM task_claims WHERE user_id=? AND task_id=?', [u.id, t.id])) throw new HttpError(409, 'ALREADY_CLAIMED', 'Mukofot allaqachon olingan');
  let ok;
  if (t.kind === 'channel') {
    const m = await tg.call('getChatMember', { chat_id: t.target, user_id: u.id });
    ok = ['member', 'administrator', 'creator'].includes(m.status) || (m.status === 'restricted' && m.is_member);
  } else ok = await taskDone(u, t);
  if (!ok) throw new HttpError(409, 'NOT_DONE', t.kind === 'channel' ? 'Siz hali kanalga obuna bo\'lmagansiz' : 'Vazifa hali bajarilmagan');
  return tx(async () => {
    const ins = await q('INSERT INTO task_claims (user_id,task_id,created_at) VALUES (?,?,?) ON CONFLICT DO NOTHING', [u.id, t.id, now()]);
    if (!ins.rowCount) throw new HttpError(409, 'ALREADY_CLAIMED', 'Mukofot allaqachon olingan');
    const balance = await move(u.id, t.reward, 'task', 'task:' + t.id, t.title);
    await addXp(u.id, t.xp);
    return { ok: true, reward: t.reward, xp: t.xp, balance };
  });
}));

/* ================= referrals & bonuses ================= */
r.get('/referrals', async (req, res) => {
  const u = await getUser(req.userId);
  const friends = await all('SELECT id, first_name, username, photo_url, created_at FROM users WHERE referrer_id=? ORDER BY created_at DESC LIMIT 100', [u.id]);
  const earned = (await one("SELECT COALESCE(SUM(amount),0) s FROM ledger WHERE user_id=? AND type='referral'", [u.id])).s;
  const link = config.botUsername
    ? (config.webAppShortName ? `https://t.me/${config.botUsername}/${config.webAppShortName}?startapp=ref_${u.id}` : `https://t.me/${config.botUsername}?start=ref_${u.id}`)
    : null;
  res.json({ link, percent: config.referralPercent, invited: friends.length, earned,
    friends: friends.map((f) => ({ name: f.first_name || f.username || 'Foydalanuvchi', username: f.username, photoUrl: f.photo_url, joinedAt: f.created_at })) });
});
r.get('/bonuses', async (req, res) => {
  const rows = await all("SELECT amount, type, note, created_at FROM ledger WHERE user_id=? AND type IN ('spin','task','referral') ORDER BY id DESC LIMIT 100", [req.userId]);
  const spinXp = (await one('SELECT COALESCE(SUM(xp),0) s FROM spins WHERE user_id=?', [req.userId])).s;
  const total = rows.reduce((a, x) => a + x.amount, 0);
  res.json({ total, spinXp, items: rows });
});

/* ================= history & collection ================= */
r.get('/history', async (req, res) => {
  const type = String(req.query.type || 'purchases');
  const uid = req.userId;
  let items;
  if (type === 'purchases') items = await all("SELECT o.id,o.amount,o.status,o.input,o.created_at,p.name,p.image FROM orders o JOIN products p ON p.id=o.product_id WHERE o.user_id=? AND o.kind='purchase' ORDER BY o.id DESC LIMIT 100", [uid]);
  else if (type === 'rentals') items = await all("SELECT o.id,o.amount,o.status,o.days,o.starts_at,o.ends_at,o.created_at,p.name,p.image FROM orders o JOIN products p ON p.id=o.product_id WHERE o.user_id=? AND o.kind='rent' ORDER BY o.id DESC LIMIT 100", [uid]);
  else if (type === 'payments') items = await all('SELECT id,amount,type,note,balance_after,created_at FROM ledger WHERE user_id=? ORDER BY id DESC LIMIT 150', [uid]);
  else if (type === 'services') items = await services.userOrders(uid);
  else throw new HttpError(400, 'BAD_TYPE', "Noto'g'ri tur");
  res.json({ type, items });
});
r.get('/collection', async (req, res) => {
  const items = await all(`SELECT o.id,o.status,o.created_at,p.id product_id,p.name,p.image FROM orders o JOIN products p ON p.id=o.product_id
    WHERE o.user_id=? AND o.kind='purchase' AND p.type='gift' AND o.status IN ('pending','completed') ORDER BY o.id DESC`, [req.userId]);
  const renting = await all(`SELECT o.id,o.ends_at,p.name,p.image FROM orders o JOIN products p ON p.id=o.product_id
    WHERE o.user_id=? AND o.kind='rent' AND o.status='active' ORDER BY o.ends_at`, [req.userId]);
  res.json({ items, renting });
});

/* ================= notifications ================= */
r.get('/notifications', async (req, res) => {
  res.json({ items: await all('SELECT id,title,body,read,created_at FROM notifications WHERE user_id=? ORDER BY id DESC LIMIT 50', [req.userId]) });
});
r.post('/notifications/read', async (req, res) => {
  await q('UPDATE notifications SET read=TRUE WHERE user_id=? AND NOT read', [req.userId]);
  res.json({ ok: true });
});

/* ================= top-up: Telegram Stars (real payment, needs only BOT_TOKEN) ================= */
r.post('/topup/stars', idempotent(async (req) => {
  const stars = Math.round(Number((req.body || {}).stars));
  if (!Number.isFinite(stars) || stars < 10 || stars > 10000) throw new HttpError(400, 'BAD_AMOUNT', '10 dan 10 000 ★ gacha tanlang');
  if (!config.botToken) throw new HttpError(503, 'PAYMENTS_OFF', "To'lov hali sozlanmagan. Administratorga murojaat qiling.");
  const payload = 'rg_' + crypto.randomUUID();
  const amount = stars * config.starRateUzs;
  await q("INSERT INTO payments (user_id,provider,payload,stars,amount,status,created_at) VALUES (?,'stars',?,?,?,'created',?)", [req.userId, payload, stars, amount, now()]);
  const link = await tg.call('createInvoiceLink', {
    title: "Rentify balans", description: `Hisobga ${fmt(amount)} so'm qo'shiladi`, payload, currency: 'XTR',
    prices: [{ label: `${fmt(amount)} so'm`, amount: stars }],
  });
  return { ok: true, link, stars, amount };
}));

/* ================= card payment with a unique amount (auto-confirmed from the bank message) ================= */
const ownPayment = async (req) => {
  const p = await cardpay.getPayment(req.params.id);
  if (!p || p.user_id !== req.userId) throw new HttpError(404, 'NOT_FOUND', "To'lov topilmadi");
  return p;
};
r.post('/card/payments', idempotent(async (req) => ({ ok: true, payment: await cardpay.createPayment(req.userId, req.body || {}) })));
r.get('/card/payments', async (req, res) => { await cardpay.expirePayments(); res.json({ items: await cardpay.userPayments(req.userId) }); });
r.get('/card/payments/:id', async (req, res) => {
  await cardpay.expirePayments();
  res.json({ payment: await cardpay.publicPayment(await ownPayment(req)), balance: (await getUser(req.userId)).balance });
});
r.post('/card/payments/:id/cancel', async (req, res) => res.json({ ok: true, payment: await cardpay.cancelByUser(req.userId, (await ownPayment(req)).id) }));
r.post('/card/payments/:id/receipt', express.raw({ type: ['image/jpeg', 'image/png', 'image/webp'], limit: '6mb' }), async (req, res) => {
  if (!Buffer.isBuffer(req.body)) throw new HttpError(415, 'BAD_FILE', 'Faqat JPG, PNG yoki WEBP rasm');
  const payment = await cardpay.attachReceipt(req.userId, (await ownPayment(req)).id, req.body, req.get('content-type'));
  res.json({ ok: true, payment });
});

/* ================= services: Stars, Premium, SMM (Nakrutka / TG Pro), virtual numbers ================= */
services.mount(r, idempotent);

module.exports = { router: r, expireRentals, SEGMENTS, level, tashkentDay };
