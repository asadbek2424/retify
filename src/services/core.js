// Service orders: Telegram Stars & Premium (Marketapp + TON), SMM (Nakrutka / TG Pro), virtual numbers.
// Money flow: the client's balance is charged in one transaction together with the order row,
// then the provider is called. If the provider fails, the order is refunded to the balance.
const { q, one, all, tx, move, notify, now } = require('../db');
const { HttpError } = require('../errors');
const S = require('../settings');
const O = require('../orders');
const marketapp = require('./marketapp');
const ton = require('./ton');
const smm = require('./smm');
const sms = require('./sms');

const tg = () => require('../telegram');
const fmt = (n) => Math.round(n).toLocaleString('ru-RU').replace(/,/g, ' ');
const up100 = (x) => Math.max(100, Math.ceil(x / 100) * 100);
const SECTIONS = { nakrutka: 'Nakrutka', tgpro: 'TG Pro' };
const PREMIUM_MONTHS = [3, 6, 12];
const STARS_MIN = 50, STARS_MAX = 100000;
const NUMBER_TTL = 20 * 60e3;   // a number waits this long for the SMS code
const USERNAME = /^[A-Za-z0-9_]{4,32}$/;
const POLL_MS = Number(process.env.SERVICE_POLL_MS || 30000); // server.js polls providers this often

const autoFragment = () => marketapp.configured() && ton.configured();

/* ---------------- prices ---------------- */
async function smmPrice(row, qty) {
  const rate = await S.num('smm_rate_uzs'), mk = await S.num('smm_markup');
  const per1000 = Number(row.rate) * rate * (1 + mk / 100);
  return { per1000: up100(per1000), amount: up100((per1000 * qty) / 1000) };
}

let numCache = { at: 0, list: [] };
async function numberCountries() {
  if (!sms.configured()) return [];
  if (Date.now() - numCache.at < 10 * 60e3 && numCache.list.length) return numCache.list;
  const svc = await S.get('sms_service');
  const [countries, prices] = await Promise.all([sms.countries().catch(() => ({})), sms.prices(svc)]);
  const rate = await S.num('sms_rate_uzs'), mk = await S.num('sms_markup');
  const list = [];
  for (const [cid, byService] of Object.entries(prices || {})) {
    const p = byService && byService[svc];
    if (!p) continue;
    const cost = Number(p.cost ?? p.price), count = Number(p.count ?? p.physicalCount ?? 0);
    if (!(cost > 0) || count <= 0) continue;
    const c = countries[cid] || {};
    list.push({ id: String(cid), name: c.eng || c.rus || `Davlat #${cid}`, count, price: up100(cost * rate * (1 + mk / 100)) });
  }
  list.sort((a, b) => a.price - b.price);
  numCache = { at: Date.now(), list };
  return list;
}

async function availability() {
  const sec = await all('SELECT section, COUNT(*) n FROM smm_services WHERE section IS NOT NULL GROUP BY section');
  const n = Object.fromEntries(sec.map((r) => [r.section, r.n]));
  return {
    stars: true, premium: true, auto: autoFragment(),
    nakrutka: smm.configured() && !!n.nakrutka, tgpro: smm.configured() && !!n.tgpro,
    numbers: sms.configured(), games: true, subs: true,
  };
}

async function prices() {
  return {
    ...(await availability()),
    starsPrice: await S.num('stars_price'), starsMin: STARS_MIN, starsMax: STARS_MAX,
    premium: await Promise.all(PREMIUM_MONTHS.map(async (m) => ({ months: m, price: await S.num('premium_' + m) }))),
  };
}

/* ---------------- describe / quote ---------------- */
function describe(d) {
  d = d || {};
  if (d.service === 'stars') return { title: `${fmt(d.quantity)} Telegram Stars`, to: '@' + d.username };
  if (d.service === 'premium') return { title: `Telegram Premium · ${d.months} oy`, to: '@' + d.username };
  if (d.service === 'smm') return { title: `${d.title || 'SMM xizmat'} · ${fmt(d.quantity)} ta`, to: d.link };
  if (d.service === 'number') return { title: `Virtual raqam · ${d.countryName || d.country}`, to: d.phone ? '+' + d.phone : null };
  return { title: 'Xizmat', to: null };
}

