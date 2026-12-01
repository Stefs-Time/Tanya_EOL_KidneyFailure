'use strict';

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { startTestApp, client, BROWSER_UA } = require('./helpers');
const { phpUrlencode } = require('../src/payments/payfast');

let t;
let admin;
const sent = [];
const ADMIN = { email: 'owner@example.com', password: 'dachshunds steal my spot' };
const YOCO_SECRET_BYTES = crypto.randomBytes(24);
const YOCO_WEBHOOK_SECRET = `whsec_${YOCO_SECRET_BYTES.toString('base64')}`;
const PASSPHRASE = 'test pass phrase';
const yocoCalls = [];
const yocoCheckouts = new Map();

before(async () => {
  t = await startTestApp();
  await t.app.ctx.repos.users.create({ ...ADMIN, mustChange: false });
  // Capture outgoing email instead of talking to a real SMTP server.
  t.app.ctx.mailer.send = async (msg) => {
    sent.push(msg);
    return { messageId: 'test' };
  };
  // Stand-ins for PayFast's and Yoco's servers.
  t.app.ctx.skipPayfastIpCheck = true;
  t.app.ctx.fetchImpl = async (url, init = {}) => {
    const u = String(url);
    if (u.endsWith('/eng/query/validate')) return { ok: true, text: async () => 'VALID' };
    if (u === 'https://payments.yoco.com/api/webhooks') {
      yocoCalls.push({ url: u, body: JSON.parse(init.body) });
      return { ok: true, status: 201, text: async () => JSON.stringify({ id: 'sub_1', mode: 'test', secret: YOCO_WEBHOOK_SECRET }) };
    }
    if (u === 'https://payments.yoco.com/api/checkouts' && init.method === 'POST') {
      const body = JSON.parse(init.body);
      yocoCalls.push({ url: u, body, idem: init.headers['Idempotency-Key'] });
      const id = `ch_test_${yocoCheckouts.size + 1}`;
      yocoCheckouts.set(id, { id, status: 'created', amount: body.amount, metadata: body.metadata });
      return { ok: true, status: 200, text: async () => JSON.stringify({ id, redirectUrl: `https://c.yoco.com/checkout/${id}` }) };
    }
    const m = /\/api\/checkouts\/(ch_test_\d+)$/.exec(u);
    if (m) return { ok: true, status: 200, text: async () => JSON.stringify(yocoCheckouts.get(m[1])) };
    throw new Error(`Unexpected outgoing request in test: ${u}`);
  };
  await t.app.ctx.settings.saveMany({ site_url: 'https://shop.test', smtp_password: 'abcdefghijklmnop', sales_notify_email: 'owner@example.com' }, null);

  admin = client(t.base);
  const csrf = await admin.csrf();
  const res = await admin.request('/admin/login', { method: 'POST', form: { _csrf: csrf, ...ADMIN } });
  assert.equal(res.status, 302);
});
after(() => t.stop());

const get = (path) => fetch(t.base + path, { headers: { 'user-agent': BROWSER_UA }, redirect: 'manual' });
const flashOf = (html) => (/class="alert alert-(?:success|danger)[^"]*"[^>]*>([\s\S]*?)<\/div>/.exec(html) || [])[1]?.trim();

const paymentsForm = (csrf, extra = {}) => ({
  _csrf: csrf,
  direct_enabled: 'on',
  direct_label: 'Buy direct from Tanya',
  direct_note: 'Instant download.',
  direct_price: '150',
  download_limit: '3',
  download_days: '30',
  seller_name: 'Tanya Druez',
  seller_address: '1 Test Street, Benoni',
  seller_phone: '',
  refund_policy: 'Digital goods are not refundable once downloaded.',
  payfast_enabled: 'on',
  payfast_mode: 'sandbox',
  payfast_merchant_id: '10000100',
  payfast_merchant_key: '',
  payfast_passphrase: '',
  yoco_enabled: 'on',
  yoco_secret_key: '',
  eft_account_holder: '',
  eft_bank_name: '',
  eft_account_number: '',
  eft_branch_code: '',
  eft_account_type: 'cheque',
  eft_days: '5',
  eft_note: 'Payments can take 1–2 working days.',
  ...extra,
});

