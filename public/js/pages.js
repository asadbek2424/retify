// Pages. Each page: { nav, back, render(ctx) -> html, mount?(root, ctx), actions: { name(btn, arg, ctx) } }
import { api, newKey, tg, upload } from './api.js';
import {
  A, esc, fmt, som, dateStr, dateTime, timeLeft, icon, haptic,
  PrimaryButton, SecondaryButton, VipBadge, StatusTag, UserAvatar, BalanceCard, PromoBanner, CategoryCard, GiftCard,
  ProgressBar, LoadingIndicator, EmptyState, ErrorState, TopBar, ToastNotification, openSheet, closeSheet, run, animateBalance,
} from './ui.js';
import { store, refreshMe, go, rerender } from './main.js';
import { serviceTiles, ServiceTile, svcIcon } from './services.js';

const CAT_LABEL = { love: 'Sevgi', luxury: 'Hashamat', classic: 'Klassik', pubg: 'PUBG Mobile', freefire: 'Free Fire', notion: 'Notion', gemini: 'Gemini', capcut: 'CapCut' };
const TYPE_TITLE = { gift: "Sovg'alar", game: "O'yinlar", sub: 'Obunalar' };
const LEDGER_LABEL = { service: 'Xizmat', topup: "Hisob to'ldirish", purchase: 'Xarid', rent: 'Ijara', vip: 'VIP', spin: 'Kundalik spin', task: 'Vazifa', referral: 'Referal bonus', refund: 'Qaytarildi', admin: 'Tuzatish' };
const LEDGER_ICON = { service: 'services/star.svg', topup: 'ui-elements/profile-wallet.png', purchase: 'categories/gifts.png', rent: 'ui-elements/rent-calendar.png', vip: 'categories/premium.png', spin: 'spin-wheel/prize-coins.png', task: 'categories/tasks.png', referral: 'categories/friends.png', refund: 'ui-elements/profile-history.png', admin: 'ui-elements/profile-wallet.png' };

