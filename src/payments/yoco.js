'use strict';

const crypto = require('node:crypto');

/**
 * Yoco Checkout API, implemented from https://developer.yoco.com
 * (create/get checkout, register webhook, verifying the events).
 */
const API = 'https://payments.yoco.com/api';
const TOLERANCE_SECONDS = 180; // "A threshold of up to 3 minutes is recommended."

async function call(secretKey, method, path, body, { idempotencyKey, fetchImpl = fetch } = {}) {
  const headers = { Authorization: `Bearer ${secretKey}`, 'Content-Type': 'application/json' };
  if (idempotencyKey) headers['Idempotency-Key'] = idempotencyKey;
  const res = await fetchImpl(API + path, {
    method,
    headers,
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(15_000),
  });
  const text = await res.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {
    /* non-JSON error body */
  }
  if (!res.ok) {
    const err = new Error(`Yoco API ${res.status}: ${json?.description || json?.message || text.slice(0, 200)}`);
    err.status = res.status;
    throw err;
  }
  return json;
}

const modeOfKey = (key) => (String(key).startsWith('sk_live_') ? 'live' : 'test');

function createCheckout(secretKey, { amountCents, successUrl, cancelUrl, failureUrl, orderId, reference }, opts) {
  return call(
    secretKey,
    'POST',
    '/checkouts',
    { amount: amountCents, currency: 'ZAR', successUrl, cancelUrl, failureUrl, externalId: reference, metadata: { orderId, reference } },
    { idempotencyKey: orderId, ...opts },
  );
}

const getCheckout = (secretKey, id, opts) => call(secretKey, 'GET', `/checkouts/${encodeURIComponent(id)}`, null, opts);

/** Registers our webhook URL; returns { id, secret, mode }. The secret is shown only once. */
const registerWebhook = (secretKey, url, opts) =>
  call(secretKey, 'POST', '/webhooks', { name: 'tanya-site', url, events: ['payment.succeeded'] }, opts);

/**
 * Verifies a webhook per Yoco's "Verifying the events":
 * HMAC-SHA256 over `${id}.${timestamp}.${rawBody}` with the base64-decoded
 * secret (after "whsec_"), compared against each "v1,<base64>" signature.
 */
function verifyWebhook({ secret, headers, rawBody, now = Date.now() }) {
  const id = headers['webhook-id'];
  const timestamp = headers['webhook-timestamp'];
  const signatures = headers['webhook-signature'];
  if (!id || !timestamp || !signatures || !secret) return { ok: false, reason: 'missing webhook headers or secret' };
  const ts = Number(timestamp);
  if (!Number.isFinite(ts) || Math.abs(now / 1000 - ts) > TOLERANCE_SECONDS) return { ok: false, reason: 'timestamp outside tolerance' };

  const key = Buffer.from(String(secret).replace(/^whsec_/, ''), 'base64');
  const expected = crypto.createHmac('sha256', key).update(`${id}.${timestamp}.${rawBody}`).digest();
  const match = String(signatures)
    .split(' ')
    .map((s) => s.split(',')[1])
    .filter(Boolean)
    .some((sig) => {
      const buf = Buffer.from(sig, 'base64');
      return buf.length === expected.length && crypto.timingSafeEqual(buf, expected);
    });
  return match ? { ok: true } : { ok: false, reason: 'signature mismatch' };
}

module.exports = { createCheckout, getCheckout, registerWebhook, verifyWebhook, modeOfKey };
