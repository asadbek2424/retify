// API client: sends Telegram initData on every call, parses { error: { code, message } }.
export const tg = window.Telegram && window.Telegram.WebApp;
const initData = (tg && tg.initData) || '';

export class ApiError extends Error {
  constructor(status, code, message, extra) { super(message); this.status = status; this.code = code; this.extra = extra || {}; }
}

let devUser = null;
export function enableDevUser() {
  try { devUser = localStorage.getItem('rg_dev_user') || '1001'; localStorage.setItem('rg_dev_user', devUser); } catch { devUser = '1001'; }
}
export const hasTelegramAuth = () => !!initData;

export async function api(path, { method = 'GET', body, idem, timeout = 15000 } = {}) {
  const headers = { accept: 'application/json' };
  if (initData) headers.authorization = 'tma ' + initData;
  else if (devUser) headers['x-dev-user'] = devUser;
  if (body !== undefined) headers['content-type'] = 'application/json';
  if (idem) headers['idempotency-key'] = idem;
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), timeout);
  let res;
  try {
    res = await fetch('/api' + path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body), signal: ctrl.signal });
  } catch (e) {
    throw new ApiError(0, 'NETWORK', e.name === 'AbortError' ? "Server javob bermadi. Internetni tekshiring." : "Internetga ulanishni tekshiring.");
  } finally { clearTimeout(t); }
  let data = null;
  try { data = await res.json(); } catch { /* non-JSON */ }
  if (!res.ok) {
    const e = (data && data.error) || {};
    throw new ApiError(res.status, e.code || 'HTTP_' + res.status, e.message || "Kutilmagan xatolik. Qayta urinib ko'ring.", e);
  }
  return data;
}

/** Uploads a file (receipt photo) as the raw request body. */
export async function upload(path, blob) {
  const headers = { 'content-type': blob.type || 'image/jpeg' };
  if (initData) headers.authorization = 'tma ' + initData;
  else if (devUser) headers['x-dev-user'] = devUser;
  let res;
  try { res = await fetch('/api' + path, { method: 'POST', headers, body: blob }); }
  catch { throw new ApiError(0, 'NETWORK', "Internetga ulanishni tekshiring."); }
  let data = null;
  try { data = await res.json(); } catch { /* non-JSON */ }
  if (!res.ok) { const e = (data && data.error) || {}; throw new ApiError(res.status, e.code || 'HTTP_' + res.status, e.message || "Yuklab bo'lmadi", e); }
  return data;
}

export const newKey = () => (crypto.randomUUID ? crypto.randomUUID() : Date.now().toString(36) + Math.random().toString(36).slice(2));
