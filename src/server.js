const path = require('path');
const express = require('express');
const config = require('./config');
const db = require('./db');
const { seed } = require('./seed');
const { router, expireRentals } = require('./api');
const tg = require('./telegram');
const cardpay = require('./cardpay');
const userbot = require('./userbot');
const services = require('./services/core');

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

const PUBLIC = path.join(__dirname, '..', 'public');
const indexHtml = require('fs').readFileSync(path.join(PUBLIC, 'index.html'), 'utf8')
  .replace('href="/css/app.css"', `href="/v/${config.build}/css/app.css"`)
  .replace('src="/js/main.js"', `src="/v/${config.build}/js/main.js"`);
const sendIndex = (_req, res) => res.set('Cache-Control', 'no-cache').type('html').send(indexHtml);
app.get(['/', '/index.html'], sendIndex);
// Versioned code: /v/<build>/js/main.js imports ./pages.js -> /v/<build>/js/pages.js (a new URL every deploy)
app.use('/v/:build', express.static(PUBLIC, { index: false, maxAge: '30d', immutable: true }));
// HTML/JS/CSS are revalidated on every open (ETag), so a new deploy shows up at once; images are cached for a day.
app.use(express.static(path.join(__dirname, '..', 'public'), {
  index: 'index.html',
  setHeaders: (res, file) => res.set('Cache-Control', /\.(html|js|css)$/.test(file) ? 'no-cache' : 'public, max-age=86400'),
}));
app.get('/{*splat}', (req, res, next) => (req.path.startsWith('/api') ? next() : sendIndex(req, res)));

// JSON errors with a stable shape: { error: { code, message } }
app.use((err, _req, res, _next) => {
  if (err.type === 'entity.too.large') Object.assign(err, { code: 'TOO_LARGE', message: 'Fayl juda katta (6 MB gacha)' });
  const status = err.status || (err.type === 'entity.parse.failed' ? 400 : 500);
  if (status >= 500) console.error(err);
  res.status(status).json({ error: { code: err.code || 'SERVER_ERROR', message: status >= 500 && !err.code ? "Serverda xatolik. Qayta urinib ko'ring." : err.message, ...(err.need ? { need: err.need } : {}) } });
});

const every = (ms, name, fn) => setInterval(() => fn().catch((e) => console.error(name, e)), ms).unref();

async function main() {
  if (config.onRailway && !config.hasDatabaseUrl) {
    console.error("❌ DATABASE_URL yo'q. Railway: Rentify servisi → Variables → New Variable → nomi DATABASE_URL, qiymati ${{Postgres.DATABASE_URL}} → Deploy.");
    process.exit(1);
  }
  await db.init();
  await seed();
  await expireRentals();
  await cardpay.expirePayments();
  every(60e3, 'expire rentals', expireRentals);
  every(60e3, 'expire card payments', cardpay.expirePayments);
  every(services.POLL_MS, 'service orders', services.poll); // SMM status, SMS codes, TON confirmations
  app.listen(config.port, onListen);
}

async function onListen() {
  console.log(`Rentify on :${config.port}${config.devAuth ? ' (DEV_AUTH on — never in production)' : ''}`);
  if (!config.botToken) console.warn('⚠️  BOT_TOKEN yo\'q: bot, to\'lovlar va Telegram kirish ishlamaydi.');
  if (!config.adminIds.length) console.warn('⚠️  ADMIN_IDS yo\'q: admin buyruqlari va to\'lov tasdiqlari hech kimga bormaydi.');
  if (config.onRailway && !config.webAppUrl) console.warn('⚠️  Domen yo\'q: Settings → Networking → Generate Domain bosing.');
  if (config.botToken && !config.botUsername) {
    try { config.botUsername = (await tg.call('getMe', {})).username || ''; console.log('Bot: @' + config.botUsername); }
    catch (e) { console.warn('getMe failed:', e.message); }
  }
  if (config.botToken && config.webAppUrl && config.webhookSecret) {
    try {
      await tg.call('setWebhook', { url: `${config.webAppUrl}/tg/webhook/${config.webhookSecret}`, secret_token: config.webhookSecret,
        allowed_updates: ['message', 'pre_checkout_query', 'callback_query'] });
      console.log('Webhook set');
      // Menu button next to the chat input opens the Mini App (same as BotFather -> Menu Button)
      await tg.call('setChatMenuButton', { menu_button: { type: 'web_app', text: 'Rentify', web_app: { url: `${config.webAppUrl}/?v=${config.build}` } } })
        .catch((e) => console.warn('setChatMenuButton failed:', e.message));
    } catch (e) { console.warn('setWebhook failed:', e.message); }
  }
  userbot.start().catch((e) => console.error('userbot', e));
  console.log('Xizmatlar:', JSON.stringify(await services.availability()));
}

main().catch((e) => { console.error('Start failed:', e); process.exit(1); });
