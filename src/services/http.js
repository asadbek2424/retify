// Small fetch wrapper for provider APIs: timeout, JSON/text body, readable errors.
const { HttpError } = require('../errors');

async function request(url, { method = 'GET', headers = {}, body, timeoutMs = 20000, name = 'provider' } = {}) {
  let res;
  try {
    res = await fetch(url, {
      method, headers: body && typeof body !== 'string' && !(body instanceof URLSearchParams) ? { 'content-type': 'application/json', ...headers } : headers,
      body: body == null ? undefined : (typeof body === 'string' || body instanceof URLSearchParams ? body : JSON.stringify(body)),
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (e) {
    throw new HttpError(502, 'PROVIDER_UNREACHABLE', `${name} serveriga ulanib bo'lmadi`);
  }
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch { /* plain text answer */ }
  if (!res.ok) {
    const d = json && (json.detail || json.error || json.message);
    const msg = typeof d === 'string' ? d : Array.isArray(d) ? d.map((x) => x.msg || x).join('; ') : text.slice(0, 200);
    throw new HttpError(502, 'PROVIDER_ERROR', `${name}: ${msg || res.status}`, { providerStatus: res.status });
  }
  return { json, text };
}

module.exports = { request };