/** Validates a request and prices it. Returns { amount, request } where request is what gets stored. */
async function quote(u, body) {
  const service = String(body.service || '');
  if (service === 'stars' || service === 'premium') {
    const username = marketapp.cleanUsername(body.username);
    if (!USERNAME.test(username)) throw new HttpError(400, 'BAD_USERNAME', "Telegram username noto'g'ri (masalan: @username)");
    if (service === 'stars') {
      const quantity = Math.floor(Number(body.quantity));
      if (!(quantity >= STARS_MIN && quantity <= STARS_MAX)) throw new HttpError(400, 'BAD_QUANTITY', `Stars soni ${STARS_MIN} dan ${fmt(STARS_MAX)} gacha bo'lishi kerak`);
      const amount = Math.ceil(quantity * (await S.num('stars_price')));
      return { amount, request: { service, username, quantity, amount } };
    }
    const months = Number(body.months);
    if (!PREMIUM_MONTHS.includes(months)) throw new HttpError(400, 'BAD_MONTHS', 'Premium muddati 3, 6 yoki 12 oy');
    const amount = await S.num('premium_' + months);
    if (!(amount > 0)) throw new HttpError(503, 'SERVICE_OFF', "Bu xizmat hozir o'chiq");
    return { amount, request: { service, username, months, amount } };
  }
  if (service === 'smm') {
    if (!smm.configured()) throw new HttpError(503, 'SERVICE_OFF', "Bu xizmat hozir o'chiq");
    const row = Number.isSafeInteger(Number(body.serviceId)) && await one('SELECT * FROM smm_services WHERE id=? AND section IS NOT NULL', [Number(body.serviceId)]);
    if (!row) throw new HttpError(404, 'NOT_FOUND', 'Xizmat topilmadi');
    const link = String(body.link || '').trim();
    if (link.length < 3 || link.length > 300 || /\s/.test(link)) throw new HttpError(400, 'BAD_LINK', "Havola noto'g'ri (masalan: https://t.me/kanal yoki @kanal)");
    const quantity = Math.floor(Number(body.quantity));
    if (!(quantity >= row.min && quantity <= row.max)) throw new HttpError(400, 'BAD_QUANTITY', `Miqdor ${fmt(row.min)} dan ${fmt(row.max)} gacha bo'lishi kerak`);
    const { amount } = await smmPrice(row, quantity);
    return { amount, request: { service, serviceId: row.id, title: row.title || row.name, section: row.section, link, quantity, amount } };
  }
  if (service === 'number') {
    if (!sms.configured()) throw new HttpError(503, 'SERVICE_OFF', "Bu xizmat hozir o'chiq");
    const c = (await numberCountries()).find((x) => x.id === String(body.country));
    if (!c) throw new HttpError(404, 'NOT_FOUND', "Bu davlat uchun raqam yo'q");
    return { amount: c.price, request: { service, country: c.id, countryName: c.name, amount: c.price } };
  }
  throw new HttpError(400, 'BAD_SERVICE', "Noto'g'ri xizmat");
}

/* ---------------- orders ---------------- */
function publicOrder(o) {
  const d = o.details || {};
  const desc = describe(d);
  return {
    id: o.id, service: o.service, status: o.status, amount: o.amount, refunded: o.refunded, title: desc.title, to: desc.to,
    username: d.username, quantity: d.quantity, months: d.months, link: d.link, phone: d.phone, code: d.code,
    country: d.countryName, expiresAt: d.expiresAt, error: o.status === 'refunded' || o.status === 'failed' ? o.error : null,
    createdAt: o.created_at, updatedAt: o.updated_at,
  };
}
const getOrder = (id) => (Number.isSafeInteger(Number(id)) ? one('SELECT * FROM service_orders WHERE id=?', [Number(id)]) : null);
const userOrders = async (uid) => (await all('SELECT * FROM service_orders WHERE user_id=? ORDER BY id DESC LIMIT 50', [uid])).map(publicOrder);

async function setDetails(id, patch, fields = {}) {
  const sets = ['details = details || ?::jsonb', 'updated_at=?'], params = [JSON.stringify(patch), now()];
  for (const [k, v] of Object.entries(fields)) { sets.push(`${k}=?`); params.push(v); }
  params.push(id);
  return one(`UPDATE service_orders SET ${sets.join(', ')} WHERE id=? RETURNING *`, params);
}