async function adminPost(path, form) {
  const res = await admin.request(path, { method: 'POST', form });
  const page = await admin.request(res.location || path);
  return { res, page };
}

function payfastItn(pairs, passphrase = PASSPHRASE) {
  const str = pairs.map(([k, v]) => `${k}=${phpUrlencode(v)}`).join('&') + (passphrase ? `&passphrase=${phpUrlencode(passphrase)}` : '');
  const signature = crypto.createHash('md5').update(str).digest('hex');
  return fetch(`${t.base}/payments/payfast/notify`, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams([...pairs, ['signature', signature]]).toString(),
  });
}

function yocoWebhook(event, { secretBytes = YOCO_SECRET_BYTES } = {}) {
  const rawBody = JSON.stringify(event);
  const ts = String(Math.floor(Date.now() / 1000));
  const sig = crypto.createHmac('sha256', secretBytes).update(`evt_1.${ts}.${rawBody}`).digest('base64');
  return fetch(`${t.base}/payments/yoco/webhook`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'webhook-id': 'evt_1', 'webhook-timestamp': ts, 'webhook-signature': `v1,${sig}` },
    body: rawBody,
  });
}

async function checkout(gateway) {
  const page = await fetch(`${t.base}/buy/direct`, { headers: { 'user-agent': BROWSER_UA } });
  assert.equal(page.status, 200);
  return fetch(`${t.base}/buy/direct`, {
    method: 'POST',
    redirect: 'manual',
    headers: { 'content-type': 'application/x-www-form-urlencoded', 'user-agent': BROWSER_UA },
    body: new URLSearchParams({ email: 'Buyer@Example.com', email_confirm: 'buyer@example.com', name: 'Zoë Reader', gateway, agree: 'on' }).toString(),
  });
}

test('direct sales stay off until everything is ready, and say why', async () => {
  assert.equal((await get('/buy/direct')).status, 404);
  const csrf = await admin.csrf('/admin/payments');
  const { page } = await adminPost('/admin/payments', paymentsForm(csrf, { payfast_merchant_key: 'q7w8e9r0t1y2u', payfast_passphrase: PASSPHRASE, yoco_secret_key: 'sk_test_abc123' }));
  assert.match(flashOf(page.text), /can’t be switched on yet/);
  assert.match(flashOf(page.text), /Upload the book PDF/);
  assert.equal((await t.app.ctx.settings.getAll()).direct_enabled, false);
});

test('secrets are stored encrypted and never shown back', async () => {
  const { rows } = await t.pool.query(`SELECT key, value FROM settings WHERE key IN ('payfast_merchant_key', 'payfast_passphrase', 'yoco_secret_key')`);
  assert.equal(rows.length, 3);
  for (const r of rows) assert.match(r.value, /^enc:v1:/);
  const page = await admin.request('/admin/payments');
  for (const secret of ['q7w8e9r0t1y2u', PASSPHRASE, 'sk_test_abc123']) assert.ok(!page.text.includes(secret), `${secret} leaked`);
  assert.match(page.text, /saved\. Type a new value to replace it/);
});

