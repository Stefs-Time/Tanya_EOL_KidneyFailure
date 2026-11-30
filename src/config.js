'use strict';

/**
 * Infrastructure configuration from environment variables.
 *
 * Only values that must exist before anyone can log in, or that must never be
 * stored in the database, live here. Everything else (links, prices, text,
 * analytics options) is a Setting managed in the back office.
 */

function required(env, name) {
  const value = env[name];
  if (!value || !value.trim()) {
    throw new Error(`Missing required environment variable ${name}. See README.md → Environment variables.`);
  }
  return value.trim();
}

function loadConfig(env = process.env) {
  const nodeEnv = env.NODE_ENV || 'development';
  const isProd = nodeEnv === 'production';
  const isTest = nodeEnv === 'test';

  const port = Number.parseInt(env.PORT ?? '3000', 10);
  if (!Number.isInteger(port) || port <= 0 || port > 65535) {
    throw new Error(`Invalid PORT value: "${env.PORT}"`);
  }

  const databaseUrl = isTest ? env.TEST_DATABASE_URL || required(env, 'DATABASE_URL') : required(env, 'DATABASE_URL');

  const sessionSecret = isTest ? env.SESSION_SECRET || 'test-session-secret-that-is-long-enough-1234' : required(env, 'SESSION_SECRET');
  if (sessionSecret.length < 32) {
    throw new Error('SESSION_SECRET must be at least 32 characters. Generate one with: node -e "console.log(require(\'crypto\').randomBytes(48).toString(\'base64url\'))"');
  }

  const adminEmail = env.ADMIN_EMAIL?.trim() || null;
  const adminPassword = env.ADMIN_PASSWORD || null;
  if ((adminEmail && !adminPassword) || (!adminEmail && adminPassword)) {
    throw new Error('Set both ADMIN_EMAIL and ADMIN_PASSWORD (used once to create the first admin), or neither.');
  }

  return Object.freeze({
    nodeEnv,
    isProd,
    isTest,
    port,
    host: env.HOST || '0.0.0.0',
    databaseUrl,
    sessionSecret,
    bootstrapAdmin: adminEmail ? Object.freeze({ email: adminEmail, password: adminPassword }) : null,
  });
}

module.exports = { loadConfig };
