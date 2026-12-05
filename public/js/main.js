// App shell: Telegram integration, splash/login, hash router, global click delegation.
import { api, tg, hasTelegramAuth, enableDevUser } from './api.js';
import { A, esc, BottomNavigation, LoadingIndicator, ErrorState, ToastNotification, closeSheet, sheetOpen, haptic, animateBalance } from './ui.js';
import * as P from './pages.js';
import * as SV from './services.js';

export const store = { me: null, config: null };
const app = document.getElementById('app');

/* ---------------- Telegram WebApp setup ---------------- */
function applyViewport() {
  const s = document.documentElement.style;
  if (tg) {
    const sa = tg.safeAreaInset || {}, csa = tg.contentSafeAreaInset || {};
    s.setProperty('--safe-top', (sa.top || 0) + 'px');
    s.setProperty('--safe-bottom', (sa.bottom || 0) + 'px');
    s.setProperty('--tg-top', (csa.top || 0) + 'px');
    s.setProperty('--tg-bottom', (csa.bottom || 0) + 'px');
    if (tg.viewportStableHeight) s.setProperty('--vh', tg.viewportStableHeight + 'px');
  }
}
if (tg) {
  try {
    tg.ready(); tg.expand();
    tg.setHeaderColor && tg.setHeaderColor('#0B0612');
    tg.setBackgroundColor && tg.setBackgroundColor('#0B0612');
    tg.setBottomBarColor && tg.setBottomBarColor('#0F081A');
    tg.disableVerticalSwipes && tg.disableVerticalSwipes();
    ['viewportChanged', 'safeAreaChanged', 'contentSafeAreaChanged'].forEach((ev) => tg.onEvent(ev, applyViewport));
    tg.BackButton && tg.BackButton.onClick(() => back());
  } catch { /* older Telegram client */ }
}
applyViewport();

