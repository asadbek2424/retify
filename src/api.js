// REST API used by the Mini App. Every money operation runs here, never in the browser.
const crypto = require('crypto');
const express = require('express');
const config = require('./config');
const { db, tx, move, notify, now } = require('./db');
const { HttpError } = require('./errors');
const { authMiddleware } = require('./auth');
const tg = require('./telegram');

const r = express.Router();
const fmt = tg.fmt;
const DAY = 864e5;

/* ---------- rules (one place to tune the economy) ---------- */
const VIP_PURCHASE_DISCOUNT = 0.05;   // VIP: −5% on purchases
const VIP_RENT_DISCOUNT = 0.10;       // VIP: −10% on rent
const SPINS_PER_DAY = 1, VIP_SPINS_PER_DAY = 2;
const RENT_DAYS = [1, 3, 7, 14, 30];
const rentDurationDiscount = (d) => (d >= 30 ? 0.2 : d >= 14 ? 0.15 : d >= 7 ? 0.1 : 0);
// Six wheel segments, clockwise from the top. weight = chance; amount in so'm.
const SEGMENTS = [
  { key: 'gift', label: "5 000 so'm", amount: 5000, xp: 0, weight: 2, image: 'gifts/gift-box-hero.png' },
  { key: 'boltcoins', label: "1 000 so'm", amount: 1000, xp: 0, weight: 12, image: 'spin-wheel/prize-boltcoins.png' },
  { key: 'gem', label: "2 000 so'm", amount: 2000, xp: 0, weight: 6, image: 'spin-wheel/prize-gem2.png' },
  { key: 'coins', label: "500 so'm", amount: 500, xp: 0, weight: 25, image: 'spin-wheel/prize-coins.png' },
  { key: 'bolt', label: '+50 XP', amount: 0, xp: 50, weight: 30, image: 'spin-wheel/prize-bolt.png' },
  { key: 'gem-small', label: "300 so'm", amount: 300, xp: 0, weight: 25, image: 'spin-wheel/prize-gem.png' },
];
const xpForSpend = (soum) => Math.floor(soum / 100);

/* ---------- helpers ---------- */
const isVip = (u) => u.vip_until > now();
function level(xp) {
  const lv = Math.floor(Math.sqrt(xp / 100)) + 1;
  return { level: lv, xp, from: 100 * (lv - 1) ** 2, to: 100 * lv ** 2 };
}
function tashkentDay(t = now()) {
  const d = new Date(t + config.timezoneOffsetMin * 6e4);
  return d.toISOString().slice(0, 10);
}
function getUser(id) {
  const u = db.prepare('SELECT * FROM users WHERE id=?').get(id);
  if (!u) throw new HttpError(404, 'NO_USER', 'Foydalanuvchi topilmadi');
  return u;
}
function spinState(u) {
  const limit = isVip(u) ? VIP_SPINS_PER_DAY : SPINS_PER_DAY;
  const used = db.prepare('SELECT COUNT(*) n FROM spins WHERE user_id=? AND day=?').get(u.id, tashkentDay()).n;
  return { limit, used, left: Math.max(0, limit - used) };
}
function publicUser(u) {
  return {
    id: u.id, firstName: u.first_name, lastName: u.last_name, username: u.username, photoUrl: u.photo_url,
    balance: u.balance, vip: isVip(u), vipUntil: u.vip_until || null, level: level(u.xp), notifyRent: !!u.notify_rent,
  };
}
function productOut(p, u) {
  const activeRents = db.prepare("SELECT COUNT(*) n FROM orders WHERE product_id=? AND kind='rent' AND status='active'").get(p.id).n;
  const vip = u && isVip(u);
  return {
    id: p.id, type: p.type, name: p.name, description: p.description, category: p.category, image: p.image,
    price: p.price, vipPrice: vip ? Math.round(p.price * (1 - VIP_PURCHASE_DISCOUNT)) : null, oldPrice: p.old_price,
    rentDay: p.rent_day, inStock: p.stock, rentAvailable: p.rent_day ? Math.max(0, p.rent_units - activeRents) : 0,
    isNew: !!p.is_new, isPopular: p.popularity >= 75, isSale: !!p.old_price && p.old_price > p.price, needsInput: p.needs_input,
  };
}
function addXp(userId, xp) { if (xp > 0) db.prepare('UPDATE users SET xp = xp + ? WHERE id=?').run(xp, userId); }

