// SQLite storage (Node's built-in node:sqlite). All money is integer so'm.
const fs = require('fs');
const path = require('path');
const { DatabaseSync } = require('node:sqlite');
const config = require('./config');

fs.mkdirSync(path.dirname(config.dbPath), { recursive: true });
const db = new DatabaseSync(config.dbPath);
db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;');

db.exec(`
CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY,               -- Telegram user id
  first_name TEXT, last_name TEXT, username TEXT, photo_url TEXT, language_code TEXT,
  balance INTEGER NOT NULL DEFAULT 0 CHECK (balance >= 0),
  xp INTEGER NOT NULL DEFAULT 0,
  vip_until INTEGER NOT NULL DEFAULT 0,
  referrer_id INTEGER REFERENCES users(id),
  notify_rent INTEGER NOT NULL DEFAULT 1,
  created_at INTEGER NOT NULL, last_seen INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS products (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  type TEXT NOT NULL CHECK (type IN ('gift','game')),
  name TEXT NOT NULL, description TEXT NOT NULL DEFAULT '',
  category TEXT NOT NULL, image TEXT NOT NULL,
  price INTEGER NOT NULL, old_price INTEGER,
  rent_day INTEGER,                      -- NULL = not rentable
  stock INTEGER NOT NULL DEFAULT 0,      -- units for sale
  rent_units INTEGER NOT NULL DEFAULT 0, -- units available for rent at the same time
  is_new INTEGER NOT NULL DEFAULT 0, popularity INTEGER NOT NULL DEFAULT 0,
  needs_input TEXT,                      -- e.g. 'player_id' for game top-ups
  active INTEGER NOT NULL DEFAULT 1, sort INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS orders (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id),
  product_id INTEGER REFERENCES products(id),
  kind TEXT NOT NULL CHECK (kind IN ('purchase','rent','vip')),
  amount INTEGER NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('pending','completed','active','expired','cancelled')),
  input TEXT, days INTEGER, starts_at INTEGER, ends_at INTEGER, note TEXT,
  created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS orders_user ON orders(user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS orders_rent ON orders(kind, status, ends_at);
CREATE TABLE IF NOT EXISTS ledger (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id),
  amount INTEGER NOT NULL,
  type TEXT NOT NULL,                    -- topup|purchase|rent|vip|spin|task|referral|refund|admin
  ref TEXT, note TEXT, balance_after INTEGER NOT NULL, created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS ledger_user ON ledger(user_id, created_at DESC);
CREATE TABLE IF NOT EXISTS payments (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id),
  provider TEXT NOT NULL, payload TEXT NOT NULL UNIQUE,
  stars INTEGER, amount INTEGER NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('created','paid')),
  charge_id TEXT UNIQUE, created_at INTEGER NOT NULL, paid_at INTEGER
);
CREATE TABLE IF NOT EXISTS spins (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id),
  day TEXT NOT NULL, segment INTEGER NOT NULL, amount INTEGER NOT NULL, xp INTEGER NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS spins_day ON spins(user_id, day);
CREATE TABLE IF NOT EXISTS tasks (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  kind TEXT NOT NULL CHECK (kind IN ('channel','invite','first_purchase')),
  title TEXT NOT NULL, target TEXT, reward INTEGER NOT NULL, xp INTEGER NOT NULL DEFAULT 0,
  active INTEGER NOT NULL DEFAULT 1, sort INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS task_claims (
  user_id INTEGER NOT NULL REFERENCES users(id), task_id INTEGER NOT NULL REFERENCES tasks(id),
  created_at INTEGER NOT NULL, PRIMARY KEY (user_id, task_id)
);
CREATE TABLE IF NOT EXISTS vip_plans (
  id INTEGER PRIMARY KEY AUTOINCREMENT, months INTEGER NOT NULL, price INTEGER NOT NULL, active INTEGER NOT NULL DEFAULT 1
);
CREATE TABLE IF NOT EXISTS banners (
  id INTEGER PRIMARY KEY AUTOINCREMENT, title TEXT NOT NULL, subtitle TEXT, image TEXT NOT NULL,
  target TEXT NOT NULL, active INTEGER NOT NULL DEFAULT 1, sort INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS idem (
  user_id INTEGER NOT NULL, key TEXT NOT NULL, status INTEGER NOT NULL, body TEXT NOT NULL,
  created_at INTEGER NOT NULL, PRIMARY KEY (user_id, key)
);
-- Card payments with a unique amount (auto-confirmed from bank SMS bot messages)
CREATE TABLE IF NOT EXISTS card_payments (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id),
  kind TEXT NOT NULL CHECK (kind IN ('topup','purchase','rent')),
  base_amount INTEGER NOT NULL,          -- price / requested top-up
  amount INTEGER NOT NULL,               -- base + unique extra: exactly what the client must send
  status TEXT NOT NULL CHECK (status IN ('pending','review','paid','cancelled')),
  product_id INTEGER REFERENCES products(id), days INTEGER, input TEXT,
  receipt_file_id TEXT, paid_via TEXT, bank_message_id INTEGER, order_id INTEGER, cancel_reason TEXT,
  created_at INTEGER NOT NULL, expires_at INTEGER NOT NULL, paid_at INTEGER, updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS card_open ON card_payments(status, amount);
CREATE INDEX IF NOT EXISTS card_user ON card_payments(user_id, created_at DESC);
CREATE TABLE IF NOT EXISTS bank_messages (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  hash TEXT NOT NULL UNIQUE,             -- same bank message is processed only once
  source TEXT NOT NULL,                  -- userbot | forward
  text TEXT NOT NULL, amount INTEGER, card4 TEXT, msg_date INTEGER NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('matched','unmatched','ignored')),
  payment_id INTEGER, created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS notifications (
  id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL REFERENCES users(id),
  title TEXT NOT NULL, body TEXT NOT NULL, read INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL
);
`);

/** Run fn inside one IMMEDIATE transaction; rolls back on throw. */
function tx(fn) {
  db.exec('BEGIN IMMEDIATE');
  try { const r = fn(); db.exec('COMMIT'); return r; }
  catch (err) { db.exec('ROLLBACK'); throw err; }
}

const now = () => Date.now();

/** Change a balance and write the ledger row. Throws if it would go negative. Call inside tx(). */
function move(userId, amount, type, ref, note) {
  const u = db.prepare('SELECT balance FROM users WHERE id = ?').get(userId);
  if (!u) throw Object.assign(new Error('Foydalanuvchi topilmadi'), { status: 404, code: 'NO_USER' });
  const after = u.balance + amount;
  if (after < 0) throw Object.assign(new Error("Balans yetarli emas"), { status: 402, code: 'INSUFFICIENT_FUNDS', need: -after });
  db.prepare('UPDATE users SET balance = ? WHERE id = ?').run(after, userId);
  db.prepare('INSERT INTO ledger (user_id, amount, type, ref, note, balance_after, created_at) VALUES (?,?,?,?,?,?,?)')
    .run(userId, amount, type, ref == null ? null : String(ref), note || null, after, now());
  return after;
}

function notify(userId, title, body) {
  db.prepare('INSERT INTO notifications (user_id, title, body, created_at) VALUES (?,?,?,?)').run(userId, title, body, now());
}

module.exports = { db, tx, move, notify, now };
