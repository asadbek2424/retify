// Loads .env (if present) and exposes typed config. No external dependency.
const fs = require('fs');
const crypto = require('crypto');
const path = require('path');

const envFile = path.join(__dirname, '..', '.env');
if (fs.existsSync(envFile)) {
  for (const line of fs.readFileSync(envFile, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (!m || process.env[m[1]] !== undefined) continue;
    let v = m[2].trim();
    const q = /^(["'])(.*)\1$/.exec(v);
    // Quoted value is taken as-is; otherwise drop an inline "  # comment" (as in .env.example).
    v = q ? q[2] : v.replace(/(^|\s+)#.*$/, '').trim();
    process.env[m[1]] = v;
  }
}

const e = process.env;
const list = (v) => (v || '').split(',').map((s) => s.trim()).filter(Boolean);

// On Railway these come for free, so only BOT_TOKEN and ADMIN_IDS have to be entered by hand:
//   RAILWAY_PUBLIC_DOMAIN     -> WEBAPP_URL      (Settings -> Networking -> Generate Domain)
//   DATABASE_URL              <- PostgreSQL service (Variables -> Add Reference)
//   RAILWAY_ENVIRONMENT_NAME  -> production mode
//   BOT_TOKEN                 -> WEBHOOK_SECRET  (derived) and BOT_USERNAME (asked from Telegram at start)
const onRailway = !!(e.RAILWAY_ENVIRONMENT_NAME || e.RAILWAY_ENVIRONMENT || e.RAILWAY_PROJECT_ID);
const production = e.NODE_ENV ? e.NODE_ENV === 'production' : onRailway;
const derivedSecret = (token) => (token ? crypto.createHmac('sha256', 'rentify-webhook').update(token).digest('hex').slice(0, 48) : '');

const config = {
  port: Number(e.PORT || 3000),
  production,
  onRailway,
  botToken: e.BOT_TOKEN || '',
  botUsername: (e.BOT_USERNAME || '').replace(/^@/, ''),
  supportUsername: (e.SUPPORT_USERNAME || '').replace(/^@/, ''), // admin for manual card top-ups
  webAppShortName: e.WEBAPP_SHORT_NAME || '',      // t.me/<bot>/<short_name>?startapp=ref_123
  webAppUrl: (e.WEBAPP_URL || (e.RAILWAY_PUBLIC_DOMAIN ? 'https://' + e.RAILWAY_PUBLIC_DOMAIN : '')).replace(/\/+$/, ''),
  // Changes with every deploy: the Mini App is opened at a new URL and loads code from /v/<build>/, so no client keeps old files.
  build: (e.RAILWAY_GIT_COMMIT_SHA || e.RAILWAY_DEPLOYMENT_ID || String(Date.now())).slice(0, 12),
  webhookSecret: e.WEBHOOK_SECRET || derivedSecret(e.BOT_TOKEN || ''),
  adminIds: list(e.ADMIN_IDS).map(Number),
  // Railway: add a PostgreSQL service and reference its DATABASE_URL in this service's Variables
  databaseUrl: e.DATABASE_URL || 'postgres://rentify:rentify@localhost:5432/rentify_dev',
  hasDatabaseUrl: !!e.DATABASE_URL,
  starRateUzs: Number(e.STAR_RATE_UZS || 200),     // 1 Telegram Star = N so'm credited
  referralPercent: Number(e.REFERRAL_PERCENT || 5),
  initDataMaxAgeSec: Number(e.INITDATA_MAX_AGE || 86400),
  // DEV only: lets you open the app in a normal browser as a fake user. Ignored in production.
  devAuth: e.DEV_AUTH === '1' && !production,
  telegramApi: (e.TG_API_BASE || 'https://api.telegram.org').replace(/\/$/, ''), // tests point this at a mock
  userbotApiId: Number(e.TG_API_ID || 0),          // my.telegram.org -> API development tools
  userbotApiHash: e.TG_API_HASH || '',
  timezoneOffsetMin: Number(e.TZ_OFFSET_MIN || 300), // Asia/Tashkent = UTC+5, used for "daily" limits
};

module.exports = config;