/* ---------- idempotency: same Idempotency-Key => same answer, operation runs once ---------- */
function idempotent(handler) {
  return async (req, res, next) => {
    const key = req.get('idempotency-key');
    if (!key || key.length > 80) return next(new HttpError(400, 'NO_IDEMPOTENCY_KEY', "So'rov kaliti yo'q"));
    const prev = db.prepare('SELECT status, body FROM idem WHERE user_id=? AND key=?').get(req.userId, key);
    if (prev) return res.status(prev.status).type('json').send(prev.body);
    // reserve the key first so a parallel duplicate gets 409 instead of running twice
    try { db.prepare('INSERT INTO idem (user_id,key,status,body,created_at) VALUES (?,?,?,?,?)').run(req.userId, key, 0, '', now()); }
    catch { return next(new HttpError(409, 'IN_PROGRESS', "So'rov bajarilmoqda, kuting")); }
    try {
      const out = await handler(req);
      const body = JSON.stringify(out);
      db.prepare('UPDATE idem SET status=200, body=? WHERE user_id=? AND key=?').run(body, req.userId, key);
      res.type('json').send(body);
    } catch (err) {
      db.prepare('DELETE FROM idem WHERE user_id=? AND key=?').run(req.userId, key); // allow a retry after an error
      next(err);
    }
  };
}

/* ---------- per-user rate limit ---------- */
const hits = new Map();
function rateLimit(req, _res, next) {
  const k = req.userId, t = now(), w = hits.get(k) || [];
  const recent = w.filter((x) => t - x < 10000); recent.push(t); hits.set(k, recent);
  if (recent.length > 40) return next(new HttpError(429, 'TOO_MANY', "Juda ko'p so'rov. Biroz kuting."));
  next();
}

/* ================= public config ================= */
r.get('/config', (_req, res) => res.json({
  botUsername: config.botUsername, supportUsername: config.supportUsername, starRate: config.starRateUzs, referralPercent: config.referralPercent,
  payments: { stars: !!config.botToken }, rentDays: RENT_DAYS, devAuth: config.devAuth,
}));

r.use(authMiddleware, rateLimit);

/* ================= me / home ================= */
r.get('/me', (req, res) => {
  const u = getUser(req.userId);
  const unread = db.prepare('SELECT COUNT(*) n FROM notifications WHERE user_id=? AND read=0').get(u.id).n;
  const gifts = db.prepare("SELECT COUNT(*) n FROM orders o JOIN products p ON p.id=o.product_id WHERE o.user_id=? AND o.kind='purchase' AND p.type='gift' AND o.status IN ('pending','completed')").get(u.id).n;
  res.json({ user: publicUser(u), spin: spinState(u), unread, myGifts: gifts });
});

r.get('/home', (req, res) => {
  const u = getUser(req.userId);
  const banners = db.prepare('SELECT id,title,subtitle,image,target FROM banners WHERE active=1 ORDER BY sort').all();
  const featured = db.prepare("SELECT * FROM products WHERE active=1 AND type='gift' ORDER BY popularity DESC LIMIT 4").all().map((p) => productOut(p, u));
  res.json({ banners, featured });
});

r.post('/settings', (req, res) => {
  const v = req.body && req.body.notifyRent;
  if (typeof v !== 'boolean') throw new HttpError(400, 'BAD_INPUT', "Noto'g'ri qiymat");
  db.prepare('UPDATE users SET notify_rent=? WHERE id=?').run(v ? 1 : 0, req.userId);
  res.json({ ok: true, notifyRent: v });
});

/* ================= catalog ================= */
r.get('/catalog', (req, res) => {
  const u = getUser(req.userId);
  const type = req.query.type === 'game' ? 'game' : 'gift';
  const where = ['active=1', 'type=?']; const args = [type];
  if (req.query.category) { where.push('category=?'); args.push(String(req.query.category)); }
  if (req.query.q) { where.push('name LIKE ?'); args.push('%' + String(req.query.q).slice(0, 40) + '%'); }
  if (req.query.tag === 'new') where.push('is_new=1');
  if (req.query.tag === 'popular') where.push('popularity>=75');
  if (req.query.tag === 'sale') where.push('old_price IS NOT NULL AND old_price>price');
  if (req.query.rentable === '1') where.push('rent_day IS NOT NULL');
  const order = { available: 'stock DESC, popularity DESC', price_asc: 'price ASC', price_desc: 'price DESC', new: 'is_new DESC, id DESC', popular: 'popularity DESC' }[req.query.sort] || 'sort ASC, id ASC';
  const rows = db.prepare(`SELECT * FROM products WHERE ${where.join(' AND ')} ORDER BY ${order}`).all(...args);
  const categories = db.prepare('SELECT category, COUNT(*) n FROM products WHERE active=1 AND type=? GROUP BY category').all(type);
  res.json({ items: rows.map((p) => productOut(p, u)), categories });
});

