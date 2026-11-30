'use strict';

function createMediaRepo(pool) {
  return {
    async create({ data, width, height, mimeType, altText = '' }, adminId) {
      const { rows } = await pool.query(
        `INSERT INTO media (mime_type, width, height, byte_size, data, alt_text, created_by)
         VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id, width, height`,
        [mimeType, width, height, data.length, data, altText, adminId],
      );
      return rows[0];
    },

    async get(id) {
      const { rows } = await pool.query('SELECT mime_type, data, byte_size FROM media WHERE id = $1', [id]);
      return rows[0] ?? null;
    },

    async exists(id) {
      return (await pool.query('SELECT 1 FROM media WHERE id = $1', [id])).rows.length === 1;
    },

    async list(limit = 60) {
      const { rows } = await pool.query(
        'SELECT id, width, height, byte_size, alt_text, created_at FROM media ORDER BY created_at DESC LIMIT $1',
        [limit],
      );
      return rows;
    },

    async remove(id) {
      return (await pool.query('DELETE FROM media WHERE id = $1', [id])).rowCount === 1;
    },
  };
}

module.exports = { createMediaRepo };
