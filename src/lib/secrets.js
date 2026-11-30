'use strict';

const crypto = require('node:crypto');

/**
 * Encrypts secrets entered in the back office (payment keys, SMTP password)
 * before they are stored in the database: AES-256-GCM with a key derived from
 * SESSION_SECRET via HKDF. A database leak alone does not expose them.
 *
 * Consequence: if SESSION_SECRET changes, stored secrets can no longer be
 * decrypted and must be re-entered in Settings. decrypt() then returns null.
 */
const PREFIX = 'enc:v1:';

function createSecretBox(masterSecret) {
  const key = Buffer.from(crypto.hkdfSync('sha256', masterSecret, 'tanya-site', 'settings-secrets-v1', 32));

  return {
    encrypt(plaintext) {
      const iv = crypto.randomBytes(12);
      const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
      const data = Buffer.concat([cipher.update(String(plaintext), 'utf8'), cipher.final()]);
      return PREFIX + Buffer.concat([iv, cipher.getAuthTag(), data]).toString('base64url');
    },

    decrypt(stored) {
      if (typeof stored !== 'string' || !stored.startsWith(PREFIX)) return null;
      try {
        const raw = Buffer.from(stored.slice(PREFIX.length), 'base64url');
        const decipher = crypto.createDecipheriv('aes-256-gcm', key, raw.subarray(0, 12));
        decipher.setAuthTag(raw.subarray(12, 28));
        return Buffer.concat([decipher.update(raw.subarray(28)), decipher.final()]).toString('utf8');
      } catch {
        return null;
      }
    },
  };
}

/** Random URL-safe token and its SHA-256 hash (only the hash is stored). */
function newToken(bytes = 32) {
  const token = crypto.randomBytes(bytes).toString('base64url');
  return { token, hash: hashToken(token) };
}

function hashToken(token) {
  return crypto.createHash('sha256').update(String(token)).digest();
}

module.exports = { createSecretBox, newToken, hashToken };