test('upload the book, connect Yoco, then switch direct sales on', async () => {
  const csrf = await admin.csrf('/admin/book-files');
  const pdf = Buffer.concat([Buffer.from('%PDF-1.7\n'), crypto.randomBytes(2000)]);
  const upload = async (buf, name) => {
    const fd = new FormData();
    fd.append('file', new Blob([buf]), name);
    return fetch(`${t.base}/admin/book-files`, { method: 'POST', body: fd, redirect: 'manual', headers: { cookie: admin.cookie, 'x-csrf-token': csrf, 'user-agent': BROWSER_UA } });
  };
  // The real browser form sends the token as a form field, not a header.
  const formUpload = async (token) => {
    const fd = new FormData();
    if (token) fd.append('_csrf', token);
    fd.append('file', new Blob([Buffer.from('%PDF-1.7 form upload')]), 'form.pdf');
    return fetch(`${t.base}/admin/book-files`, { method: 'POST', body: fd, redirect: 'manual', headers: { cookie: admin.cookie, 'user-agent': BROWSER_UA } });
  };
  assert.equal((await formUpload(null)).status, 403, 'multipart upload without token refused');
  assert.deepEqual(await t.app.ctx.repos.bookFiles.kinds(), []);
  assert.equal((await formUpload(csrf)).status, 302, 'form-field token accepted');
  assert.deepEqual(await t.app.ctx.repos.bookFiles.kinds(), ['pdf']);
  await t.pool.query('DELETE FROM book_files');
  await upload(Buffer.from('MZ not a book'), 'book.pdf');
  assert.deepEqual(await t.app.ctx.repos.bookFiles.kinds(), [], 'fake PDF rejected');
  assert.equal((await upload(pdf, 'Grace.pdf')).status, 302);
  assert.deepEqual(await t.app.ctx.repos.bookFiles.kinds(), ['pdf']);

  const c2 = await admin.csrf('/admin/payments');
  await adminPost('/admin/payments/yoco/connect', { _csrf: c2 });
  assert.equal(yocoCalls[0].body.url, 'https://shop.test/payments/yoco/webhook');
  assert.deepEqual(yocoCalls[0].body.events, ['payment.succeeded']);

  const { page } = await adminPost('/admin/payments', paymentsForm(c2));
  assert.match(flashOf(page.text), /Direct sales are now live/);
  const s = await t.app.ctx.settings.getAll();
  assert.equal(s.direct_enabled, true);
  assert.equal(s.yoco_webhook_secret, true, 'saving without retyping the key keeps the webhook connection');

  const buy = await (await get('/buy')).text();
  assert.ok(buy.indexOf('Buy direct from Tanya') < buy.indexOf('Payhip'), 'direct option listed first');
  const terms = await (await get('/terms')).text();
  assert.match(terms, /1 Test Street, Benoni/);
});

let payfastOrder;
test('PayFast: checkout form, verified ITN marks paid once and emails the link', async () => {
  const res = await checkout('payfast');
  assert.equal(res.status, 200);
  assert.match(res.headers.get('content-security-policy'), /form-action 'self' https:\/\/www\.payfast\.co\.za https:\/\/sandbox\.payfast\.co\.za/);
  const home = await get('/');
  assert.match(home.headers.get('content-security-policy'), /form-action 'self';/, 'other pages stay strict');
  const html = await res.text();
  assert.match(html, /action="https:\/\/sandbox\.payfast\.co\.za\/eng\/process"/);
  const field = (n) => new RegExp(`name="${n}" value="([^"]*)"`).exec(html)?.[1];
  assert.equal(field('amount'), '150.00');
  assert.equal(field('notify_url'), 'https://shop.test/payments/payfast/notify');
  const orderId = field('m_payment_id');
  const key = /\/order\/([A-Za-z0-9_-]+)/.exec(field('return_url'))[1];
  payfastOrder = { orderId, key };

  const order = await t.app.ctx.orders.findById(orderId);
  assert.equal(order.status, 'pending');
  assert.equal(order.email, 'buyer@example.com');

  // Visiting the return page doesn't make it paid: only PayFast's ITN can.
  assert.match(await (await get(`/order/${key}`)).text(), /Confirming your payment/);

  const pairs = [['m_payment_id', orderId], ['pf_payment_id', '1089250'], ['payment_status', 'COMPLETE'], ['item_name', 'Grace in the Waiting'], ['amount_gross', '150.00'], ['merchant_id', '10000100']];
  assert.equal((await payfastItn(pairs)).status, 200);
  assert.equal((await t.app.ctx.orders.findById(orderId)).status, 'paid');
  const buyerMail = sent.filter((m) => m.to === 'buyer@example.com');
  assert.equal(buyerMail.length, 1);
  assert.ok(buyerMail[0].text.includes(`https://shop.test/order/${key}`));
  assert.ok(sent.some((m) => m.to === 'owner@example.com' && /New sale/.test(m.subject)));

  await payfastItn(pairs); // duplicate notification
  assert.equal(sent.filter((m) => m.to === 'buyer@example.com').length, 1, 'no duplicate email');
});

