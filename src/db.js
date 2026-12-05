// PostgreSQL storage (Railway: add a PostgreSQL service, DATABASE_URL is linked to this service).
// All money is integer so'm. Times are BIGINT milliseconds.
//
// Queries use "?" placeholders (converted to $1, $2 ...). Inside tx(fn) every q/one/all call
// automatically runs on the transaction's connection (AsyncLocalStorage), so helpers need no client argument.
const { AsyncLocalStorage } = require('async_hooks');
const { Pool, types } = require('pg');
const config = require('./config');

types.setTypeParser(20, (v) => Number(v));   // BIGINT / COUNT(*) -> number (all our values are < 2^53)
types.setTypeParser(1700, (v) => Number(v)); // NUMERIC / SUM() -> number

const pool = new Pool({ connectionString: config.databaseUrl, max: Number(process.env.PG_POOL_MAX || 10) });
pool.on('error', (e) => console.error('postgres pool error', e.message));
const als = new AsyncLocalStorage();

const conv = (sql) => { let i = 0; return sql.replace(/\?/g, () => '$' + (++i)); };
const client = () => als.getStore() || pool;
const q = (sql, params = []) => client().query(conv(sql), params);
const one = async (sql, params) => (await q(sql, params)).rows[0];
const all = async (sql, params) => (await q(sql, params)).rows;
const run = async (sql, params) => { const r = await q(sql, params); return { changes: r.rowCount, rows: r.rows }; };

/** Run fn in one transaction; rolls back on throw. Nested calls join the outer transaction. */
async function tx(fn) {
  if (als.getStore()) return fn();
  const c = await pool.connect();
  try {
    await c.query('BEGIN');
    const r = await als.run(c, fn);
    await c.query('COMMIT');
    return r;
  } catch (err) {
    await c.query('ROLLBACK').catch(() => {});
    throw err;
  } finally { c.release(); }
}
/** Serialises transactions that share a key (held until COMMIT). Call inside tx(). */
const lock = (key) => q('SELECT pg_advisory_xact_lock(hashtext(?))', [String(key)]);

const now = () => Date.now();

/** Change a balance and write the ledger row. Locks the user row. Throws if it would go negative. Call inside tx(). */
async function move(userId, amount, type, ref, note) {
  const u = await one('SELECT balance FROM users WHERE id = ? FOR UPDATE', [userId]);
  if (!u) throw Object.assign(new Error('Foydalanuvchi topilmadi'), { status: 404, code: 'NO_USER' });
  const after = u.balance + amount;
  if (after < 0) throw Object.assign(new Error('Balans yetarli emas'), { status: 402, code: 'INSUFFICIENT_FUNDS', need: -after });
  await q('UPDATE users SET balance = ? WHERE id = ?', [after, userId]);
  await q('INSERT INTO ledger (user_id, amount, type, ref, note, balance_after, created_at) VALUES (?,?,?,?,?,?,?)',
    [userId, amount, type, ref == null ? null : String(ref), note || null, after, now()]);
  return after;
}

const notify = (userId, title, body) =>
  q('INSERT INTO notifications (user_id, title, body, created_at) VALUES (?,?,?,?)', [userId, title, body, now()]);

