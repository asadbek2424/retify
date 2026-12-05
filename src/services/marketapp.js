// Marketapp (marketapp.org) — Telegram Stars and Premium from Fragment, paid in TON.
// Token: marketapp.org → connect your TON wallet → API → create token. Env: MARKETAPP_TOKEN.
// The buy endpoints return an unsigned TON transaction; ton.js signs and sends it from our wallet.
const { request } = require('./http');

const base = () => (process.env.MARKETAPP_API || 'https://api.marketapp.org').replace(/\/+$/, '');
const token = () => process.env.MARKETAPP_TOKEN || '';
const configured = () => !!token();
const post = async (path, body) => (await request(base() + path, {
  method: 'POST', headers: { Authorization: token() }, body: body || {}, name: 'Marketapp',
})).json;

const cleanUsername = (u) => String(u || '').trim().replace(/^@/, '').replace(/^https?:\/\/t\.me\//i, '');

module.exports = {
  configured,
  cleanUsername,
  starsPrice: (quantity) => post('/v1/fragment/stars/price/', { quantity }),          // { ton, gram, usd }
  starsRecipient: (username) => post('/v1/fragment/stars/recipient/', { username: cleanUsername(username) }), // { photo, name }
  buyStars: (username, quantity) => post('/v1/fragment/stars/buy/', { username: cleanUsername(username), quantity, currency: 'GRAM' }),
  premiumPrice: () => post('/v1/fragment/premium/price/'),                              // { months3, months6, months12 }
  premiumRecipient: (username) => post('/v1/fragment/premium/recipient/', { username: cleanUsername(username) }),
  buyPremium: (username, months) => post('/v1/fragment/premium/buy/', { username: cleanUsername(username), months, currency: 'GRAM' }),
};
