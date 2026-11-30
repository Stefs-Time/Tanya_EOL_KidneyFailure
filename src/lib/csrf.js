'use strict';

const crypto = require('node:crypto');

/**
 * Synchronizer-token CSRF protection for the back office. The token lives in
 * the server-side session and must accompany every state-changing request,
 * as a hidden form field (_csrf) or an X-CSRF-Token header (fetch).
 */
function ensureToken(req) {
  if (!req.session.csrfToken) req.session.csrfToken = crypto.randomBytes(32).toString('base64url');
  return req.session.csrfToken;
}

function csrfProtection(req, res, next) {
  if (!req.session) return next(new Error('Session middleware must run before CSRF protection'));
  res.locals.csrfToken = ensureToken(req);
  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return next();

  const sent = req.get('x-csrf-token') || req.body?._csrf || '';
  const expected = req.session.csrfToken;
  const ok =
    typeof sent === 'string' &&
    sent.length === expected.length &&
    crypto.timingSafeEqual(Buffer.from(sent), Buffer.from(expected));
  if (!ok) {
    const err = new Error('Invalid or missing security token. Please reload the page and try again.');
    err.status = 403;
    return next(err);
  }
  return next();
}

module.exports = { csrfProtection };
