'use strict';

const fs = require('node:fs/promises');
const path = require('node:path');

const MIGRATIONS_DIR = path.join(__dirname, 'migrations');
// Arbitrary constant so only one process migrates at a time (e.g. overlapping deploys).
const LOCK_KEY = 72_310_001;

/**
 * Applies pending migrations in filename order. Each runs in its own
 * transaction. Supports .sql files and .js files exporting `async up(client)`.
 */
async function migrate(pool, { log = console.log } = {}) {
  const client = await pool.connect();
  try {
    await client.query('SELECT pg_advisory_lock($1)', [LOCK_KEY]);
    await client.query(`
      CREATE TABLE IF NOT EXISTS schema_migrations (
        name        text PRIMARY KEY,
        applied_at  timestamptz NOT NULL DEFAULT now()
      )`);
    const { rows } = await client.query('SELECT name FROM schema_migrations');
    const applied = new Set(rows.map((r) => r.name));
    const files = (await fs.readdir(MIGRATIONS_DIR)).filter((f) => /^\d+_.+\.(sql|js)$/.test(f)).sort();

    for (const file of files) {
      if (applied.has(file)) continue;
      log(`Applying migration ${file}`);
      await client.query('BEGIN');
      try {
        if (file.endsWith('.sql')) {
          await client.query(await fs.readFile(path.join(MIGRATIONS_DIR, file), 'utf8'));
        } else {
          await require(path.join(MIGRATIONS_DIR, file)).up(client);
        }
        await client.query('INSERT INTO schema_migrations (name) VALUES ($1)', [file]);
        await client.query('COMMIT');
      } catch (err) {
        await client.query('ROLLBACK').catch(() => {});
        throw new Error(`Migration ${file} failed: ${err.message}`);
      }
    }
  } finally {
    await client.query('SELECT pg_advisory_unlock($1)', [LOCK_KEY]).catch(() => {});
    client.release();
  }
}

module.exports = { migrate };

if (require.main === module) {
  const { createPool } = require('./pool');
  if (!process.env.DATABASE_URL) {
    console.error('DATABASE_URL is required');
    process.exit(1);
  }
  const pool = createPool(process.env.DATABASE_URL);
  migrate(pool)
    .then(() => console.log('Migrations complete'))
    .catch((err) => {
      console.error(err.message);
      process.exitCode = 1;
    })
    .finally(() => pool.end());
}