r.get('/products/:id', (req, res) => {
  const p = db.prepare('SELECT * FROM products WHERE id=? AND active=1').get(Number(req.params.id));
  if (!p) throw new HttpError(404, 'NOT_FOUND', 'Mahsulot topilmadi');
  res.json({ product: productOut(p, getUser(req.userId)) });
});

/* ================= purchase ================= */
r.post('/purchase', idempotent((req) => {
  const { productId, input } = req.body || {};
  return tx(() => {
    const u = getUser(req.userId);
    const p = db.prepare('SELECT * FROM products WHERE id=? AND active=1').get(Number(productId));
    if (!p) throw new HttpError(404, 'NOT_FOUND', 'Mahsulot topilmadi');
    if (p.stock <= 0) throw new HttpError(409, 'OUT_OF_STOCK', 'Bu mahsulot tugagan');
    let inp = null;
    if (p.needs_input === 'player_id') {
      inp = String(input || '').trim();
      if (!/^[0-9]{5,15}$/.test(inp)) throw new HttpError(400, 'BAD_INPUT', "O'yinchi ID 5–15 ta raqamdan iborat bo'lishi kerak");
    }
    const price = isVip(u) ? Math.round(p.price * (1 - VIP_PURCHASE_DISCOUNT)) : p.price;
    const t = now();
    const o = db.prepare("INSERT INTO orders (user_id,product_id,kind,amount,status,input,created_at,updated_at) VALUES (?,?,?,?,'pending',?,?,?)")
      .run(u.id, p.id, 'purchase', price, inp, t, t);
    const orderId = Number(o.lastInsertRowid);
    const balance = move(u.id, -price, 'purchase', 'order:' + orderId, p.name);
    db.prepare('UPDATE products SET stock = stock - 1, popularity = popularity + 1 WHERE id=?').run(p.id);
    addXp(u.id, xpForSpend(price));
    notify(u.id, 'Buyurtma qabul qilindi', `#${orderId} · ${p.name} — yetkazilmoqda`);
    queueMicrotask(() => tg.notifyAdmins(`🛒 Yangi buyurtma #${orderId}\n${p.name} · ${fmt(price)} so'm\nuser ${u.id} @${u.username || '-'}${inp ? '\nO\'yinchi ID: ' + inp : ''}\n\nYetkazgach: /done ${orderId}`));
    return { ok: true, orderId, status: 'pending', balance, product: productOut(db.prepare('SELECT * FROM products WHERE id=?').get(p.id), u) };
  });
}));

/* ================= rent ================= */
function rentQuote(u, p, days) {
  if (!p || !p.rent_day) throw new HttpError(404, 'NOT_RENTABLE', 'Bu sovg\'ani ijaraga olib bo\'lmaydi');
  if (!RENT_DAYS.includes(days)) throw new HttpError(400, 'BAD_DAYS', "Muddat noto'g'ri");
  const base = p.rent_day * days;
  const durDisc = rentDurationDiscount(days);
  const vipDisc = isVip(u) ? VIP_RENT_DISCOUNT : 0;
  const total = Math.round((base * (1 - durDisc) * (1 - vipDisc)) / 100) * 100;
  return { days, perDay: p.rent_day, base, durationDiscount: durDisc, vipDiscount: vipDisc, total };
}
r.get('/rent/quote', (req, res) => {
  const u = getUser(req.userId);
  const p = db.prepare('SELECT * FROM products WHERE id=? AND active=1').get(Number(req.query.productId));
  const q = rentQuote(u, p, Number(req.query.days));
  res.json({ quote: q, product: productOut(p, u) });
});
r.post('/rent', idempotent((req) => {
  const { productId, days } = req.body || {};
  return tx(() => {
    const u = getUser(req.userId);
    const p = db.prepare('SELECT * FROM products WHERE id=? AND active=1').get(Number(productId));
    const q = rentQuote(u, p, Number(days));
    const active = db.prepare("SELECT COUNT(*) n FROM orders WHERE product_id=? AND kind='rent' AND status='active'").get(p.id).n;
    if (active >= p.rent_units) throw new HttpError(409, 'NOT_AVAILABLE', "Hozir bo'sh nusxa yo'q. Keyinroq urinib ko'ring.");
    const t = now(), ends = t + q.days * DAY;
    const o = db.prepare("INSERT INTO orders (user_id,product_id,kind,amount,status,days,starts_at,ends_at,created_at,updated_at) VALUES (?,?,'rent',?,'active',?,?,?,?,?)")
      .run(u.id, p.id, q.total, q.days, t, ends, t, t);
    const orderId = Number(o.lastInsertRowid);
    const balance = move(u.id, -q.total, 'rent', 'order:' + orderId, `${p.name} · ${q.days} kun ijara`);
    addXp(u.id, xpForSpend(q.total));
    notify(u.id, 'Ijara boshlandi', `${p.name} · ${q.days} kun`);
    queueMicrotask(() => tg.notifyAdmins(`🎁 Ijara #${orderId}\n${p.name} · ${q.days} kun · ${fmt(q.total)} so'm\nuser ${u.id} @${u.username || '-'}`));
    return { ok: true, orderId, endsAt: ends, balance, quote: q };
  });
}));

