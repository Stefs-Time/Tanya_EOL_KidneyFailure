'use strict';

const dns = require('node:dns/promises');
const net = require('node:net');
const crypto = require('node:crypto');

/**
 * PayFast "Custom integration" (redirect form + ITN), implemented from
 * https://developers.payfast.co.za/docs (Quickstart steps 1–4, and
 * "Ports and IP addresses").
 */

const HOSTS = { sandbox: 'sandbox.payfast.co.za', live: 'www.payfast.co.za' };

// Field order matters for the signature: the order of the attribute
// descriptions in the docs (merchant, customer, transaction, options).
const FIELD_ORDER = [
  'merchant_id', 'merchant_key', 'return_url', 'cancel_url', 'notify_url', 'fica_idnumber',
  'name_first', 'name_last', 'email_address', 'cell_number',
  'm_payment_id', 'amount', 'item_name', 'item_description',
  'custom_int1', 'custom_int2', 'custom_int3', 'custom_int4', 'custom_int5',
  'custom_str1', 'custom_str2', 'custom_str3', 'custom_str4', 'custom_str5',
  'email_confirmation', 'confirmation_address', 'payment_method',
];

// "Ports and IP addresses" (docs): ITNs can come from any of these.
const PAYFAST_CIDRS = ['197.97.145.144/28', '41.74.179.192/27', '102.216.36.0/28', '102.216.36.128/28', '144.126.193.139/32'];
const PAYFAST_DOMAINS = ['www.payfast.co.za', 'w1w.payfast.co.za', 'w2w.payfast.co.za', 'sandbox.payfast.co.za'];

/** PHP urlencode(): uppercase hex, spaces as '+', only [A-Za-z0-9_.-] unescaped. */
function phpUrlencode(value) {
  return encodeURIComponent(String(value))
    .replace(/[!'()*~]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`)
    .replace(/%20/g, '+');
}

function md5(s) {
  return crypto.createHash('md5').update(s).digest('hex');
}

/** Signature for the outgoing payment form (docs step 2). */
function formSignature(fields, passphrase) {
  let str = fields
    .filter(([, v]) => v !== undefined && v !== null && String(v).trim() !== '')
    .map(([k, v]) => `${k}=${phpUrlencode(String(v).trim())}`)
    .join('&');
  if (passphrase) str += `&passphrase=${phpUrlencode(passphrase.trim())}`;
  return md5(str);
}

function formatAmount(cents) {
  return (cents / 100).toFixed(2);
}

/**
 * Builds the hidden fields for the PayFast payment form.
 * Returns { action, fields: [[name, value], ...] } including the signature.
 */
function buildPaymentForm({ mode, merchantId, merchantKey, passphrase, order, itemName, urls }) {
  const values = {
    merchant_id: merchantId,
    merchant_key: merchantKey,
    return_url: urls.returnUrl,
    cancel_url: urls.cancelUrl,
    notify_url: urls.notifyUrl,
    name_first: order.name ? order.name.split(' ')[0].slice(0, 100) : '',
    name_last: order.name ? order.name.split(' ').slice(1).join(' ').slice(0, 100) : '',
    email_address: order.email.slice(0, 100),
    m_payment_id: order.id,
    amount: formatAmount(order.amount_cents),
    item_name: itemName.slice(0, 100),
    item_description: `Order ${order.reference}`,
  };
  const fields = FIELD_ORDER.filter((k) => values[k] !== undefined && String(values[k]).trim() !== '').map((k) => [k, String(values[k]).trim()]);
  fields.push(['signature', formSignature(fields, passphrase)]);
  return { action: `https://${HOSTS[mode]}/eng/process`, fields };
}

/** Parses an x-www-form-urlencoded body keeping the original order. */
function parseOrdered(rawBody) {
  return [...new URLSearchParams(rawBody).entries()];
}

/** ITN parameter string: received order, up to (not including) "signature". */
function itnParamString(pairs) {
  const parts = [];
  for (const [k, v] of pairs) {
    if (k === 'signature') break;
    parts.push(`${k}=${phpUrlencode(v)}`);
  }
  return parts.join('&');
}

function ipInCidr(ip, cidr) {
  const [range, bitsStr] = cidr.split('/');
  const bits = Number(bitsStr);
  const toInt = (a) => a.split('.').reduce((n, o) => (n << 8) + Number(o), 0) >>> 0;
  const mask = bits === 0 ? 0 : (~0 << (32 - bits)) >>> 0;
  return (toInt(ip) & mask) === (toInt(range) & mask);
}

let dnsCache = { at: 0, ips: new Set() };
async function payfastDomainIps() {
  if (Date.now() - dnsCache.at < 10 * 60_000) return dnsCache.ips;
  const ips = new Set();
  await Promise.all(
    PAYFAST_DOMAINS.map(async (host) => {
      try {
        for (const ip of await dns.resolve4(host)) ips.add(ip);
      } catch {
        /* a lookup failure just means fewer allowed IPs */
      }
    }),
  );
  dnsCache = { at: Date.now(), ips };
  return ips;
}

async function isPayfastIp(ip) {
  let addr = String(ip || '');
  if (addr.startsWith('::ffff:')) addr = addr.slice(7);
  if (!net.isIPv4(addr)) return false;
  if (PAYFAST_CIDRS.some((c) => ipInCidr(addr, c))) return true;
  return (await payfastDomainIps()).has(addr);
}

/** Docs step 4.3, check 4: ask PayFast to confirm the data. */
async function serverConfirms(mode, paramString, fetchImpl = fetch) {
  const res = await fetchImpl(`https://${HOSTS[mode]}/eng/query/validate`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: paramString,
    signal: AbortSignal.timeout(15_000),
  });
  return (await res.text()).trim() === 'VALID';
}

/**
 * Runs the four documented ITN security checks. Returns
 * { ok, reason, data } where data is the parsed notification.
 */
async function verifyItn({ rawBody, ip, mode, passphrase, merchantId, expectedCents, fetchImpl, skipIpCheck = false }) {
  const pairs = parseOrdered(rawBody);
  const data = Object.fromEntries(pairs);
  const paramString = itnParamString(pairs);

  const expectedSig = md5(passphrase ? `${paramString}&passphrase=${phpUrlencode(passphrase.trim())}` : paramString);
  const given = String(data.signature || '');
  if (given.length !== 32 || !crypto.timingSafeEqual(Buffer.from(given), Buffer.from(expectedSig))) {
    return { ok: false, reason: 'signature mismatch', data };
  }
  if (!skipIpCheck && !(await isPayfastIp(ip))) return { ok: false, reason: `notification from unexpected address ${ip}`, data };
  if (String(data.merchant_id) !== String(merchantId)) return { ok: false, reason: 'merchant ID mismatch', data };
  const grossCents = Math.round(Number(data.amount_gross) * 100);
  if (!Number.isFinite(grossCents) || Math.abs(grossCents - expectedCents) > 1) {
    return { ok: false, reason: `amount mismatch (expected ${expectedCents}, got ${data.amount_gross})`, data };
  }
  if (!(await serverConfirms(mode, paramString, fetchImpl))) return { ok: false, reason: 'PayFast did not confirm the payment as VALID', data };
  return { ok: true, reason: null, data };
}

module.exports = { HOSTS, buildPaymentForm, formSignature, phpUrlencode, verifyItn, isPayfastIp, itnParamString, parseOrdered, formatAmount };