/** Refunds `amount` (default: what is left) and closes the order. Safe to call twice. */
async function refund(id, { amount, status = 'refunded', reason = '' } = {}) {
  const r = await tx(async () => {
    const o = await one("SELECT * FROM service_orders WHERE id=? AND status IN ('pending','processing') FOR UPDATE", [id]);
    if (!o) return null;
    const back = Math.min(o.amount - o.refunded, amount == null ? o.amount - o.refunded : Math.round(amount));
    const done = await one('UPDATE service_orders SET status=?, refunded=refunded+?, error=?, updated_at=? WHERE id=? RETURNING *', [status, back, reason || null, now(), id]);
    if (back > 0) {
      await move(o.user_id, back, 'refund', 'svc:' + id, `${describe(o.details).title} — qaytarildi`);
      await notify(o.user_id, status === 'partial' ? 'Qisman bajarildi' : 'Pul qaytarildi', `#${id} · +${fmt(back)} so'm balansga${reason ? ' · ' + reason : ''}`);
    }
    return { o: done, back };
  });
  if (r && r.back > 0) await tg().send(r.o.user_id, `↩️ #${id} · ${tg().escHtml(describe(r.o.details).title)}: <b>${fmt(r.back)} so'm</b> balansingizga qaytarildi.${reason ? '\n' + tg().escHtml(reason) : ''}`);
  return r;
}

async function complete(id, patch = {}, text) {
  const o = await one("UPDATE service_orders SET status='completed', details = details || ?::jsonb, updated_at=? WHERE id=? AND status IN ('pending','processing') RETURNING *",
    [JSON.stringify(patch), now(), id]);
  if (!o) return null;
  await notify(o.user_id, 'Buyurtma bajarildi', `#${o.id} · ${describe(o.details).title}`);
  await tg().send(o.user_id, text || `✅ #${o.id} · ${tg().escHtml(describe(o.details).title)} bajarildi.`);
  return o;
}

/**
 * Charges the balance and creates the order, then sends it to the provider.
 * opts.cardPaymentId: the money came by card, charge exactly the amount that was quoted and paid.
 */
async function placeOrder(userId, body, opts = {}) {
  const u = await O.getUser(userId);
  const qt = await quote(u, body);
  const amount = opts.cardPaymentId && Number(body.amount) > 0 ? Number(body.amount) : qt.amount;
  const o = await tx(async () => {
    const t = now();
    const row = await one(`INSERT INTO service_orders (user_id,service,amount,status,details,created_at,updated_at)
      VALUES (?,?,?,'pending',?,?,?) RETURNING *`, [userId, qt.request.service, amount, JSON.stringify({ ...qt.request, amount }), t, t]);
    await move(userId, -amount, 'service', 'svc:' + row.id, describe(row.details).title);
    await O.addXp(userId, O.xpForSpend(amount));
    await notify(userId, 'Buyurtma qabul qilindi', `#${row.id} · ${describe(row.details).title}`);
    return row;
  });
  // Numbers and SMM answer fast: wait, so the client sees the phone / the result right away.
  // Fragment purchases wait for the TON transfer (up to ~1.5 min): run in background.
  if (o.service === 'number' || o.service === 'smm') await execute(o.id).catch((e) => console.error('service execute', o.id, e));
  else execute(o.id).catch((e) => console.error('service execute', o.id, e));
  return (await getOrder(o.id)) || o;
}

async function adminAlert(o, text) {
  const u = (await one('SELECT username FROM users WHERE id=?', [o.user_id])) || {};
  await tg().notifyAdmins(`${text}\n#${o.id} · ${describe(o.details).title} → ${describe(o.details).to || ''}\n${fmt(o.amount)} so'm · user ${o.user_id} @${u.username || '-'}`);
}

