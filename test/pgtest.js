// Every test file gets its own fresh PostgreSQL database, dropped at the end.
// TEST_PG_URL: a server where this role may CREATE DATABASE (default: local rentify/rentify).
const { Client } = require('pg');

const admin = process.env.TEST_PG_URL || 'postgres://rentify:rentify@localhost:5432/postgres';

async function freshDb(prefix) {
  const name = `${prefix}_${Date.now()}_${Math.floor(Math.random() * 1e6)}`;
  const c = new Client({ connectionString: admin });
  await c.connect();
  await c.query(`CREATE DATABASE ${name}`);
  await c.end();
  const u = new URL(admin);
  u.pathname = '/' + name;
  return {
    url: u.toString(),
    async query(sql, params) { const k = new Client({ connectionString: u.toString() }); await k.connect(); try { return await k.query(sql, params); } finally { await k.end(); } },
    async drop() {
      const k = new Client({ connectionString: admin });
      await k.connect();
      await k.query(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`).catch(() => {});
      await k.end();
    },
  };
}

module.exports = { freshDb };