test('downloads: counted, limited, and gone after a refund', async () => {
  const { key, orderId } = payfastOrder;
  const page = await (await get(`/order/${key}`)).text();
  assert.match(page, /Download the PDF/);
  for (let i = 0; i < 3; i += 1) {
    const r = await get(`/order/${key}/file/pdf`);
    assert.equal(r.status, 200);
    assert.equal(r.headers.get('content-type'), 'application/pdf');
    assert.match(r.headers.get('content-disposition'), /attachment; filename="grace-in-the-waiting\.pdf"/);
    assert.equal(r.headers.get('cache-control'), 'no-store');
  }
  const fourth = await get(`/order/${key}/file/pdf`);
  assert.equal(fourth.status, 303);
  assert.match(fourth.headers.get('location'), /denied=limit/);
  assert.equal((await get(`/order/not-a-real-key-aaaaaaaaaaaaaaaa/file/pdf`)).status, 404);

  const csrf = await admin.csrf(`/admin/orders/${orderId}`);
  await adminPost(`/admin/orders/${orderId}/reset-downloads`, { _csrf: csrf });
  assert.equal((await get(`/order/${key}/file/pdf`)).status, 200);
  await adminPost(`/admin/orders/${orderId}/refunded`, { _csrf: csrf });
  assert.equal((await get(`/order/${key}/file/pdf`)).status, 303);
});

test('PayFast: forged or wrong-amount notifications never unlock downloads', async () => {
  const res = await checkout('payfast');
  const html = await res.text();
  const orderId = /name="m_payment_id" value="([^"]*)"/.exec(html)[1];
  const good = [['m_payment_id', orderId], ['pf_payment_id', '2'], ['payment_status', 'COMPLETE'], ['amount_gross', '150.00'], ['merchant_id', '10000100']];
  await payfastItn(good, 'wrong passphrase');
  let order = await t.app.ctx.orders.findById(orderId);
  assert.equal(order.status, 'pending');
  assert.match(order.flag, /signature mismatch/);
  const cheap = good.map(([k, v]) => [k, k === 'amount_gross' ? '1.00' : v]);
  await payfastItn(cheap);
  order = await t.app.ctx.orders.findById(orderId);
  assert.equal(order.status, 'pending');
  assert.match(order.flag, /amount mismatch/);
});

test('Yoco: hosted checkout, signed webhook marks paid; unsigned rejected', async () => {
  const res = await checkout('yoco');
  assert.equal(res.status, 303);
  assert.match(res.headers.get('location'), /^https:\/\/c\.yoco\.com\/checkout\/ch_test_\d+$/);
  const call = yocoCalls.find((c) => c.url.endsWith('/checkouts'));
  assert.equal(call.body.amount, 15000);
  assert.equal(call.body.currency, 'ZAR');
  assert.equal(call.idem, call.body.metadata.orderId, 'idempotency key = order id');
  const orderId = call.body.metadata.orderId;

  const event = { type: 'payment.succeeded', payload: { id: 'p_1', amount: 15000, currency: 'ZAR', status: 'succeeded', metadata: { orderId, checkoutId: 'ch_test_1' } } };
  assert.equal((await yocoWebhook(event, { secretBytes: crypto.randomBytes(24) })).status, 401);
  assert.equal((await t.app.ctx.orders.findById(orderId)).status, 'pending');
  assert.equal((await yocoWebhook(event)).status, 200);
  assert.equal((await t.app.ctx.orders.findById(orderId)).status, 'paid');
});

test('Yoco: if the webhook is late, the order page confirms with Yoco directly', async () => {
  const res = await checkout('yoco');
  const checkoutId = /ch_test_\d+$/.exec(res.headers.get('location'))[0];
  const co = yocoCheckouts.get(checkoutId);
  const order = await t.app.ctx.orders.findById(co.metadata.orderId);
  const key = await t.app.ctx.orders.accessKeyOf(order.id);
  assert.match(await (await get(`/order/${key}`)).text(), /Confirming your payment/);
  co.status = 'completed';
  co.paymentId = 'p_late';
  await t.pool.query('UPDATE orders SET last_checked_at = NULL WHERE id = $1', [order.id]);
  assert.match(await (await get(`/order/${key}`)).text(), /Thank you, Zoë!/);
  assert.equal((await t.app.ctx.orders.findById(order.id)).status, 'paid');
});