/** Called every minute from server.js */
function expireRentals() {
  const due = db.prepare("SELECT o.*, p.name FROM orders o JOIN products p ON p.id=o.product_id WHERE o.kind='rent' AND o.status='active' AND o.ends_at <= ?").all(now());
  for (const o of due) {
    db.prepare("UPDATE orders SET status='expired', updated_at=? WHERE id=? AND status='active'").run(now(), o.id);
    notify(o.user_id, 'Ijara tugadi', `${o.name} ijarasi yakunlandi`);
    tg.send(o.user_id, `⏰ <b>${o.name}</b> ijarasi tugadi. Rahmat!`);
    tg.notifyAdmins(`⏰ Ijara #${o.id} tugadi: ${o.name}, user ${o.user_id}. Sovg'ani qaytarib oling.`);
  }
  return due.length;
}

/* ================= spin (server decides the prize) ================= */
r.get('/spin', (req, res) => {
  const u = getUser(req.userId);
  res.json({ ...spinState(u), segments: SEGMENTS.map(({ key, label, image }) => ({ key, label, image: '/assets/rentify/' + image })) });
});
r.post('/spin', idempotent((req) => tx(() => {
  const u = getUser(req.userId);
  const s = spinState(u);
  if (s.left <= 0) throw new HttpError(429, 'SPIN_LIMIT', "Bugungi aylantirish imkoniyati tugadi. Ertaga qaytib keling!");
  const total = SEGMENTS.reduce((a, x) => a + x.weight, 0);
  let roll = crypto.randomInt(total), idx = 0;
  while (roll >= SEGMENTS[idx].weight) { roll -= SEGMENTS[idx].weight; idx++; }
  const seg = SEGMENTS[idx];
  db.prepare('INSERT INTO spins (user_id,day,segment,amount,xp,created_at) VALUES (?,?,?,?,?,?)').run(u.id, tashkentDay(), idx, seg.amount, seg.xp, now());
  let balance = u.balance;
  if (seg.amount) balance = move(u.id, seg.amount, 'spin', 'spin', 'Kundalik spin');
  addXp(u.id, seg.xp);
  return { ok: true, segment: idx, prize: { key: seg.key, label: seg.label, amount: seg.amount, xp: seg.xp }, balance, ...spinState(getUser(u.id)) };
})));

/* ================= VIP ================= */
r.get('/vip/plans', (req, res) => {
  const u = getUser(req.userId);
  const plans = db.prepare('SELECT id, months, price FROM vip_plans WHERE active=1 ORDER BY months').all()
    .map((p) => ({ ...p, perMonth: Math.round(p.price / p.months) }));
  res.json({ plans, vip: isVip(u), vipUntil: u.vip_until || null,
    perks: [`Xaridlarda −${VIP_PURCHASE_DISCOUNT * 100}%`, `Ijarada qo'shimcha −${VIP_RENT_DISCOUNT * 100}%`, `Kuniga ${VIP_SPINS_PER_DAY} ta spin`, 'Profilda VIP belgisi'] });
});
r.post('/vip', idempotent((req) => tx(() => {
  const u = getUser(req.userId);
  const p = db.prepare('SELECT * FROM vip_plans WHERE id=? AND active=1').get(Number((req.body || {}).planId));
  if (!p) throw new HttpError(404, 'NOT_FOUND', 'Tarif topilmadi');
  const t = now(), start = Math.max(t, u.vip_until || 0);
  const until = start + p.months * 30 * DAY;
  const o = db.prepare("INSERT INTO orders (user_id,kind,amount,status,days,starts_at,ends_at,created_at,updated_at) VALUES (?,'vip',?,'completed',?,?,?,?,?)")
    .run(u.id, p.price, p.months * 30, start, until, t, t);
  const balance = move(u.id, -p.price, 'vip', 'order:' + o.lastInsertRowid, `VIP · ${p.months} oy`);
  db.prepare('UPDATE users SET vip_until=? WHERE id=?').run(until, u.id);
  addXp(u.id, xpForSpend(p.price));
  notify(u.id, 'VIP faollashdi', `${new Date(until).toLocaleDateString('ru-RU')} gacha`);
  return { ok: true, vipUntil: until, balance };
})));

