'use strict';
const fs = require('fs');
const path = require('path');
const { Pool } = require('pg');

const pool = new Pool({
  host: process.env.PGHOST || 'db',
  port: +(process.env.PGPORT || 5432),
  user: process.env.PGUSER,
  password: process.env.PGPASSWORD,
  database: process.env.PGDATABASE,
  max: 15,
  idleTimeoutMillis: 30000,
});
pool.on('error', (e) => console.error('[db] error de pool:', e.message));

const q = (text, params) => pool.query(text, params);
const one = async (text, params) => (await pool.query(text, params)).rows[0] || null;
const many = async (text, params) => (await pool.query(text, params)).rows;

/**
 * Ejecuta fn(client) dentro de una transacción. Si fn lanza, se hace ROLLBACK
 * y el error se propaga; si no, COMMIT. El client expone q/one/many.
 */
async function tx(fn) {
  const client = await pool.connect();
  const c = {
    query: (t, p) => client.query(t, p),
    q: (t, p) => client.query(t, p),
    one: async (t, p) => (await client.query(t, p)).rows[0] || null,
    many: async (t, p) => (await client.query(t, p)).rows,
  };
  try {
    await client.query('BEGIN');
    const res = await fn(c);
    await client.query('COMMIT');
    return res;
  } catch (e) {
    try { await client.query('ROLLBACK'); } catch (_) { /* conexión rota */ }
    throw e;
  } finally {
    client.release();
  }
}

async function migrate() {
  for (let i = 0; i < 30; i++) {
    try { await pool.query('SELECT 1'); break; } catch (e) {
      console.log('[db] esperando a PostgreSQL…', e.message);
      await new Promise((r) => setTimeout(r, 2000));
    }
  }
  const sql = fs.readFileSync(path.join(__dirname, 'schema.sql'), 'utf8');
  await tx(async (c) => {
    await c.q('SELECT pg_advisory_xact_lock(424242)');
    await c.q(sql);
  });
  console.log('[db] esquema aplicado');
}

module.exports = { pool, q, one, many, tx, migrate };