export function setBalance(b) { if (store.me) store.me.user.balance = b; animateBalance(b); }
const openLink = (url) => {
  if (!url) return;
  if (tg && /^https:\/\/t\.me\//.test(url) && tg.openTelegramLink) tg.openTelegramLink(url);
  else if (tg && tg.openLink) tg.openLink(url);
  else window.open(url, '_blank', 'noopener');
};
export async function copyText(text) {
  try { await navigator.clipboard.writeText(text); ToastNotification('Nusxalandi'); }
  catch { ToastNotification("Nusxalab bo'lmadi. Matnni bosib turib nusxalang.", 'err'); }
}
export function insufficient(need, what, cardOrder) {
  const card = cardOrder && cardEnabled();
  const b = openSheet('Balans yetarli emas', `
    <p class="muted" style="margin:0 0 6px">«${esc(what)}» uchun yana <b style="color:#fff">${som(need)}</b> kerak.</p>
    <div class="box surface soft" style="margin:12px 0"><div class="kv"><span>Balansingiz</span><b>${som(store.me.user.balance)}</b></div></div>
    ${card ? PrimaryButton({ label: "Karta orqali to'lash", attrs: 'id="insCard"', iconName: 'card' }) + '<div style="height:10px"></div>' + SecondaryButton({ label: "Hisobni to'ldirish", action: 'go:/wallet', iconName: 'plus' })
    : PrimaryButton({ label: "Hisobni to'ldirish", action: 'go:/wallet', iconName: 'plus' })}`);
  if (card) b.querySelector('#insCard').onclick = (e) => startCardPayment(e.currentTarget, cardOrder);
  haptic('warning');
  return b;
}

/* ---------- card payment (unique amount, confirmed automatically from the bank message) ---------- */
export const cardEnabled = () => !!(store.config && store.config.payments && store.config.payments.card);
export const cardButton = (id) => (cardEnabled() ? `<div style="height:10px"></div>${SecondaryButton({ label: "Karta orqali to'lash", attrs: `id="${id}"`, iconName: 'card' })}` : '');
export function startCardPayment(btn, body) {
  return run(btn, async () => {
    const r = await api('/card/payments', { method: 'POST', body, idem: newKey() });
    go('/pay/' + r.payment.id);
  }, { ok: false }).catch(() => {});
}

/* =================================== HOME =================================== */
export const home = {
  nav: '/', back: false,
  async render() {
    const [me, h, sv] = [store.me, ...(await Promise.all([api('/home'), api('/services').catch(() => ({}))]))];
    const u = me.user, unread = me.unread > 0;
    const tiles = serviceTiles(sv);
    return `
    <header class="home-head">
      <button class="logo-btn" data-action="home-top" aria-label="Rentify bosh sahifa"><img class="li" src="${A}logo/rentify-r.png" alt="">
        <span class="ht"><b>Rentify</b><small>Telegram sovg'alar ijara va savdo platformasi</small></span></button>
      <button class="side bell" data-action="go:/notifications" aria-label="Bildirishnomalar"><img src="${A}ui-elements/bell.png" alt="">${unread ? '<span class="dot"></span>' : ''}</button>
    </header>
    <div class="surface soft welcome">
      <button data-action="go:/profile" aria-label="Profil">${UserAvatar(u)}</button>
      <button class="who" data-action="go:/profile"><small>Xush kelibsiz,</small><b>${esc(u.firstName || u.username || 'Foydalanuvchi')}</b></button>
      <button data-action="go:/premium" class="pressable">${u.vip ? `<span class="vip-badge gold"><img src="${A}badges/vip-crown.png" alt="">VIP Gold</span>` : VipBadge(false)}</button>
    </div>
    <div class="surface balance2">
      <div class="l"><small>Hisobingizdagi balans</small><div class="amt mono" data-balance>${som(u.balance)}</div></div>
      <button class="btn btn-primary btn-sm" data-action="go:/wallet">${icon('plus')}<span>Hisobni to'ldirish</span></button>
      <span class="glow-line"></span>
    </div>
    <button class="surface spin-banner pressable" data-action="go:/spin">
      <span class="t"><b>Kundalik Spin</b>
        <span class="gold-chip">${me.spin.left > 0 ? (me.spin.left > 1 ? `Bugun ${me.spin.left} ta bepul` : 'Kuniga 1 marta bepul') : 'Ertaga yana bepul'}</span>
        <span class="btn btn-primary btn-xs">${me.spin.left > 0 ? 'Hozir aylantirish' : "Natijani ko'rish"}</span></span>
      <img class="float" src="${A}banners/spin-banner-wheel.png" alt="">
    </button>
    <div class="h2">Xizmatlar <a href="#/services" data-action="go:/services">Barchasini ko'rish</a></div>
    <div class="svc-grid">${tiles.slice(0, 9).map(ServiceTile).join('')}</div>
    <button class="surface offer pressable" data-action="go:/catalog?type=gift&tag=sale">
      <span class="t"><b>Maxsus takliflar</b><span>Chegirmalar, aksiyalar va yangi sovg'alar</span></span>
      <img class="float" src="${A}services/megaphone.svg" alt="">
    </button>
    ${h.banners.length ? `<div class="banners">${h.banners.map((b) => PromoBanner({ title: b.title, subtitle: b.subtitle, image: b.image, action: 'target:' + b.target })).join('')}</div>` : ''}
    <div class="h2">Mashhur sovg'alar <a href="#/catalog?type=gift&tag=popular" data-action="go:/catalog?type=gift&tag=popular">Barchasi</a></div>
    <div class="hscroll">${h.featured.map((p, i) => GiftCard(p, { i })).join('')}</div>`;
  },
  actions: {
    'home-top': () => window.scrollTo({ top: 0, behavior: 'smooth' }),
    'svc-soon': () => ToastNotification('Bu xizmat tez orada ishga tushadi', 'info'),
  },
};

/* =================================== CATALOG =================================== */
const catState = { type: 'gift', tag: '', category: '', sort: 'popular', q: '', searchOpen: false };
let catTimer;
async function loadCatalog(root) {
  const grid = root.querySelector('#grid');
  grid.innerHTML = `<div style="grid-column:span 2">${LoadingIndicator()}</div>`;
  const qs = new URLSearchParams({ type: catState.type, sort: catState.sort });
  if (catState.tag) qs.set('tag', catState.tag);
  if (catState.category) qs.set('category', catState.category);
  if (catState.q) qs.set('q', catState.q);
  try {
    const d = await api('/catalog?' + qs);
    const sel = root.querySelector('#catSel');
    if (sel && sel.options.length <= 1) sel.insertAdjacentHTML('beforeend', d.categories.map((c) => `<option value="${esc(c.category)}">${esc(CAT_LABEL[c.category] || c.category)} (${c.n})</option>`).join(''));
    if (sel) sel.value = catState.category;
    grid.innerHTML = d.items.length ? d.items.map((p, i) => GiftCard(p, { i })).join('')
      : `<div style="grid-column:span 2">${EmptyState({ title: 'Hech narsa topilmadi', text: catState.q ? `“${catState.q}” so'rovi bo'yicha natija topilmadi` : "Filtr yoki qidiruvni o'zgartiring." })}</div>`;
  } catch (e) { grid.innerHTML = `<div style="grid-column:span 2">${ErrorState(e, 'cat-reload')}</div>`; }
}
export const catalog = {
  nav: '/catalog', back: false,
  render(ctx) {
    const type = TYPE_TITLE[ctx.query.type] ? ctx.query.type : 'gift';
    if (type !== catState.type) Object.assign(catState, { type, tag: '', category: '', q: '' });
    if (ctx.query.tag !== undefined) catState.tag = ctx.query.tag;
    const tags = [['', 'Barchasi'], ['new', 'Yangi'], ['popular', 'Mashhur'], ['sale', 'Chegirma']];
    return `
    ${TopBar({ title: TYPE_TITLE[type], back: ctx.fromHome, right: `<button class="side" data-action="cat-search" aria-label="Qidiruv">${icon('search')}</button>` })}
    <div class="tabs" role="tablist">${Object.entries(TYPE_TITLE).map(([k, l]) => `<button class="${type === k ? 'on' : ''}" data-action="cat-type:${k}">${l}</button>`).join('')}</div>
    <label class="search" id="searchBar" style="${catState.searchOpen || catState.q ? '' : 'display:none'}">${icon('search')}<input id="q" type="search" placeholder="${type === 'game' ? "O'yin" : type === 'sub' ? 'Obuna' : "Sovg'a"} nomini qidiring" value="${esc(catState.q)}" autocomplete="off" enterkeyhint="search"></label>
    ${type === 'gift' ? `<div class="chips">${tags.map(([k, l]) => `<button class="chip ${catState.tag === k ? 'on' : ''}" data-action="cat-tag:${k}">${l}</button>`).join('')}</div>` : ''}
    <div class="toolbar">
      <select class="select" id="catSel" aria-label="Kategoriya"><option value="">Barcha kategoriyalar</option></select>
      <select class="select" id="sortSel" aria-label="Saralash">
        ${[['popular', 'Mashhur'], ['available', 'Mavjud'], ['price_asc', 'Arzonroq'], ['price_desc', 'Qimmatroq'], ['new', 'Yangi']].map(([k, l]) => `<option value="${k}" ${catState.sort === k ? 'selected' : ''}>${l}</option>`).join('')}
      </select>
    </div>
    <div class="grid" id="grid"></div>`;
  },
  mount(root) {
    loadCatalog(root);
    root.querySelector('#catSel').onchange = (e) => { catState.category = e.target.value; loadCatalog(root); };
    root.querySelector('#sortSel').onchange = (e) => { catState.sort = e.target.value; loadCatalog(root); };
    root.querySelector('#q').oninput = (e) => { clearTimeout(catTimer); catTimer = setTimeout(() => { catState.q = e.target.value.trim(); loadCatalog(root); }, 300); };
  },
  actions: {
    'cat-type': (_b, t) => go('/catalog?type=' + t, { replace: true }),
    'cat-tag': (_b, t, ctx) => { catState.tag = t; ctx.root.querySelectorAll('[data-action^="cat-tag"]').forEach((c) => c.classList.toggle('on', c.dataset.action === 'cat-tag:' + t)); loadCatalog(ctx.root); haptic(); },
    'cat-search': (_b, _a, ctx) => { catState.searchOpen = !catState.searchOpen; const s = ctx.root.querySelector('#searchBar'); s.style.display = catState.searchOpen ? '' : 'none'; if (catState.searchOpen) s.querySelector('input').focus(); else if (catState.q) { catState.q = ''; s.querySelector('input').value = ''; loadCatalog(ctx.root); } },
    'cat-reload': (_b, _a, ctx) => loadCatalog(ctx.root),
  },
};

/* =================================== PRODUCT =================================== */
export const product = {
  nav: '/catalog', back: true,
  async render(ctx) {
    const { product: p } = await api('/products/' + ctx.params.id);
    ctx.data.p = p;
    const tags = [p.isNew && StatusTag('new'), p.isPopular && StatusTag('popular'), p.isSale && StatusTag('sale'), p.vipPrice && StatusTag('vip', 'VIP narx')].filter(Boolean).join(' ');
    const price = p.vipPrice || p.price;
    return `
    ${TopBar({ title: p.type === 'game' ? "O'yin" : p.type === 'sub' ? 'Obuna' : "Sovg'a" })}
    <div class="hero-art" style="margin:4px 0 8px"><img class="float" src="${esc(p.image)}" alt="${esc(p.name)}" style="width:58%"></div>
    <div style="display:flex;gap:6px;flex-wrap:wrap;justify-content:center;margin-bottom:8px">${tags}</div>
    <h2 class="hero-title">${esc(p.name)}</h2>
    <p class="desc center">${esc(p.description)}</p>
    <div class="center"><span class="price-big mono">${som(price)}${p.oldPrice || p.vipPrice ? `<s>${som(p.oldPrice || p.price)}</s>` : ''}</span></div>
    <div class="surface soft box" style="margin-top:16px">
      <div class="kv"><span>Sotuvda</span><b>${p.inStock > 0 ? (p.type !== 'gift' ? 'Mavjud' : p.inStock + ' ta') : 'Tugagan'}</b></div>
      ${p.rentDay ? `<div class="kv"><span>Ijara narxi</span><b>${som(p.rentDay)} / kun</b></div><div class="kv"><span>Ijaraga bo'sh</span><b>${p.rentAvailable > 0 ? p.rentAvailable + ' ta' : 'Hozir band'}</b></div>` : ''}
      <div class="kv"><span>Yetkazish</span><b>${p.needsInput === 'player_id' ? "O'yinchi ID orqali" : p.needsInput === 'email' ? 'E-mail manzilingizga' : 'Telegram profilingizga'}</b></div>
    </div>
    <div class="actions">
      ${PrimaryButton({ label: p.inStock > 0 ? 'Sotib olish' : 'Tugagan', action: 'buy', disabled: p.inStock <= 0 })}
      ${p.rentDay ? SecondaryButton({ label: p.rentAvailable > 0 ? 'Ijaraga olish' : "Ijara uchun bo'sh nusxa yo'q", action: 'rent', disabled: p.rentAvailable <= 0 }) : ''}
    </div>`;
  },
  mount(_root, ctx) { if (ctx.query.rent === '1' && ctx.data.p.rentAvailable > 0) setTimeout(() => rentSheet(ctx.data.p, ctx), 250); },
  actions: {
    buy: (_b, _a, ctx) => buySheet(ctx.data.p, ctx),
    rent: (_b, _a, ctx) => rentSheet(ctx.data.p, ctx),
  },
};

function buySheet(p, ctx) {
  const price = p.vipPrice || p.price;
  const enough = store.me.user.balance >= price;
  const key = newKey(); // one key per confirmation dialog: double taps can't create two orders
  const body = openSheet('Xaridni tasdiqlang', `
    <div class="row"><span class="thumb"><img src="${esc(p.image)}" alt=""></span><span class="mid"><b>${esc(p.name)}</b><small>${p.type === 'game' ? "O'yin valyutasi" : p.type === 'sub' ? 'Obuna' : "Telegram sovg'asi"}</small></span></div>
    ${p.needsInput === 'player_id' ? `<label class="field"><span>O'yinchi ID</span><input id="pid" inputmode="numeric" maxlength="15" placeholder="Masalan: 5123456789" autocomplete="off"><div class="err" id="pidErr"></div></label>` : ''}
    ${p.needsInput === 'email' ? `<label class="field"><span>E-mail (obuna shu manzilga ulanadi)</span><input id="pid" type="email" inputmode="email" maxlength="120" placeholder="siz@gmail.com" autocomplete="email"><div class="err" id="pidErr"></div></label>` : ''}
    <div class="box surface soft"><div class="kv"><span>Narx</span><b>${som(price)}</b></div><div class="kv"><span>Balansingiz</span><b>${som(store.me.user.balance)}</b></div>${enough ? `<div class="kv"><span>Xariddan keyin</span><b>${som(store.me.user.balance - price)}</b></div>` : ''}</div>
    <div style="height:14px"></div>${enough || !cardEnabled()
      ? PrimaryButton({ label: enough ? "Balansdan to'lash" : 'Tasdiqlash', attrs: 'id="confirmBuy"' }) + cardButton('cardBuy')
      : PrimaryButton({ label: "Karta orqali to'lash", attrs: 'id="cardBuy"', iconName: 'card' }) + '<div style="height:10px"></div>' + SecondaryButton({ label: "Hisobni to'ldirish", action: 'go:/wallet', iconName: 'plus' })}`);
  const readInput = () => {
    if (p.needsInput !== 'player_id' && p.needsInput !== 'email') return undefined;
    const v = body.querySelector('#pid').value.trim();
    if (p.needsInput === 'email' && !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(v)) { body.querySelector('#pidErr').textContent = "E-mail manzil noto'g'ri"; haptic('error'); return null; }
    if (p.needsInput === 'player_id' && !/^\d{5,15}$/.test(v)) { body.querySelector('#pidErr').textContent = "ID 5–15 ta raqamdan iborat bo'lishi kerak"; haptic('error'); return null; }
    return v;
  };
  const card = body.querySelector('#cardBuy');
  if (card) card.onclick = (e) => { const input = readInput(); if (input !== null) startCardPayment(e.currentTarget, { kind: 'purchase', productId: p.id, input }); };
  const confirm = body.querySelector('#confirmBuy');
  if (confirm) confirm.onclick = (e) => {
    const input = readInput();
    if (input === null) return;
    if (store.me.user.balance < price) return insufficient(price - store.me.user.balance, p.name, { kind: 'purchase', productId: p.id, input });
    run(e.currentTarget, async () => {
      const r = await api('/purchase', { method: 'POST', body: { productId: p.id, input }, idem: key });
      setBalance(r.balance); store.me.myGifts += p.type === 'gift' ? 1 : 0;
      ctx.data.p = r.product;
      setTimeout(() => {
        openSheet('Xarid qabul qilindi', `<div class="center"><img class="float prize-art" src="${esc(p.image)}" alt=""></div>
          <p class="center" style="margin:0 0 6px"><b>${esc(p.name)}</b></p>
          <p class="center muted" style="margin:0 0 16px">Buyurtma #${r.orderId}. ${p.type === 'gift' ? "Sovg'a kolleksiyangizga qo'shildi va" : 'Buyurtma'} tez orada yetkaziladi, holati «Tarix»da ko'rinadi.</p>
          ${PrimaryButton({ label: p.type === 'gift' ? "Mening sovg'alarim" : 'Xaridlar tarixi', action: p.type === 'gift' ? 'go:/collection' : 'go:/history?tab=purchases' })}`);
        haptic('ok'); refreshMe();
      }, 500);
    }).catch((err) => { if (err.code === 'INSUFFICIENT_FUNDS') insufficient(err.extra.need || price, p.name, { kind: 'purchase', productId: p.id, input }); });
  };
}

function rentSheet(p, ctx) {
  const days = (store.config && store.config.rentDays) || [1, 3, 7, 14, 30];
  let sel = 3, quote = null, key = newKey();
  const body = openSheet(`${p.name} — ijara`, `
    <div class="center"><img class="float" src="${esc(p.image)}" alt="" style="width:110px;margin:0 auto 6px"></div>
    <p class="small muted center" style="margin:0 0 12px">Ijaraga bo'sh: <b style="color:#fff">${p.rentAvailable} ta</b> · ${som(p.rentDay)} / kun</p>
    <div class="chips" id="days" style="margin-bottom:6px">${days.map((d) => `<button class="chip ${d === sel ? 'on' : ''}" data-d="${d}">${d} kun</button>`).join('')}</div>
    <div class="box surface soft" id="qbox">${LoadingIndicator()}</div>
    <div class="total"><span>Jami</span><b id="qtotal" class="mono">—</b></div>
    ${PrimaryButton({ label: 'Ijarani tasdiqlash', attrs: 'id="confirmRent" disabled' })}${cardButton('cardRent')}
    <p class="small muted center" style="margin:10px 0 0">Muddat tugashidan oldin eslatma yuboriladi.</p>`);
  const btn = body.querySelector('#confirmRent');
  async function load() {
    btn.disabled = true; body.querySelector('#qtotal').textContent = '…';
    try {
      const r = await api(`/rent/quote?productId=${p.id}&days=${sel}`);
      quote = r.quote; key = newKey();
      const disc = [quote.durationDiscount && `−${Math.round(quote.durationDiscount * 100)}% muddat`, quote.vipDiscount && `−${Math.round(quote.vipDiscount * 100)}% VIP`].filter(Boolean).join(', ');
      body.querySelector('#qbox').innerHTML = `<div class="kv"><span>${sel} kun × ${som(quote.perDay)}</span><b>${som(quote.base)}</b></div>${disc ? `<div class="kv"><span>Chegirma</span><b style="color:var(--ok)">${disc}</b></div>` : ''}<div class="kv"><span>Tugash sanasi</span><b>${dateStr(Date.now() + sel * 864e5)}</b></div>`;
      body.querySelector('#qtotal').textContent = som(quote.total);
      btn.disabled = r.product.rentAvailable <= 0;
      if (r.product.rentAvailable <= 0) body.querySelector('#qbox').insertAdjacentHTML('beforeend', `<div class="kv"><span>Holat</span><b style="color:var(--err)">Hozir bo'sh nusxa yo'q</b></div>`);
    } catch (e) { body.querySelector('#qbox').innerHTML = `<p class="small" style="color:var(--err)">${esc(e.message)}</p>`; }
  }
  body.querySelector('#days').onclick = (e) => { const c = e.target.closest('[data-d]'); if (!c) return; sel = Number(c.dataset.d); body.querySelectorAll('#days .chip').forEach((x) => x.classList.toggle('on', x === c)); haptic(); load(); };
  const rentOrder = () => ({ kind: 'rent', productId: p.id, days: sel });
  const cardBtn = body.querySelector('#cardRent');
  if (cardBtn) cardBtn.onclick = (e) => { if (quote) startCardPayment(e.currentTarget, rentOrder()); };
  btn.onclick = () => {
    if (!quote) return;
    if (store.me.user.balance < quote.total) return insufficient(quote.total - store.me.user.balance, p.name + ' ijarasi', rentOrder());
    run(btn, async () => {
      const r = await api('/rent', { method: 'POST', body: { productId: p.id, days: sel }, idem: key });
      setBalance(r.balance);
      setTimeout(() => {
        openSheet('Ijara boshlandi', `<div class="center"><img class="float prize-art" src="${esc(p.image)}" alt=""></div>
          <p class="center" style="margin:0 0 4px"><b>${esc(p.name)}</b> · ${r.quote.days} kun</p>
          <p class="center muted" style="margin:0 0 16px">${dateTime(r.endsAt)} gacha faol.</p>${PrimaryButton({ label: 'Faol ijaralarim', action: 'go:/collection' })}`);
        haptic('ok'); refreshMe(); if (ctx.page === product || ctx.page === rent) rerender();
      }, 500);
    }).catch((err) => { if (err.code === 'INSUFFICIENT_FUNDS') insufficient(err.extra.need || quote.total, p.name, rentOrder()); else if (err.code === 'NOT_AVAILABLE') load(); });
  };
  load();
}

/* =================================== RENT =================================== */
export const rent = {
  nav: '/rent', back: false,
  async render() {
    const [{ items }, col] = await Promise.all([api('/catalog?type=gift&rentable=1&sort=popular'), api('/collection')]);
    return `
    ${TopBar({ title: 'Ijara (Rent)', back: false })}
    <div class="hero-art"><img class="float" src="${A}gifts/gift-box-telegram.png" alt=""></div>
    <div class="surface soft" style="padding:18px 14px 14px;margin-top:-26px">
      <h2 class="hero-title">Sovg'ani ijaraga oling</h2>
      <p class="hero-sub" style="margin-bottom:14px">Qisqa muddatli foydalanish uchun eng qulay yechim</p>
      <div class="menu">
        <div class="feature"><img src="${A}ui-elements/rent-calendar.png" alt=""><b>Ijara muddati</b><span>1 kun – 30 kun</span></div>
        <div class="feature"><img src="${A}ui-elements/rent-shield.png" alt=""><b>Xavfsiz va tez</b><span>Avtomatik hisob-kitob</span></div>
        <div class="feature"><img src="${A}ui-elements/rent-bolt.png" alt=""><b>Arzon narx</b><span>7 kundan −10%, 30 kunga −20%</span></div>
      </div>
    </div>
    <div style="margin-top:16px">${PrimaryButton({ label: "Sovg'a tanlash", action: 'rent-pick', iconRight: 'arrow' })}</div>
    ${col.renting.length ? `<div class="h2">Faol ijaralarim</div><div class="surface soft box">${col.renting.map((r) => `<div class="row"><span class="thumb"><img src="${esc(r.image)}" alt=""></span><span class="mid"><b>${esc(r.name)}</b><small>${dateTime(r.ends_at)} gacha</small></span>${StatusTag('active', timeLeft(r.ends_at))}</div>`).join('')}</div>` : ''}
    <div class="h2" id="pick">Ijaraga mavjud sovg'alar</div>
    <div class="grid">${items.length ? items.map((p, i) => GiftCard(p, { mode: 'rent', i })).join('') : `<div style="grid-column:span 2">${EmptyState({ title: "Hozircha ijara uchun sovg'a yo'q" })}</div>`}</div>`;
  },
  actions: { 'rent-pick': () => document.getElementById('pick').scrollIntoView({ behavior: 'smooth' }) },
};

/* =================================== SPIN =================================== */
let wheelAngle = 0;
export const spin = {
  nav: '/', back: true,
  async render(ctx) {
    const s = await api('/spin'); ctx.data.s = s;
    const n = s.segments.length;
    return `
    ${TopBar({ title: 'Kundalik spin' })}
    <div class="wheel-wrap" id="wheel">
      <div class="wheel-ring"></div>
      <div class="wheel-disc" id="disc" style="transform:rotate(${wheelAngle}deg)">
        ${s.segments.map((_, i) => `<i class="div" style="transform:translateX(-50%) rotate(${i * (360 / n) + 180 / n}deg)"></i>`).join('')}
        ${s.segments.map((g, i) => { const a = (i * 360) / n, rad = ((a - 90) * Math.PI) / 180, R = 31; return `<span class="seg" style="left:${50 + R * Math.cos(rad)}%;top:${50 + R * Math.sin(rad)}%;transform:rotate(${a}deg)"><img src="${esc(g.image)}" alt="${esc(g.label)}"></span>`; }).join('')}
      </div>
      <div class="wheel-highlight"></div><div class="wheel-dots" id="dots"></div>
      <img class="wheel-pointer" src="${A}spin-wheel/pointer.png" alt=""><img class="wheel-hub" src="${A}spin-wheel/hub.png" alt="">
    </div>
    <p class="spin-info" id="spinInfo">Aylantirish imkoniyati: <b>${s.left}/${s.limit}</b></p>
    ${PrimaryButton({ label: s.left > 0 ? 'Aylantirish' : 'Ertaga qaytib keling', action: 'spin', iconName: 'refresh', disabled: s.left <= 0, attrs: 'id="spinBtn"' })}
    ${s.left <= 0 ? `<p class="small muted center" style="margin-top:12px">Bugungi limit tugadi. ${store.me.user.vip ? '' : 'VIP bilan kuniga 2 marta aylantirasiz.'}</p>` : ''}
    <div class="h2">Sovrinlar</div>
    <div class="grid" style="grid-template-columns:repeat(3,minmax(0,1fr))">${s.segments.map((g) => `<div class="surface soft center" style="padding:10px 6px"><img src="${esc(g.image)}" alt="" style="width:44px;height:44px;object-fit:contain;margin:0 auto 4px"><span class="small">${esc(g.label)}</span></div>`).join('')}</div>`;
  },
  mount(root) {
    const dots = root.querySelector('#dots'), w = dots.offsetWidth / 2 - 4;
    dots.innerHTML = Array.from({ length: 24 }, (_, i) => `<i style="transform:rotate(${i * 15}deg) translateY(-${w}px)"></i>`).join('');
  },
  actions: {
    spin: (btn, _a, ctx) => {
      const n = ctx.data.s.segments.length;
      run(btn, async () => {
        const r = await api('/spin', { method: 'POST', idem: newKey() });
        // rotate so that segment r.segment ends under the pointer (top)
        const target = (360 - (r.segment * 360) / n) % 360;
        const jitter = (Math.random() - 0.5) * (360 / n) * 0.5;
        const cur = ((wheelAngle % 360) + 360) % 360;
        wheelAngle += 360 * 6 + ((target - cur + 360) % 360) + jitter;
        ctx.root.querySelector('#disc').style.transform = `rotate(${wheelAngle}deg)`;
        haptic('medium');
        await new Promise((res) => setTimeout(res, 4700));
        wheelAngle -= jitter;
        setBalance(r.balance); store.me.spin = { limit: r.limit, used: r.used, left: r.left };
        ctx.root.querySelector('#spinInfo').innerHTML = `Aylantirish imkoniyati: <b>${r.left}/${r.limit}</b>`;
        if (r.left <= 0) { btn.disabled = true; btn.querySelector('span').textContent = 'Ertaga qaytib keling'; }
        openSheet('Tabriklaymiz!', `<div class="center"><img class="float prize-art" src="${esc(ctx.data.s.segments[r.segment].image)}" alt=""></div>
          <p class="center" style="font-size:26px;font-weight:800;color:var(--gold);margin:0 0 6px">${esc(r.prize.label)}</p>
          <p class="center muted" style="margin:0 0 16px">${r.prize.amount ? "Balansingizga qo'shildi." : "XP darajangizga qo'shildi."}</p>${PrimaryButton({ label: 'Ajoyib', action: 'close-sheet' })}`);
        haptic('ok'); refreshMe();
      }).catch(() => {});
    },
  },
};

/* =================================== PREMIUM =================================== */
export const premium = {
  nav: '/', back: true,
  async render(ctx) {
    const d = await api('/vip/plans'); ctx.data.d = d; ctx.data.sel = d.plans[1] ? d.plans[1].id : d.plans[0] && d.plans[0].id;
    return `
    ${TopBar({ title: 'Premium' })}
    <div class="hero-art"><img class="float" src="${A}banners/crown-purple.png" alt="" style="width:56%"></div>
    <h2 class="hero-title">Rentify VIP</h2>
    <p class="hero-sub">${d.vip ? `VIP faol: <b style="color:var(--gold)">${dateStr(d.vipUntil)}</b> gacha. Tarif tanlasangiz muddat uzayadi.` : 'Chegirmalar, qo\'shimcha spin va VIP belgisi.'}</p>
    <div class="surface soft box" style="padding:8px 16px">${d.perks.map((p) => `<div class="perk"><i>✓</i>${esc(p)}</div>`).join('')}</div>
    <div class="h2">Tarifni tanlang</div>
    <div class="menu" id="plans">${d.plans.map((p) => `<button class="plan ${p.id === ctx.data.sel ? 'on' : ''}" data-action="plan:${p.id}"><span class="radio"></span><span class="mid"><b>${p.months} oy</b><small>${som(p.perMonth)} / oy</small></span><span class="p">${som(p.price)}</span></button>`).join('')}</div>
    <div style="margin-top:16px">${PrimaryButton({ label: d.vip ? 'Muddatni uzaytirish' : 'VIP sotib olish', action: 'vip-buy', iconName: '' })}</div>`;
  },
  actions: {
    plan: (_b, id, ctx) => { ctx.data.sel = Number(id); ctx.root.querySelectorAll('.plan').forEach((x) => x.classList.toggle('on', x.dataset.action === 'plan:' + id)); haptic(); },
    'vip-buy': (_b, _a, ctx) => {
      const p = ctx.data.d.plans.find((x) => x.id === ctx.data.sel); if (!p) return;
      if (store.me.user.balance < p.price) return insufficient(p.price - store.me.user.balance, `VIP ${p.months} oy`);
      const key = newKey();
      const body = openSheet('VIP tasdiqlash', `<div class="box surface soft"><div class="kv"><span>Tarif</span><b>${p.months} oy</b></div><div class="kv"><span>Narx</span><b>${som(p.price)}</b></div><div class="kv"><span>Balansingiz</span><b>${som(store.me.user.balance)}</b></div></div><div style="height:14px"></div>${PrimaryButton({ label: "To'lash", attrs: 'id="vipOk"' })}`);
      body.querySelector('#vipOk').onclick = (e) => run(e.currentTarget, async () => {
        const r = await api('/vip', { method: 'POST', body: { planId: p.id }, idem: key });
        setBalance(r.balance); await refreshMe();
        setTimeout(() => { closeSheet(); ToastNotification(`VIP faol: ${dateStr(r.vipUntil)} gacha`); rerender(); }, 500);
      }).catch((err) => { if (err.code === 'INSUFFICIENT_FUNDS') insufficient(err.extra.need || p.price, 'VIP'); });
    },
  },
};

/* =================================== TASKS =================================== */
export const tasks = {
  nav: '/', back: true,
  async render() {
    const { tasks: list } = await api('/tasks');
    return `
    ${TopBar({ title: 'Vazifalar' })}
    <p class="muted" style="margin:0 0 14px">Vazifalarni bajaring va balansingizga bonus oling. Har bir mukofot bir marta beriladi.</p>
    <div class="menu">${list.length ? list.map((t) => `
      <div class="surface soft" style="padding:14px">
        <div style="display:flex;align-items:center;gap:12px">
          <img src="${A}${t.kind === 'channel' ? 'categories/tasks.png' : t.kind === 'invite' ? 'categories/friends.png' : 'categories/gifts.png'}" alt="" style="width:40px;height:40px;object-fit:contain">
          <div style="flex:1"><b style="display:block">${esc(t.title)}</b><span class="small" style="color:var(--gold)">+${som(t.reward)}${t.xp ? ` · +${t.xp} XP` : ''}</span></div>
          ${t.claimed ? StatusTag('completed', 'Olingan') : ''}
        </div>
        ${t.progress ? `<div style="margin-top:12px">${ProgressBar(t.progress.value, t.progress.max, 'sm')}<span class="small muted">${t.progress.value} / ${t.progress.max}</span></div>` : ''}
        ${t.claimed ? '' : `<div style="display:flex;gap:8px;margin-top:12px">
          ${t.kind === 'channel' ? `<button class="btn btn-secondary btn-sm" style="flex:1" data-action="link:${esc(t.link)}">Obuna bo'lish</button>` : ''}
          ${t.kind === 'invite' && !t.ready ? `<button class="btn btn-secondary btn-sm" style="flex:1" data-action="go:/friends">Taklif qilish</button>` : ''}
          ${t.kind === 'first_purchase' && !t.ready ? `<button class="btn btn-secondary btn-sm" style="flex:1" data-action="go:/catalog?type=gift">Katalog</button>` : ''}
          <button class="btn btn-primary btn-sm" style="flex:1" data-action="claim:${t.id}" ${t.ready === false ? 'disabled' : ''}>${t.kind === 'channel' ? 'Tekshirish' : 'Mukofotni olish'}</button>
        </div>`}
      </div>`).join('') : EmptyState({ title: "Hozircha vazifa yo'q" })}</div>`;
  },
  actions: {
    claim: (btn, id) => run(btn, async () => {
      const r = await api(`/tasks/${id}/claim`, { method: 'POST', idem: newKey() });
      setBalance(r.balance); ToastNotification(`+${som(r.reward)} balansga qo'shildi`);
      setTimeout(rerender, 700);
    }).catch(() => {}),
  },
};

