// Design-system components. Each returns an HTML string; behaviour is bound by data-* attributes.
import { tg } from './api.js';

export const A = '/assets/rentify/';
export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
export const fmt = (n) => Math.round(Number(n) || 0).toLocaleString('ru-RU').replace(/,/g, ' ');
export const som = (n) => `${fmt(n)} so'm`;
export const dateStr = (t) => new Date(t).toLocaleDateString('ru-RU', { day: '2-digit', month: '2-digit', year: 'numeric' });
export const dateTime = (t) => new Date(t).toLocaleString('ru-RU', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
export function timeLeft(t) {
  const h = Math.max(0, (t - Date.now()) / 36e5);
  if (h >= 24) return `${Math.floor(h / 24)} kun ${Math.floor(h % 24)} soat`;
  if (h >= 1) return `${Math.floor(h)} soat`;
  return `${Math.max(1, Math.round(h * 60))} daqiqa`;
}

export const haptic = (kind = 'light') => {
  try {
    const H = tg && tg.HapticFeedback; if (!H) return;
    if (kind === 'ok' || kind === 'error' || kind === 'warning') H.notificationOccurred(kind === 'ok' ? 'success' : kind);
    else H.impactOccurred(kind);
  } catch { /* old client */ }
};

const P = {
  back: '<path d="M15 18l-6-6 6-6"/>', chev: '<path d="M9 6l6 6-6 6"/>', search: '<circle cx="11" cy="11" r="7"/><path d="M21 21l-4.3-4.3"/>',
  plus: '<path d="M12 5v14M5 12h14"/>', x: '<path d="M18 6L6 18M6 6l12 12"/>', copy: '<rect x="9" y="9" width="12" height="12" rx="2"/><path d="M5 15V5a2 2 0 012-2h10"/>',
  arrow: '<path d="M5 12h14M13 6l6 6-6 6"/>', refresh: '<path d="M20 11a8 8 0 00-14.9-4M4 5v4h4M4 13a8 8 0 0014.9 4M20 19v-4h-4"/>',
  send: '<path d="M21 3L3 10.5l7 2.5 2.5 7z"/><path d="M10 13l5-5"/>', share: '<path d="M4 12v7a1 1 0 001 1h14a1 1 0 001-1v-7M12 3v12M7 8l5-5 5 5"/>',
  card: '<rect x="2.5" y="5" width="19" height="14" rx="2.5"/><path d="M2.5 10h19M6.5 15h4"/>',
  upload: '<path d="M12 16V4M7 9l5-5 5 5M4 16v3a1 1 0 001 1h14a1 1 0 001-1v-3"/>',
  check: '<path d="M5 12.5l4.5 4.5L19 7.5"/>', clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
  star: '<path d="M12 2l3.09 6.26L22 9.27l-5 4.87 1.18 6.88L12 17.77l-6.18 3.25L7 14.14 2 9.27l6.91-1.01z"/>',
};
export const icon = (n, cls = '') => `<svg class="ic ${cls}" viewBox="0 0 24 24" aria-hidden="true">${P[n]}</svg>`;

/* ---------------- components ---------------- */
export const PrimaryButton = ({ label, action = '', attrs = '', disabled = false, block = true, iconName = '', iconRight = '' }) =>
  `<button class="btn btn-primary${block ? ' btn-block' : ''}" ${action ? `data-action="${action}"` : ''} ${attrs} ${disabled ? 'disabled' : ''}>${iconName ? icon(iconName) : ''}<span>${esc(label)}</span>${iconRight ? icon(iconRight) : ''}</button>`;
export const SecondaryButton = ({ label, action = '', attrs = '', disabled = false, block = true, iconName = '' }) =>
  `<button class="btn btn-secondary${block ? ' btn-block' : ''}" ${action ? `data-action="${action}"` : ''} ${attrs} ${disabled ? 'disabled' : ''}>${iconName ? icon(iconName) : ''}<span>${esc(label)}</span></button>`;

export const VipBadge = (vip) => vip
  ? `<span class="vip-badge"><img src="${A}badges/vip-crown.png" alt="">VIP</span>`
  : `<span class="vip-badge off"><img src="${A}badges/vip-crown.png" alt="">VIP olish</span>`;

const STATUS = {
  pending: ['tag-wait', 'Yetkazilmoqda'], processing: ['tag-wait', 'Bajarilmoqda'], partial: ['tag-sale', 'Qisman'], refunded: ['tag-off', 'Qaytarildi'], failed: ['tag-err', 'Xato'], completed: ['tag-ok', 'Yetkazildi'], active: ['tag-ok', 'Faol'],
  expired: ['tag-off', 'Tugagan'], cancelled: ['tag-err', 'Bekor qilingan'], new: ['tag-new', 'Yangi'],
  popular: ['tag-popular', 'Mashhur'], sale: ['tag-sale', 'Chegirma'], vip: ['tag-vip', 'VIP'], out: ['tag-off', 'Tugagan'],
};
export const StatusTag = (k, text) => { const s = STATUS[k] || ['tag-off', k]; return `<span class="tag ${s[0]}">${esc(text || s[1])}</span>`; };

export function UserAvatar(user, size = '') {
  const initial = esc(((user && (user.firstName || user.username)) || '?').trim()[0] || '?').toUpperCase();
  const img = user && user.photoUrl ? `<img src="${esc(user.photoUrl)}" alt="" referrerpolicy="no-referrer" onerror="this.remove()">` : '';
  return `<span class="avatar ${size}">${initial}${img}</span>`;
}

export const BalanceCard = (balance, { big = false, action = 'go:/wallet' } = {}) =>
  `<button class="surface balance-card pressable hoverable${big ? ' big' : ''}" data-action="${action}" aria-label="Balans">
    <span class="l"><small>Balans</small><div class="amt mono" data-balance>${som(balance)}</div></span>
    <span class="plus-btn" data-action="go:/wallet" aria-label="Hisobni to'ldirish">${icon('plus')}</span><span class="glow-line"></span></button>`;

export const PromoBanner = ({ title, subtitle, image, action, extra = '' }) =>
  `<button class="surface promo pressable" data-action="${esc(action)}"><span class="t"><b>${esc(title)}</b><span>${esc(subtitle || '')}</span>${extra ? `<span style="display:block;margin-top:8px">${extra}</span>` : ''}</span><img src="${esc(image)}" alt="" loading="lazy"></button>`;

export const CategoryCard = ({ label, image, action }) =>
  `<button class="cat pressable hoverable" data-action="${action}"><img src="${image}" alt=""><span>${esc(label)}</span></button>`;

export function GiftCard(p, { mode = 'buy', i = 0 } = {}) {
  const tags = [p.isNew && StatusTag('new'), p.isSale && StatusTag('sale', p.oldPrice ? `−${Math.round((1 - p.price / p.oldPrice) * 100)}%` : 'Chegirma'), p.isPopular && !p.isNew && StatusTag('popular')].filter(Boolean).join('');
  const out = mode === 'rent' ? p.rentAvailable <= 0 : p.inStock <= 0;
  const price = mode === 'rent' ? `${fmt(p.rentDay)} so'm/kun` : som(p.vipPrice || p.price);
  const sub = mode === 'rent' ? (p.rentAvailable > 0 ? `${p.rentAvailable} ta bo'sh` : 'Hozir band') : (p.inStock > 0 ? (p.type !== 'gift' ? 'Mavjud' : `${p.inStock} ta qoldi`) : 'Tugagan');
  return `<button class="surface gift-card pressable hoverable${out ? ' out' : ''}" data-action="go:/product/${p.id}${mode === 'rent' ? '?rent=1' : ''}">
    <span class="tags">${tags}</span>
    <span class="art"><img class="float" style="animation-delay:-${(i * 0.7) % 4}s" src="${esc(p.image)}" alt="" loading="lazy"></span>
    <span class="nm">${esc(p.name)}</span><span class="price-pill">${price}</span><span class="sub">${sub}</span></button>`;
}

export const ProgressBar = (value, max, cls = '') =>
  `<div class="progress ${cls}" role="progressbar" aria-valuemin="0" aria-valuemax="${max}" aria-valuenow="${value}"><i style="width:${Math.max(0, Math.min(100, (value / Math.max(1, max)) * 100))}%"></i></div>`;

export const LoadingIndicator = () => '<div class="loader" role="status" aria-label="Yuklanmoqda"><i></i></div>';

export const EmptyState = ({ title, text = '', image = A + 'gifts/gift-box-purple.png', action = '', label = '' }) =>
  `<div class="state"><img src="${image}" alt=""><b>${esc(title)}</b>${esc(text)}${action ? `<div>${PrimaryButton({ label, action, block: false })}</div>` : ''}</div>`;
export const ErrorState = (err, retry = 'reload') =>
  `<div class="state"><b>Yuklab bo'lmadi</b>${esc(err.message)}<div><button class="btn btn-secondary" data-action="${retry}">${icon('refresh')}<span>Qayta urinish</span></button></div></div>`;

const NAV = [['/', 'home', 'Asosiy'], ['/catalog', 'catalog', 'Katalog'], ['/rent', 'rent', 'Rent'], ['/history', 'history', 'Tarix'], ['/profile', 'profile', 'Profil']];
export const BottomNavigation = (active) =>
  `<nav class="nav" aria-label="Asosiy menyu">${NAV.map(([p, ic, l]) =>
    `<button class="${p === active ? 'on' : ''}" data-action="nav:${p}" aria-current="${p === active ? 'page' : 'false'}"><span class="nic" style="--m:url(${A}navigation/${ic}.svg)"></span>${l}</button>`).join('')}</nav>`;

export const TopBar = ({ title, back = true, right = '' }) =>
  `<header class="topbar">${back ? `<button class="side" data-action="back" aria-label="Orqaga">${icon('back')}</button>` : '<span class="side"></span>'}<h1>${esc(title)}</h1>${right || '<span class="side"></span>'}</header>`;

/* ---------------- toast ---------------- */
let toastTimer;
export function ToastNotification(message, kind = 'ok') {
  let el = document.getElementById('toast');
  if (!el) { el = document.createElement('div'); el.id = 'toast'; el.setAttribute('role', 'status'); document.body.appendChild(el); }
  el.className = 'toast ' + kind;
  el.innerHTML = `<span class="ti">${kind === 'ok' ? '✓' : kind === 'err' ? '!' : 'i'}</span><span>${esc(message)}</span>`;
  requestAnimationFrame(() => el.classList.add('on'));
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('on'), kind === 'err' ? 3800 : 2600);
  haptic(kind === 'err' ? 'error' : kind === 'ok' ? 'ok' : 'light');
}

