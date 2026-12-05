// Service pages: Stars, Telegram Premium, SMM (Nakrutka / TG Pro), virtual numbers, service order status.
import { api, newKey } from './api.js';
import {
  A, esc, fmt, som, dateTime, icon, haptic, PrimaryButton, SecondaryButton, StatusTag, LoadingIndicator, EmptyState, ErrorState,
  TopBar, ToastNotification, openSheet, closeSheet, run,
} from './ui.js';
import { store, go } from './main.js';
import { insufficient, cardEnabled, cardButton, startCardPayment, setBalance, copyText } from './pages.js';

const up100 = (x) => Math.max(100, Math.ceil(x / 100) * 100);
const SVC_ICON = { stars: 'services/star.svg', premium: 'categories/premium.png', smm: 'services/rocket.svg', number: 'services/phone.svg' };
export const svcIcon = (o) => A + (o.service === 'smm' && o.section === 'tgpro' ? 'services/tgpro.svg' : SVC_ICON[o.service] || 'categories/bonuses.png');

/** Services shown on the home page (first 9) and on /services (all). */
export function serviceTiles(s = {}) {
  return [
    { key: 'stars', label: 'Stars', sub: `1★ = ${fmt(s.starsPrice || 0)} so'm`, img: 'services/star.svg', to: '/stars', on: s.stars !== false },
    { key: 'premium', label: 'Premium', sub: '3 · 6 · 12 oy', img: 'categories/premium.png', to: '/tgpremium', on: s.premium !== false },
    { key: 'nakrutka', label: 'Nakrutka', sub: "Obunachi, ko'rish, layk", img: 'services/rocket.svg', to: '/smm/nakrutka', on: !!s.nakrutka },
    { key: 'numbers', label: 'Raqamlar', sub: '190+ davlat', img: 'services/phone.svg', to: '/numbers', on: !!s.numbers },
    { key: 'games', label: "O'yinlar", sub: 'PUBG UC, Free Fire', img: 'categories/games.png', to: '/catalog?type=game', on: true },
    { key: 'subs', label: 'Obunalar', sub: 'Notion, Gemini, CapCut', img: 'gifts/sapphire.png', to: '/catalog?type=sub', on: true },
    { key: 'tgpro', label: 'TG Pro', sub: 'Real obunachi va boost', img: 'services/tgpro.svg', to: '/smm/tgpro', on: !!s.tgpro },
    { key: 'tasks', label: 'Vazifalar', sub: 'Bajaring, pul oling', img: 'categories/tasks.png', to: '/tasks', on: true },
    { key: 'gifts', label: "Sovg'alar", sub: 'Sotib olish va ijara', img: 'categories/gifts.png', to: '/catalog?type=gift', on: true },
    { key: 'bonuses', label: 'Bonuslar', sub: "Spin, VIP, do'stlar", img: 'categories/bonuses.png', to: '/bonuses', on: true },
  ];
}
export const ServiceTile = (t) =>
  `<button class="svc pressable hoverable${t.on ? '' : ' soon'}" data-action="${t.on ? 'go:' + t.to : 'svc-soon'}">
    ${t.on ? '' : '<span class="soon-tag">Tez kunda</span>'}<img src="${A}${t.img}" alt=""><b>${esc(t.label)}</b><small>${esc(t.sub)}</small></button>`;
const soon = () => ToastNotification("Bu xizmat tez orada ishga tushadi", 'info');