const SCHEMA = `
CREATE TABLE IF NOT EXISTS users (
  id BIGINT PRIMARY KEY,
  first_name TEXT, last_name TEXT, username TEXT, photo_url TEXT, language_code TEXT,
  balance BIGINT NOT NULL DEFAULT 0 CHECK (balance >= 0),
  xp BIGINT NOT NULL DEFAULT 0,
  vip_until BIGINT NOT NULL DEFAULT 0,
  referrer_id BIGINT REFERENCES users(id),
  notify_rent BOOLEAN NOT NULL DEFAULT TRUE,
  created_at BIGINT NOT NULL, last_seen BIGINT NOT NULL
);
CREATE TABLE IF NOT EXISTS products (
  id BIGSERIAL PRIMARY KEY,
  type TEXT NOT NULL CHECK (type IN ('gift','game','sub')),
  name TEXT NOT NULL, description TEXT NOT NULL DEFAULT '',
  category TEXT NOT NULL, image TEXT NOT NULL,
  price BIGINT NOT NULL, old_price BIGINT,
  rent_day BIGINT,
  stock INTEGER NOT NULL DEFAULT 0,
  rent_units INTEGER NOT NULL DEFAULT 0,
  is_new BOOLEAN NOT NULL DEFAULT FALSE, popularity INTEGER NOT NULL DEFAULT 0,
  needs_input TEXT,
  active BOOLEAN NOT NULL DEFAULT TRUE, sort INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS orders (
  id BIGSERIAL PRIMARY KEY,
  user_id BIGINT NOT NULL REFERENCES users(id),
  product_id BIGINT REFERENCES products(id),
  kind TEXT NOT NULL CHECK (kind IN ('purchase','rent','vip')),
  amount BIGINT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('pending','completed','active','expired','cancelled')),
  input TEXT, days INTEGER, starts_at BIGINT, ends_at BIGINT, note TEXT,
  created_at BIGINT NOT NULL, updated_at BIGINT NOT NULL
);
CREATE INDEX IF NOT EXISTS orders_user ON orders(user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS orders_rent ON orders(kind, status, ends_at);
CREATE TABLE IF NOT EXISTS ledger (
  id BIGSERIAL PRIMARY KEY,
  user_id BIGINT NOT NULL REFERENCES users(id),
  amount BIGINT NOT NULL,
  type TEXT NOT NULL,
  ref TEXT, note TEXT, balance_after BIGINT NOT NULL, created_at BIGINT NOT NULL
);
CREATE INDEX IF NOT EXISTS ledger_user ON ledger(user_id, created_at DESC);
CREATE TABLE IF NOT EXISTS payments (
  id BIGSERIAL PRIMARY KEY,
  user_id BIGINT NOT NULL REFERENCES users(id),
  provider TEXT NOT NULL, payload TEXT NOT NULL UNIQUE,
  stars INTEGER, amount BIGINT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('created','paid')),
  charge_id TEXT UNIQUE, created_at BIGINT NOT NULL, paid_at BIGINT
);
CREATE TABLE IF NOT EXISTS spins (
  id BIGSERIAL PRIMARY KEY,
  user_id BIGINT NOT NULL REFERENCES users(id),
  day TEXT NOT NULL, segment INTEGER NOT NULL, amount BIGINT NOT NULL, xp INTEGER NOT NULL,
  created_at BIGINT NOT NULL
);
CREATE INDEX IF NOT EXISTS spins_day ON spins(user_id, day);
CREATE TABLE IF NOT EXISTS tasks (
  id BIGSERIAL PRIMARY KEY,
  kind TEXT NOT NULL CHECK (kind IN ('channel','invite','first_purchase')),
  title TEXT NOT NULL, target TEXT, reward BIGINT NOT NULL, xp INTEGER NOT NULL DEFAULT 0,
  active BOOLEAN NOT NULL DEFAULT TRUE, sort INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS task_claims (
  user_id BIGINT NOT NULL REFERENCES users(id), task_id BIGINT NOT NULL REFERENCES tasks(id),
  created_at BIGINT NOT NULL, PRIMARY KEY (user_id, task_id)
);
CREATE TABLE IF NOT EXISTS vip_plans (
  id BIGSERIAL PRIMARY KEY, months INTEGER NOT NULL, price BIGINT NOT NULL, active BOOLEAN NOT NULL DEFAULT TRUE
);
CREATE TABLE IF NOT EXISTS banners (
  id BIGSERIAL PRIMARY KEY, title TEXT NOT NULL, subtitle TEXT, image TEXT NOT NULL,
  target TEXT NOT NULL, active BOOLEAN NOT NULL DEFAULT TRUE, sort INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS idem (
  user_id BIGINT NOT NULL, key TEXT NOT NULL, status INTEGER NOT NULL, body TEXT NOT NULL,
  created_at BIGINT NOT NULL, PRIMARY KEY (user_id, key)
);
CREATE TABLE IF NOT EXISTS notifications (
  id BIGSERIAL PRIMARY KEY, user_id BIGINT NOT NULL REFERENCES users(id),
  title TEXT NOT NULL, body TEXT NOT NULL, read BOOLEAN NOT NULL DEFAULT FALSE, created_at BIGINT NOT NULL
);
CREATE INDEX IF NOT EXISTS notifications_user ON notifications(user_id, id DESC);
CREATE TABLE IF NOT EXISTS card_payments (
  id BIGSERIAL PRIMARY KEY,
  user_id BIGINT NOT NULL REFERENCES users(id),
  kind TEXT NOT NULL CHECK (kind IN ('topup','purchase','rent','service')),
  base_amount BIGINT NOT NULL,
  amount BIGINT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('pending','review','paid','cancelled')),
  product_id BIGINT REFERENCES products(id), days INTEGER, input TEXT,
  details JSONB,
  receipt_file_id TEXT, paid_via TEXT, bank_message_id BIGINT, order_id BIGINT, cancel_reason TEXT,
  created_at BIGINT NOT NULL, expires_at BIGINT NOT NULL, paid_at BIGINT, updated_at BIGINT NOT NULL
);
CREATE INDEX IF NOT EXISTS card_open ON card_payments(status, amount);
CREATE INDEX IF NOT EXISTS card_user ON card_payments(user_id, created_at DESC);
CREATE TABLE IF NOT EXISTS bank_messages (
  id BIGSERIAL PRIMARY KEY,
  hash TEXT NOT NULL UNIQUE,
  source TEXT NOT NULL,
  text TEXT NOT NULL, amount BIGINT, card4 TEXT, msg_date BIGINT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('matched','unmatched','ignored')),
  payment_id BIGINT, created_at BIGINT NOT NULL
);
CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS service_orders (
  id BIGSERIAL PRIMARY KEY,
  user_id BIGINT NOT NULL REFERENCES users(id),
  service TEXT NOT NULL CHECK (service IN ('stars','premium','smm','number')),
  amount BIGINT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('pending','processing','completed','partial','refunded','failed')),
  details JSONB NOT NULL DEFAULT '{}',
  provider_ref TEXT, error TEXT, refunded BIGINT NOT NULL DEFAULT 0,
  created_at BIGINT NOT NULL, updated_at BIGINT NOT NULL
);
CREATE INDEX IF NOT EXISTS service_orders_user ON service_orders(user_id, id DESC);
CREATE INDEX IF NOT EXISTS service_orders_status ON service_orders(status, service);
CREATE TABLE IF NOT EXISTS smm_services (
  id BIGINT PRIMARY KEY,
  name TEXT NOT NULL, category TEXT NOT NULL DEFAULT '', type TEXT,
  rate NUMERIC NOT NULL,
  min INTEGER NOT NULL, max INTEGER NOT NULL,
  section TEXT,
  title TEXT,
  updated_at BIGINT NOT NULL
);
`;

let ready = null;
/** Creates the tables (idempotent). server.js awaits it before listening. */
const init = () => (ready = ready || (async () => {
  const c = await pool.connect();                       // lock + DDL + unlock on one connection
  try {
    await c.query('SELECT pg_advisory_lock(424242)');   // two starting replicas never race on DDL
    try { await c.query(SCHEMA); } finally { await c.query('SELECT pg_advisory_unlock(424242)'); }
  } finally { c.release(); }
  return true;
})());
const close = () => pool.end();

module.exports = { pool, q, one, all, run, tx, lock, move, notify, now, init, close };