async function execute(id) {
  let o = await getOrder(id);
  if (!o || o.status !== 'pending') return o;
  const d = o.details;
  if ((o.service === 'stars' || o.service === 'premium') && !autoFragment()) {
    await adminAlert(o, "⭐ Yangi buyurtma (qo'lda bajariladi: Marketapp/TON sozlanmagan).\nBajargach: /xdone ID · Qaytarish: /xrefund ID");
    return o;
  }
  o = await one("UPDATE service_orders SET status='processing', updated_at=? WHERE id=? AND status='pending' RETURNING *", [now(), id]);
  if (!o) return getOrder(id);
  try {
    if (o.service === 'stars' || o.service === 'premium') {
      let buy;
      try {
        buy = o.service === 'stars' ? await marketapp.buyStars(d.username, d.quantity) : await marketapp.buyPremium(d.username, d.months);
      } catch (e) { return refund(o.id, { reason: e.message.replace(/^Marketapp: /, '') }).then(() => adminAlert(o, '⚠️ Marketapp xatosi: ' + e.message)); }
      try {
        const sent = await ton.send(buy.transaction, await S.num('ton_max_per_order'));
        return complete(o.id, { ton: sent.ton, seqno: sent.seqno }, `✅ ${tg().escHtml(describe(d).title)} → @${tg().escHtml(d.username)} yuborildi. Bir necha daqiqada hisobga tushadi.`);
      } catch (e) {
        if (e.unconfirmed) {
          await setDetails(o.id, { seqno: e.seqno }, { error: e.message });
          return adminAlert(o, `⏳ TON tranzaksiya tasdiqlanmadi, Tonviewer'da tekshiring.\nYetib borgan bo'lsa: /xdone ${o.id} · bo'lmasa: /xrefund ${o.id}`);
        }
        await refund(o.id, { reason: "Texnik sabab, keyinroq urinib ko'ring" });
        return adminAlert(o, '⚠️ TON yuborilmadi: ' + e.message);
      }
    }
    if (o.service === 'smm') {
      const r = await smm.add(d.serviceId, d.link, d.quantity);
      if (!r.order) throw new Error('SMM panel buyurtma raqamini qaytarmadi');
      return setDetails(o.id, {}, { provider_ref: String(r.order) });
    }
    if (o.service === 'number') {
      const r = await sms.getNumber(await S.get('sms_service'), d.country);
      await sms.setStatus(r.id, 1).catch(() => {});
      return setDetails(o.id, { phone: r.phone, expiresAt: now() + NUMBER_TTL }, { provider_ref: r.id });
    }
  } catch (e) {
    await refund(o.id, { reason: e.message.replace(/^(SMM panel|SMS provider): /, '') });
    throw e;
  }
}

/** Number: client gives up before the code came. */
async function cancelNumber(userId, id) {
  const o = await getOrder(id);
  if (!o || o.user_id !== userId || o.service !== 'number') throw new HttpError(404, 'NOT_FOUND', 'Buyurtma topilmadi');
  if (o.status !== 'processing' || o.details.code) throw new HttpError(409, 'NOT_CANCELLABLE', "Bu raqamni bekor qilib bo'lmaydi");
  const r = String(await sms.setStatus(o.provider_ref, 8));
  if (!/ACCESS_CANCEL/.test(r)) throw new HttpError(409, 'NOT_CANCELLABLE', /EARLY/.test(r) ? "Raqamni olgandan keyin 2 daqiqa o'tgach bekor qilish mumkin" : "Provayder bekor qilmadi: " + r.slice(0, 80));
  await refund(o.id, { reason: 'Raqam bekor qilindi' });
  return publicOrder(await getOrder(o.id));
}

/* ---------------- background polling ---------------- */
async function poll() {
  if (smm.configured()) {
    const rows = await all("SELECT * FROM service_orders WHERE service='smm' AND status='processing' AND provider_ref IS NOT NULL AND updated_at < ? ORDER BY updated_at LIMIT 30", [now() - 2 * POLL_MS]);
    for (const o of rows) {
      try {
        const s = await smm.status(o.provider_ref);
        const st = String(s.status || '').toLowerCase();
        if (st === 'completed') await complete(o.id, { remains: 0 });
        else if (st === 'partial') {
          const remains = Math.max(0, Math.min(o.details.quantity, Number(s.remains) || 0));
          await refund(o.id, { amount: Math.floor((o.amount * remains) / o.details.quantity), status: 'partial', reason: `${fmt(remains)} tasi bajarilmadi` });
        } else if (st === 'canceled' || st === 'cancelled' || st === 'refunded' || st === 'fail') await refund(o.id, { reason: 'Panel buyurtmani bekor qildi' });
        else await setDetails(o.id, { panelStatus: s.status, remains: s.remains });
      } catch (e) { console.warn('smm status', o.id, e.message); }
    }
  }
  if (sms.configured()) {
    const rows = await all("SELECT * FROM service_orders WHERE service='number' AND status='processing' AND provider_ref IS NOT NULL ORDER BY id LIMIT 50");
    for (const o of rows) {
      try {
        const s = await sms.getStatus(o.provider_ref);
        if (s.state === 'code') {
          await sms.setStatus(o.provider_ref, 6).catch(() => {});
          await complete(o.id, { code: s.code }, `📩 +${o.details.phone} uchun kod: <code>${tg().escHtml(s.code)}</code>`);
        } else if (s.state === 'cancel') await refund(o.id, { reason: 'Provayder raqamni bekor qildi' });
        else if (now() > (o.details.expiresAt || 0)) {
          await sms.setStatus(o.provider_ref, 8).catch(() => {});
          await refund(o.id, { reason: 'Kod kelmadi, vaqt tugadi' });
        }
      } catch (e) { console.warn('sms status', o.id, e.message); }
    }
  }
}

