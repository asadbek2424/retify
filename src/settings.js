// Admin-editable settings (bot commands write them to the DB). Env values are the defaults.
const { db } = require('./db');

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
};

function get(key) {
  const r = db.prepare('SELECT value FROM settings WHERE key=?').get(key);
  return r ? r.value : (DEFAULTS[key] ?? '');
}
function set(key, value) {
  db.prepare('INSERT INTO settings (key,value) VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value').run(key, String(value));
}
const num = (key) => Number(get(key)) || 0;
const list = (key) => get(key).split(',').map((s) => s.trim().replace(/^@/, '')).filter(Boolean);

module.exports = { get, set, num, list };
