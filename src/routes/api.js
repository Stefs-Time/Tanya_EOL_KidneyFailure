'use strict';

const express = require('express');
const { rateLimit } = require('express-rate-limit');

/**
 * POST /api/events — tiny endpoint for the site's own tracking script
 * (journal reads, Buy and Donate clicks). Always answers 204 so it reveals
 * nothing and never breaks the page.
 */
module.exports = function apiRoutes({ analytics }) {
  const router = express.Router();

  router.post(
    '/events',
    rateLimit({ windowMs: 60_000, limit: 60, standardHeaders: 'draft-8', legacyHeaders: false }),
    express.json({ limit: '2kb', type: ['application/json', 'text/plain'] }),
    async (req, res) => {
      const { type, path, target } = req.body ?? {};
      const rawId = req.body?.postId;
      const postId = rawId === undefined ? undefined : /^\d{1,15}$/.test(String(rawId)) ? Number(rawId) : NaN;
      const valid =
        typeof type === 'string' &&
        typeof path === 'string' &&
        path.startsWith('/') &&
        path.length <= 300 &&
        (postId === undefined || postId > 0) &&
        (target === undefined || (typeof target === 'string' && target.length <= 500));
      if (valid) {
        try {
          await analytics.recordEvent(req, { type, path, postId, target });
        } catch (err) {
          // Unknown postId (FK) or DB hiccup: statistics are best-effort.
          if (err.code !== '23503') console.error('Analytics event failed:', err.message);
        }
      }
      res.status(204).end();
    },
  );

  return router;
};
