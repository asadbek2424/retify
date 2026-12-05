const path = require('path');
const express = require('express');
const config = require('./config');
require('./db');
const { seed } = require('./seed');
const { router, expireRentals } = require('./api');
const tg = require('./telegram');
const cardpay = require('./cardpay');
const userbot = require('./userbot');

seed();
const app = express();
app.disable('x-powered-by');
app.set('trust proxy', 1);
app.use(express.json({ limit: '32kb' }));

app.use((req, res, next) => {
  res.set('X-Content-Type-Options', 'nosniff');
  res.set('Referrer-Policy', 'no-referrer');
  next();
});

app.get('/healthz', (_req, res) => res.json({ ok: true }));
app.use('/api', router);

// Telegram webhook: https://<host>/tg/webhook/<WEBHOOK_SECRET>
app.post('/tg/webhook/:secret', async (req, res) => {
  if (!config.webhookSecret || req.params.secret !== config.webhookSecret
    || req.get('x-telegram-bot-api-secret-token') !== config.webhookSecret) return res.sendStatus(403);
  try { await tg.handleUpdate(req.body); } catch (e) { console.error('update failed', e); }
  res.json({ ok: true });
});

app.use(express.static(path.join(__dirname, '..', 'public'), { maxAge: '1h', index: 'index.html' }));
app.get('*', (req, res, next) => (req.path.startsWith('/api') ? next() : res.sendFile(path.join(__dirname, '..', 'public', 'index.html'))));

// JSON errors with a stable shape: { error: { code, message } }
app.use((err, _req, res, _next) => {
  if (err.type === 'entity.too.large') Object.assign(err, { code: 'TOO_LARGE', message: 'Fayl juda katta (6 MB gacha)' });
  const status = err.status || (err.type === 'entity.parse.failed' ? 400 : 500);
  if (status >= 500) console.error(err);
  res.status(status).json({ error: { code: err.code || 'SERVER_ERROR', message: status >= 500 && !err.code ? "Serverda xatolik. Qayta urinib ko'ring." : err.message, ...(err.need ? { need: err.need } : {}) } });
});

setInterval(() => {
  try { expireRentals(); } catch (e) { console.error(e); }
  try { cardpay.expirePayments(); } catch (e) { console.error(e); }
}, 60e3).unref();
expireRentals();
cardpay.expirePayments();

app.listen(config.port, async () => {
  console.log(`Rentify on :${config.port}${config.devAuth ? ' (DEV_AUTH on — never in production)' : ''}`);
  if (config.botToken && config.webAppUrl && config.webhookSecret) {
    try {
      await tg.call('setWebhook', { url: `${config.webAppUrl}/tg/webhook/${config.webhookSecret}`, secret_token: config.webhookSecret,
        allowed_updates: ['message', 'pre_checkout_query', 'callback_query'] });
      console.log('Webhook set');
    } catch (e) { console.warn('setWebhook failed:', e.message); }
  }
  userbot.start().catch((e) => console.error('userbot', e));
});