/* ---------------- router ---------------- */
const ROUTES = [
  ['/', P.home], ['/catalog', P.catalog], ['/product/:id', P.product], ['/rent', P.rent], ['/spin', P.spin],
  ['/premium', P.premium], ['/tasks', P.tasks], ['/bonuses', P.bonuses], ['/friends', P.friends], ['/history', P.history],
  ['/profile', P.profile], ['/wallet', P.wallet], ['/collection', P.collection], ['/settings', P.settings], ['/notifications', P.notifications],
  ['/pay/:id', P.cardPay], ['/services', SV.servicesPage], ['/stars', SV.starsPage], ['/tgpremium', SV.tgPremiumPage],
  ['/smm/:section', SV.smmPage], ['/numbers', SV.numbersPage], ['/sorder/:id', SV.serviceOrderPage],
];
function match(path) {
  for (const [pat, page] of ROUTES) {
    const ks = [], re = new RegExp('^' + pat.replace(/:(\w+)/g, (_, k) => { ks.push(k); return '([^/]+)'; }) + '$');
    const m = re.exec(path);
    if (m) return { page, params: Object.fromEntries(ks.map((k, i) => [k, decodeURIComponent(m[i + 1])])) };
  }
  return null;
}
const parse = () => {
  const h = location.hash.replace(/^#/, '') || '/';
  const [path, qs] = h.split('?');
  return { path: path || '/', query: Object.fromEntries(new URLSearchParams(qs || '')) };
};
let depth = 0;
export function go(to, { replace = false } = {}) {
  closeSheet(true);
  if (replace) location.replace('#' + to); else { depth++; location.hash = to; }
}
function back() {
  if (sheetOpen()) return closeSheet();
  if (depth > 0) { depth--; history.back(); } else location.replace('#/');
}

let ctx = null, renderSeq = 0;
export async function rerender() { await render(true); }
async function render(keepScroll) {
  if (!store.me) return;
  const seq = ++renderSeq;
  const { path, query } = parse();
  const m = match(path) || { page: P.home, params: {} };
  const page = m.page;
  const top = !page.back;
  const y = keepScroll ? window.scrollY : 0;
  ctx = { page, params: m.params, query, data: {}, root: null, fromHome: !!query.type };
  app.innerHTML = `<main class="page${top ? '' : ' no-nav'}" id="page">${LoadingIndicator()}</main>${top ? BottomNavigation(page.nav) : ''}`;
  if (tg && tg.BackButton) { if (top && path === '/') tg.BackButton.hide(); else tg.BackButton.show(); }
  const root = app.querySelector('#page'); ctx.root = root;
  try {
    const html = await page.render(ctx);
    if (seq !== renderSeq) return;
    root.innerHTML = html;
    page.mount && page.mount(root, ctx);
    root.querySelectorAll('[data-balance]').forEach((el) => { el.dataset.v = store.me.user.balance; });
    window.scrollTo(0, y);
  } catch (e) {
    if (seq !== renderSeq) return;
    root.innerHTML = ErrorState(e, 'reload');
    if (e.status === 401) ToastNotification(e.message, 'err');
  }
}
window.addEventListener('hashchange', () => render(false));

export async function refreshMe() {
  const me = await api('/me');
  store.me = me;
  return me;
}

/* ---------------- global click delegation ---------------- */
document.addEventListener('click', (ev) => {
  const el = ev.target.closest('[data-action]');
  if (!el || el.disabled) return;
  const raw = el.dataset.action;
  const i = raw.indexOf(':');
  const name = i < 0 ? raw : raw.slice(0, i), arg = i < 0 ? '' : raw.slice(i + 1);
  if (el.tagName === 'A') ev.preventDefault();
  ev.stopPropagation();
  switch (name) {
    case 'go': haptic(); go(arg); return;
    case 'nav': haptic(); depth = 0; location.replace('#' + arg); if (parse().path === arg) render(false); return;
    case 'back': back(); return;
    case 'close-sheet': closeSheet(); return;
    case 'reload': render(true); return;
    case 'link': haptic(); openExternal(arg); return;
    case 'target': {
      const [t, v] = arg.split(':');
      if (t === 'product') go('/product/' + v); else if (t === 'page') go('/' + v); else if (t === 'url') openExternal(arg.slice(4));
      return;
    }
    default: {
      const fn = ctx && ctx.page.actions && ctx.page.actions[name];
      if (fn) fn(el, arg, ctx);
      else console.warn('Unhandled action', raw);
    }
  }
});
function openExternal(url) {
  if (tg && /^https:\/\/t\.me\//.test(url) && tg.openTelegramLink) tg.openTelegramLink(url);
  else if (tg && tg.openLink) tg.openLink(url);
  else window.open(url, '_blank', 'noopener');
}

/* ---------------- splash / login ---------------- */
function splash(msg = '', canRetry = false, botLink = '') {
  app.innerHTML = `<section class="splash">
    <img class="logo-r" src="${A}logo/rentify-r.png" alt="">
    <img class="wm" src="${A}logo/rentify-wordmark.png" alt="RENTIFY">
    <p>Telegram sovg'alar<br>ijara va savdo platformasi</p>
    <div class="dots" aria-hidden="true"><i></i><i></i><i></i></div>
    <button class="btn btn-primary btn-enter" id="login" aria-label="Telegram orqali kirish" ${canRetry ? '' : 'disabled'}><svg class="ic" viewBox="0 0 24 24" style="width:30px;height:30px"><path d="M4 12h16M14 6l6 6-6 6"/></svg></button>
    <div class="msg" id="smsg">${esc(msg)}${botLink ? `<br><a href="${esc(botLink)}" data-action="link:${esc(botLink)}">Botni ochish</a>` : ''}</div>
  </section>`;
  const b = document.getElementById('login');
  b.onclick = () => boot(true);
  return b;
}

async function boot(manual) {
  const btn = splash('', false);
  btn.classList.add('is-loading');
  const t0 = Date.now();
  try {
    store.config = await api('/config');
    if (!hasTelegramAuth()) {
      if (store.config.devAuth) { enableDevUser(); document.body.insertAdjacentHTML('beforeend', '<div class="dev-banner">DEV rejim — Telegramsiz test foydalanuvchi</div>'); }
      else {
        const link = store.config.botUsername ? 'https://t.me/' + store.config.botUsername : '';
        splash('Ilovani Telegram ichida, bot orqali oching.', true, link);
        return;
      }
    }
    await refreshMe();
    const wait = manual ? 0 : Math.max(0, 900 - (Date.now() - t0));
    setTimeout(() => { haptic('ok'); render(false); }, wait);
  } catch (e) {
    splash(e.message || "Ulanishda xatolik", true);
  }
}

setInterval(() => { if (store.me && document.visibilityState === 'visible') refreshMe().then((m) => animateBalance(m.user.balance)).catch(() => {}); }, 30000);
boot(false);
