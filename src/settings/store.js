'use strict';

const { SETTINGS, BY_KEY } = require('./schema');

/**
 * Settings with defaults, cached in memory. The cache is refreshed after a
 * save and expires after a short TTL, so a second app instance (if ever
 * scaled out) picks up changes within CACHE_TTL_MS.
 */
const CACHE_TTL_MS = 30_000;

function createSettingsStore(pool) {
  let cache = null;
  let loadedAt = 0;

  async function load() {
    const { rows } = await pool.query('SELECT key, value FROM settings');
    const values = Object.fromEntries(SETTINGS.map((s) => [s.key, s.default]));
    for (const row of rows) {
      if (BY_KEY.has(row.key)) values[row.key] = row.value;
    }
    cache = Object.freeze(values);
    loadedAt = Date.now();
    return cache;
  }

  return {
    async getAll() {
      if (cache && Date.now() - loadedAt < CACHE_TTL_MS) return cache;
      return load();
    },

    /** Saves a validated { key: value } map in one transaction. */
    async saveMany(values, adminId) {
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        for (const [key, value] of Object.entries(values)) {
          if (!BY_KEY.has(key)) throw new Error(`Unknown setting ${key}`);
          await client.query(
            `INSERT INTO settings (key, value, updated_by, updated_at)
             VALUES ($1, $2::jsonb, $3, now())
             ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_by = EXCLUDED.updated_by, updated_at = now()`,
            [key, JSON.stringify(value), adminId],
          );
        }
        await client.query('COMMIT');
      } catch (err) {
        await client.query('ROLLBACK').catch(() => {});
        throw err;
      } finally {
        client.release();
      }
      return load();
    },

    invalidate() {
      cache = null;
    },
  };
}

module.exports = { createSettingsStore };