/* ================= tasks ================= */
function taskDone(u, t) {
  if (t.kind === 'first_purchase') return !!db.prepare("SELECT 1 FROM orders WHERE user_id=? AND kind IN ('purchase','rent') AND status!='cancelled'").get(u.id);
  if (t.kind === 'invite') return db.prepare('SELECT COUNT(*) n FROM users WHERE referrer_id=?').get(u.id).n >= Number(t.target);
  return null; // channel: checked live via Telegram
}
r.get('/tasks', (req, res) => {
  const u = getUser(req.userId);
  const claimed = new Set(db.prepare('SELECT task_id FROM task_claims WHERE user_id=?').all(u.id).map((x) => x.task_id));
  const invited = db.prepare('SELECT COUNT(*) n FROM users WHERE referrer_id=?').get(u.id).n;
  const tasks = db.prepare('SELECT * FROM tasks WHERE active=1 ORDER BY sort').all().map((t) => ({
    id: t.id, kind: t.kind, title: t.title, target: t.target, reward: t.reward, xp: t.xp, claimed: claimed.has(t.id),
    ready: t.kind === 'channel' ? null : taskDone(u, t),
    progress: t.kind === 'invite' ? { value: Math.min(invited, Number(t.target)), max: Number(t.target) } : null,
    link: t.kind === 'channel' ? 'https://t.me/' + String(t.target).replace(/^@/, '') : null,
  }));
  res.json({ tasks });
});
r.post('/tasks/:id/claim', idempotent(async (req) => {
  const u = getUser(req.userId);
  const t = db.prepare('SELECT * FROM tasks WHERE id=? AND active=1').get(Number(req.params.id));
  if (!t) throw new HttpError(404, 'NOT_FOUND', 'Vazifa topilmadi');
  if (db.prepare('SELECT 1 FROM task_claims WHERE user_id=? AND task_id=?').get(u.id, t.id)) throw new HttpError(409, 'ALREADY_CLAIMED', 'Mukofot allaqachon olingan');
  let ok;
  if (t.kind === 'channel') {
    const m = await tg.call('getChatMember', { chat_id: t.target, user_id: u.id });
    ok = ['member', 'administrator', 'creator'].includes(m.status) || (m.status === 'restricted' && m.is_member);
  } else ok = taskDone(u, t);
  if (!ok) throw new HttpError(409, 'NOT_DONE', t.kind === 'channel' ? 'Siz hali kanalga obuna bo\'lmagansiz' : 'Vazifa hali bajarilmagan');
  return tx(() => {
    db.prepare('INSERT INTO task_claims (user_id,task_id,created_at) VALUES (?,?,?)').run(u.id, t.id, now()); // PK blocks a 2nd claim
    const balance = move(u.id, t.reward, 'task', 'task:' + t.id, t.title);
    addXp(u.id, t.xp);
    return { ok: true, reward: t.reward, xp: t.xp, balance };
  });
}));

