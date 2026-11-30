'use strict';

const crypto = require('node:crypto');
const { newToken, hashToken } = require('../lib/secrets');
const { purchaseEmail, saleAlertEmail, eftInstructionsEmail, eftOrderAlertEmail } = require('../mail/templates');

const REF_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
function newReference() {
  const bytes = crypto.randomBytes(8);
  return `GW-${[...bytes].map((b) => REF_ALPHABET[b % REF_ALPHABET.length]).join('')}`;
}

const ORDER_COLUMNS = `id, reference, email, name, amount_cents, currency, gateway, gateway_mode, status, gateway_ref,
  gateway_payment_id, download_limit, downloads_used, expires_at, created_at, paid_at, email_sent_at, email_error, flag, last_checked_at`;

/**
 * Orders for direct sales. A payment provider's confirmation (never the
 * buyer's browser) is what marks an order paid; markPaid is idempotent so
 * repeated notifications are harmless.
 */
function createOrderService({ pool, settings, mailer, secretBox }) {
  async function event(client, orderId, kind, detail = '') {
    await client.query('INSERT INTO order_events (order_id, kind, detail) VALUES ($1, $2, $3)', [orderId, kind, String(detail).slice(0, 2000)]);
  }

  async function originFor(fallback) {
    const s = await settings.getAll();
    return s.site_url || fallback;
  }

  const service = {
    async create({ email, name, gateway, mode, amountCents }) {
      const s = await settings.getAll();
      const { token, hash } = newToken(24);
      const { rows } = await pool.query(
        `INSERT INTO orders (reference, email, name, amount_cents, gateway, gateway_mode, access_hash, access_key_enc, download_limit)
         VALUES ($1, lower($2), $3, $4, $5, $6, $7, $8, $9) RETURNING ${ORDER_COLUMNS}`,
        [newReference(), email, name, amountCents, gateway, mode, hash, secretBox.encrypt(token), s.download_limit],
      );
      await event(pool, rows[0].id, 'created', `${gateway} (${mode})`);
      return { order: rows[0], accessKey: token };
    },

    async findById(id) {
      if (!/^[0-9a-f-]{36}$/.test(String(id))) return null;
      const { rows } = await pool.query(`SELECT ${ORDER_COLUMNS} FROM orders WHERE id = $1`, [id]);
      return rows[0] ?? null;
    },

    async findByAccessKey(key) {
      if (!/^[A-Za-z0-9_-]{20,64}$/.test(String(key))) return null;
      const { rows } = await pool.query(`SELECT ${ORDER_COLUMNS} FROM orders WHERE access_hash = $1`, [hashToken(key)]);
      return rows[0] ?? null;
    },

    async accessKeyOf(orderId) {
      const { rows } = await pool.query('SELECT access_key_enc FROM orders WHERE id = $1', [orderId]);
      return rows[0] ? secretBox.decrypt(rows[0].access_key_enc) : null;
    },

    async setGatewayRef(orderId, ref) {
      await pool.query('UPDATE orders SET gateway_ref = $2 WHERE id = $1', [orderId, ref]);
    },

    event: (orderId, kind, detail) => event(pool, orderId, kind, detail),

    async touchChecked(orderId) {
      await pool.query('UPDATE orders SET last_checked_at = now() WHERE id = $1', [orderId]);
    },

    async flag(orderId, reason) {
      await pool.query('UPDATE orders SET flag = $2 WHERE id = $1', [orderId, String(reason).slice(0, 300)]);
      await event(pool, orderId, 'flagged', reason);
    },

    /**
     * Marks an order paid exactly once and emails the buyer. Returns
     * { order, changed }. `amountCents` must equal the order amount.
     */
    async markPaid(orderId, { paymentId, amountCents, source, fallbackOrigin }) {
      const s = await settings.getAll();
      const client = await pool.connect();
      let order;
      let changed = false;
      try {
        await client.query('BEGIN');
        const { rows } = await client.query(`SELECT ${ORDER_COLUMNS} FROM orders WHERE id = $1 FOR UPDATE`, [orderId]);
        order = rows[0];
        if (!order) throw new Error(`Order ${orderId} not found`);
        if (order.status === 'paid') {
          await event(client, orderId, 'duplicate_confirmation', source);
        } else if (amountCents !== order.amount_cents) {
          await client.query('UPDATE orders SET flag = $2 WHERE id = $1', [orderId, `Amount mismatch: paid ${amountCents}, expected ${order.amount_cents}`]);
          await event(client, orderId, 'amount_mismatch', `${source}: ${amountCents} vs ${order.amount_cents}`);
        } else if (order.status === 'refunded') {
          await event(client, orderId, 'confirmation_after_refund', source);
        } else {
          const { rows: updated } = await client.query(
            `UPDATE orders SET status = 'paid', paid_at = now(), gateway_payment_id = $2, flag = NULL,
               expires_at = now() + make_interval(days => $3)
             WHERE id = $1 RETURNING ${ORDER_COLUMNS}`,
            [orderId, paymentId ? String(paymentId).slice(0, 100) : null, s.download_days],
          );
          order = updated[0];
          changed = true;
          await event(client, orderId, 'paid', `${source}${paymentId ? ` · payment ${paymentId}` : ''}`);
        }
        await client.query('COMMIT');
      } catch (err) {
        await client.query('ROLLBACK').catch(() => {});
        throw err;
      } finally {
        client.release();
      }
      if (changed) {
        await service.sendPurchaseEmail(order.id, { fallbackOrigin });
        await service.sendSaleAlert(order, { fallbackOrigin });
      }
      return { order, changed };
    },

    /** Emails the buyer their download link. Records success or the error. */
    async sendPurchaseEmail(orderId, { fallbackOrigin } = {}) {
      const order = await service.findById(orderId);
      const key = await service.accessKeyOf(orderId);
      if (!order || !key) return { ok: false, error: 'Order or access key unavailable' };
      const s = await settings.getAll();
      const origin = await originFor(fallbackOrigin);
      try {
        const msg = purchaseEmail({ settings: s, order, orderUrl: `${origin}/order/${key}` });
        await mailer.send({ to: order.email, ...msg });
        await pool.query('UPDATE orders SET email_sent_at = now(), email_error = NULL WHERE id = $1', [orderId]);
        await event(pool, orderId, 'email_sent', order.email);
        return { ok: true };
      } catch (err) {
        await pool.query('UPDATE orders SET email_error = $2 WHERE id = $1', [orderId, err.message.slice(0, 500)]);
        await event(pool, orderId, 'email_failed', err.message);
        console.error(`Order ${order.reference}: purchase email failed: ${err.message}`);
        return { ok: false, error: err.message };
      }
    },

    async sendSaleAlert(order, { fallbackOrigin } = {}) {
      const s = await settings.getAll();
      if (!s.sales_notify_email) return;
      try {
        const origin = await originFor(fallbackOrigin);
        await mailer.send({ to: s.sales_notify_email, ...saleAlertEmail({ settings: s, order, adminUrl: `${origin}/admin/orders/${order.id}` }) });
      } catch (err) {
        console.error(`Sale alert for ${order.reference} failed: ${err.message}`);
      }
    },

    /** New access key (old link stops working). Returns the new key. */
    /** After an EFT order is placed: bank details to the buyer, heads-up to the owner. */
    async sendEftEmails(orderId, { fallbackOrigin, buyerOnly = false } = {}) {
      const order = await service.findById(orderId);
      const key = await service.accessKeyOf(orderId);
      const s = await settings.getAll();
      const origin = await originFor(fallbackOrigin);
      try {
        await mailer.send({ to: order.email, ...eftInstructionsEmail({ settings: s, order, orderUrl: `${origin}/order/${key}` }) });
        await event(pool, orderId, 'eft_instructions_sent', order.email);
      } catch (err) {
        await event(pool, orderId, 'email_failed', `EFT instructions: ${err.message}`);
        console.error(`EFT instructions email for ${order.reference} failed: ${err.message}`);
      }
      if (s.sales_notify_email && !buyerOnly) {
        try {
          await mailer.send({ to: s.sales_notify_email, ...eftOrderAlertEmail({ settings: s, order, adminUrl: `${origin}/admin/orders/${order.id}` }) });
        } catch (err) {
          console.error(`EFT alert for ${order.reference} failed: ${err.message}`);
        }
      }
    },

    /** Cancels EFT orders not paid within the allowed days. Returns how many. */
    async cancelOverdueEft() {
      const s = await settings.getAll();
      const { rows } = await pool.query(
        `UPDATE orders SET status = 'cancelled'
         WHERE gateway = 'eft' AND status = 'pending' AND created_at < now() - make_interval(days => $1)
         RETURNING id`,
        [s.eft_days],
      );
      for (const r of rows) await event(pool, r.id, 'status_cancelled', `EFT not received within ${s.eft_days} days`);
      return rows.length;
    },

    async countAwaitingEft() {
      return (await pool.query(`SELECT count(*)::int AS n FROM orders WHERE gateway = 'eft' AND status = 'pending'`)).rows[0].n;
    },

    async regenerateAccess(orderId) {
      const { token, hash } = newToken(24);
      await pool.query('UPDATE orders SET access_hash = $2, access_key_enc = $3 WHERE id = $1', [orderId, hash, secretBox.encrypt(token)]);
      await event(pool, orderId, 'link_regenerated');
      return token;
    },

    /** Fresh download allowance and expiry for a paid order. */
    async resetDownloads(orderId) {
      const s = await settings.getAll();
      await pool.query(
        `UPDATE orders SET downloads_used = 0, download_limit = $2, expires_at = now() + make_interval(days => $3)
         WHERE id = $1 AND status = 'paid'`,
        [orderId, s.download_limit, s.download_days],
      );
      await event(pool, orderId, 'downloads_reset');
    },

    async setStatus(orderId, status, detail = '') {
      await pool.query('UPDATE orders SET status = $2 WHERE id = $1', [orderId, status]);
      await event(pool, orderId, `status_${status}`, detail);
    },

    /**
     * Atomically counts one download. Returns the order if allowed, or
     * { denied: reason } if not.
     */
    async useDownload(accessKey) {
      const { rows } = await pool.query(
        `UPDATE orders SET downloads_used = downloads_used + 1
         WHERE access_hash = $1 AND status = 'paid' AND downloads_used < download_limit AND expires_at > now()
         RETURNING ${ORDER_COLUMNS}`,
        [hashToken(accessKey)],
      );
      if (rows[0]) return rows[0];
      const order = await service.findByAccessKey(accessKey);
      if (!order) return { denied: 'not_found' };
      if (order.status !== 'paid') return { denied: 'not_paid' };
      if (order.expires_at && new Date(order.expires_at) <= new Date()) return { denied: 'expired' };
      return { denied: 'limit' };
    },

    async list({ status, gateway, q, limit = 50, offset = 0 }) {
      const where = [];
      const params = [];
      if (status) {
        params.push(status);
        where.push(`status = $${params.length}`);
      }
      if (gateway) {
        params.push(gateway);
        where.push(`gateway = $${params.length}`);
      }
      if (q) {
        params.push(`%${q.toLowerCase()}%`);
        where.push(`(email LIKE $${params.length} OR lower(reference) LIKE $${params.length} OR lower(name) LIKE $${params.length})`);
      }
      params.push(limit, offset);
      const { rows } = await pool.query(
        `SELECT ${ORDER_COLUMNS} FROM orders ${where.length ? `WHERE ${where.join(' AND ')}` : ''}
         ORDER BY created_at DESC LIMIT $${params.length - 1} OFFSET $${params.length}`,
        params,
      );
      return rows;
    },

    async events(orderId) {
      return (await pool.query('SELECT at, kind, detail FROM order_events WHERE order_id = $1 ORDER BY at, id', [orderId])).rows;
    },

    async salesSummary(days) {
      const { rows } = await pool.query(
        `SELECT count(*)::int AS orders, coalesce(sum(amount_cents), 0)::int AS cents
         FROM orders WHERE status = 'paid' AND gateway_mode = 'live' AND paid_at >= now() - make_interval(days => $1)`,
        [days],
      );
      return rows[0];
    },
  };
  return service;
}

