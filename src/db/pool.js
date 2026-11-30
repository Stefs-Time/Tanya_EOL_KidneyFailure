'use strict';

const { Pool, types } = require('pg');

// Return bigint (int8) columns as JS numbers instead of strings, so IDs
// compare correctly (1 === 1, not 1 === '1'). IDs here stay far below 2^53.
types.setTypeParser(types.builtins.INT8, (v) => {
  const n = Number(v);
  if (!Number.isSafeInteger(n)) throw new Error(`int8 value ${v} exceeds safe integer range`);
  return n;
});

function createPool(databaseUrl) {
  const pool = new Pool({
    connectionString: databaseUrl,
    max: Number.parseInt(process.env.PG_POOL_MAX ?? '10', 10),
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 10_000,
    statement_timeout: 15_000,
    application_name: 'tanya-site',
    // Day boundaries in statistics follow South African time.
    options: `-c timezone=${process.env.APP_TIMEZONE || 'Africa/Johannesburg'}`,
  });
  // An idle client erroring (e.g. DB restart) must not crash the process.
  pool.on('error', (err) => console.error('Postgres pool error:', err.message));
  return pool;
}

/** Runs fn inside a transaction, rolling back on any error. */
async function withTransaction(pool, fn) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

module.exports = { createPool, withTransaction };