/* ================= referrals & bonuses ================= */
r.get('/referrals', (req, res) => {
  const u = getUser(req.userId);
  const friends = db.prepare('SELECT id, first_name, username, photo_url, created_at FROM users WHERE referrer_id=? ORDER BY created_at DESC LIMIT 100').all(u.id);
  const earned = db.prepare("SELECT COALESCE(SUM(amount),0) s FROM ledger WHERE user_id=? AND type='referral'").get(u.id).s;
  const link = config.botUsername
    ? (config.webAppShortName ? `https://t.me/${config.botUsername}/${config.webAppShortName}?startapp=ref_${u.id}` : `https://t.me/${config.botUsername}?start=ref_${u.id}`)
    : null;
  res.json({ link, percent: config.referralPercent, invited: friends.length, earned,
    friends: friends.map((f) => ({ name: f.first_name || f.username || 'Foydalanuvchi', username: f.username, photoUrl: f.photo_url, joinedAt: f.created_at })) });
});
r.get('/bonuses', (req, res) => {
  const rows = db.prepare("SELECT amount, type, note, created_at FROM ledger WHERE user_id=? AND type IN ('spin','task','referral') ORDER BY id DESC LIMIT 100").all(req.userId);
  const spinXp = db.prepare('SELECT COALESCE(SUM(xp),0) s FROM spins WHERE user_id=?').get(req.userId).s;
  const total = rows.reduce((a, x) => a + x.amount, 0);
  res.json({ total, spinXp, items: rows });
});

/* ================= history & collection ================= */
r.get('/history', (req, res) => {
  const type = String(req.query.type || 'purchases');
  const uid = req.userId;
  let items;
  if (type === 'purchases') items = db.prepare("SELECT o.id,o.amount,o.status,o.input,o.created_at,p.name,p.image FROM orders o JOIN products p ON p.id=o.product_id WHERE o.user_id=? AND o.kind='purchase' ORDER BY o.id DESC LIMIT 100").all(uid);
  else if (type === 'rentals') items = db.prepare("SELECT o.id,o.amount,o.status,o.days,o.starts_at,o.ends_at,o.created_at,p.name,p.image FROM orders o JOIN products p ON p.id=o.product_id WHERE o.user_id=? AND o.kind='rent' ORDER BY o.id DESC LIMIT 100").all(uid);
  else if (type === 'payments') items = db.prepare('SELECT id,amount,type,note,balance_after,created_at FROM ledger WHERE user_id=? ORDER BY id DESC LIMIT 150').all(uid);
  else throw new HttpError(400, 'BAD_TYPE', "Noto'g'ri tur");
  res.json({ type, items });
});
r.get('/collection', (req, res) => {
  const items = db.prepare(`SELECT o.id,o.status,o.created_at,p.id product_id,p.name,p.image FROM orders o JOIN products p ON p.id=o.product_id
    WHERE o.user_id=? AND o.kind='purchase' AND p.type='gift' AND o.status IN ('pending','completed') ORDER BY o.id DESC`).all(req.userId);
  const renting = db.prepare(`SELECT o.id,o.ends_at,p.name,p.image FROM orders o JOIN products p ON p.id=o.product_id
    WHERE o.user_id=? AND o.kind='rent' AND o.status='active' ORDER BY o.ends_at`).all(req.userId);
  res.json({ items, renting });
});

/* ================= notifications ================= */
r.get('/notifications', (req, res) => {
  res.json({ items: db.prepare('SELECT id,title,body,read,created_at FROM notifications WHERE user_id=? ORDER BY id DESC LIMIT 50').all(req.userId) });
});
r.post('/notifications/read', (req, res) => {
  db.prepare('UPDATE notifications SET read=1 WHERE user_id=?').run(req.userId);
  res.json({ ok: true });
});

/* ================= top-up: Telegram Stars (real payment, needs only BOT_TOKEN) ================= */
r.post('/topup/stars', idempotent(async (req) => {
  const stars = Math.round(Number((req.body || {}).stars));
  if (!Number.isFinite(stars) || stars < 10 || stars > 10000) throw new HttpError(400, 'BAD_AMOUNT', '10 dan 10 000 ★ gacha tanlang');
  if (!config.botToken) throw new HttpError(503, 'PAYMENTS_OFF', "To'lov hali sozlanmagan. Administratorga murojaat qiling.");
  const payload = 'rg_' + crypto.randomUUID();
  const amount = stars * config.starRateUzs;
  db.prepare("INSERT INTO payments (user_id,provider,payload,stars,amount,status,created_at) VALUES (?,'stars',?,?,?,'created',?)").run(req.userId, payload, stars, amount, now());
  const link = await tg.call('createInvoiceLink', {
    title: "Rentify balans", description: `Hisobga ${fmt(amount)} so'm qo'shiladi`, payload, currency: 'XTR',
    prices: [{ label: `${fmt(amount)} so'm`, amount: stars }],
  });
  return { ok: true, link, stars, amount };
}));

module.exports = { router: r, expireRentals, SEGMENTS, level, tashkentDay };
