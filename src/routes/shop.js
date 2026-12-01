'use strict';

const express = require('express');
const { rateLimit } = require('express-rate-limit');
const payfast = require('../payments/payfast');
const yoco = require('../payments/yoco');
const { slugify } = require('../lib/slug');
const { formatRand } = require('../settings/schema');
const { KINDS } = require('../repos/book-files');

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** Public origin for links sent to payment providers and emails. */
function originOf(req, settings) {
  return settings.site_url || `${req.protocol}://${req.get('host')}`;
}

module.exports = function shopRoutes(ctx) {
  const { settings, repos, orders, direct } = ctx;
  const router = express.Router();
  const fetchOpts = () => ({ fetchImpl: (...a) => (ctx.fetchImpl ?? fetch)(...a) });

  const noStore = (req, res, next) => {
    res.set({ 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex' });
    next();
  };

  // Checkout pages may submit to (or be redirected to) the payment providers.
  // Browsers apply form-action to the form's redirects too, so both are listed.
  // Every other page keeps form-action 'self'.
  const allowPaymentForms = (req, res, next) => {
    const csp = res.get('Content-Security-Policy');
    if (csp) {
      res.set(
        'Content-Security-Policy',
        csp.replace("form-action 'self'", "form-action 'self' https://www.payfast.co.za https://sandbox.payfast.co.za https://*.payfast.co.za https://*.yoco.com"),
      );
    }
    next();
  };

  router.get('/terms', (req, res) => {
    res.locals.trackPageView = true;
    res.render('terms', { priceLabel: formatRand(res.locals.settings.direct_price) });
  });

  // ---------- Checkout ----------
  const renderCheckout = async (res, form, errors, status = 200) => {
    const st = await direct.status();
    res.status(status).render('checkout', {
      form,
      errors,
      gateways: st.gateways,
      priceLabel: formatRand(res.locals.settings.direct_price),
      formats: (await repos.bookFiles.kinds()).map((k) => KINDS[k].label),
    });
  };

  router.get('/buy/direct', noStore, allowPaymentForms, async (req, res, next) => {
    if (!(await direct.status()).live) return next();
    res.locals.trackPageView = true;
    return renderCheckout(res, { email: '', email_confirm: '', name: '', gateway: '' }, {});
  });

  const checkoutLimiter = rateLimit({
    windowMs: 15 * 60_000,
    limit: 20,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
  });

  router.post('/buy/direct', noStore, allowPaymentForms, checkoutLimiter, async (req, res, next) => {
    const st = await direct.status();
    if (!st.live) return next();
    const s = res.locals.settings;
    const form = {
      email: String(req.body.email ?? '').trim().toLowerCase().slice(0, 200),
      email_confirm: String(req.body.email_confirm ?? '').trim().toLowerCase().slice(0, 200),
      name: String(req.body.name ?? '').trim().replace(/\s+/g, ' ').slice(0, 100),
      gateway: String(req.body.gateway ?? (st.gateways.length === 1 ? st.gateways[0] : '')),
    };
    const errors = {};
    if (!EMAIL_RE.test(form.email)) errors.email = 'Enter the email address where your download link should go.';
    else if (form.email !== form.email_confirm) errors.email_confirm = 'The two email addresses don’t match.';
    if (!st.gateways.includes(form.gateway)) errors.gateway = 'Choose how you’d like to pay.';
    if (req.body.agree !== 'on') errors.agree = 'Please accept the terms of sale to continue.';
    if (Object.keys(errors).length) return renderCheckout(res, form, errors, 422);

    const origin = originOf(req, s);
    if (!origin.startsWith('https://') && (form.gateway === 'yoco' || (form.gateway === 'payfast' && s.payfast_mode === 'live'))) {
      // Providers must be able to reach us securely; misconfiguration, not the buyer's fault.
      console.error('Checkout blocked: set Settings → Website address to the https:// address.');
      return renderCheckout(res, form, { gateway: 'Payments aren’t available on this address right now. Please try again later.' }, 503);
    }

    const amountCents = s.direct_price;
    if (form.gateway === 'eft') {
      // Manual bank transfer: no provider involved; the owner approves it later.
      const { order, accessKey } = await orders.create({ email: form.email, name: form.name, gateway: 'eft', mode: 'live', amountCents });
      await orders.sendEftEmails(order.id, { fallbackOrigin: origin });
      return res.redirect(303, `/order/${accessKey}`);
    }
    if (form.gateway === 'payfast') {
      const { order, accessKey } = await orders.create({ email: form.email, name: form.name, gateway: 'payfast', mode: s.payfast_mode === 'live' ? 'live' : 'test', amountCents });
      const payForm = payfast.buildPaymentForm({
        mode: s.payfast_mode === 'live' ? 'live' : 'sandbox',
        merchantId: s.payfast_merchant_id,
        merchantKey: await settings.getSecret('payfast_merchant_key'),
        passphrase: await settings.getSecret('payfast_passphrase'),
        order,
        itemName: s.book_title,
        urls: {
          returnUrl: `${origin}/order/${accessKey}`,
          cancelUrl: `${origin}/order/${accessKey}?cancelled=1`,
          notifyUrl: `${origin}/payments/payfast/notify`,
        },
      });
      return res.render('checkout-redirect', { payForm, providerName: 'PayFast' });
    }

    // Yoco: create a hosted checkout and send the buyer there.
    const secretKey = await settings.getSecret('yoco_secret_key');
    const { order, accessKey } = await orders.create({ email: form.email, name: form.name, gateway: 'yoco', mode: yoco.modeOfKey(secretKey), amountCents });
    try {
      const checkout = await yoco.createCheckout(secretKey, {
        amountCents,
        orderId: order.id,
        reference: order.reference,
        successUrl: `${origin}/order/${accessKey}`,
        cancelUrl: `${origin}/order/${accessKey}?cancelled=1`,
        failureUrl: `${origin}/order/${accessKey}?failed=1`,
      }, fetchOpts());
      if (!/^https:\/\/([a-z0-9-]+\.)*yoco\.com\//i.test(String(checkout.redirectUrl))) {
        throw new Error(`unexpected redirect address from Yoco: ${String(checkout.redirectUrl).slice(0, 80)}`);
      }
      await orders.setGatewayRef(order.id, checkout.id);
      await orders.event(order.id, 'checkout_created', checkout.id);
      return res.redirect(303, checkout.redirectUrl);
    } catch (err) {
      await orders.setStatus(order.id, 'failed', `Yoco checkout could not be created: ${err.message}`);
      console.error(`Yoco checkout failed for ${order.reference}: ${err.message}`);
      return renderCheckout(res, form, { gateway: 'Yoco couldn’t start the payment just now. Please try again, or choose another payment method.' }, 502);
    }
  });

  // ---------- Order status & downloads ----------
  router.get('/order/:key', noStore, async (req, res, next) => {
    let order = await orders.findByAccessKey(req.params.key);
    if (!order) return next();

    // Yoco fallback: if the webhook hasn't arrived yet, ask Yoco directly
    // (server-to-server, authenticated). At most every 5 seconds per order.
    if (order.status === 'pending' && order.gateway === 'yoco' && order.gateway_ref) {
      const recently = order.last_checked_at && Date.now() - new Date(order.last_checked_at).getTime() < 5000;
      if (!recently) {
        try {
          await orders.touchChecked(order.id);
          const key = await settings.getSecret('yoco_secret_key');
          const checkout = key ? await yoco.getCheckout(key, order.gateway_ref, fetchOpts()) : null;
          if (checkout?.status === 'completed' && checkout.amount === order.amount_cents) {
            ({ order } = await orders.markPaid(order.id, { paymentId: checkout.paymentId, amountCents: checkout.amount, source: 'yoco status check', fallbackOrigin: originOf(req, res.locals.settings) }));
          }
        } catch (err) {
          console.error(`Yoco status check failed for ${order.reference}: ${err.message}`);
        }
      }
    }

    if (order.status === 'pending' && req.query.cancelled === '1') {
      await orders.event(order.id, 'buyer_cancelled');
    }

    const files = order.status === 'paid' ? (await repos.bookFiles.list()).map((f) => ({ ...f, label: KINDS[f.kind].label })) : [];
    const ageMinutes = (Date.now() - new Date(order.created_at).getTime()) / 60000;
    if (order.status === 'pending' && order.gateway !== 'eft' && !req.query.cancelled && !req.query.failed) res.set('Refresh', '5');
    return res.render('order', {
      currentQuery: { denied: ['limit', 'expired', 'not_paid'].includes(req.query.denied) ? req.query.denied : null },
      order,
      files,
      key: req.params.key,
      cancelled: req.query.cancelled === '1',
      failed: req.query.failed === '1',
      waitingLong: order.status === 'pending' && ageMinutes > 10,
      remaining: Math.max(0, order.download_limit - order.downloads_used),
      priceLabel: formatRand(order.amount_cents),
    });
  });

  // ---------- Read online (paid orders) ----------
  // Reading online doesn't use up downloads and doesn't expire, but stops on refund.
  const canRead = (order) => order && order.status === 'paid';

  router.get('/order/:key/read', noStore, async (req, res, next) => {
    const order = await orders.findByAccessKey(req.params.key);
    if (!order) return next();
    if (!canRead(order) || !(await repos.bookFiles.kinds()).includes('pdf')) return res.redirect(303, `/order/${req.params.key}`);
    const mark = `Licensed to ${order.name || 'reader'} · ${order.reference}`;
    return res.render('reader', { order, key: req.params.key, mark });
  });

  const readLimiter = rateLimit({
    windowMs: 60 * 60_000,
    limit: 60, // per order per hour: plenty for reading, limits a widely shared link
    keyGenerator: (req) => `read:${req.params.key}`,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
  });

  router.get('/order/:key/read/book.pdf', noStore, readLimiter, async (req, res, next) => {
    const order = await orders.findByAccessKey(req.params.key);
    if (!order) return next();
    if (!canRead(order)) return res.status(403).type('text/plain').send('Not available for this order.');
    const file = await repos.bookFiles.get('pdf');
    if (!file) return next();
    await orders.event(order.id, 'read_online');
    res.set({
      'Content-Type': 'application/pdf',
      'Content-Length': file.byte_size,
      'Content-Disposition': 'inline',
      'Cache-Control': 'private, no-store',
    });
    return res.end(file.data);
  });

  router.get('/order/:key/file/:kind', noStore, async (req, res, next) => {
    if (!KINDS[req.params.kind]) return next();
    const file = await repos.bookFiles.get(req.params.kind);
    if (!file) return next();
    const result = await orders.useDownload(req.params.key);
    if (result.denied === 'not_found') return next();
    if (result.denied) return res.redirect(303, `/order/${req.params.key}?denied=${result.denied}`);
    await orders.event(result.id, 'download', `${file.kind} (${result.downloads_used}/${result.download_limit})`);
    const base = slugify(res.locals.settings.book_title) || 'book';
    res.set({
      'Content-Type': file.mime_type,
      'Content-Length': file.byte_size,
      'Content-Disposition': `attachment; filename="${base}.${KINDS[file.kind].ext}"`,
    });
    return res.end(file.data);
  });

  return router;
};