/* ---------------- sheet (modal) ---------------- */
let sheetClose = null;
export function openSheet(title, html, onClose) {
  closeSheet(true);
  const veil = document.createElement('div'); veil.className = 'veil';
  const sheet = document.createElement('div'); sheet.className = 'sheet'; sheet.setAttribute('role', 'dialog'); sheet.setAttribute('aria-modal', 'true');
  sheet.innerHTML = `<div class="grab"></div><div class="sh"><h3>${esc(title)}</h3><button class="x" data-action="close-sheet" aria-label="Yopish">${icon('x')}</button></div><div class="sb">${html}</div>`;
  document.body.append(veil, sheet);
  requestAnimationFrame(() => { veil.classList.add('on'); sheet.classList.add('on'); });
  veil.addEventListener('click', () => closeSheet());
  sheetClose = () => { veil.classList.remove('on'); sheet.classList.remove('on'); setTimeout(() => { veil.remove(); sheet.remove(); }, 380); onClose && onClose(); };
  haptic();
  return sheet.querySelector('.sb');
}
export function closeSheet(instant) {
  if (!sheetClose) return; const f = sheetClose; sheetClose = null;
  if (instant) { document.querySelectorAll('.veil,.sheet').forEach((e) => e.remove()); return; }
  f();
}
export const sheetOpen = () => !!sheetClose;

