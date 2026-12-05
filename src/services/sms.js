// Virtual numbers for Telegram sign-up, SMS-Activate compatible "handler_api" protocol
// (Grizzly SMS, SMS-Bower, HeroSMS, SMSHub and others speak it).
// Env: SMS_API_URL (e.g. https://api.provider.com/stubs/handler_api.php), SMS_API_KEY.
const { request } = require('./http');

const url = () => process.env.SMS_API_URL || '';
const configured = () => !!(url() && process.env.SMS_API_KEY);

async function call(action, params = {}) {
  const u = new URL(url());
  u.searchParams.set('api_key', process.env.SMS_API_KEY || '');
  u.searchParams.set('action', action);
  for (const [k, v] of Object.entries(params)) u.searchParams.set(k, String(v));
  const { json, text } = await request(u.toString(), { name: 'SMS provider' });
  return json ?? text.trim();
}

const ERR = { NO_NUMBERS: "Bu davlat uchun raqam qolmagan", NO_BALANCE: "Provayderda balans tugagan (admin to'ldirishi kerak)", BAD_KEY: "SMS API kaliti noto'g'ri", BAD_SERVICE: "Xizmat kodi noto'g'ri" };
const fail = (t) => { const k = String(t).split(':')[0]; throw new Error(ERR[k] || 'SMS provider: ' + String(t).slice(0, 120)); };

module.exports = {
  configured,
  /** { [countryId]: { eng, rus, ... } } */
  countries: async () => { const r = await call('getCountries'); if (typeof r !== 'object') fail(r); return r; },
  /** { [countryId]: { [service]: { cost, count } } } for one service */
  prices: async (service) => { const r = await call('getPrices', { service }); if (typeof r !== 'object') fail(r); return r; },
  /** -> { id, phone } */
  getNumber: async (service, country) => {
    const r = String(await call('getNumber', { service, country }));
    const m = /^ACCESS_NUMBER:(\d+):(\d+)/.exec(r);
    if (!m) fail(r);
    return { id: m[1], phone: m[2] };
  },
  /** -> { state: 'wait'|'code'|'cancel', code? } */
  getStatus: async (id) => {
    const r = String(await call('getStatus', { id }));
    if (r.startsWith('STATUS_OK:')) return { state: 'code', code: r.slice(10) };
    if (r === 'STATUS_CANCEL') return { state: 'cancel' };
    if (r.startsWith('STATUS_WAIT')) return { state: 'wait' };
    fail(r);
  },
  setStatus: (id, status) => call('setStatus', { id, status }), // 1 ready, 3 another code, 6 done, 8 cancel
};