/* ---------- shared checkout: balance or card ---------- */
export function confirmService(req, { title, to, amount }) {
  const bal = store.me.user.balance, enough = bal >= amount, key = newKey();
  const body = openSheet('Buyurtmani tasdiqlang', `
    <div class="box surface soft">
      <div class="kv"><span>Xizmat</span><b>${esc(title)}</b></div>
      ${to ? `<div class="kv"><span>Kimga</span><b>${esc(to)}</b></div>` : ''}
      <div class="kv"><span>Narx</span><b>${som(amount)}</b></div>
      <div class="kv"><span>Balansingiz</span><b>${som(bal)}</b></div>
      ${enough ? `<div class="kv"><span>To'lovdan keyin</span><b>${som(bal - amount)}</b></div>` : ''}
    </div><div style="height:14px"></div>
    ${enough || !cardEnabled()
      ? PrimaryButton({ label: enough ? "Balansdan to'lash" : 'Tasdiqlash', attrs: 'id="svcOk"' }) + cardButton('svcCard')
      : PrimaryButton({ label: "Karta orqali to'lash", attrs: 'id="svcCard"', iconName: 'card' }) + '<div style="height:10px"></div>' + SecondaryButton({ label: "Hisobni to'ldirish", action: 'go:/wallet', iconName: 'plus' })}`);
  const card = body.querySelector('#svcCard');
  if (card) card.onclick = (e) => startCardPayment(e.currentTarget, { kind: 'service', service: req });
  const ok = body.querySelector('#svcOk');
  if (ok) ok.onclick = (e) => {
    if (store.me.user.balance < amount) return insufficient(amount - store.me.user.balance, title, { kind: 'service', service: req });
    run(e.currentTarget, async () => {
      const r = await api('/services/orders', { method: 'POST', body: req, idem: key, timeout: 40000 });
      setBalance(r.balance);
      closeSheet(true);
      haptic('ok');
      go('/sorder/' + r.order.id);
    }).catch((err) => { if (err.code === 'INSUFFICIENT_FUNDS') insufficient(err.extra.need || amount, title, { kind: 'service', service: req }); });
  };
}

/* ---------- recipient field (Stars / Premium) ---------- */
const recipientField = (service) => {
  const own = store.me.user.username;
  return `<label class="field"><span>Kimga (Telegram username)</span>
    <div class="at-input"><b>@</b><input id="uname" placeholder="username" autocomplete="off" autocapitalize="off" spellcheck="false" maxlength="33"></div>
    <div class="err" id="unameErr"></div></label>
    ${own ? `<div class="chips" style="margin:-4px 0 10px"><button class="chip" data-action="self-user">O'zimga (@${esc(own)})</button></div>` : ''}
    <div id="rcpt" data-service="${service}"></div>`;
};
const readUsername = (root) => {
  const v = root.querySelector('#uname').value.trim().replace(/^@/, '').replace(/^https?:\/\/t\.me\//i, '');
  const err = root.querySelector('#unameErr');
  if (!/^[A-Za-z0-9_]{4,32}$/.test(v)) { err.textContent = "Username 4–32 ta lotin harfi, raqam yoki _ bo'lishi kerak"; haptic('error'); return null; }
  err.textContent = '';
  return v;
};
let rcptSeq = 0;
async function checkRecipient(root) {
  const box = root.querySelector('#rcpt');
  const v = root.querySelector('#uname').value.trim().replace(/^@/, '');
  if (!/^[A-Za-z0-9_]{4,32}$/.test(v)) { box.innerHTML = ''; return; }
  const seq = ++rcptSeq;
  box.innerHTML = '<div class="row rcpt"><span class="mid"><small>Tekshirilmoqda…</small></span></div>';
  try {
    const r = await api('/services/recipient', { method: 'POST', body: { service: box.dataset.service, username: v } });
    if (seq !== rcptSeq) return;
    box.innerHTML = r.checked ? `<div class="row rcpt surface soft"><span class="thumb">${r.photo ? `<img src="${esc(r.photo)}" alt="" referrerpolicy="no-referrer">` : icon('check')}</span><span class="mid"><b>${esc(r.name || '@' + r.username)}</b><small>@${esc(r.username)} · topildi</small></span></div>` : '';
  } catch (e) {
    if (seq === rcptSeq) box.innerHTML = `<div class="row rcpt surface soft bad"><span class="mid"><b>Topilmadi</b><small>${esc(e.message)}</small></span></div>`;
  }
}
function bindRecipient(root) {
  const inp = root.querySelector('#uname');
  let t;
  inp.oninput = () => { clearTimeout(t); t = setTimeout(() => checkRecipient(root), 600); };
}
const recipientActions = {
  'self-user': (_b, _a, ctx) => { ctx.root.querySelector('#uname').value = store.me.user.username; checkRecipient(ctx.root); haptic(); },
};

/* =================================== ALL SERVICES =================================== */
export const servicesPage = {
  nav: '/', back: true,
  async render() {
    const s = await api('/services');
    return `${TopBar({ title: 'Xizmatlar' })}<div class="svc-grid">${serviceTiles(s).map(ServiceTile).join('')}</div>`;
  },
  actions: { 'svc-soon': soon },
};

/* =================================== STARS =================================== */
const PACKS = [50, 100, 250, 500, 1000, 2500];
export const starsPage = {
  nav: '/', back: true,
  async render(ctx) {
    const s = await api('/services');
    ctx.data.s = s; ctx.data.qty = 100;
    return `${TopBar({ title: 'Telegram Stars' })}
    <div class="svc-hero"><img class="float" src="${A}services/star.svg" alt=""><div><b>Stars sotib oling</b><span>Fragment orqali rasmiy yuboriladi${s.auto ? ', odatda 1–5 daqiqada' : ''}</span></div></div>
    ${recipientField('stars')}
    <div class="h2" style="margin-top:12px">Miqdor</div>
    <div class="packs" id="packs">${PACKS.map((n) => `<button class="pack pressable ${n === 100 ? 'on' : ''}" data-action="stars-pack:${n}"><b>${fmt(n)} ★</b><small>${som(n * s.starsPrice)}</small></button>`).join('')}</div>
    <label class="field"><span>Yoki o'zingiz kiriting (${s.starsMin}–${fmt(s.starsMax)})</span><input id="qty" inputmode="numeric" placeholder="Masalan: 750" autocomplete="off"></label>
    <div class="box surface soft"><div class="kv"><span>Jami</span><b id="sum" class="mono">${som(100 * s.starsPrice)}</b></div></div>
    <div class="actions">${PrimaryButton({ label: 'Sotib olish', action: 'stars-buy', iconName: 'star' })}</div>`;
  },
  mount(root, ctx) {
    bindRecipient(root);
    root.querySelector('#qty').oninput = (e) => {
      const n = Math.floor(Number(e.target.value.replace(/\D/g, '')));
      ctx.data.qty = n || 0;
      root.querySelectorAll('.pack').forEach((p) => p.classList.toggle('on', p.dataset.action === 'stars-pack:' + n));
      root.querySelector('#sum').textContent = som(Math.ceil((n || 0) * ctx.data.s.starsPrice));
    };
  },
  actions: {
    ...recipientActions,
    'stars-pack': (_b, n, ctx) => {
      ctx.data.qty = Number(n); ctx.root.querySelector('#qty').value = '';
      ctx.root.querySelectorAll('.pack').forEach((p) => p.classList.toggle('on', p.dataset.action === 'stars-pack:' + n));
      ctx.root.querySelector('#sum').textContent = som(Number(n) * ctx.data.s.starsPrice); haptic();
    },
    'stars-buy': (_b, _a, ctx) => {
      const username = readUsername(ctx.root); if (!username) return;
      const { qty, s } = ctx.data;
      if (!(qty >= s.starsMin && qty <= s.starsMax)) return ToastNotification(`Miqdor ${s.starsMin} dan ${fmt(s.starsMax)} gacha bo'lishi kerak`, 'err');
      confirmService({ service: 'stars', username, quantity: qty }, { title: `${fmt(qty)} Telegram Stars`, to: '@' + username, amount: Math.ceil(qty * s.starsPrice) });
    },
  },
};