/**
 * What still blocks direct sales. Empty list = ready to sell.
 */
async function directSalesBlockers({ settings, bookFiles, mailer }) {
  const s = await settings.getAll();
  const blockers = [];
  const payfastReady = s.payfast_enabled && s.payfast_merchant_id && s.payfast_merchant_key;
  const yocoReady = s.yoco_enabled && s.yoco_secret_key && s.yoco_webhook_secret;
  if (!payfastReady && !yocoReady && !eftReady(s)) blockers.push('Set up and switch on at least one payment method: PayFast, Yoco or EFT (Back office → Payments).');
  if (s.eft_enabled && !eftReady(s)) blockers.push('Fill in all the bank details for EFT (Back office → Payments → EFT).');
  if (s.yoco_enabled && s.yoco_secret_key && !s.yoco_webhook_secret) blockers.push('Connect Yoco’s payment notifications (Back office → Payments → Yoco → Connect).');
  if (!(await bookFiles.kinds()).includes('pdf')) blockers.push('Upload the book PDF (Back office → Book files).');
  if (!(await mailer.isConfigured())) blockers.push('Set up the email server so buyers receive their download link (Back office → Email).');
  if (!s.seller_address) blockers.push('Add the seller address required for online sales (Back office → Payments → Seller details).');
  return blockers;
}

function eftReady(s) {
  return Boolean(s.eft_enabled && s.eft_account_holder && s.eft_bank_name && s.eft_account_number && s.eft_branch_code);
}

/** Which payment options to offer buyers right now. */
async function activeGateways(settings) {
  const s = await settings.getAll();
  const out = [];
  if (s.payfast_enabled && s.payfast_merchant_id && s.payfast_merchant_key) out.push('payfast');
  if (s.yoco_enabled && s.yoco_secret_key && s.yoco_webhook_secret) out.push('yoco');
  if (eftReady(s)) out.push('eft');
  return out;
}

module.exports = { createOrderService, directSalesBlockers, activeGateways, eftReady };
