// Admin-editable settings (bot commands write them to the DB). Env values are the defaults.
const { q, one } = require('./db');

const e = process.env;
const DEFAULTS = {
  card_number: e.CARD_NUMBER || '',                 // shop card shown to clients
  card_holder: e.CARD_HOLDER || '',                 // name on the card (shown to clients)
  unique_max: e.CARD_UNIQUE_MAX || '99',            // max random extra in so'm; 0 = off
  pay_timeout_min: e.CARD_PAY_TIMEOUT_MIN || '30',  // minutes to pay before the order is cancelled
  bank_bots: e.BANK_BOTS || 'CardXabarBot',         // usernames of bank notification bots, comma separated
  sales_channel: e.SALES_CHANNEL || '',             // @channel where paid orders are announced
  userbot_session: e.USERBOT_SESSION || '',         // gramjs StringSession; set by /userbot QR login
  userbot_since: '0',                               // bank messages older than this (ms) are never processed
  // ---- services (all prices the client pays are in so'm) ----
  stars_price: e.STARS_PRICE_UZS || '230',          // client price for 1 Telegram Star (min 50 stars)
  premium_3: e.PREMIUM_3_UZS || '180000',           // Telegram Premium gift, 3 / 6 / 12 months
  premium_6: e.PREMIUM_6_UZS || '240000',
  premium_12: e.PREMIUM_12_UZS || '420000',
  ton_max_per_order: e.TON_MAX_PER_ORDER || '50',   // safety cap: a single order never sends more TON
  smm_rate_uzs: e.SMM_RATE_UZS || '12800',          // so'm for 1 unit of the SMM panel's currency (usually USD)
  smm_markup: e.SMM_MARKUP_PERCENT || '50',         // % added on top of the panel price
  sms_rate_uzs: e.SMS_RATE_UZS || '140',            // so'm for 1 unit of the number provider's currency (often RUB)
  sms_markup: e.SMS_MARKUP_PERCENT || '50',
  sms_service: e.SMS_SERVICE || 'tg',               // provider service code: tg = Telegram
};

async function get(key) {
  const r = await one('SELECT value FROM settings WHERE key=?', [key]);
  return r ? r.value : (DEFAULTS[key] ?? '');
}
const set = (key, value) => q('INSERT INTO settings (key,value) VALUES (?,?) ON CONFLICT (key) DO UPDATE SET value=EXCLUDED.value', [key, String(value)]);
const num = async (key) => Number(await get(key)) || 0;
const list = async (key) => (await get(key)).split(',').map((s) => s.trim().replace(/^@/, '')).filter(Boolean);

module.exports = { get, set, num, list };