/* =================================== TELEGRAM PREMIUM =================================== */
export const tgPremiumPage = {
  nav: '/', back: true,
  async render(ctx) {
    const s = await api('/services');
    ctx.data.plans = s.premium; ctx.data.months = 12;
    const best = s.premium.find((p) => p.months === 12);
    return `${TopBar({ title: 'Telegram Premium' })}
    <div class="svc-hero"><img class="float" src="${A}categories/premium.png" alt=""><div><b>Premium sovg'a qiling</b><span>O'zingizga yoki do'stingizga — Fragment orqali rasmiy</span></div></div>
    ${recipientField('premium')}
    <div class="h2" style="margin-top:12px">Muddat</div>
    <div class="plans-v" id="plans">${s.premium.map((p) => {
      const perMonth = Math.round(p.price / p.months);
      return `<button class="surface soft plan-row pressable ${p.months === 12 ? 'on' : ''}" data-action="prem-plan:${p.months}">
        <span class="radio"></span><span class="mid"><b>${p.months} oy</b><small>${som(perMonth)} / oy</small></span>
        ${p.months === 12 && best ? StatusTag('sale', 'Foydali') : ''}<b class="mono">${som(p.price)}</b></button>`;
    }).join('')}</div>
    <div class="actions">${PrimaryButton({ label: 'Sotib olish', action: 'prem-buy' })}</div>`;
  },
  mount(root) { bindRecipient(root); },
  actions: {
    ...recipientActions,
    'prem-plan': (_b, m, ctx) => { ctx.data.months = Number(m); ctx.root.querySelectorAll('.plan-row').forEach((p) => p.classList.toggle('on', p.dataset.action === 'prem-plan:' + m)); haptic(); },
    'prem-buy': (_b, _a, ctx) => {
      const username = readUsername(ctx.root); if (!username) return;
      const p = ctx.data.plans.find((x) => x.months === ctx.data.months);
      confirmService({ service: 'premium', username, months: p.months }, { title: `Telegram Premium · ${p.months} oy`, to: '@' + username, amount: p.price });
    },
  },
};