/* =================================== BONUSES =================================== */
export const bonuses = {
  nav: '/', back: true,
  async render() {
    const d = await api('/bonuses');
    return `
    ${TopBar({ title: 'Bonuslar' })}
    <div class="surface balance-card big" style="cursor:default"><span class="l"><small>Jami yig'ilgan bonus</small><div class="amt mono" style="color:var(--gold)">${som(d.total)}</div><small>Spin orqali +${fmt(d.spinXp)} XP</small></span><span class="glow-line"></span></div>
    <div class="grid" style="grid-template-columns:repeat(3,minmax(0,1fr));margin-top:12px">
      ${CategoryCard({ label: 'Spin', image: A + 'spin-wheel/prize-coins.png', action: 'go:/spin' })}
      ${CategoryCard({ label: 'Vazifalar', image: A + 'categories/tasks.png', action: 'go:/tasks' })}
      ${CategoryCard({ label: "Do'stlar", image: A + 'categories/friends.png', action: 'go:/friends' })}
    </div>
    <div class="h2">Bonuslar tarixi</div>
    ${d.items.length ? `<div class="surface soft box">${d.items.map((x) => ledgerRow(x)).join('')}</div>` : EmptyState({ title: "Hali bonus yo'q", text: 'Spin aylantiring yoki vazifa bajaring.', action: 'go:/spin', label: 'Spinni aylantirish' })}`;
  },
};
function ledgerRow(x) {
  return `<div class="row"><span class="thumb"><img src="${A}${LEDGER_ICON[x.type] || 'ui-elements/profile-wallet.png'}" alt=""></span>
    <span class="mid"><b>${esc(x.note || LEDGER_LABEL[x.type] || x.type)}</b><small>${esc(LEDGER_LABEL[x.type] || '')} · ${dateTime(x.created_at)}</small></span>
    <span class="amt ${x.amount > 0 ? 'plus' : ''}">${x.amount > 0 ? '+' : '−'}${fmt(Math.abs(x.amount))}</span></div>`;
}

