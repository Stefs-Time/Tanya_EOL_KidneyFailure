'use strict';

const argon2 = require('argon2');

// OWASP-recommended argon2id parameters (19 MiB, t=2, p=1).
const HASH_OPTIONS = { type: argon2.argon2id, memoryCost: 19_456, timeCost: 2, parallelism: 1 };
// Hash of a random string, used to keep login timing similar for unknown emails.
let dummyHash;

const MIN_PASSWORD = 12;

function validatePassword(password, email) {
  if (typeof password !== 'string' || password.length < MIN_PASSWORD) {
    return `Use at least ${MIN_PASSWORD} characters. A short sentence works well.`;
  }
  if (password.length > 200) return 'That password is too long.';
  if (email && password.toLowerCase().includes(email.split('@')[0].toLowerCase())) {
    return 'Don’t include your email name in the password.';
  }
  return null;
}

function createUsersRepo(pool) {
  return {
    count: async () => (await pool.query('SELECT count(*)::int AS n FROM admin_users')).rows[0].n,

    list: async () =>
      (await pool.query('SELECT id, email, name, must_change_password, created_at, last_login_at FROM admin_users ORDER BY id')).rows,

    findById: async (id) =>
      (await pool.query('SELECT id, email, name, must_change_password FROM admin_users WHERE id = $1', [id])).rows[0] ?? null,

    async create({ email, name = '', password, mustChange = true }) {
      const hash = await argon2.hash(password, HASH_OPTIONS);
      const { rows } = await pool.query(
        `INSERT INTO admin_users (email, name, password_hash, must_change_password)
         VALUES (lower($1), $2, $3, $4) RETURNING id, email`,
        [email.trim(), name.trim(), hash, mustChange],
      );
      return rows[0];
    },

    /** Returns the user on success, null on any failure (no detail leaked). */
    async verifyLogin(email, password) {
      const { rows } = await pool.query(
        'SELECT id, email, name, password_hash, must_change_password FROM admin_users WHERE email = lower($1)',
        [String(email || '').trim()],
      );
      const user = rows[0];
      if (!user) {
        dummyHash ??= await argon2.hash('not-a-real-password-placeholder', HASH_OPTIONS);
        await argon2.verify(dummyHash, String(password || '')).catch(() => false);
        return null;
      }
      const ok = await argon2.verify(user.password_hash, String(password || '')).catch(() => false);
      if (!ok) return null;
      await pool.query('UPDATE admin_users SET last_login_at = now() WHERE id = $1', [user.id]);
      return { id: user.id, email: user.email, name: user.name, must_change_password: user.must_change_password };
    },

    async verifyPassword(id, password) {
      const { rows } = await pool.query('SELECT password_hash FROM admin_users WHERE id = $1', [id]);
      if (!rows[0]) return false;
      return argon2.verify(rows[0].password_hash, String(password || '')).catch(() => false);
    },

    async setPassword(id, password, { mustChange = false } = {}) {
      const hash = await argon2.hash(password, HASH_OPTIONS);
      await pool.query(
        'UPDATE admin_users SET password_hash = $2, must_change_password = $3, updated_at = now() WHERE id = $1',
        [id, hash, mustChange],
      );
      // Sign the user out everywhere else.
      await pool.query(`DELETE FROM user_sessions WHERE (sess->>'adminId')::bigint = $1`, [id]);
    },

    async remove(id) {
      await pool.query(`DELETE FROM user_sessions WHERE (sess->>'adminId')::bigint = $1`, [id]);
      await pool.query('DELETE FROM admin_users WHERE id = $1', [id]);
    },
  };
}

module.exports = { createUsersRepo, validatePassword, MIN_PASSWORD };