/* =================================== SMM: NAKRUTKA / TG PRO =================================== */
export const smmPage = {
  nav: '/', back: true,
  async render(ctx) {
    const section = ctx.params.section;
    const d = await api('/services/smm?section=' + encodeURIComponent(section));
    ctx.data.items = d.items;
    const groups = {};
    for (const it of d.items) (groups[it.category || 'Boshqa'] = groups[it.category || 'Boshqa'] || []).push(it);
    const hero = section === 'tgpro'
      ? `<div class="svc-hero"><img class="float" src="${A}services/tgpro.svg" alt=""><div><b>TG Pro</b><span>Kanal va guruhlar uchun real obunachi, boost va reaksiyalar</span></div></div>`
      : `<div class="svc-hero"><img class="float" src="${A}services/rocket.svg" alt=""><div><b>Nakrutka</b><span>Obunachi, ko'rish, layk — avtomatik, bir necha daqiqada boshlanadi</span></div></div>`;
    return `${TopBar({ title: d.title })}${hero}
    ${d.items.length ? Object.entries(groups).map(([g, list]) => `<div class="h2">${esc(g)}</div><div class="surface soft box">${list.map((it) =>
      `<button class="row pressable smm-row" data-action="smm-open:${it.id}"><span class="mid"><b>${esc(it.title)}</b><small>${fmt(it.min)}–${fmt(it.max)} ta</small></span><span class="price-pill">${som(it.per1000)}<small> / 1000</small></span></button>`).join('')}</div>`).join('')
      : EmptyState({ title: 'Tez kunda', text: "Xizmatlar hali qo'shilmagan.", image: A + (section === 'tgpro' ? 'services/tgpro.svg' : 'services/rocket.svg') })}`;
  },
  actions: {
    'smm-open': (_b, id, ctx) => {
      const it = ctx.data.items.find((x) => String(x.id) === id);
      let qty = Math.max(it.min, Math.min(it.max, 1000));
      const body = openSheet(it.title, `
        <label class="field"><span>Havola (kanal, post yoki profil)</span><input id="link" placeholder="https://t.me/kanal yoki @kanal" autocomplete="off" autocapitalize="off" spellcheck="false"><div class="err" id="linkErr"></div></label>
        <label class="field"><span>Miqdor (${fmt(it.min)}–${fmt(it.max)})</span><input id="sq" inputmode="numeric" value="${qty}" autocomplete="off"><div class="err" id="sqErr"></div></label>
        <div class="box surface soft"><div class="kv"><span>Taxminiy narx</span><b id="est" class="mono">${som(up100((it.per1000 * qty) / 1000))}</b></div></div>
        <div style="height:14px"></div>${PrimaryButton({ label: 'Davom etish', attrs: 'id="smmGo"' })}`);
      body.querySelector('#sq').oninput = (e) => { qty = Math.floor(Number(e.target.value.replace(/\D/g, ''))) || 0; body.querySelector('#est').textContent = som(up100((it.per1000 * qty) / 1000)); };
      body.querySelector('#smmGo').onclick = (e) => {
        const link = body.querySelector('#link').value.trim();
        body.querySelector('#linkErr').textContent = link.length < 3 || /\s/.test(link) ? "Havolani kiriting" : '';
        body.querySelector('#sqErr').textContent = qty < it.min || qty > it.max ? `${fmt(it.min)} dan ${fmt(it.max)} gacha` : '';
        if (body.querySelector('#linkErr').textContent || body.querySelector('#sqErr').textContent) return haptic('error');
        const req = { service: 'smm', serviceId: it.id, link, quantity: qty };
        run(e.currentTarget, async () => { const qt = await api('/services/quote', { method: 'POST', body: req }); confirmService(req, qt); }, { ok: false }).catch(() => {});
      };
    },
  },
};