/* =================================== FRIENDS =================================== */
export const friends = {
  nav: '/profile', back: true,
  async render(ctx) {
    const d = await api('/referrals'); ctx.data.d = d;
    return `
    ${TopBar({ title: "Do'stlar" })}
    <div class="hero-art"><img class="float" src="${A}categories/friends.png" alt="" style="width:34%"></div>
    <h2 class="hero-title">Do'stlarni taklif qiling</h2>
    <p class="hero-sub">Do'stingiz hisobini to'ldirganda, uning to'lovidan <b style="color:var(--gold)">${d.percent}%</b> sizga tushadi.</p>
    ${d.link ? `<div class="surface soft" style="padding:12px 12px 12px 16px;display:flex;align-items:center;gap:10px">
        <span style="flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:13.5px" id="refLink">${esc(d.link)}</span>
        <button class="icon-btn" style="background:#262626" data-action="ref-copy" aria-label="Nusxalash">${icon('copy')}</button></div>
      <div style="margin-top:12px">${PrimaryButton({ label: 'Taklif yuborish', action: 'ref-share', iconName: 'send' })}</div>`
    : `<div class="surface soft" style="padding:14px"><b>Referal havola hali sozlanmagan.</b><p class="small muted" style="margin:4px 0 0">Administrator serverda BOT_USERNAME ni kiritishi kerak.</p></div>`}
    <div class="grid" style="margin-top:14px">
      <div class="surface soft" style="padding:14px"><span class="small muted">Taklif qilinganlar</span><div style="font-size:26px;font-weight:800">${d.invited}</div></div>
      <div class="surface soft" style="padding:14px"><span class="small muted">Ishlab topilgan</span><div style="font-size:22px;font-weight:800;color:var(--gold)" class="mono">${som(d.earned)}</div></div>
    </div>
    <div class="h2">Do'stlaringiz</div>
    ${d.friends.length ? `<div class="surface soft box">${d.friends.map((f) => `<div class="row">${UserAvatar({ firstName: f.name, photoUrl: f.photoUrl })}<span class="mid"><b>${esc(f.name)}</b><small>${f.username ? '@' + esc(f.username) + ' · ' : ''}${dateStr(f.joinedAt)}</small></span></div>`).join('')}</div>`
      : EmptyState({ title: "Hali do'st yo'q", text: 'Havolani ulashing — qo\'shilganlar shu yerda ko\'rinadi.', image: A + 'categories/friends.png' })}`;
  },
  actions: {
    'ref-copy': (_b, _a, ctx) => copyText(ctx.data.d.link),
    'ref-share': (_b, _a, ctx) => openLink(`https://t.me/share/url?url=${encodeURIComponent(ctx.data.d.link)}&text=${encodeURIComponent("Rentify'da Telegram sovg'alarini ijaraga ol va sotib ol 🎁")}`),
  },
};

