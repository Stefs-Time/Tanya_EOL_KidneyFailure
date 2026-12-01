'use strict';

const path = require('node:path');
const express = require('express');
const helmet = require('helmet');
const session = require('express-session');
const PgSession = require('connect-pg-simple')(session);

const { createSettingsStore } = require('./settings/store');
const { createSecretBox } = require('./lib/secrets');
const { createAnalytics } = require('./analytics');
const { createPostsRepo } = require('./repos/posts');
const { createMediaRepo } = require('./repos/media');
const { createUsersRepo } = require('./repos/users');
const { createStoresRepo } = require('./repos/stores');
const { createBookFilesRepo } = require('./repos/book-files');
const { createMailer } = require('./mail/mailer');
const { createOrderService, directSalesBlockers, activeGateways } = require('./orders/service');
const viewHelpers = require('./views/helpers');
const publicRoutes = require('./routes/public');
const apiRoutes = require('./routes/api');
const shopRoutes = require('./routes/shop');
const paymentWebhookRoutes = require('./routes/payment-webhooks');
const adminRoutes = require('./routes/admin');

const ROOT = path.join(__dirname, '..');

/**
 * Builds the Express app. Kept separate from server.js so tests can run it
 * against a test database without binding a port.
 */
function createApp({ config, pool }) {
  const app = express();
  const isProd = config.isProd;

  const secretBox = createSecretBox(config.sessionSecret);
  const settings = createSettingsStore(pool, secretBox);
  const repos = {
    posts: createPostsRepo(pool),
    media: createMediaRepo(pool),
    users: createUsersRepo(pool),
    stores: createStoresRepo(pool),
  };
  repos.bookFiles = createBookFilesRepo(pool);
  const analytics = createAnalytics(pool, { getSettings: () => settings.getAll() });
  const mailer = createMailer({ settings });
  const orders = createOrderService({ pool, settings, mailer, secretBox });

  // Whether "Buy direct" can be offered, cached briefly (several queries).
  let directCache = { at: 0, value: null };
  const direct = {
    async status() {
      if (directCache.value && Date.now() - directCache.at < 30_000) return directCache.value;
      const s = await settings.getAll();
      const blockers = await directSalesBlockers({ settings, bookFiles: repos.bookFiles, mailer });
      const value = { live: s.direct_enabled === true && blockers.length === 0, blockers, gateways: await activeGateways(settings) };
      directCache = { at: Date.now(), value };
      return value;
    },
    invalidate() {
      directCache = { at: 0, value: null };
    },
  };
  const ctx = { config, pool, settings, repos, analytics, mailer, orders, secretBox, direct };

  app.disable('x-powered-by');
  // Railway terminates TLS at its proxy; trust one hop so req.secure and req.ip are correct.
  app.set('trust proxy', 1);
  app.set('view engine', 'ejs');
  app.set('views', path.join(ROOT, 'views'));
  if (isProd) app.set('view cache', true);

  app.use(
    helmet({
      contentSecurityPolicy: {
        useDefaults: true,
        directives: {
          'default-src': ["'self'"],
          'script-src': ["'self'"],
          'style-src': ["'self'", 'https://fonts.googleapis.com'],
          'font-src': ["'self'", 'https://fonts.gstatic.com'],
          'img-src': ["'self'", 'data:'],
          'connect-src': ["'self'"],
          'frame-ancestors': ["'none'"],
          'form-action': ["'self'"],
          'upgrade-insecure-requests': isProd ? [] : null,
        },
      },
      referrerPolicy: { policy: 'strict-origin-when-cross-origin' },
    }),
  );

  app.get('/healthz', async (req, res) => {
    try {
      await pool.query('SELECT 1');
      res.json({ success: true, data: { status: 'ok' } });
    } catch {
      res.status(503).json({ success: false, error: { code: 'DB_UNAVAILABLE', message: 'Database unavailable' } });
    }
  });

  // Static assets first: no session or database work for CSS/JS/images.
  app.use(
    '/vendor/bootstrap',
    express.static(path.join(path.dirname(require.resolve('bootstrap/package.json')), 'dist'), {
      maxAge: isProd ? '30d' : 0,
      index: false,
    }),
  );
  // PDF.js (the open-source PDF engine) for the in-browser book reader.
  app.use(
    '/vendor/pdfjs',
    express.static(path.join(path.dirname(require.resolve('pdfjs-dist/package.json')), 'build'), {
      maxAge: isProd ? '30d' : 0,
      index: false,
      setHeaders(res, filePath) {
        if (filePath.endsWith('.mjs')) res.setHeader('Content-Type', 'text/javascript; charset=utf-8');
      },
    }),
  );
  app.use(express.static(path.join(ROOT, 'public'), { maxAge: isProd ? '1h' : 0, index: false }));

  // Sessions are only created when someone logs in (saveUninitialized: false),
  // so ordinary visitors get no cookie and cause no session database writes.
  app.use(
    session({
      name: 'tanya.sid',
      store: new PgSession({
        pool,
        tableName: 'user_sessions',
        createTableIfMissing: false,
        pruneSessionInterval: config.isTest ? false : 15 * 60,
      }),
      secret: config.sessionSecret,
      resave: false,
      saveUninitialized: false,
      rolling: true,
      cookie: { httpOnly: true, secure: isProd, sameSite: 'lax', maxAge: 8 * 60 * 60 * 1000 },
    }),
  );

  // Payment notifications need the exact raw body for signature checks, so
  // they are mounted before the general form parser.
  app.use('/payments', paymentWebhookRoutes(ctx));

  app.use(express.urlencoded({ extended: false, limit: '1mb', parameterLimit: 200 }));

  // Settings and helpers for every view.
  app.use(async (req, res, next) => {
    try {
      res.locals.settings = await settings.getAll();
      // "Buy" buttons: straight to the store when there is only one,
      // otherwise to the "Choose where to buy" page.
      const s = res.locals.settings;
      const directStatus = await direct.status();
      const stores = [...(await repos.stores.enabled())];
      if (directStatus.live) {
        stores.unshift({ store: 'direct', label: s.direct_label, url: '/buy/direct', note: s.direct_note, format: s.book_format, internal: true });
      }
      res.locals.stores = stores;
      res.locals.buy =
        stores.length === 1
          ? { href: stores[0].url, external: !stores[0].internal, store: stores[0].store }
          : { href: '/buy', external: false, store: null };
      res.locals.h = viewHelpers;
      res.locals.currentPath = req.path;
      res.locals.isAdmin = Boolean(req.session?.adminId);
      res.locals.siteOrigin = res.locals.settings.site_url || `${req.protocol}://${req.get('host')}`;
      next();
    } catch (err) {
      next(err);
    }
  });

  app.use(analytics.pageViewMiddleware());

  app.use('/api', apiRoutes(ctx));
  app.use('/', shopRoutes(ctx));
  app.use('/admin', adminRoutes(ctx));
  app.use('/', publicRoutes(ctx));

  app.use((req, res) => {
    res.status(404).render('error', { status: 404, title: 'Page not found', message: 'We couldn’t find what you were looking for. It may have moved, or the link may be mistyped.' });
  });

  // eslint-disable-next-line no-unused-vars
  app.use((err, req, res, next) => {
    const status = err.status && err.status >= 400 && err.status < 600 ? err.status : 500;
    if (status >= 500) console.error(err);
    const message = status >= 500 ? 'Something went wrong on our side. Please try again in a moment.' : err.message;
    if (req.path.startsWith('/api') || req.accepts(['html', 'json']) === 'json') {
      return res.status(status).json({ success: false, error: { code: status >= 500 ? 'SERVER_ERROR' : 'REQUEST_ERROR', message } });
    }
    if (!res.locals.settings) {
      return res.status(status).type('text/plain').send(message);
    }
    return res.status(status).render('error', { status, title: status === 403 ? 'Not allowed' : 'Something went wrong', message });
  });

  return Object.assign(app, { ctx });
}

module.exports = { createApp };
