'use strict';

const crypto = require('node:crypto');

const KINDS = {
  pdf: { mime: 'application/pdf', ext: 'pdf', label: 'PDF' },
  epub: { mime: 'application/epub+zip', ext: 'epub', label: 'EPUB' },
};
const MAX_BYTES = 60 * 1024 * 1024;

/** Checks the file really is what it claims (magic bytes), not just its name. */
function detectKind(buffer) {
  if (buffer.subarray(0, 5).toString('latin1') === '%PDF-') return 'pdf';
  // EPUB: a ZIP whose first entry is "mimetype" containing application/epub+zip.
  if (buffer.subarray(0, 4).equals(Buffer.from([0x50, 0x4b, 0x03, 0x04])) && buffer.subarray(30, 38).toString('latin1') === 'mimetype' && buffer.subarray(38, 58).toString('latin1') === 'application/epub+zip') {
    return 'epub';
  }
  return null;
}

function createBookFilesRepo(pool) {
  return {
    async list() {
      const { rows } = await pool.query('SELECT kind, filename, byte_size, uploaded_at FROM book_files ORDER BY kind DESC');
      return rows;
    },

    async kinds() {
      return (await pool.query('SELECT kind FROM book_files ORDER BY kind DESC')).rows.map((r) => r.kind);
    },

    async save(kind, filename, data, adminId) {
      await pool.query(
        `INSERT INTO book_files (kind, filename, mime_type, byte_size, sha256, data, uploaded_by)
         VALUES ($1, $2, $3, $4, $5, $6, $7)
         ON CONFLICT (kind) DO UPDATE SET filename = EXCLUDED.filename, mime_type = EXCLUDED.mime_type,
           byte_size = EXCLUDED.byte_size, sha256 = EXCLUDED.sha256, data = EXCLUDED.data,
           uploaded_by = EXCLUDED.uploaded_by, uploaded_at = now()`,
        [kind, filename, KINDS[kind].mime, data.length, crypto.createHash('sha256').update(data).digest(), data, adminId],
      );
    },

    async get(kind) {
      const { rows } = await pool.query('SELECT kind, filename, mime_type, byte_size, data FROM book_files WHERE kind = $1', [kind]);
      return rows[0] ?? null;
    },

    async remove(kind) {
      return (await pool.query('DELETE FROM book_files WHERE kind = $1', [kind])).rowCount === 1;
    },
  };
}

module.exports = { createBookFilesRepo, detectKind, KINDS, MAX_BYTES };