/* =================================== HISTORY =================================== */
export const history = {
  nav: '/history', back: false,
  async render(ctx) {
    const tab = ['purchases', 'services', 'rentals', 'payments'].includes(ctx.query.tab) ? ctx.query.tab : 'purchases';
    const d = await api('/history?type=' + tab);
    let list;
    if (tab === 'payments') list = d.items.map((x) => ledgerRow(x)).join('');
    else if (tab === 'services') list = d.items.map((x) => `<button class="row pressable" data-action="go:/sorder/${x.id}"><span class="thumb"><img src="${svcIcon(x)}" alt=""></span>
      <span class="mid"><b>${esc(x.title)}</b><small>#${x.id} · ${dateTime(x.createdAt)}${x.to ? ' · ' + esc(x.to) : ''}</small></span>
      <span style="text-align:right"><span class="amt" style="display:block">${fmt(x.amount)}</span>${StatusTag(x.status)}</span></button>`).join('');
    else list = d.items.map((x) => `<div class="row"><span class="thumb"><img src="${esc(x.image)}" alt=""></span>
      <span class="mid"><b>${esc(x.name)}</b><small>#${x.id} · ${tab === 'rentals' ? `${x.days} kun · ${x.status === 'active' ? timeLeft(x.ends_at) + ' qoldi' : dateStr(x.ends_at) + ' gacha'}` : dateTime(x.created_at)}${x.input ? ' · ID ' + esc(x.input) : ''}</small></span>
      <span style="text-align:right"><span class="amt" style="display:block">${fmt(x.amount)}</span>${StatusTag(x.status)}</span></div>`).join('');
    return `
    ${TopBar({ title: 'Tarix', back: false })}
    <div class="tabs">${[['purchases', 'Xaridlar'], ['services', 'Xizmatlar'], ['rentals', 'Ijaralar'], ['payments', "To'lovlar"]].map(([k, l]) => `<button class="${tab === k ? 'on' : ''}" data-action="tab:${k}">${l}</button>`).join('')}</div>
    ${d.items.length ? `<div class="surface soft box">${list}</div>`
      : EmptyState(tab === 'services' ? { title: "Hali xizmat buyurtmasi yo'q", action: 'go:/services', label: "Xizmatlarni ko'rish" } : { title: tab === 'purchases' ? "Hali xarid yo'q" : tab === 'rentals' ? "Hali ijara yo'q" : "Hali to'lov yo'q", action: tab === 'payments' ? 'go:/wallet' : tab === 'rentals' ? 'go:/rent' : 'go:/catalog?type=gift', label: tab === 'payments' ? "Hisobni to'ldirish" : tab === 'rentals' ? 'Ijaraga olish' : 'Katalogga o\'tish' })}`;
  },
  actions: { tab: (_b, t) => go('/history?tab=' + t, { replace: true }) },
};