test('EFT: bank details validated, then offered at checkout', async () => {
  const csrf = await admin.csrf('/admin/payments');
  const bad = await admin.request('/admin/payments', { method: 'POST', form: paymentsForm(csrf, { eft_enabled: 'on', eft_account_holder: 'T Druez', eft_bank_name: 'Capitec', eft_account_number: '12 34', eft_branch_code: '470010' }) });
  assert.equal(bad.status, 422);
  assert.match(bad.text, /digits only/);
  const { page } = await adminPost('/admin/payments', paymentsForm(csrf, { eft_enabled: 'on', eft_account_holder: 'T Druez', eft_bank_name: 'Capitec', eft_account_number: '1234567890', eft_branch_code: '470010' }));
  assert.match(flashOf(page.text), /Saved/);
  const checkoutPage = await (await get('/buy/direct')).text();
  assert.match(checkoutPage, /EFT \/ bank transfer/);
  for (const path of ['/', '/buy', '/buy/direct', '/terms']) {
    assert.ok(!(await (await get(path)).text()).includes('1234567890'), `bank account number shown publicly on ${path}`);
  }
});

let eftOrder;
test('EFT: order shows bank details and reference; nothing unlocks until approved', async () => {
  const before = sent.length;
  const res = await checkout('eft');
  assert.equal(res.status, 303);
  const key = /^\/order\/([A-Za-z0-9_-]+)$/.exec(res.headers.get('location'))[1];
  const order = await t.app.ctx.orders.findByAccessKey(key);
  eftOrder = { key, id: order.id, reference: order.reference };
  assert.equal(order.gateway, 'eft');
  assert.equal(order.status, 'pending');

  const mails = sent.slice(before);
  const buyerMail = mails.find((m) => m.to === 'buyer@example.com');
  assert.ok(buyerMail.text.includes('Account number: 1234567890'));
  assert.ok(buyerMail.text.includes(`Reference: ${order.reference}`));
  assert.ok(mails.some((m) => m.to === 'owner@example.com' && m.subject.startsWith('EFT order waiting')));

  const page = await get(`/order/${key}`);
  assert.equal(page.headers.get('refresh'), null, 'EFT page does not auto-refresh');
  const html = await page.text();
  assert.match(html, /please make your EFT payment/);
  assert.ok(html.includes('1234567890') && html.includes(order.reference));
  const dl = await get(`/order/${key}/file/pdf`);
  assert.equal(dl.status, 303, 'no download before approval');
});

test('EFT: only a logged-in owner can approve, with confirmation; buyer then gets the link', async () => {
  const { id, key } = eftOrder;
  const anon = await fetch(`${t.base}/admin/orders/${id}/approve-eft`, { method: 'POST', redirect: 'manual', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: 'confirm=yes' });
  assert.ok([302, 403].includes(anon.status));
  assert.equal((await t.app.ctx.orders.findById(id)).status, 'pending');

  const csrf = await admin.csrf(`/admin/orders/${id}`);
  const sentBefore = sent.length;
  await adminPost(`/admin/orders/${id}/resend-eft`, { _csrf: csrf });
  assert.equal(sent.length, sentBefore + 1, 'resend goes to the buyer only');
  assert.equal(sent.at(-1).to, 'buyer@example.com');
  assert.equal((await admin.request(`/admin/orders/${id}/approve-eft`, { method: 'POST', form: { _csrf: csrf } })).status, 400);
  const before = sent.length;
  const { page } = await adminPost(`/admin/orders/${id}/approve-eft`, { _csrf: csrf, confirm: 'yes' });
  assert.match(flashOf(page.text), /Approved\. buyer@example\.com has been emailed/);
  assert.equal((await t.app.ctx.orders.findById(id)).status, 'paid');
  assert.ok(sent.slice(before).some((m) => m.to === 'buyer@example.com' && m.text.includes(`/order/${key}`)));
  assert.equal((await get(`/order/${key}/file/pdf`)).status, 200);
  assert.equal((await admin.request(`/admin/orders/${id}/approve-eft`, { method: 'POST', form: { _csrf: csrf, confirm: 'yes' } })).status, 400, 'no double approval');
  const events = (await t.app.ctx.orders.events(id)).map((e) => e.kind);
  assert.ok(events.includes('eft_approved') && events.includes('paid'));
});

