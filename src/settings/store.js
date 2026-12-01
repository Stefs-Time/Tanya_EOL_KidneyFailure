'use strict';

const { SETTINGS, BY_KEY, SECRET_KEYS } = require('./schema');

/**
 * Settings with defaults, cached in memory. The cache is refreshed after a
 * save and expires after a short TTL, so a second app instance (if ever
 * scaled out) picks up changes within CACHE_TTL_MS.
 */
const CACHE_TTL_MS = 30_000;

/**
 * Secret settings are stored encrypted and never appear in getAll(): there a
 * secret's value is only `true` (saved) or `false` (not set). Server code
 * reads the plaintext with getSecret().
 */
function createSettingsStore(pool, secretBox) {
  let cache = null;
  let secrets = new Map();
  let loadedAt = 0;

  async function load() {
    const { rows } = await pool.query('SELECT key, value FROM settings');
    const values = Object.fromEntries(SETTINGS.map((s) => [s.key, s.type === 'secret' ? false : s.default]));
    const nextSecrets = new Map();
    for (const row of rows) {
      if (!BY_KEY.has(row.key) || BY_KEY.get(row.key).locked) continue; // locked: code value wins
      if (SECRET_KEYS.has(row.key)) {
        const plain = secretBox.decrypt(row.value);
        // Undecryptable (SESSION_SECRET changed) counts as not set.
        values[row.key] = plain !== null;
        if (plain !== null) nextSecrets.set(row.key, plain);
      } else {
        values[row.key] = row.value;
      }
    }
    cache = Object.freeze(values);
    secrets = nextSecrets;
    loadedAt = Date.now();
    return cache;
  }

  return {
    async getAll() {
      if (cache && Date.now() - loadedAt < CACHE_TTL_MS) return cache;
      return load();
    },

    async getSecret(key) {
      if (!SECRET_KEYS.has(key)) throw new Error(`${key} is not a secret setting`);
      if (!cache || Date.now() - loadedAt >= CACHE_TTL_MS) await load();
      return secrets.get(key) ?? null;
    },

    /**
     * Saves a validated { key: value } map in one transaction. Secret values
     * are encrypted; a secret value of null removes it.
     */
    async saveMany(values, adminId) {
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        for (const [key, value] of Object.entries(values)) {
          if (!BY_KEY.has(key)) throw new Error(`Unknown setting ${key}`);
          if (BY_KEY.get(key).locked) continue;
          if (SECRET_KEYS.has(key) && value === null) {
            await client.query('DELETE FROM settings WHERE key = $1', [key]);
            continue;
          }
          const stored = SECRET_KEYS.has(key) ? secretBox.encrypt(value) : value;
          await client.query(
            `INSERT INTO settings (key, value, updated_by, updated_at)
             VALUES ($1, $2::jsonb, $3, now())
             ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_by = EXCLUDED.updated_by, updated_at = now()`,
            [key, JSON.stringify(stored), adminId],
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