/* ---------------- admin commands ---------------- */
const ADMIN_HELP = `<b>Xizmatlar (Stars, Premium, Nakrutka, TG Pro, Raqamlar)</b>
/xizmatlar — holat, narxlar, balanslar
/narx stars 230 — 1 ★ narxi (so'm)
/narx premium3 180000 · premium6 · premium12
/narx smm_kurs 12800 · smm_ustama 50 (%)
/narx sms_kurs 140 · sms_ustama 50 (%)
/narx ton_max 50 — bitta buyurtmaga eng ko'p TON
/smm sync — paneldan xizmatlarni yuklash
/smm list [so'z] — panel xizmatlarini qidirish
/smm on ID nakrutka|tgpro [Nomi] — ilovaga chiqarish
/smm off ID — olib tashlash
/xorders — ochiq xizmat buyurtmalari
/xdone ID — qo'lda bajarildi
/xrefund ID — bekor qilish, pulni qaytarish`;

const PRICE_KEYS = { stars: 'stars_price', premium3: 'premium_3', premium6: 'premium_6', premium12: 'premium_12', smm_kurs: 'smm_rate_uzs',
  smm_ustama: 'smm_markup', sms_kurs: 'sms_rate_uzs', sms_ustama: 'sms_markup', ton_max: 'ton_max_per_order' };