test('EFT: unpaid orders are cancelled after the allowed days; late money can still be approved', async () => {
  const res = await checkout('eft');
  const key = /\/order\/([A-Za-z0-9_-]+)$/.exec(res.headers.get('location'))[1];
  const order = await t.app.ctx.orders.findByAccessKey(key);
  await t.pool.query(`UPDATE orders SET created_at = now() - interval '6 days' WHERE id = $1`, [order.id]);
  assert.equal(await t.app.ctx.orders.cancelOverdueEft(), 1);
  assert.equal((await t.app.ctx.orders.findById(order.id)).status, 'cancelled');
  const csrf = await admin.csrf(`/admin/orders/${order.id}`);
  await adminPost(`/admin/orders/${order.id}/approve-eft`, { _csrf: csrf, confirm: 'yes' });
  assert.equal((await t.app.ctx.orders.findById(order.id)).status, 'paid');
  const dash = await admin.request('/admin');
  assert.ok(!/EFT orders? waiting/.test(dash.text), 'no banner when nothing is waiting');
});

test('checkout validation', async () => {
  const r = await fetch(`${t.base}/buy/direct`, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded', 'user-agent': BROWSER_UA },
    body: new URLSearchParams({ email: 'a@b.co', email_confirm: 'x@b.co', gateway: 'bitcoin' }).toString(),
  });
  assert.equal(r.status, 422);
  const html = await r.text();
  assert.match(html, /don’t match/);
  assert.match(html, /accept the terms/);
});

test('email test button and password reset by email', async () => {
  const csrf = await admin.csrf('/admin/email');
  await adminPost('/admin/email/test', { _csrf: csrf, to: 'owner@example.com' });
  assert.ok(sent.some((m) => m.subject === 'Test email from your website'));
  const tick = await t.pool.query(`SELECT done FROM launch_checklist WHERE key = 'email_tested'`);
  assert.equal(tick.rows[0].done, true);

  const anon = client(t.base);
  const c = await anon.csrf('/admin/forgot');
  await anon.request('/admin/forgot', { method: 'POST', form: { _csrf: c, email: 'nobody@example.com' } });
  const before = sent.length;
  const r = await anon.request('/admin/forgot', { method: 'POST', form: { _csrf: c, email: ADMIN.email } });
  assert.match(r.text, /reset link is on its way/);
  assert.equal(sent.length, before + 1);
  const token = /\/admin\/reset\/([A-Za-z0-9_-]+)/.exec(sent.at(-1).text)[1];
  const c2 = await anon.csrf(`/admin/reset/${token}`);
  const done = await anon.request(`/admin/reset/${token}`, { method: 'POST', form: { _csrf: c2, new_password: 'a brand new long password', confirm_password: 'a brand new long password' } });
  assert.match(done.text, /Password changed/);
  assert.equal((await anon.request(`/admin/reset/${token}`)).status, 410, 'link works once');
  assert.ok(await t.app.ctx.repos.users.verifyLogin(ADMIN.email, 'a brand new long password'));
});

