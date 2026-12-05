// Loads .env (if present) and exposes typed config. No external dependency.
const fs = require('fs');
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

const config = {
  port: Number(e.PORT || 3000),
  production: e.NODE_ENV === 'production',
  botToken: e.BOT_TOKEN || '',
  botUsername: (e.BOT_USERNAME || '').replace(/^@/, ''),
  supportUsername: (e.SUPPORT_USERNAME || '').replace(/^@/, ''), // admin for manual card top-ups
  webAppShortName: e.WEBAPP_SHORT_NAME || '',      // t.me/<bot>/<short_name>?startapp=ref_123
  webAppUrl: e.WEBAPP_URL || '',                   // public https URL of this server
  webhookSecret: e.WEBHOOK_SECRET || '',
  adminIds: list(e.ADMIN_IDS).map(Number),
  dbPath: e.DB_PATH || path.join(__dirname, '..', 'data', 'rentify.db'),
  starRateUzs: Number(e.STAR_RATE_UZS || 200),     // 1 Telegram Star = N so'm credited
  referralPercent: Number(e.REFERRAL_PERCENT || 5),
  initDataMaxAgeSec: Number(e.INITDATA_MAX_AGE || 86400),
  // DEV only: lets you open the app in a normal browser as a fake user. Ignored in production.
  devAuth: e.DEV_AUTH === '1' && e.NODE_ENV !== 'production',
  telegramApi: (e.TG_API_BASE || 'https://api.telegram.org').replace(/\/$/, ''), // tests point this at a mock
  userbotApiId: Number(e.TG_API_ID || 0),          // my.telegram.org -> API development tools
  userbotApiHash: e.TG_API_HASH || '',
  timezoneOffsetMin: Number(e.TZ_OFFSET_MIN || 300), // Asia/Tashkent = UTC+5, used for "daily" limits
};

module.exports = config;
