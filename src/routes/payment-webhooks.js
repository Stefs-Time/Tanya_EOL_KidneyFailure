'use strict';

const express = require('express');
const payfast = require('../payments/payfast');
const yoco = require('../payments/yoco');

/**
 * Server-to-server payment notifications. Mounted before the general body
 * parsers so signatures are checked against the exact bytes received.
 * These are the ONLY places an order becomes paid (plus the authenticated
 * Yoco status check on the order page).
 */
module.exports = function paymentWebhookRoutes(ctx) {
  const { settings, orders } = ctx;
  const router = express.Router();
  const fetchImpl = (...args) => (ctx.fetchImpl ?? fetch)(...args);

  router.post('/payfast/notify', express.raw({ type: () => true, limit: '32kb' }), async (req, res) => {
    const rawBody = Buffer.isBuffer(req.body) ? req.body.toString('utf8') : '';
    const data = Object.fromEntries(new URLSearchParams(rawBody));
    const order = await orders.findById(String(data.m_payment_id || ''));
    if (!order || order.gateway !== 'payfast') {
      console.warn(`PayFast ITN for unknown order "${String(data.m_payment_id).slice(0, 40)}" ignored`);
      return res.status(200).end();
    }
    try {
      const s = await settings.getAll();
      const result = await payfast.verifyItn({
        rawBody,
        ip: req.ip,
        mode: order.gateway_mode === 'live' ? 'live' : 'sandbox',
        passphrase: await settings.getSecret('payfast_passphrase'),
        merchantId: s.payfast_merchant_id,
        expectedCents: order.amount_cents,
        fetchImpl,
        skipIpCheck: ctx.skipPayfastIpCheck === true,
      });
      await orders.event(order.id, 'payfast_itn', `${data.payment_status || '?'} · ${result.ok ? 'verified' : result.reason}`);
      if (!result.ok) {
        await orders.flag(order.id, `PayFast notification rejected: ${result.reason}`);
        return res.status(200).end(); // acknowledged; a person reviews flagged orders
      }
      if (data.payment_status === 'COMPLETE') {
        await orders.markPaid(order.id, {
          paymentId: data.pf_payment_id,
          amountCents: Math.round(Number(data.amount_gross) * 100),
          source: 'PayFast ITN',
        });
      } else if (data.payment_status === 'CANCELLED' && order.status === 'pending') {
        await orders.setStatus(order.id, 'cancelled', 'PayFast reported CANCELLED');
      }
      return res.status(200).end();
    } catch (err) {
      console.error(`PayFast ITN processing failed for ${order.reference}: ${err.message}`);
      return res.status(500).end(); // PayFast retries
    }
  });

  router.post('/yoco/webhook', express.raw({ type: () => true, limit: '256kb' }), async (req, res) => {
    const rawBody = Buffer.isBuffer(req.body) ? req.body.toString('utf8') : '';
    const secret = await settings.getSecret('yoco_webhook_secret');
    const check = yoco.verifyWebhook({ secret, headers: req.headers, rawBody });
    if (!check.ok) {
      console.warn(`Yoco webhook rejected: ${check.reason}`);
      return res.status(401).end();
    }
    let event;
    try {
      event = JSON.parse(rawBody);
    } catch {
      return res.status(400).end();
    }
    if (event.type !== 'payment.succeeded') return res.status(200).end();

    const p = event.payload ?? {};
    const orderId = p.metadata?.orderId;
    const order = orderId ? await orders.findById(orderId) : null;
    if (!order || order.gateway !== 'yoco') {
      console.warn('Yoco payment for an unknown order ignored');
      return res.status(200).end();
    }
    try {
      if (order.gateway_ref && p.metadata?.checkoutId && p.metadata.checkoutId !== order.gateway_ref) {
        await orders.flag(order.id, 'Yoco payment checkout ID does not match this order');
        return res.status(200).end();
      }
      if (p.currency !== 'ZAR') {
        await orders.flag(order.id, `Unexpected currency ${p.currency}`);
        return res.status(200).end();
      }
      await orders.markPaid(order.id, { paymentId: p.id, amountCents: Number(p.amount), source: 'Yoco webhook' });
      return res.status(200).end();
    } catch (err) {
      console.error(`Yoco webhook processing failed for ${order.reference}: ${err.message}`);
      return res.status(500).end(); // Yoco retries
    }
  });

  return router;
};
