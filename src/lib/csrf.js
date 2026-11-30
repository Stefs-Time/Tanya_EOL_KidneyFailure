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

function tokenMatches(req) {
  const sent = req.get('x-csrf-token') || req.body?._csrf || '';
  const expected = req.session.csrfToken;
  return (
    typeof sent === 'string' &&
    typeof expected === 'string' &&
    sent.length === expected.length &&
    crypto.timingSafeEqual(Buffer.from(sent), Buffer.from(expected))
  );
}

function csrfError() {
  const err = new Error('Invalid or missing security token. Please reload the page and try again.');
  err.status = 403;
  return err;
}

function csrfProtection(req, res, next) {
  if (!req.session) return next(new Error('Session middleware must run before CSRF protection'));
  res.locals.csrfToken = ensureToken(req);
  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return next();
  // Multipart (file upload) bodies aren't parsed yet. Without a header token,
  // the upload route MUST call requireCsrfAfterUpload(req) once parsed.
  if (req.is('multipart/form-data') && !req.get('x-csrf-token')) {
    req.csrfDeferred = true;
    return next();
  }
  return tokenMatches(req) ? next() : next(csrfError());
}

/** For multipart routes: verifies the token from the parsed form fields. Throws 403. */
function requireCsrfAfterUpload(req) {
  if (!tokenMatches(req)) throw csrfError();
}

module.exports = { csrfProtection, requireCsrfAfterUpload };
