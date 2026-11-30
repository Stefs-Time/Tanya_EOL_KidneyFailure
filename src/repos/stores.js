'use strict';

const { BY_KEY } = require('../stores/catalog');

const CACHE_TTL_MS = 30_000;

function decorate(row) {
  const def = BY_KEY.get(row.store) ?? BY_KEY.get('custom');
  return { ...row, storeName: def.name, format: def.format };
}

function createStoresRepo(pool) {
  let cache = null;
  let loadedAt = 0;

  async function loadEnabled() {
    const { rows } = await pool.query(
      'SELECT id, store, label, url, note FROM store_links WHERE enabled ORDER BY sort_order, id',
    );
    cache = rows.map(decorate);
    loadedAt = Date.now();
    return cache;
  }

  const repo = {
    /** Enabled stores for the public site (cached briefly). */
    async enabled() {
      if (cache && Date.now() - loadedAt < CACHE_TTL_MS) return cache;
      return loadEnabled();
    },

    invalidate() {
      cache = null;
    },

    async listAll() {
      const { rows } = await pool.query('SELECT * FROM store_links ORDER BY sort_order, id');
      return rows.map(decorate);
    },

    async findById(id) {
      const { rows } = await pool.query('SELECT * FROM store_links WHERE id = $1', [id]);
      return rows[0] ? decorate(rows[0]) : null;
    },

    async create({ store, label, url, note, enabled }) {
      const { rows } = await pool.query(
        `INSERT INTO store_links (store, label, url, note, enabled, sort_order)
         VALUES ($1, $2, $3, $4, $5, (SELECT coalesce(max(sort_order), -1) + 1 FROM store_links))
         RETURNING id`,
        [store, label, url, note, enabled],
      );
      repo.invalidate();
      return rows[0].id;
    },

    async update(id, { label, url, note, enabled }) {
      const { rowCount } = await pool.query(
        `UPDATE store_links SET label = $2, url = $3, note = $4, enabled = $5, updated_at = now() WHERE id = $1`,
        [id, label, url, note, enabled],
      );
      repo.invalidate();
      return rowCount === 1;
    },

    async remove(id) {
      const { rowCount } = await pool.query('DELETE FROM store_links WHERE id = $1', [id]);
      repo.invalidate();
      return rowCount === 1;
    },

    /** Swaps a store with its neighbour (direction -1 = up, 1 = down). */
    async move(id, direction) {
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        const { rows } = await client.query('SELECT id FROM store_links ORDER BY sort_order, id FOR UPDATE');
        const ids = rows.map((r) => r.id);
        const i = ids.indexOf(id);
        const j = i + direction;
        if (i !== -1 && j >= 0 && j < ids.length) {
          [ids[i], ids[j]] = [ids[j], ids[i]];
          for (let k = 0; k < ids.length; k += 1) {
            await client.query('UPDATE store_links SET sort_order = $2 WHERE id = $1', [ids[k], k]);
          }
        }
        await client.query('COMMIT');
      } catch (err) {
        await client.query('ROLLBACK').catch(() => {});
        throw err;
      } finally {
        client.release();
      }
      repo.invalidate();
    },
  };
  return repo;
}

module.exports = { createStoresRepo };
