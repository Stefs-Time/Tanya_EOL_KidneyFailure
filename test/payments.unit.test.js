'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const pf = require('../src/payments/payfast');
const yoco = require('../src/payments/yoco');
const { createSecretBox } = require('../src/lib/secrets');
const { detectKind } = require('../src/repos/book-files');
const { BY_KEY, coerce, formatRand } = require('../src/settings/schema');

test('PayFast encoding matches PHP urlencode', () => {
  assert.equal(pf.phpUrlencode("Hello World!~*'()"), 'Hello+World%21%7E%2A%27%28%29');
  assert.equal(pf.phpUrlencode('https://a.co/x?y=1&z=Zoë'), 'https%3A%2F%2Fa.co%2Fx%3Fy%3D1%26z%3DZo%C3%AB');
  assert.equal(pf.phpUrlencode('a-b_c.d'), 'a-b_c.d');
});

test('PayFast form: documented field order, blanks skipped, signature last', () => {
  const form = pf.buildPaymentForm({
    mode: 'sandbox', merchantId: '10000100', merchantKey: '46f0cd694581a', passphrase: null,
    order: { id: 'abc', reference: 'GW-1', email: 'a@b.co', name: '', amount_cents: 15000 },
    itemName: 'Book', urls: { returnUrl: 'https://s/r', cancelUrl: 'https://s/c', notifyUrl: 'https://s/n' },
  });
  assert.equal(form.action, 'https://sandbox.payfast.co.za/eng/process');
  const names = form.fields.map(([k]) => k);
  assert.deepEqual(names, ['merchant_id', 'merchant_key', 'return_url', 'cancel_url', 'notify_url', 'email_address', 'm_payment_id', 'amount', 'item_name', 'item_description', 'signature']);
  assert.equal(form.fields.find(([k]) => k === 'amount')[1], '150.00');
  // This exact construction was accepted by PayFast's sandbox (see commit notes).
  const expected = crypto.createHash('md5').update(form.fields.slice(0, -1).map(([k, v]) => `${k}=${pf.phpUrlencode(v)}`).join('&')).digest('hex');
  assert.equal(form.fields.at(-1)[1], expected);
  const withPass = pf.formSignature([['a', 'b c']], 'my pass');
  assert.equal(withPass, crypto.createHash('md5').update('a=b+c&passphrase=my+pass').digest('hex'));
});

test('PayFast ITN: signature, merchant, amount and server confirmation all required', async () => {
  const pairs = [['m_payment_id', 'o1'], ['pf_payment_id', '123'], ['payment_status', 'COMPLETE'], ['item_name', 'Grace in the Waiting'], ['amount_gross', '150.00'], ['merchant_id', '10000100']];
  const sign = (p, pass) => crypto.createHash('md5').update(p.map(([k, v]) => `${k}=${pf.phpUrlencode(v)}`).join('&') + (pass ? `&passphrase=${pf.phpUrlencode(pass)}` : '')).digest('hex');
  const body = (p, sig) => new URLSearchParams([...p, ['signature', sig]]).toString();
  const valid = async () => ({ text: async () => 'VALID' });
  const invalid = async () => ({ text: async () => 'INVALID' });
  const base = { ip: '197.97.145.150', mode: 'sandbox', passphrase: 'secret pass', merchantId: '10000100', expectedCents: 15000 };

  assert.deepEqual((await pf.verifyItn({ ...base, rawBody: body(pairs, sign(pairs, 'secret pass')), fetchImpl: valid })).ok, true);
  assert.match((await pf.verifyItn({ ...base, rawBody: body(pairs, sign(pairs, 'wrong')), fetchImpl: valid })).reason, /signature/);
  assert.match((await pf.verifyItn({ ...base, ip: '8.8.8.8', rawBody: body(pairs, sign(pairs, 'secret pass')), fetchImpl: valid })).reason, /unexpected address/);
  const cheap = pairs.map(([k, v]) => [k, k === 'amount_gross' ? '1.00' : v]);
  assert.match((await pf.verifyItn({ ...base, rawBody: body(cheap, sign(cheap, 'secret pass')), fetchImpl: valid })).reason, /amount mismatch/);
  const other = pairs.map(([k, v]) => [k, k === 'merchant_id' ? '999' : v]);
  assert.match((await pf.verifyItn({ ...base, rawBody: body(other, sign(other, 'secret pass')), fetchImpl: valid })).reason, /merchant/);
  assert.match((await pf.verifyItn({ ...base, rawBody: body(pairs, sign(pairs, 'secret pass')), fetchImpl: invalid })).reason, /VALID/);
});