/* =================================== VIRTUAL NUMBERS =================================== */
export const numbersPage = {
  nav: '/', back: true,
  async render(ctx) {
    const d = await api('/services/numbers');
    ctx.data.items = d.items;
    return `${TopBar({ title: 'Raqamlar' })}
    <div class="svc-hero"><img class="float" src="${A}services/phone.svg" alt=""><div><b>Telegram uchun virtual raqam</b><span>Raqam oling, SMS kod shu yerda ko'rinadi. Kod kelmasa pul qaytadi.</span></div></div>
    <label class="search">${icon('search')}<input id="nq" type="search" placeholder="Davlat nomini qidiring" autocomplete="off"></label>
    <div class="surface soft box" id="nlist"></div>`;
  },
  mount(root, ctx) {
    const draw = (q = '') => {
      const list = ctx.data.items.filter((c) => c.name.toLowerCase().includes(q.toLowerCase()));
      root.querySelector('#nlist').innerHTML = list.length ? list.map((c) => `<button class="row pressable" data-action="num-buy:${c.id}"><span class="mid"><b>${esc(c.name)}</b><small>${fmt(c.count)} ta raqam bor</small></span><span class="price-pill">${som(c.price)}</span></button>`).join('')
        : EmptyState({ title: ctx.data.items.length ? 'Topilmadi' : "Hozir raqam yo'q", text: ctx.data.items.length ? '' : "Keyinroq urinib ko'ring.", image: A + 'services/phone.svg' });
    };
    draw();
    root.querySelector('#nq').oninput = (e) => draw(e.target.value.trim());
  },
  actions: {
    'num-buy': (_b, id, ctx) => {
      const c = ctx.data.items.find((x) => x.id === id);
      confirmService({ service: 'number', country: c.id }, { title: `Virtual raqam · ${c.name}`, to: 'Telegram', amount: c.price });
    },
  },
};