/* =================================== PROFILE =================================== */
export const profile = {
  nav: '/profile', back: false,
  async render() {
    await refreshMe();
    const { user: u, myGifts } = store.me;
    const lv = u.level, ref = await api('/referrals').catch(() => null);
    return `
    ${TopBar({ title: 'Profil', back: false, right: `<button class="side" data-action="go:/settings" aria-label="Sozlamalar"><img src="${A}ui-elements/settings.png" alt=""></button>` })}
    <div style="display:flex;align-items:center;gap:14px;margin-bottom:16px">
      ${UserAvatar(u, 'lg')}
      <div style="flex:1;min-width:0"><b style="font-size:19px;display:block;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(u.firstName || u.username)}</b>
        <button class="small muted" data-action="copy-id" style="display:inline-flex;align-items:center;gap:6px">ID: ${u.id} ${icon('copy')}</button></div>
      <button data-action="go:/premium">${VipBadge(u.vip)}</button>
    </div>
    <div class="surface level-card"><div class="top"><b>Lv. ${lv.level}</b><span class="mono">${fmt(lv.xp)} / ${fmt(lv.to)} XP</span></div>${ProgressBar(lv.xp - lv.from, lv.to - lv.from)}</div>
    ${BalanceCard(u.balance)}
    <div class="menu" style="margin-top:14px">
      <button class="menu-item pressable" data-action="go:/collection"><img src="${A}ui-elements/profile-gift.png" alt=""><b>Mening sovg'alarim</b><span class="count">${myGifts}</span>${icon('chev', 'chev')}</button>
      <button class="menu-item pressable" data-action="go:/history?tab=rentals"><img src="${A}ui-elements/profile-history.png" alt=""><b>Ijara tarixi</b>${icon('chev', 'chev')}</button>
      <button class="menu-item pressable" data-action="go:/history?tab=purchases"><img src="${A}categories/gifts.png" alt=""><b>Xaridlar tarixi</b>${icon('chev', 'chev')}</button>
      <button class="menu-item pressable" data-action="go:/wallet"><img src="${A}ui-elements/profile-wallet.png" alt=""><b>Balans va to'lovlar</b>${icon('chev', 'chev')}</button>
      <button class="menu-item pressable" data-action="go:/friends"><img src="${A}ui-elements/profile-friends.png" alt=""><b>Do'stlarni taklif qilish</b>${ref ? `<span class="money-tag">+${ref.percent}%</span>` : ''}</button>
      <button class="menu-item pressable" data-action="go:/premium"><img src="${A}categories/premium.png" alt=""><b>VIP status</b><span class="small" style="color:${u.vip ? 'var(--gold)' : 'var(--text2)'}">${u.vip ? dateStr(u.vipUntil) + ' gacha' : 'Faol emas'}</span>${icon('chev', 'chev')}</button>
    </div>`;
  },
  actions: { 'copy-id': () => copyText(String(store.me.user.id)) },
};

