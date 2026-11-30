'use strict';

const crypto = require('node:crypto');

/**
 * Privacy-friendly, cookie-free statistics.
 *
 * - No cookies, no IP addresses stored, no third-party scripts.
 * - Unique visitors are counted with sha256(daily salt + IP + user agent).
 *   The salt changes every day (UTC) and old salts are deleted, so a hash
 *   can't be reversed or linked to the same person on another day.
 * - Bots and back-office users are not counted.
 */

const BOT_RE =
  /bot|crawl|spider|slurp|facebookexternalhit|whatsapp|preview|headless|lighthouse|pingdom|uptime|monitor|curl|wget|python-requests|axios|node-fetch|go-http|java\//i;

const EVENT_TYPES = new Set(['read', 'buy_click', 'donate_click', 'outbound_click']);

function deviceFromUa(ua) {
  if (/ipad|tablet|(android(?!.*mobile))/i.test(ua)) return 'tablet';
  if (/mobi|iphone|ipod|android/i.test(ua)) return 'mobile';
  return 'desktop';
}

/** Reduces a referrer to a friendly source name; ignores our own site. */
function referrerSource(referrer, ownHost, utmSource) {
  if (utmSource && /^[\w.-]{1,40}$/.test(utmSource)) return utmSource.toLowerCase();
  if (!referrer) return null;
  let host;
  try {
    host = new URL(referrer).hostname.toLowerCase();
  } catch {
    return null;
  }
  if (!host || host === ownHost) return null;
  host = host.replace(/^(www|m|l|lm|mobile)\./, '');
  if (/(^|\.)facebook\.com$|^fb\.me$/.test(host)) return 'facebook.com';
  if (/(^|\.)google\./.test(host)) return 'google';
  if (/(^|\.)instagram\.com$/.test(host)) return 'instagram.com';
  if (/(^|\.)whatsapp\.(com|net)$|^wa\.me$/.test(host)) return 'whatsapp';
  return host.slice(0, 100);
}