/* =================================== SERVICE ORDER STATUS =================================== */
const ST_TEXT = { pending: 'Kutilmoqda', processing: 'Bajarilmoqda', completed: 'Bajarildi', partial: 'Qisman bajarildi', refunded: 'Pul qaytarildi', failed: 'Xato' };
function orderView(o) {
  const num = o.service === 'number';
  return `
    <div class="center pay-state"><img class="float prize-art" src="${svcIcon(o)}" alt=""><h3>${esc(o.title)}</h3>
      <p>${StatusTag(o.status, ST_TEXT[o.status])}</p></div>
    ${num && o.phone ? `<div class="surface pay-card"><small>Raqam</small><div class="pay-amt mono">+${esc(o.phone)}</div>
      <button class="btn btn-secondary" data-action="copy:+${esc(o.phone)}">${icon('copy')}<span>Nusxalash</span></button></div>
      <div class="surface soft box code-box">${o.code ? `<small>SMS kod</small><div class="code mono">${esc(o.code)}</div><button class="btn btn-secondary" data-action="copy:${esc(o.code)}">${icon('copy')}<span>Kodni nusxalash</span></button>`
        : o.status === 'processing' ? `<small>Kod kutilmoqda… Telegram ilovasida shu raqamni kiriting.</small>${LoadingIndicator()}` : ''}</div>` : ''}
    <div class="surface soft box" style="margin-top:12px">
      ${o.to && !num ? `<div class="kv"><span>Kimga</span><b>${esc(o.to)}</b></div>` : ''}
      <div class="kv"><span>Narx</span><b>${som(o.amount)}</b></div>
      ${o.refunded ? `<div class="kv"><span>Qaytarildi</span><b>${som(o.refunded)}</b></div>` : ''}
      ${o.error ? `<div class="kv"><span>Sabab</span><b>${esc(o.error)}</b></div>` : ''}
      <div class="kv"><span>Buyurtma</span><b>#${o.id} · ${dateTime(o.createdAt)}</b></div>
    </div>
    ${o.status === 'pending' && !num ? `<p class="muted small center">Buyurtma navbatda. Bajarilishi bilan bot orqali xabar olasiz.</p>` : ''}
    <div class="actions">
      ${num && o.status === 'processing' && !o.code ? SecondaryButton({ label: 'Raqamni bekor qilish', action: 'num-cancel' }) : ''}
      ${PrimaryButton({ label: 'Xizmatlar tarixi', action: 'go:/history?tab=services' })}
    </div>`;
}
export const serviceOrderPage = {
  nav: '/history', back: true,
  async render(ctx) {
    const { order } = await api('/services/orders/' + encodeURIComponent(ctx.params.id));
    ctx.data.o = order;
    return `${TopBar({ title: 'Buyurtma' })}<div id="ov">${orderView(order)}</div>`;
  },
  mount(root, ctx) {
    const live = () => ['pending', 'processing'].includes(ctx.data.o.status);
    const tick = async () => {
      if (!root.isConnected) return;
      if (live()) {
        try {
          const { order } = await api('/services/orders/' + ctx.data.o.id);
          const changed = order.status !== ctx.data.o.status || order.code !== ctx.data.o.code;
          ctx.data.o = order;
          if (changed && root.isConnected) { root.querySelector('#ov').innerHTML = orderView(order); haptic(order.status === 'completed' ? 'ok' : 'light'); }
        } catch { /* try again */ }
      }
      if (root.isConnected && live()) setTimeout(tick, 4000);
    };
    setTimeout(tick, 4000);
  },
  actions: {
    copy: (_b, text) => copyText(text),
    'num-cancel': (btn, _a, ctx) => run(btn, async () => {
      const r = await api(`/services/orders/${ctx.data.o.id}/cancel`, { method: 'POST' });
      ctx.data.o = r.order; ctx.root.querySelector('#ov').innerHTML = orderView(r.order);
      ToastNotification('Raqam bekor qilindi, pul balansga qaytdi');
    }).catch(() => {}),
  },
};