async function adminCommand(chat, cmd, a1, a2, rest = []) {
  const send = (t) => tg().send(chat, t);
  const esc = (t) => tg().escHtml(t);
  switch (cmd) {
    case '/xizmatlar': {
      const p = await prices();
      const lines = [
        `<b>Stars</b>: 1 ★ = ${fmt(p.starsPrice)} so'm · <b>Premium</b>: ${p.premium.map((x) => `${x.months} oy ${fmt(x.price)}`).join(', ')}`,
        `Marketapp: ${marketapp.configured() ? 'ulangan' : "yo'q (MARKETAPP_TOKEN)"} · TON: ${ton.configured() ? 'ulangan' : "yo'q (TON_MNEMONIC)"} → ${p.auto ? 'avtomatik' : "qo'lda"}`,
      ];
      if (ton.configured()) { try { const w = await ton.info(); lines.push(`TON hamyon: <code>${w.address}</code> · ${w.balanceTon.toFixed(3)} TON`); } catch (e) { lines.push('TON: ' + esc(e.message)); } }
      if (marketapp.configured()) { try { const pr = await marketapp.starsPrice(1000); lines.push(`Fragment narxi: 1000 ★ = ${pr.ton ?? pr.gram} TON (~$${pr.usd})`); } catch (e) { lines.push('Marketapp: ' + esc(e.message)); } }
      if (smm.configured()) { try { const b = await smm.balance(); lines.push(`SMM panel: ${b.balance} ${b.currency || ''} · kurs ${fmt(await S.num('smm_rate_uzs'))} · ustama ${await S.num('smm_markup')}%`); } catch (e) { lines.push('SMM: ' + esc(e.message)); } }
      else lines.push("SMM panel: yo'q (SMM_API_URL, SMM_API_KEY)");
      lines.push(`Nakrutka: ${p.nakrutka ? 'bor' : "yo'q"} · TG Pro: ${p.tgpro ? 'bor' : "yo'q"}`);
      lines.push(`Raqamlar: ${sms.configured() ? 'ulangan' : "yo'q (SMS_API_URL, SMS_API_KEY)"}`);
      await send(lines.join('\n'));
      return true;
    }
    case '/narx': {
      const key = PRICE_KEYS[String(a1 || '').toLowerCase()];
      const v = Number(a2);
      if (!key || !(v >= 0)) { await send('Foydalanish: /narx ' + Object.keys(PRICE_KEYS).join('|') + ' QIYMAT'); return true; }
      await S.set(key, v);
      numCache.at = 0;
      await send(`✅ ${a1} = ${fmt(v)}`);
      return true;
    }
    case '/smm': {
      if (!smm.configured()) { await send("SMM panel ulanmagan: SMM_API_URL va SMM_API_KEY env qo'shing."); return true; }
      if (a1 === 'sync') {
        const list = await smm.services();
        await tx(async () => {
          for (const s of list) {
            await q(`INSERT INTO smm_services (id,name,category,type,rate,min,max,updated_at) VALUES (?,?,?,?,?,?,?,?)
              ON CONFLICT (id) DO UPDATE SET name=EXCLUDED.name, category=EXCLUDED.category, type=EXCLUDED.type, rate=EXCLUDED.rate,
              min=EXCLUDED.min, max=EXCLUDED.max, updated_at=EXCLUDED.updated_at`,
            [Number(s.service), String(s.name).slice(0, 300), String(s.category || '').slice(0, 200), s.type || null, Number(s.rate), Number(s.min) || 1, Number(s.max) || 1, now()]);
          }
        });
        await send(`✅ ${list.length} ta xizmat yuklandi. Qidirish: /smm list telegram`);
      } else if (a1 === 'list') {
        const word = [a2, ...rest].filter(Boolean).join(' ');
        const rows = await all(`SELECT * FROM smm_services ${word ? 'WHERE name ILIKE ? OR category ILIKE ?' : ''} ORDER BY section NULLS LAST, category, rate LIMIT 30`, word ? ['%' + word + '%', '%' + word + '%'] : []);
        const out = [];
        for (const r of rows) out.push(`${r.section ? '✅' : '▫️'} <b>${r.id}</b> · ${esc(r.name).slice(0, 90)} · ${Number(r.rate)}/1000 → ${fmt((await smmPrice(r, 1000)).per1000)} so'm · ${r.min}–${r.max}`);
        await send(out.join('\n') || "Topilmadi. Avval /smm sync");
      } else if (a1 === 'on') {
        const [section, ...title] = rest;
        if (!Number(a2) || !SECTIONS[section]) { await send('Foydalanish: /smm on ID nakrutka|tgpro [Nomi]'); return true; }
        const r = await one('UPDATE smm_services SET section=?, title=COALESCE(?, title, name) WHERE id=? RETURNING *', [section, title.join(' ') || null, Number(a2)]);
        await send(r ? `✅ ${esc(r.title)} → ${SECTIONS[section]}` : 'Xizmat topilmadi. Avval /smm sync');
      } else if (a1 === 'off') {
        const r = await one('UPDATE smm_services SET section=NULL WHERE id=? RETURNING *', [Number(a2) || 0]);
        await send(r ? `Olib tashlandi: ${esc(r.title || r.name)}` : 'Topilmadi');
      } else await send(ADMIN_HELP);
      return true;
    }
    case '/xorders': {
      const rows = await all("SELECT * FROM service_orders WHERE status IN ('pending','processing') ORDER BY id LIMIT 30");
      await send(rows.length ? rows.map((o) => `#${o.id} · ${o.status} · ${esc(describe(o.details).title)} → ${esc(describe(o.details).to || '')} · ${fmt(o.amount)} so'm`).join('\n') : "Ochiq xizmat buyurtmasi yo'q.");
      return true;
    }
    case '/xdone': {
      const o = await complete(Number(a1) || 0);
      await send(o ? `✅ #${o.id} bajarildi.` : 'Topilmadi yoki allaqachon yopilgan.');
      return true;
    }
    case '/xrefund': {
      const r = await refund(Number(a1) || 0, { reason: [a2, ...rest].filter(Boolean).join(' ') });
      await send(r ? `↩️ #${r.o.id}: ${fmt(r.back)} so'm qaytarildi.` : 'Topilmadi yoki allaqachon yopilgan.');
      return true;
    }
    default: return false;
  }
}

module.exports = {
  POLL_MS, SECTIONS, availability, prices, describe, quote, placeOrder, execute, refund, complete, cancelNumber, poll,
  publicOrder, getOrder, userOrders, numberCountries, smmPrice, adminCommand, ADMIN_HELP,
};