/* =================================== WALLET =================================== */
export const wallet = {
  nav: '/profile', back: true,
  async render(ctx) {
    await refreshMe();
    const cfg = store.config, rate = cfg.starRate;
    const packs = [50, 100, 250, 500, 1000];
    ctx.data.stars = ctx.data.stars || 100;
    const [pay, cards] = await Promise.all([api('/history?type=payments'), cfg.payments.card ? api('/card/payments') : { items: [] }]);
    const open = cards.items.filter((x) => x.status === 'pending' || x.status === 'review');
    return `
    ${TopBar({ title: "Balans va to'lovlar" })}
    <div class="surface balance-card big" style="cursor:default"><span class="l"><small>Balans</small><div class="amt mono" data-balance>${som(store.me.user.balance)}</div></span><span class="glow-line"></span></div>
    ${open.length ? `<div class="h2">To'lanmagan to'lovlar</div><div class="surface soft box">${open.map((x) => `<button class="kv pay-open" data-action="go:/pay/${x.id}"><span>#${x.id} · ${x.product ? esc(x.product.name) : "Balans to'ldirish"}<br><small>${x.status === 'review' ? 'Chek tekshirilmoqda' : 'Kutilmoqda · ' + timeLeft(x.expiresAt)}</small></span><b class="mono">${som(x.amount)}</b></button>`).join('')}</div>` : ''}
    ${cfg.payments.card ? `<div class="h2">Karta orqali to'ldirish</div>
      <div class="surface soft" style="padding:14px">
        <label class="field" style="margin-top:0"><span>Summa, so'm</span><input id="cardAmt" inputmode="numeric" autocomplete="off" placeholder="50 000" value="${ctx.data.cardAmt ? fmt(ctx.data.cardAmt) : ''}"><div class="err" id="cardErr"></div></label>
        <div class="chips" style="margin-bottom:12px">${[20000, 50000, 100000, 200000].map((v) => `<button class="chip" data-action="card-preset:${v}">${fmt(v)}</button>`).join('')}</div>
        ${PrimaryButton({ label: "Karta orqali to'ldirish", action: 'card-topup', iconName: 'card' })}
        <p class="small muted" style="margin:10px 0 0">Pul kartaga tushishi bilan balans avtomatik to'ldiriladi, odatda 1–2 daqiqada.</p>
      </div>` : ''}
    <div class="h2">Telegram Stars orqali to'ldirish</div>
    ${cfg.payments.stars ? `
      <div class="grid" style="grid-template-columns:repeat(3,minmax(0,1fr))" id="packs">${packs.map((s) => `<button class="plan ${s === ctx.data.stars ? 'on' : ''}" data-action="pack:${s}" style="flex-direction:column;align-items:flex-start;gap:2px;padding:12px"><b style="font-size:16px">${s} ★</b><small class="muted">${som(s * rate)}</small></button>`).join('')}</div>
      <div class="total"><span>Hisobga tushadi</span><b class="mono" id="packSum">${som(ctx.data.stars * rate)}</b></div>
      ${PrimaryButton({ label: "Stars bilan to'lash", action: 'topup' })}
      <p class="small muted center" style="margin:10px 0 0">1 ★ = ${som(rate)}. To'lov Telegram oynasida tasdiqlanadi.</p>`
    : `<div class="surface soft" style="padding:14px"><b>To'lov hali ulanmagan.</b><p class="small muted" style="margin:4px 0 0">Administrator BOT_TOKEN ni sozlagach, Stars orqali to'lash ishlaydi.</p></div>`}
    ${!cfg.payments.card && cfg.supportUsername ? `<div class="h2">Karta orqali</div><div class="surface soft" style="padding:14px"><p class="small muted" style="margin:0 0 10px">Karta orqali to'ldirish uchun administratorga yozing va ID raqamingizni yuboring: <b style="color:#fff">${store.me.user.id}</b></p>${SecondaryButton({ label: 'Administratorga yozish', action: 'link:https://t.me/' + esc(cfg.supportUsername), iconName: 'send' })}</div>` : ''}
    <div class="h2">To'lovlar tarixi</div>
    ${pay.items.length ? `<div class="surface soft box">${pay.items.slice(0, 30).map((x) => ledgerRow(x)).join('')}</div>` : EmptyState({ title: "Hali amaliyot yo'q", image: A + 'ui-elements/profile-wallet.png' })}`;
  },
  mount(root, ctx) {
    const inp = root.querySelector('#cardAmt');
    if (inp) inp.oninput = () => { const v = Number(inp.value.replace(/\D/g, '').slice(0, 8)); ctx.data.cardAmt = v; inp.value = v ? fmt(v) : ''; root.querySelector('#cardErr').textContent = ''; };
  },
  actions: {
    'card-preset': (_b, v, ctx) => { ctx.data.cardAmt = Number(v); ctx.root.querySelector('#cardAmt').value = fmt(v); ctx.root.querySelector('#cardErr').textContent = ''; haptic(); },
    'card-topup': (btn, _a, ctx) => {
      const v = ctx.data.cardAmt || 0;
      if (v < 1000 || v > 20000000) { ctx.root.querySelector('#cardErr').textContent = "Summa 1 000 dan 20 000 000 so'mgacha"; haptic('error'); return; }
      startCardPayment(btn, { kind: 'topup', amount: v });
    },
    pack: (_b, s, ctx) => { ctx.data.stars = Number(s); ctx.root.querySelectorAll('#packs .plan').forEach((x) => x.classList.toggle('on', x.dataset.action === 'pack:' + s)); ctx.root.querySelector('#packSum').textContent = som(Number(s) * store.config.starRate); haptic(); },
    topup: (btn, _a, ctx) => run(btn, async () => {
      if (!tg || !tg.openInvoice) throw new Error("To'lov faqat Telegram ilovasi ichida ishlaydi.");
      const r = await api('/topup/stars', { method: 'POST', body: { stars: ctx.data.stars }, idem: newKey() });
      const before = store.me.user.balance;
      const status = await new Promise((res) => tg.openInvoice(r.link, res));
      if (status === 'paid') {
        ToastNotification("To'lov qabul qilindi, balans yangilanmoqda…", 'info');
        for (let i = 0; i < 12; i++) { await new Promise((z) => setTimeout(z, 1500)); await refreshMe(); if (store.me.user.balance > before) break; }
        if (store.me.user.balance > before) { animateBalance(store.me.user.balance); ToastNotification(`+${som(store.me.user.balance - before)} balansga tushdi`); rerender(); }
        else ToastNotification("To'lov qabul qilindi. Balans bir necha daqiqada yangilanadi.", 'info');
      } else if (status === 'cancelled') { ToastNotification("To'lov bekor qilindi", 'info'); throw Object.assign(new Error("To'lov bekor qilindi"), { quiet: true }); }
      else if (status === 'failed') throw new Error("To'lov amalga oshmadi. Qayta urinib ko'ring.");
      else throw Object.assign(new Error("To'lov kutilmoqda"), { quiet: true });
    }, { ok: true }).catch(() => {}),
  },
};

/* =================================== CARD PAYMENT =================================== */
const mmss = (ms) => { const t = Math.max(0, Math.floor(ms / 1000)); return `${Math.floor(t / 60)}:${String(t % 60).padStart(2, '0')}`; };
const payWhat = (p) => (p.service ? `${esc(p.service.title)}${p.service.to ? ' → ' + esc(p.service.to) : ''}` : p.product ? `${esc(p.product.name)}${p.kind === 'rent' ? ` · ${p.days} kun ijara` : ''}` : "Balans to'ldirish");

function payView(p) {
  const head = (img, title, text) => `<div class="center pay-state"><img class="float prize-art" src="${A}${img}" alt=""><h3>${title}</h3><p class="muted">${text}</p></div>`;
  if (p.status === 'paid') {
    const order = p.kind !== 'topup';
    return head('ui-elements/profile-wallet.png', "To'lov qabul qilindi", order
      ? (p.orderId ? `${payWhat(p)} · buyurtma #${p.orderId}.${p.extra ? ` Qo'shimcha ${som(p.extra)} balansingizda.` : ''}` : `${som(p.amount)} balansingizga tushdi, lekin buyurtma bajarilmadi. Administrator bilan bog'laning yoki balansdan qayta xarid qiling.`)
      : `<b style="color:#fff">+${som(p.amount)}</b> balansingizga qo'shildi.`)
      + (order && p.kind === 'service' ? PrimaryButton({ label: 'Buyurtma holati', action: p.orderId ? 'go:/sorder/' + p.orderId : 'go:/history?tab=services' }) : order ? PrimaryButton({ label: p.kind === 'rent' ? 'Faol ijaralarim' : 'Xaridlar tarixi', action: p.kind === 'rent' ? 'go:/collection' : 'go:/history?tab=purchases' }) : PrimaryButton({ label: 'Balansga', action: 'go:/wallet' }));
  }
  if (p.status === 'cancelled') {
    const why = { timeout: "To'lov vaqti tugadi. Pul o'tkazgan bo'lsangiz, tushishi bilan baribir hisobga olinadi yoki administrator tekshiradi.", rejected: "Administrator chekni tasdiqlamadi. Savol bo'lsa yordamga yozing.", user: "To'lov bekor qilindi." }[p.cancelReason] || "To'lov bekor qilindi.";
    return head('ui-elements/profile-history.png', 'Bekor qilindi', why) + PrimaryButton({ label: p.product ? 'Mahsulotga qaytish' : 'Balans sahifasi', action: p.product ? 'go:/catalog?type=gift' : 'go:/wallet' });
  }
  const review = p.status === 'review';
  return `
    <div class="surface pay-card">
      <small>${review ? "To'lov summasi" : "Aynan shu summani o'tkazing"}</small>
      <div class="pay-amt mono">${som(p.amount)}</div>
      ${review ? '' : `<button class="btn btn-secondary btn-sm pay-copy" data-action="pay-copy:${p.amount}">${icon('copy')} Summani nusxalash</button>`}
      ${p.extra ? `<p class="small muted" style="margin:10px 0 0">Oxiridagi <b style="color:#fff">${som(p.extra)}</b> to'lovingizni avtomatik aniqlash uchun. U ${p.kind === 'topup' ? 'balansingizga qo\'shiladi' : 'balansingizda qoladi'}.</p>` : ''}
    </div>
    ${review ? `<div class="surface soft pay-review">${icon('clock')}<span><b>Chek tekshirilmoqda</b><small class="muted">Administrator tasdiqlashi bilan xabar olasiz. Bank xabari kelsa, avtomatik tasdiqlanadi.</small></span></div>` : ''}
    <div class="surface soft box" style="margin-top:12px">
      ${p.card ? `<div class="kv"><span>Karta</span><b class="mono"><button class="copy-inline" data-action="pay-copy:${esc(p.card.number.replace(/ /g, ''))}">${esc(p.card.number)} ${icon('copy')}</button></b></div>` : ''}
      ${p.card && p.card.holder ? `<div class="kv"><span>Karta egasi</span><b>${esc(p.card.holder)}</b></div>` : ''}
      <div class="kv"><span>To'lov</span><b>${payWhat(p)}</b></div>
      ${review ? '' : `<div class="kv"><span>Qolgan vaqt</span><b class="mono" id="payLeft">${mmss(p.expiresAt - Date.now())}</b></div>`}
    </div>
    ${review ? '' : `<ol class="pay-steps">
      <li>Bank ilovangizda shu kartaga <b>${som(p.amount)}</b> o'tkazing.</li>
      <li>Pul tushishi bilan to'lov o'zi tasdiqlanadi, sahifani yopsangiz ham bo'ladi.</li>
      <li>5 daqiqada tasdiqlanmasa, o'tkazma chekining skrinshotini yuklang.</li></ol>`}
    <input type="file" id="rcpt" accept="image/*" hidden>
    <div class="actions">
      ${PrimaryButton({ label: review ? 'Chekni qayta yuklash' : 'Chek yuklash', action: 'pay-receipt', iconName: 'upload' })}
      ${review ? '' : SecondaryButton({ label: 'Bekor qilish', action: 'pay-cancel' })}
    </div>`;
}

async function prepareImage(file) {
  if (file.size <= 4.5e6 && /^image\/(jpeg|png|webp)$/.test(file.type)) return file;
  try {
    const bmp = await createImageBitmap(file);
    const k = Math.min(1, 1600 / Math.max(bmp.width, bmp.height));
    const c = document.createElement('canvas');
    c.width = Math.round(bmp.width * k); c.height = Math.round(bmp.height * k);
    c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
    return await new Promise((res, rej) => c.toBlob((b) => (b ? res(b) : rej(new Error())), 'image/jpeg', 0.85));
  } catch { throw new Error("Rasmni o'qib bo'lmadi. JPG yoki PNG skrinshot yuklang."); }
}

export const cardPay = {
  nav: '/profile', back: true,
  async render(ctx) {
    const r = await api('/card/payments/' + ctx.params.id);
    ctx.data.p = r.payment;
    return `${TopBar({ title: "Karta orqali to'lov" })}<div id="payBody">${payView(r.payment)}</div>`;
  },
  mount(root, ctx) {
    const hash = location.hash;
    const show = (p) => { ctx.data.p = p; root.querySelector('#payBody').innerHTML = payView(p); };
    ctx.data.show = show;
    let n = 0;
    const timer = setInterval(async () => {
      if (!root.isConnected || location.hash !== hash) return clearInterval(timer);
      const p = ctx.data.p, left = root.querySelector('#payLeft');
      if (left) left.textContent = mmss(p.expiresAt - Date.now());
      if (p.status !== 'pending' && p.status !== 'review') return clearInterval(timer);
      if (++n % 4 && p.expiresAt > Date.now()) return; // ask the server every 4 s
      try {
        const r = await api('/card/payments/' + p.id);
        if (r.payment.status !== p.status) {
          show(r.payment);
          if (r.payment.status === 'paid') { haptic('ok'); animateBalance(r.balance); refreshMe(); }
        }
      } catch { /* offline: try again on the next tick */ }
    }, 1000);
  },
  actions: {
    'pay-copy': (_b, v) => copyText(v),
    'pay-receipt': (btn, _a, ctx) => {
      const inp = ctx.root.querySelector('#rcpt');
      inp.value = '';
      inp.onchange = () => {
        const f = inp.files && inp.files[0];
        if (!f) return;
        run(btn, async () => {
          const blob = await prepareImage(f);
          const r = await upload(`/card/payments/${ctx.data.p.id}/receipt`, blob);
          ctx.data.show(r.payment);
          ToastNotification('Chek yuborildi');
        }, { ok: false }).catch(() => {});
      };
      inp.click();
    },
    'pay-cancel': (btn, _a, ctx) => run(btn, async () => {
      const r = await api(`/card/payments/${ctx.data.p.id}/cancel`, { method: 'POST' });
      ctx.data.show(r.payment);
    }, { ok: false }).catch(() => {}),
  },
};

/* =================================== COLLECTION =================================== */
export const collection = {
  nav: '/profile', back: true,
  async render() {
    const d = await api('/collection');
    return `
    ${TopBar({ title: "Mening sovg'alarim" })}
    ${d.renting.length ? `<div class="h2" style="margin-top:4px">Ijaradagi sovg'alar</div><div class="surface soft box">${d.renting.map((r) => `<div class="row"><span class="thumb"><img src="${esc(r.image)}" alt=""></span><span class="mid"><b>${esc(r.name)}</b><small>${dateTime(r.ends_at)} gacha</small></span>${StatusTag('active', timeLeft(r.ends_at))}</div>`).join('')}</div>` : ''}
    <div class="h2">Sotib olinganlar</div>
    ${d.items.length ? `<div class="grid">${d.items.map((x, i) => `<div class="surface gift-card"><span class="tags">${StatusTag(x.status)}</span><span class="art"><img class="float" style="animation-delay:-${i * 0.7}s" src="${esc(x.image)}" alt=""></span><span class="nm">${esc(x.name)}</span><span class="sub">#${x.id} · ${dateStr(x.created_at)}</span></div>`).join('')}</div>`
      : EmptyState({ title: "Kolleksiyangiz bo'sh", text: "Birinchi sovg'angizni tanlang.", action: 'go:/catalog?type=gift', label: "Sovg'alarni ko'rish" })}`;
  },
};

/* =================================== SETTINGS =================================== */
export const settings = {
  nav: '/profile', back: true,
  render() {
    const u = store.me.user, cfg = store.config;
    return `
    ${TopBar({ title: 'Sozlamalar' })}
    <div class="surface soft box">
      <div class="kv" style="align-items:center"><span style="color:#fff">Ijara eslatmalari<br><small class="muted">Ijara tugashi haqida xabar</small></span><button class="toggle ${u.notifyRent ? 'on' : ''}" data-action="toggle-rent" role="switch" aria-checked="${u.notifyRent}" aria-label="Ijara eslatmalari"></button></div>
      <div class="kv"><span>Til</span><b>O'zbekcha</b></div>
      <div class="kv"><span>Telegram ID</span><b>${u.id}</b></div>
    </div>
    ${cfg.supportUsername ? `<div style="margin-top:14px">${SecondaryButton({ label: "Yordam markazi", action: 'link:https://t.me/' + esc(cfg.supportUsername), iconName: 'send' })}</div>` : ''}
    <p class="small muted center" style="margin-top:20px">Rentify · v1.0</p>`;
  },
  actions: {
    'toggle-rent': (btn) => {
      const v = !btn.classList.contains('on');
      btn.disabled = true;
      api('/settings', { method: 'POST', body: { notifyRent: v } })
        .then(() => { btn.classList.toggle('on', v); btn.setAttribute('aria-checked', v); store.me.user.notifyRent = v; ToastNotification(v ? 'Eslatmalar yoqildi' : "Eslatmalar o'chirildi"); })
        .catch((e) => ToastNotification(e.message, 'err')).finally(() => { btn.disabled = false; });
    },
  },
};

/* =================================== NOTIFICATIONS =================================== */
export const notifications = {
  nav: '/', back: true,
  async render() {
    const d = await api('/notifications');
    api('/notifications/read', { method: 'POST' }).then(() => { if (store.me) store.me.unread = 0; }).catch(() => {});
    return `
    ${TopBar({ title: 'Bildirishnomalar' })}
    ${d.items.length ? `<div class="surface soft box">${d.items.map((n) => `<div class="row"><span class="thumb"><img src="${A}ui-elements/bell.png" alt="" style="width:60%"></span><span class="mid"><b style="white-space:normal">${esc(n.title)} ${n.read ? '' : StatusTag('new', 'Yangi')}</b><small>${esc(n.body)} · ${dateTime(n.created_at)}</small></span></div>`).join('')}</div>`
      : EmptyState({ title: "Bildirishnoma yo'q", text: 'Buyurtma va to\'lovlar haqidagi xabarlar shu yerda chiqadi.', image: A + 'ui-elements/bell.png' })}`;
  },
};