/* ---------------- button runner: loading / success / error / double-tap guard ---------------- */
export async function run(btn, fn, { ok = true } = {}) {
  if (btn && (btn.dataset.busy === '1' || btn.disabled)) return;
  if (btn) { btn.dataset.busy = '1'; btn.classList.remove('is-err', 'is-ok'); if (btn.classList.contains('btn')) btn.classList.add('is-loading'); }
  try {
    const r = await fn();
    if (btn && ok && btn.isConnected && btn.classList.contains('btn')) { btn.classList.remove('is-loading'); btn.classList.add('is-ok'); setTimeout(() => btn.classList.remove('is-ok'), 900); }
    return r;
  } catch (e) {
    if (btn && btn.isConnected) { btn.classList.remove('is-loading'); void btn.offsetWidth; btn.classList.add('is-err'); }
    if (!e.quiet) ToastNotification(e.message || 'Xatolik', 'err');
    throw e;
  } finally {
    if (btn) { btn.dataset.busy = '0'; btn.classList.remove('is-loading'); }
  }
}

/* ---------------- animated numbers ---------------- */
export function animateBalance(to) {
  document.querySelectorAll('[data-balance]').forEach((el) => {
    const from = Number(el.dataset.v ?? to); el.dataset.v = to;
    if (from === to) { el.textContent = som(to); return; }
    const t0 = performance.now(), d = 700;
    const step = (t) => { const k = Math.min(1, (t - t0) / d), e = 1 - (1 - k) ** 3; el.textContent = som(from + (to - from) * e); if (k < 1) requestAnimationFrame(step); };
    requestAnimationFrame(step);
  });
}