test('PayFast source address ranges from the docs', async () => {
  assert.equal(await pf.isPayfastIp('197.97.145.150'), true);
  assert.equal(await pf.isPayfastIp('::ffff:41.74.179.200'), true);
  assert.equal(await pf.isPayfastIp('144.126.193.139'), true);
  assert.equal(await pf.isPayfastIp('10.0.0.1'), false);
});

test('Yoco webhook signatures (Standard Webhooks scheme)', () => {
  const secretBytes = crypto.randomBytes(24);
  const secret = `whsec_${secretBytes.toString('base64')}`;
  const rawBody = JSON.stringify({ type: 'payment.succeeded', payload: { amount: 15000 } });
  const ts = String(Math.floor(Date.now() / 1000));
  const sig = crypto.createHmac('sha256', secretBytes).update(`msg_1.${ts}.${rawBody}`).digest('base64');
  const headers = { 'webhook-id': 'msg_1', 'webhook-timestamp': ts, 'webhook-signature': `v1,AAAA v1,${sig}` };
  assert.deepEqual(yoco.verifyWebhook({ secret, headers, rawBody }), { ok: true });
  assert.equal(yoco.verifyWebhook({ secret, headers, rawBody: rawBody.replace('15000', '1') }).ok, false);
  assert.equal(yoco.verifyWebhook({ secret, headers: { ...headers, 'webhook-timestamp': String(Number(ts) - 600) }, rawBody }).ok, false);
  assert.equal(yoco.verifyWebhook({ secret: null, headers, rawBody }).ok, false);
  assert.equal(yoco.modeOfKey('sk_live_abc'), 'live');
  assert.equal(yoco.modeOfKey('sk_test_abc'), 'test');
});

test('secrets are encrypted and bound to the session secret', () => {
  const box = createSecretBox('x'.repeat(40));
  const enc = box.encrypt('smtp-password');
  assert.ok(enc.startsWith('enc:v1:') && !enc.includes('smtp-password'));
  assert.equal(box.decrypt(enc), 'smtp-password');
  assert.notEqual(box.encrypt('same'), box.encrypt('same'), 'random IV');
  assert.equal(createSecretBox('y'.repeat(40)).decrypt(enc), null, 'other key cannot decrypt');
  assert.equal(box.decrypt(`${enc.slice(0, -2)}xx`), null, 'tampering detected');
});

test('book files are identified by content, not name', () => {
  assert.equal(detectKind(Buffer.from('%PDF-1.7\n...')), 'pdf');
  const epub = Buffer.alloc(80);
  Buffer.from([0x50, 0x4b, 0x03, 0x04]).copy(epub, 0);
  epub.write('mimetype', 30, 'latin1');
  epub.write('application/epub+zip', 38, 'latin1');
  assert.equal(detectKind(epub), 'epub');
  assert.equal(detectKind(Buffer.from('<html>not a book</html>')), null);
});

test('money and secret settings', () => {
  assert.deepEqual(coerce(BY_KEY.get('direct_price'), '150'), { value: 15000 });
  assert.deepEqual(coerce(BY_KEY.get('direct_price'), 'R 149,99'), { value: 14999 });
  assert.ok(coerce(BY_KEY.get('direct_price'), '1').error);
  assert.ok(coerce(BY_KEY.get('direct_price'), 'abc').error);
  assert.deepEqual(coerce(BY_KEY.get('yoco_secret_key'), ''), { keep: true });
  assert.ok(coerce(BY_KEY.get('yoco_secret_key'), 'pk_test_123').error);
  assert.ok(coerce(BY_KEY.get('payfast_merchant_id'), 'abc').error);
  assert.equal(formatRand(15000), 'R150');
  assert.equal(formatRand(14999), 'R149.99');
});