test('email: Gmail settings are locked; only the App Password and names can change', async () => {
  const { transportOptions } = require('../src/mail/mailer');
  // The previous test changed the password, which signs every session out.
  admin = client(t.base);
  const loginCsrf = await admin.csrf();
  await admin.request('/admin/login', { method: 'POST', form: { _csrf: loginCsrf, email: ADMIN.email, password: 'a brand new long password' } });
  const csrf = await admin.csrf('/admin/email');
  const page = await admin.request('/admin/email');
  assert.match(page.text, /trixiedruez@gmail\.com/);
  assert.match(page.text, /myaccount\.google\.com\/apppasswords/);
  assert.ok(!page.text.includes('abcdefghijklmnop'), 'App Password never shown');
  // Attempt to change the locked values via a crafted form, plus a bad App Password.
  const bad = await admin.request('/admin/email', { method: 'POST', form: { _csrf: csrf, smtp_host: 'evil.example', smtp_user: 'x@evil.example', mail_from_email: 'x@evil.example', smtp_port: '25', smtp_password: 'short', mail_from_name: 'Tanya', sales_notify_email: '' } });
  assert.equal(bad.status, 422);
  assert.match(bad.text, /16 characters/);
  await adminPost('/admin/email', { _csrf: csrf, smtp_host: 'evil.example', smtp_user: 'x@evil.example', mail_from_email: 'x@evil.example', smtp_port: '25', smtp_password: 'wxyz wxyz wxyz wxyz', mail_from_name: 'Tanya D', sales_notify_email: '' });
  await t.pool.query(`INSERT INTO settings (key, value) VALUES ('smtp_host', '"evil.example"') ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`);
  t.app.ctx.settings.invalidate?.();
  const s = await t.app.ctx.settings.getAll();
  assert.equal(s.smtp_host, 'smtp.gmail.com', 'database value ignored for locked settings');
  assert.equal(s.smtp_user, 'trixiedruez@gmail.com');
  assert.equal(s.mail_from_email, 'trixiedruez@gmail.com');
  assert.equal(s.mail_from_name, 'Tanya D');
  assert.equal(await t.app.ctx.settings.getSecret('smtp_password'), 'wxyzwxyzwxyzwxyz', 'spaces removed');
  assert.deepEqual(
    (({ host, port, secure, auth }) => ({ host, port, secure, user: auth.user }))(transportOptions(s, 'x')),
    { host: 'smtp.gmail.com', port: 465, secure: true, user: 'trixiedruez@gmail.com' },
  );
});

test('read online: paid buyers get the reader; nothing else does', async () => {
  const { key, id } = eftOrder; // approved (paid) EFT order from earlier tests
  const page = await get(`/order/${key}`);
  assert.match(await page.text(), /Read online/);
  const reader = await get(`/order/${key}/read`);
  assert.equal(reader.status, 200);
  assert.equal(reader.headers.get('cache-control'), 'no-store');
  assert.match(reader.headers.get('content-security-policy'), /script-src 'self'/, 'strict CSP kept on the reader');
  const html = await reader.text();
  assert.match(html, /src="\/js\/reader\.mjs"/);
  assert.match(html, /data-mark="Licensed to Zoë Reader · GW-/);

  const before = (await t.app.ctx.orders.findById(id)).downloads_used;
  const pdf = await get(`/order/${key}/read/book.pdf`);
  assert.equal(pdf.status, 200);
  assert.equal(pdf.headers.get('content-type'), 'application/pdf');
  assert.equal(pdf.headers.get('content-disposition'), 'inline');
  assert.equal((await t.app.ctx.orders.findById(id)).downloads_used, before, 'reading online does not use downloads');

  const lib = await get('/vendor/pdfjs/pdf.min.mjs');
  assert.equal(lib.status, 200);
  assert.match(lib.headers.get('content-type'), /^text\/javascript/);
  assert.equal((await get('/vendor/pdfjs/pdf.worker.min.mjs')).status, 200);

  // Unpaid order: sent back to the order page; no PDF.
  const res = await checkout('eft');
  const unpaidKey = /\/order\/([A-Za-z0-9_-]+)$/.exec(res.headers.get('location'))[1];
  assert.equal((await get(`/order/${unpaidKey}/read`)).status, 303);
  assert.equal((await get(`/order/${unpaidKey}/read/book.pdf`)).status, 403);
  assert.equal((await get('/order/not-a-real-key-aaaaaaaaaaaaaaaa/read/book.pdf')).status, 404);

  // Refunded: reading stops too.
  await t.app.ctx.orders.setStatus(id, 'refunded', 'test');
  assert.equal((await get(`/order/${key}/read/book.pdf`)).status, 403);
});
