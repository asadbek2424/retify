// Telegram WebApp authentication: validates initData on every request.
// https://core.telegram.org/bots/webapps#validating-data-received-via-the-mini-app
const crypto = require('crypto');
const config = require('./config');
const { q, one, now } = require('./db');
const { HttpError } = require('./errors');

function validateInitData(initData, botToken, maxAgeSec) {
  if (!initData || !botToken) return null;
  const params = new URLSearchParams(initData);
  const hash = params.get('hash');
  if (!hash) return null;
  params.delete('hash');
  const dataCheck = [...params.entries()].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)).map(([k, v]) => `${k}=${v}`).join('\n');
  const secret = crypto.createHmac('sha256', 'WebAppData').update(botToken).digest();
  const calc = crypto.createHmac('sha256', secret).update(dataCheck).digest('hex');
  const a = Buffer.from(calc, 'hex'), b = Buffer.from(hash, 'hex');
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  const authDate = Number(params.get('auth_date'));
  if (!authDate || Date.now() / 1000 - authDate > maxAgeSec) return null;
  let user;
  try { user = JSON.parse(params.get('user')); } catch { return null; }
  if (!user || !user.id) return null;
  return { user, startParam: params.get('start_param') || '' };
}

/** Create the user on first visit (and attach the referrer only then). */
async function upsertUser(u, startParam) {
  const t = now();
  let ref = null;
  const m = /^ref_(\d+)$/.exec(startParam || '');
  if (m && Number(m[1]) !== u.id && await one('SELECT 1 FROM users WHERE id = ?', [Number(m[1])])) ref = Number(m[1]);
  // referrer_id is written only by the INSERT, never changed for an existing user
  await q(`INSERT INTO users (id, first_name, last_name, username, photo_url, language_code, referrer_id, created_at, last_seen)
    VALUES (?,?,?,?,?,?,?,?,?)
    ON CONFLICT (id) DO UPDATE SET first_name=EXCLUDED.first_name, last_name=EXCLUDED.last_name, username=EXCLUDED.username,
      photo_url=EXCLUDED.photo_url, language_code=EXCLUDED.language_code, last_seen=EXCLUDED.last_seen`,
  [u.id, u.first_name || '', u.last_name || '', u.username || '', u.photo_url || '', u.language_code || '', ref, t, t]);
  return u.id;
}

async function authMiddleware(req, _res, next) {
  try {
    const h = req.get('authorization') || '';
    if (h.startsWith('tma ')) {
      const v = validateInitData(h.slice(4), config.botToken, config.initDataMaxAgeSec);
      if (!v) return next(new HttpError(401, 'BAD_INITDATA', "Telegram ma'lumotlari tasdiqlanmadi. Ilovani bot orqali qayta oching."));
      req.userId = await upsertUser(v.user, v.startParam);
      return next();
    }
    if (config.devAuth && req.get('x-dev-user')) {
      const id = Number(req.get('x-dev-user'));
      if (!Number.isSafeInteger(id) || id <= 0) return next(new HttpError(401, 'BAD_DEV_USER', 'Dev user noto\'g\'ri'));
      req.userId = await upsertUser({ id, first_name: req.get('x-dev-name') || 'Dev', username: 'dev' + id }, req.get('x-dev-start') || '');
      return next();
    }
    next(new HttpError(401, 'NO_AUTH', 'Ilovani Telegram ichida oching.'));
  } catch (e) { next(e); }
}

module.exports = { validateInitData, authMiddleware, upsertUser };