function createAnalytics(pool, { getSettings }) {
  let saltCache = { day: null, salt: null };

  async function dailySalt() {
    const day = new Date().toISOString().slice(0, 10);
    if (saltCache.day === day) return saltCache.salt;
    const { rows } = await pool.query(
      `INSERT INTO analytics_salts (day, salt) VALUES ($1, $2)
       ON CONFLICT (day) DO UPDATE SET day = EXCLUDED.day
       RETURNING salt`,
      [day, crypto.randomBytes(32)],
    );
    // Delete older salts so previous days' hashes become unlinkable.
    await pool.query('DELETE FROM analytics_salts WHERE day < $1', [day]);
    saltCache = { day, salt: rows[0].salt };
    return saltCache.salt;
  }

  async function visitorHash(req) {
    const salt = await dailySalt();
    return crypto
      .createHash('sha256')
      .update(salt)
      .update(req.ip || '')
      .update(req.get('user-agent') || '')
      .digest();
  }

  function shouldCount(req) {
    const ua = req.get('user-agent') || '';
    if (!ua || BOT_RE.test(ua)) return false;
    if (req.session?.adminId) return false;
    if (req.get('purpose') === 'prefetch' || req.get('sec-purpose')?.includes('prefetch')) return false;
    return true;
  }

  async function enabled() {
    return (await getSettings()).analytics_enabled === true;
  }

  return {
    /**
     * Express middleware: records a page view after a successful HTML page
     * response. Never delays or breaks the response.
     */
    pageViewMiddleware() {
      return (req, res, next) => {
        if (req.method !== 'GET' || !shouldCount(req)) return next();
        res.on('finish', () => {
          if (res.statusCode !== 200 || !String(res.get('content-type') || '').startsWith('text/html')) return;
          if (!res.locals.trackPageView) return;
          (async () => {
            if (!(await enabled())) return;
            const ownHost = req.hostname;
            await pool.query(
              `INSERT INTO page_views (path, post_id, referrer_host, device, visitor_hash)
               VALUES ($1, $2, $3, $4, $5)`,
              [
                req.path.slice(0, 300),
                res.locals.trackPostId ?? null,
                referrerSource(req.get('referer'), ownHost, req.query.utm_source),
                deviceFromUa(req.get('user-agent') || ''),
                await visitorHash(req),
              ],
            );
          })().catch((err) => console.error('Analytics page view failed:', err.message));
        });
        return next();
      };
    },

    /** Records a client-side event (read, buy click, donate click). */
    async recordEvent(req, { type, path, postId, target }) {
      if (!EVENT_TYPES.has(type) || !shouldCount(req) || !(await enabled())) return false;
      await pool.query(
        `INSERT INTO analytics_events (type, path, post_id, target, visitor_hash)
         VALUES ($1, $2, $3, $4, $5)`,
        [type, path.slice(0, 300), postId ?? null, target ? target.slice(0, 300) : null, await visitorHash(req)],
      );
      return true;
    },

    /** Deletes statistics older than the retention setting. */
    async purgeOld() {
      const days = (await getSettings()).analytics_retention_days;
      await pool.query('DELETE FROM page_views WHERE occurred_at < now() - make_interval(days => $1)', [days]);
      await pool.query('DELETE FROM analytics_events WHERE occurred_at < now() - make_interval(days => $1)', [days]);
    },

    /** Everything the dashboard needs for the last `days` days. */
    async summary(days) {
      const since = `now() - make_interval(days => $1)`;
      const [totals, events, daily, pages, sources, posts, devices, buyByStore] = await Promise.all([
        pool.query(
          `SELECT count(*)::int AS views, count(DISTINCT visitor_hash)::int AS visitors
           FROM page_views WHERE occurred_at >= ${since}`,
          [days],
        ),
        pool.query(
          `SELECT type, count(*)::int AS n FROM analytics_events
           WHERE occurred_at >= ${since} GROUP BY type`,
          [days],
        ),
        pool.query(
          `SELECT d::date AS day,
                  coalesce(v.views, 0)::int AS views,
                  coalesce(v.visitors, 0)::int AS visitors
           FROM generate_series((now() - make_interval(days => $1 - 1))::date, now()::date, interval '1 day') AS d
           LEFT JOIN (
             SELECT occurred_at::date AS day, count(*) AS views, count(DISTINCT visitor_hash) AS visitors
             FROM page_views WHERE occurred_at >= ${since}
             GROUP BY 1
           ) v ON v.day = d::date
           ORDER BY d`,
          [days],
        ),
        pool.query(
          `SELECT path, count(*)::int AS views, count(DISTINCT visitor_hash)::int AS visitors
           FROM page_views WHERE occurred_at >= ${since}
           GROUP BY path ORDER BY views DESC LIMIT 10`,
          [days],
        ),
        pool.query(
          `SELECT coalesce(referrer_host, 'Direct / unknown') AS source, count(*)::int AS views
           FROM page_views WHERE occurred_at >= ${since}
           GROUP BY 1 ORDER BY views DESC LIMIT 8`,
          [days],
        ),
        pool.query(
          `SELECT p.id, p.title, p.slug,
                  (SELECT count(*) FROM page_views v WHERE v.post_id = p.id AND v.occurred_at >= ${since})::int AS views,
                  (SELECT count(*) FROM analytics_events e WHERE e.post_id = p.id AND e.type = 'read' AND e.occurred_at >= ${since})::int AS reads
           FROM posts p WHERE p.status = 'published'
           ORDER BY views DESC, p.published_at DESC LIMIT 10`,
          [days],
        ),
        pool.query(
          `SELECT device, count(*)::int AS views FROM page_views
           WHERE occurred_at >= ${since} GROUP BY device ORDER BY views DESC`,
          [days],
        ),
        pool.query(
          `SELECT coalesce(target, 'unknown') AS store, count(*)::int AS clicks FROM analytics_events
           WHERE type = 'buy_click' AND occurred_at >= ${since}
           GROUP BY 1 ORDER BY clicks DESC LIMIT 12`,
          [days],
        ),
      ]);
      const ev = Object.fromEntries(events.rows.map((r) => [r.type, r.n]));
      return {
        days,
        views: totals.rows[0].views,
        visitors: totals.rows[0].visitors,
        reads: ev.read ?? 0,
        buyClicks: ev.buy_click ?? 0,
        donateClicks: ev.donate_click ?? 0,
        daily: daily.rows.map((r) => ({ day: r.day.toISOString().slice(0, 10), views: r.views, visitors: r.visitors })),
        pages: pages.rows,
        sources: sources.rows,
        posts: posts.rows,
        devices: devices.rows,
        buyByStore: buyByStore.rows,
      };
    },
  };
}

module.exports = { createAnalytics, deviceFromUa, referrerSource, BOT_RE };
