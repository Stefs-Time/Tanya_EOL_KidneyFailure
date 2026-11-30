'use strict';

const crypto = require('node:crypto');
const express = require('express');
const multer = require('multer');
const { rateLimit } = require('express-rate-limit');

const { csrfProtection, requireCsrfAfterUpload } = require('../lib/csrf');
const { httpError } = require('../lib/http-error');
const { slugify, isValidSlug } = require('../lib/slug');
const { renderMarkdown } = require('../lib/markdown');
const { processUpload } = require('../lib/images');
const { validatePassword } = require('../repos/users');
const { GROUPS, SETTINGS, coerce, formatRand } = require('../settings/schema');
const { testEmail, passwordResetEmail } = require('../mail/templates');
const yoco = require('../payments/yoco');
const { detectKind, KINDS: BOOK_KINDS, MAX_BYTES: BOOK_MAX_BYTES } = require('../repos/book-files');
const { newToken, hashToken } = require('../lib/secrets');
const { loadGuide, setManual } = require('../launch/checklist');
const { decoratePost } = require('./public');
const { CATALOG, BY_KEY: STORE_BY_KEY, validateStoreUrl } = require('../stores/catalog');

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function parseId(raw) {
  return /^\d{1,15}$/.test(raw) ? Number(raw) : null;
}

/** Validates the post form. Returns { data, errors }. */
async function validatePost(body, repos, existingId = null) {
  const errors = {};
  const title = String(body.title ?? '').trim().replace(/\s+/g, ' ');
  const excerpt = String(body.excerpt ?? '').trim();
  const bodyMd = String(body.body_md ?? '').replace(/\r\n/g, '\n');
  const bookReference = String(body.book_reference ?? '').trim();
  const coverAlt = String(body.cover_alt ?? '').trim();
  const coverId = String(body.cover_media_id ?? '').trim();
  const status = body.status === 'published' ? 'published' : 'draft';
  let slug = String(body.slug ?? '').trim().toLowerCase();

  if (!title) errors.title = 'Give the post a title.';
  else if (title.length > 200) errors.title = 'Keep the title under 200 characters.';
  if (excerpt.length > 400) errors.excerpt = 'Keep the summary under 400 characters.';
  if (bodyMd.length > 200_000) errors.body_md = 'The post is too long.';
  if (status === 'published' && !bodyMd.trim()) errors.body_md = 'Write something before publishing.';
  if (bookReference.length > 200) errors.book_reference = 'Keep this under 200 characters.';

  if (!slug) slug = slugify(title);
  if (!isValidSlug(slug)) {
    errors.slug = 'Use only lowercase letters, numbers and dashes (for example my-first-post).';
  } else if (await repos.posts.slugTaken(slug, existingId)) {
    errors.slug = 'Another post already uses this web address. Choose a different one.';
  }

  let coverMediaId = null;
  if (coverId) {
    if (!UUID_RE.test(coverId) || !(await repos.media.exists(coverId))) errors.cover_media_id = 'That image no longer exists. Choose another.';
    else coverMediaId = coverId;
    if (!coverAlt) errors.cover_alt = 'Describe the photo in a few words, for people using screen readers.';
  }
  if (coverAlt.length > 200) errors.cover_alt = 'Keep this under 200 characters.';

  return {
    errors,
    data: { title, slug, excerpt, body_md: bodyMd, book_reference: bookReference, cover_media_id: coverMediaId, cover_alt: coverAlt, status },
  };
}

module.exports = function adminRoutes(ctx) {
  const { pool, repos, settings, analytics, config, mailer, orders, direct } = ctx;
  const router = express.Router();

  // The back office is never cached or indexed.
  router.use((req, res, next) => {
    res.set({ 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex, nofollow' });
    res.locals.layout = 'admin';
    next();
  });
  router.use(csrfProtection);

  const loginLimiter = rateLimit({
    windowMs: 15 * 60_000,
    limit: 10,
    skipSuccessfulRequests: true,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    handler: (req, res) =>
      res.status(429).render('admin/login', { error: 'Too many attempts. Please wait 15 minutes and try again.', email: '' }),
  });

  // ---------- Login / logout ----------
  router.get('/login', (req, res) => {
    if (req.session.adminId) return res.redirect('/admin');
    return res.render('admin/login', { error: null, email: '' });
  });

  router.post('/login', loginLimiter, async (req, res, next) => {
    const email = String(req.body.email ?? '').slice(0, 200);
    const user = await repos.users.verifyLogin(email, String(req.body.password ?? '').slice(0, 200));
    if (!user) {
      return res.status(401).render('admin/login', { error: 'That email and password don’t match.', email });
    }
    // New session ID on login prevents session fixation.
    return req.session.regenerate((err) => {
      if (err) return next(err);
      req.session.adminId = user.id;
      return req.session.save((saveErr) => (saveErr ? next(saveErr) : res.redirect(user.must_change_password ? '/admin/account' : '/admin')));
    });
  });

  router.post('/logout', (req, res, next) => {
    req.session.destroy((err) => {
      if (err) return next(err);
      res.clearCookie('tanya.sid');
      return res.redirect('/admin/login');
    });
  });

  // ---------- Forgotten password (by email) ----------
  const forgotLimiter = rateLimit({ windowMs: 15 * 60_000, limit: 5, standardHeaders: 'draft-8', legacyHeaders: false });

  router.get('/forgot', async (req, res) => {
    res.render('admin/forgot', { sent: false, mailReady: await mailer.isConfigured() });
  });

  router.post('/forgot', forgotLimiter, async (req, res) => {
    const email = String(req.body.email ?? '').trim().toLowerCase().slice(0, 200);
    const { rows } = await pool.query('SELECT id FROM admin_users WHERE email = $1', [email]);
    if (rows[0] && (await mailer.isConfigured())) {
      const { token, hash } = newToken(32);
      await pool.query('DELETE FROM password_resets WHERE admin_id = $1 OR expires_at < now()', [rows[0].id]);
      await pool.query(`INSERT INTO password_resets (token_hash, admin_id, expires_at) VALUES ($1, $2, now() + interval '1 hour')`, [hash, rows[0].id]);
      const origin = res.locals.settings.site_url || `${req.protocol}://${req.get('host')}`;
      try {
        await mailer.send({ to: email, ...passwordResetEmail({ settings: res.locals.settings, resetUrl: `${origin}/admin/reset/${token}` }) });
      } catch (err) {
        console.error(`Password reset email failed: ${err.message}`);
      }
    }
    // Same answer whether or not the account exists.
    res.render('admin/forgot', { sent: true, mailReady: true });
  });

  const findReset = async (token) => {
    if (!/^[A-Za-z0-9_-]{30,60}$/.test(String(token))) return null;
    const { rows } = await pool.query(
      `SELECT r.admin_id, a.email FROM password_resets r JOIN admin_users a ON a.id = r.admin_id
       WHERE r.token_hash = $1 AND r.used_at IS NULL AND r.expires_at > now()`,
      [hashToken(token)],
    );
    return rows[0] ?? null;
  };

  router.get('/reset/:token', async (req, res) => {
    const reset = await findReset(req.params.token);
    res.status(reset ? 200 : 410).render('admin/reset', { valid: Boolean(reset), token: req.params.token, email: reset?.email ?? '', errors: {} });
  });

  router.post('/reset/:token', forgotLimiter, async (req, res) => {
    const reset = await findReset(req.params.token);
    if (!reset) return res.status(410).render('admin/reset', { valid: false, token: '', email: '', errors: {} });
    const next = String(req.body.new_password ?? '');
    const errors = {};
    const problem = validatePassword(next, reset.email);
    if (problem) errors.new_password = problem;
    if (next !== String(req.body.confirm_password ?? '')) errors.confirm_password = 'The two passwords don’t match.';
    if (Object.keys(errors).length) {
      return res.status(422).render('admin/reset', { valid: true, token: req.params.token, email: reset.email, errors });
    }
    await repos.users.setPassword(reset.admin_id, next, { mustChange: false });
    await pool.query('UPDATE password_resets SET used_at = now() WHERE token_hash = $1', [hashToken(req.params.token)]);
    await pool.query('DELETE FROM password_resets WHERE admin_id = $1 AND used_at IS NULL', [reset.admin_id]);
    return res.render('admin/login', { error: null, email: reset.email, notice: 'Password changed. You can log in now.' });
  });

  // ---------- Everything below requires a logged-in admin ----------
  router.use(async (req, res, next) => {
    if (!req.session.adminId) return res.redirect('/admin/login');
    const admin = await repos.users.findById(req.session.adminId);
    if (!admin) {
      return req.session.destroy(() => res.redirect('/admin/login'));
    }
    req.admin = admin;
    res.locals.admin = admin;
    res.locals.flash = req.session.flash ?? null;
    delete req.session.flash;
    if (admin.must_change_password && req.path !== '/account') return res.redirect('/admin/account');
    return next();
  });

  const flash = (req, message, type = 'success') => {
    req.session.flash = { message, type };
  };

  // ---------- Dashboard ----------
  router.get('/', async (req, res) => {
    const days = [7, 30, 90, 365].includes(Number(req.query.days)) ? Number(req.query.days) : 30;
    const [stats, guide, published, sales] = await Promise.all([
      analytics.summary(days),
      loadGuide({ req, config, settings: res.locals.settings, pool }),
      repos.posts.countPublished(),
      orders.salesSummary(days),
    ]);
    const awaitingEft = await orders.countAwaitingEft();
    const storeNames = Object.fromEntries(CATALOG.map((c) => [c.key, c.name]));
    res.render('admin/dashboard', { stats, guide, published, storeNames, sales, salesLabel: formatRand(sales.cents), directLive: (await direct.status()).live, awaitingEft, section: 'dashboard' });
  });

  // ---------- Posts ----------
  router.get('/posts', async (req, res) => {
    res.render('admin/posts', { posts: (await repos.posts.listAll()).map(decoratePost), section: 'posts' });
  });

  const emptyPost = { title: '', slug: '', excerpt: '', body_md: '', book_reference: '', cover_media_id: null, cover_alt: '', status: 'draft' };

  router.get('/posts/new', (req, res) => {
    res.render('admin/post-form', { post: emptyPost, errors: {}, isNew: true, section: 'posts' });
  });

  router.post('/posts', async (req, res) => {
    const { data, errors } = await validatePost(req.body, repos);
    if (Object.keys(errors).length) {
      return res.status(422).render('admin/post-form', { post: data, errors, isNew: true, section: 'posts' });
    }
    const id = await repos.posts.create(data, req.admin.id);
    flash(req, data.status === 'published' ? 'Post published.' : 'Draft saved.');
    return res.redirect(`/admin/posts/${id}/edit`);
  });

  router.get('/posts/:id/edit', async (req, res) => {
    const id = parseId(req.params.id);
    const post = id && (await repos.posts.findById(id));
    if (!post) throw httpError(404, 'That post doesn’t exist.');
    res.render('admin/post-form', { post: decoratePost(post), errors: {}, isNew: false, section: 'posts' });
  });

  router.post('/posts/:id', async (req, res) => {
    const id = parseId(req.params.id);
    const existing = id && (await repos.posts.findById(id));
    if (!existing) throw httpError(404, 'That post doesn’t exist.');
    const { data, errors } = await validatePost(req.body, repos, id);
    if (Object.keys(errors).length) {
      return res.status(422).render('admin/post-form', { post: { ...existing, ...data, id }, errors, isNew: false, section: 'posts' });
    }
    await repos.posts.update(id, data);
    flash(req, data.status === 'published' ? 'Saved. The post is live.' : 'Saved as a draft (not visible to visitors).');
    return res.redirect(`/admin/posts/${id}/edit`);
  });

  router.post('/posts/:id/delete', async (req, res) => {
    const id = parseId(req.params.id);
    if (!id || !(await repos.posts.remove(id))) throw httpError(404, 'That post doesn’t exist.');
    flash(req, 'Post deleted.');
    res.redirect('/admin/posts');
  });

  router.get('/posts/:id/preview', async (req, res) => {
    const id = parseId(req.params.id);
    const post = id && (await repos.posts.findById(id));
    if (!post) throw httpError(404, 'That post doesn’t exist.');
    res.render('journal/post', {
      post: decoratePost({ ...post, published_at: post.published_at ?? new Date() }),
      bodyHtml: renderMarkdown(post.body_md),
      adjacent: {},
      preview: true,
    });
  });

  router.post('/preview', express.json({ limit: '1mb' }), (req, res) => {
    const body = typeof req.body?.body === 'string' ? req.body.body.slice(0, 200_000) : '';
    res.json({ success: true, data: { html: renderMarkdown(body) } });
  });

  // ---------- Media ----------
  const upload = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: 15 * 1024 * 1024, files: 1, fields: 5 },
  });
  const uploadLimiter = rateLimit({ windowMs: 10 * 60_000, limit: 60, standardHeaders: 'draft-8', legacyHeaders: false });

  router.post('/media', uploadLimiter, (req, res, next) => {
    upload.single('image')(req, res, async (err) => {
      try {
        requireCsrfAfterUpload(req);
        if (err) {
          const message = err.code === 'LIMIT_FILE_SIZE' ? 'That photo is larger than 15 MB. Please choose a smaller one.' : 'Upload failed.';
          throw httpError(422, message);
        }
        if (!req.file) throw httpError(422, 'Choose a photo to upload.');
        const processed = await processUpload(req.file.buffer);
        const alt = String(req.body.alt ?? '').trim().slice(0, 200);
        const media = await repos.media.create({ ...processed, altText: alt }, req.admin.id);
        res.status(201).json({ success: true, data: { id: media.id, url: `/media/${media.id}`, width: media.width, height: media.height } });
      } catch (e) {
        next(e);
      }
    });
  });

  router.get('/media', async (req, res) => {
    res.render('admin/media', { items: await repos.media.list(120), section: 'media' });
  });

  router.post('/media/:id/delete', async (req, res) => {
    if (!UUID_RE.test(req.params.id)) throw httpError(404, 'Not found');
    await repos.media.remove(req.params.id);
    flash(req, 'Photo deleted. Any post that showed it will no longer display it.');
    res.redirect('/admin/media');
  });

  // ---------- Where to buy ----------
  const validateStore = (body, storeKey) => {
    const errors = {};
    const def = STORE_BY_KEY.get(storeKey);
    const label = String(body.label ?? '').trim().replace(/\s+/g, ' ') || def?.name || '';
    const note = String(body.note ?? '').trim().replace(/\s+/g, ' ');
    const url = validateStoreUrl(storeKey, body.url);
    if (url.error) errors.url = url.error;
    if (!label || label.length > 60) errors.label = 'Give it a name of up to 60 characters.';
    if (note.length > 200) errors.note = 'Keep this under 200 characters.';
    return { errors, data: { store: storeKey, label, url: url.value ?? String(body.url ?? ''), note, enabled: body.enabled === 'on' } };
  };

  router.get('/stores', async (req, res) => {
    res.render('admin/stores', { stores: await repos.stores.listAll(), catalog: CATALOG, section: 'stores' });
  });

  router.get('/stores/new', (req, res) => {
    const def = STORE_BY_KEY.get(String(req.query.store ?? ''));
    if (!def) return res.redirect('/admin/stores');
    return res.render('admin/store-form', {
      def,
      link: { store: def.key, label: def.key === 'custom' ? '' : def.name, url: '', note: def.defaultNote, enabled: true },
      errors: {},
      isNew: true,
      section: 'stores',
    });
  });

  router.post('/stores', async (req, res) => {
    const def = STORE_BY_KEY.get(String(req.body.store ?? ''));
    if (!def) throw httpError(400, 'Unknown store.');
    const { errors, data } = validateStore(req.body, def.key);
    if (Object.keys(errors).length) {
      return res.status(422).render('admin/store-form', { def, link: data, errors, isNew: true, section: 'stores' });
    }
    await repos.stores.create(data);
    flash(req, `${data.label} added. It now appears on the website.`);
    return res.redirect('/admin/stores');
  });

  router.get('/stores/:id/edit', async (req, res) => {
    const id = parseId(req.params.id);
    const link = id && (await repos.stores.findById(id));
    if (!link) throw httpError(404, 'That store link doesn’t exist.');
    res.render('admin/store-form', { def: STORE_BY_KEY.get(link.store) ?? STORE_BY_KEY.get('custom'), link, errors: {}, isNew: false, section: 'stores' });
  });

  router.post('/stores/:id', async (req, res) => {
    const id = parseId(req.params.id);
    const existing = id && (await repos.stores.findById(id));
    if (!existing) throw httpError(404, 'That store link doesn’t exist.');
    const def = STORE_BY_KEY.get(existing.store) ?? STORE_BY_KEY.get('custom');
    const { errors, data } = validateStore(req.body, def.key);
    if (Object.keys(errors).length) {
      return res.status(422).render('admin/store-form', { def, link: { ...data, id }, errors, isNew: false, section: 'stores' });
    }
    await repos.stores.update(id, data);
    flash(req, data.enabled ? `${data.label} saved.` : `${data.label} saved and hidden from the website.`);
    return res.redirect('/admin/stores');
  });

  router.post('/stores/:id/move', async (req, res) => {
    const id = parseId(req.params.id);
    if (!id) throw httpError(404, 'Not found');
    await repos.stores.move(id, req.body.direction === 'up' ? -1 : 1);
    res.redirect('/admin/stores');
  });

  router.post('/stores/:id/delete', async (req, res) => {
    const id = parseId(req.params.id);
    if (!id || !(await repos.stores.remove(id))) throw httpError(404, 'That store link doesn’t exist.');
    flash(req, 'Store removed from the website.');
    res.redirect('/admin/stores');
  });

  // ---------- Settings (General / Payments / Email share one engine) ----------
  const PAGES = {
    general: { path: '/settings', view: 'admin/settings', section: 'settings' },
    payments: { path: '/payments', view: 'admin/payments', section: 'payments' },
    email: { path: '/email', view: 'admin/email', section: 'email' },
  };
  const defsFor = (page) => {
    const groupIds = new Set(GROUPS.filter((g) => g.page === page).map((g) => g.id));
    return SETTINGS.filter((d) => groupIds.has(d.group) && !d.hidden);
  };

  async function pageExtras(page, req, res) {
    if (page === 'payments') {
      const origin = res.locals.settings.site_url || `${req.protocol}://${req.get('host')}`;
      return {
        blockers: (await direct.status()).blockers,
        urls: { payfastNotify: `${origin}/payments/payfast/notify`, yocoWebhook: `${origin}/payments/yoco/webhook`, origin },
        httpsOk: origin.startsWith('https://'),
      };
    }
    if (page === 'email') return { mailReady: await mailer.isConfigured() };
    return {};
  }

  async function renderSettingsPage(page, req, res, values, errors, status = 200) {
    const groups = GROUPS.filter((g) => g.page === page);
    res.status(status).render(PAGES[page].view, {
      groups,
      defs: defsFor(page),
      values,
      errors,
      section: PAGES[page].section,
      ...(await pageExtras(page, req, res)),
    });
  }

  for (const page of Object.keys(PAGES)) {
    router.get(PAGES[page].path, (req, res) => renderSettingsPage(page, req, res, res.locals.settings, {}));

    router.post(PAGES[page].path, async (req, res) => {
      const errors = {};
      const values = {};
      for (const def of defsFor(page)) {
        if (def.type === 'secret' && req.body[`${def.key}__clear`] === 'on') {
          values[def.key] = null;
          continue;
        }
        const result = coerce(def, req.body[def.key]);
        if (result.error) errors[def.key] = result.error;
        else if (!result.keep) values[def.key] = result.value;
      }
      // A new Yoco key needs its own webhook connection.
      if ('yoco_secret_key' in values) values.yoco_webhook_secret = null;

      if (Object.keys(errors).length) {
        const shown = { ...res.locals.settings };
        for (const d of defsFor(page)) {
          if (d.type === 'secret') continue;
          shown[d.key] = req.body[d.key] ?? (d.type === 'boolean' ? false : '');
        }
        return renderSettingsPage(page, req, res, shown, errors, 422);
      }
      // Direct selling can only be switched on once everything it needs is ready.
      const turningOn = values.direct_enabled === true && res.locals.settings.direct_enabled !== true;
      if (turningOn) values.direct_enabled = false;
      await settings.saveMany(values, req.admin.id);
      direct.invalidate();
      if (turningOn) {
        const { blockers } = await direct.status();
        if (blockers.length) {
          flash(req, `Saved, but selling directly can’t be switched on yet: ${blockers.join(' ')}`, 'error');
          return res.redirect(`/admin${PAGES[page].path}`);
        }
        await settings.saveMany({ direct_enabled: true }, req.admin.id);
        direct.invalidate();
        flash(req, 'Saved. Direct sales are now live: “Buy direct” appears on the website.');
        return res.redirect(`/admin${PAGES[page].path}`);
      }
      flash(req, 'Saved. The website has been updated.');
      return res.redirect(`/admin${PAGES[page].path}`);
    });
  }

  // Yoco: register our webhook and store its signing secret.
  router.post('/payments/yoco/connect', async (req, res) => {
    const key = await settings.getSecret('yoco_secret_key');
    if (!key) {
      flash(req, 'Save your Yoco secret key first.', 'error');
      return res.redirect('/admin/payments#group-yoco');
    }
    const origin = res.locals.settings.site_url || `${req.protocol}://${req.get('host')}`;
    if (!origin.startsWith('https://')) {
      flash(req, 'Set Settings → Website address to your https:// address first. Yoco only sends notifications to secure addresses.', 'error');
      return res.redirect('/admin/payments#group-yoco');
    }
    try {
      const hook = await yoco.registerWebhook(key, `${origin}/payments/yoco/webhook`, { fetchImpl: (...a) => (ctx.fetchImpl ?? fetch)(...a) });
      if (!hook?.secret) throw new Error('Yoco did not return a signing secret');
      await settings.saveMany({ yoco_webhook_secret: hook.secret }, req.admin.id);
      direct.invalidate();
      flash(req, `Connected. Yoco will now confirm payments to this website (${hook.mode || yoco.modeOfKey(key)} mode).`);
    } catch (err) {
      flash(req, `Couldn’t connect to Yoco: ${err.message}`, 'error');
    }
    return res.redirect('/admin/payments#group-yoco');
  });

  // Email: send a test message to the logged-in admin.
  router.post('/email/test', async (req, res) => {
    const to = String(req.body.to ?? '').trim() || req.admin.email;
    try {
      await mailer.send({ to, ...testEmail({ settings: res.locals.settings }) });
      await setManual(pool, 'email_tested', true, req.admin.id);
      flash(req, `Test email sent to ${to}. Check the inbox (and spam folder).`);
    } catch (err) {
      flash(req, err.message, 'error');
    }
    res.redirect('/admin/email');
  });

  // ---------- Book files ----------
  const bookUpload = multer({ storage: multer.memoryStorage(), limits: { fileSize: BOOK_MAX_BYTES, files: 1, fields: 5 } });

  router.get('/book-files', async (req, res) => {
    res.render('admin/book-files', { files: await repos.bookFiles.list(), kinds: BOOK_KINDS, section: 'book-files' });
  });

  router.post('/book-files', (req, res, next) => {
    bookUpload.single('file')(req, res, async (err) => {
      try {
        requireCsrfAfterUpload(req);
        if (err) throw httpError(422, err.code === 'LIMIT_FILE_SIZE' ? 'That file is larger than 60 MB.' : 'Upload failed.');
        if (!req.file) throw httpError(422, 'Choose a file to upload.');
        const kind = detectKind(req.file.buffer);
        if (!kind) throw httpError(422, 'That file isn’t a PDF or EPUB. Please upload the book files produced for sale.');
        await repos.bookFiles.save(kind, String(req.file.originalname).slice(0, 200), req.file.buffer, req.admin.id);
        direct.invalidate();
        flash(req, `${BOOK_KINDS[kind].label} uploaded. Buyers will get this version from now on.`);
        res.redirect('/admin/book-files');
      } catch (e) {
        if (e.status === 422) {
          flash(req, e.message, 'error');
          return res.redirect('/admin/book-files');
        }
        return next(e);
      }
    });
  });

  router.post('/book-files/:kind/delete', async (req, res) => {
    if (!BOOK_KINDS[req.params.kind]) throw httpError(404, 'Not found');
    await repos.bookFiles.remove(req.params.kind);
    direct.invalidate();
    flash(req, 'File removed.');
    res.redirect('/admin/book-files');
  });

  // ---------- Orders ----------
  router.get('/orders', async (req, res) => {
    const status = ['pending', 'paid', 'failed', 'cancelled', 'refunded', 'eft'].includes(req.query.status) ? req.query.status : '';
    const q = String(req.query.q ?? '').trim().slice(0, 100);
    const list = status === 'eft' ? await orders.list({ status: 'pending', gateway: 'eft', q, limit: 200 }) : await orders.list({ status, q, limit: 200 });
    res.render('admin/orders', { list, status, q, section: 'orders' });
  });

  const loadOrder = async (req) => {
    const order = await orders.findById(req.params.id);
    if (!order) throw httpError(404, 'That order doesn’t exist.');
    return order;
  };

  router.get('/orders/:id', async (req, res) => {
    const order = await loadOrder(req);
    const key = await orders.accessKeyOf(order.id);
    const origin = res.locals.settings.site_url || `${req.protocol}://${req.get('host')}`;
    res.render('admin/order', { order, events: await orders.events(order.id), orderUrl: key ? `${origin}/order/${key}` : null, section: 'orders' });
  });

  router.post('/orders/:id/resend', async (req, res) => {
    const order = await loadOrder(req);
    if (order.status !== 'paid') throw httpError(400, 'Only paid orders have a download link to send.');
    const r = await orders.sendPurchaseEmail(order.id, { fallbackOrigin: `${req.protocol}://${req.get('host')}` });
    flash(req, r.ok ? `Download link emailed to ${order.email}.` : `Email failed: ${r.error}`, r.ok ? 'success' : 'error');
    res.redirect(`/admin/orders/${order.id}`);
  });

  router.post('/orders/:id/new-link', async (req, res) => {
    const order = await loadOrder(req);
    await orders.regenerateAccess(order.id);
    if (order.status === 'paid') await orders.resetDownloads(order.id);
    flash(req, 'A new link was created; the old one no longer works. Use “Email the link” to send it.');
    res.redirect(`/admin/orders/${order.id}`);
  });

  router.post('/orders/:id/reset-downloads', async (req, res) => {
    const order = await loadOrder(req);
    if (order.status !== 'paid') throw httpError(400, 'Only paid orders can be reset.');
    await orders.resetDownloads(order.id);
    flash(req, 'Downloads reset and the link’s expiry extended.');
    res.redirect(`/admin/orders/${order.id}`);
  });

  router.post('/orders/:id/refunded', async (req, res) => {
    const order = await loadOrder(req);
    if (order.status !== 'paid') throw httpError(400, 'Only paid orders can be marked as refunded.');
    await orders.setStatus(order.id, 'refunded', `by ${req.admin.email}`);
    flash(req, 'Marked as refunded. The download link no longer works. Remember to refund the money in PayFast or Yoco.');
    res.redirect(`/admin/orders/${order.id}`);
  });

  router.post('/orders/:id/approve-eft', async (req, res) => {
    const order = await loadOrder(req);
    if (order.gateway !== 'eft') throw httpError(400, 'This order wasn’t paid by EFT.');
    if (order.status === 'paid') throw httpError(400, 'Already approved.');
    if (order.status === 'refunded') throw httpError(400, 'This order was refunded.');
    if (req.body.confirm !== 'yes') throw httpError(400, 'Please confirm the payment has reflected in your bank account.');
    await orders.event(order.id, 'eft_approved', `by ${req.admin.email}`);
    const { changed } = await orders.markPaid(order.id, {
      amountCents: order.amount_cents,
      source: `EFT approved by ${req.admin.email}`,
      fallbackOrigin: `${req.protocol}://${req.get('host')}`,
    });
    const fresh = await orders.findById(order.id);
    flash(
      req,
      changed && !fresh.email_error ? `Approved. ${order.email} has been emailed their download link.` : changed ? `Approved, but the email failed: ${fresh.email_error.replace(/\.$/, '')}. Use “Email the link” once email works.` : 'No change.',
      changed && !fresh.email_error ? 'success' : 'error',
    );
    res.redirect(`/admin/orders/${order.id}`);
  });

  router.post('/orders/:id/resend-eft', async (req, res) => {
    const order = await loadOrder(req);
    if (order.gateway !== 'eft' || order.status !== 'pending') throw httpError(400, 'Only unpaid EFT orders have payment details to send.');
    await orders.sendEftEmails(order.id, { fallbackOrigin: `${req.protocol}://${req.get('host')}`, buyerOnly: true });
    const last = (await orders.events(order.id)).at(-1);
    const ok = last?.kind === 'eft_instructions_sent';
    flash(req, ok ? `Payment details emailed to ${order.email}.` : `Email failed: ${last?.detail ?? 'unknown error'}`, ok ? 'success' : 'error');
    res.redirect(`/admin/orders/${order.id}`);
  });

  router.post('/orders/:id/cancel', async (req, res) => {
    const order = await loadOrder(req);
    if (order.status !== 'pending') throw httpError(400, 'Only unpaid orders can be cancelled.');
    await orders.setStatus(order.id, 'cancelled', `by ${req.admin.email}`);
    flash(req, 'Order cancelled.');
    res.redirect(`/admin/orders/${order.id}`);
  });

  router.post('/orders/:id/mark-paid', async (req, res) => {
    // Manual override after checking the payment exists in PayFast/Yoco.
    const order = await loadOrder(req);
    if (order.status === 'paid') throw httpError(400, 'Already paid.');
    if (req.body.confirm !== 'yes') throw httpError(400, 'Please confirm you found this payment in your PayFast or Yoco account.');
    await orders.event(order.id, 'manual_override', `marked paid by ${req.admin.email}`);
    await orders.markPaid(order.id, { amountCents: order.amount_cents, source: `manual (${req.admin.email})`, fallbackOrigin: `${req.protocol}://${req.get('host')}` });
    flash(req, 'Marked as paid and the download link was emailed.');
    res.redirect(`/admin/orders/${order.id}`);
  });

  // ---------- Launch guide ----------
  router.get('/launch', async (req, res) => {
    const guide = await loadGuide({ req, config, settings: res.locals.settings, pool });
    res.render('admin/launch', { guide, section: 'launch' });
  });

  router.post('/launch/:key', async (req, res) => {
    const ok = await setManual(pool, req.params.key, req.body.done === 'true', req.admin.id);
    if (!ok) throw httpError(404, 'Unknown checklist item.');
    res.redirect(`/admin/launch#item-${req.params.key}`);
  });

  // ---------- Users ----------
  router.get('/users', async (req, res) => {
    res.render('admin/users', { users: await repos.users.list(), errors: {}, form: {}, tempPassword: null, section: 'users' });
  });

  const tempPassword = () => crypto.randomBytes(12).toString('base64url');

  router.post('/users', async (req, res) => {
    const email = String(req.body.email ?? '').trim().toLowerCase();
    const name = String(req.body.name ?? '').trim().slice(0, 100);
    const errors = {};
    if (!EMAIL_RE.test(email) || email.length > 200) errors.email = 'Enter a valid email address.';
    if (!errors.email) {
      const existing = (await repos.users.list()).some((u) => u.email === email);
      if (existing) errors.email = 'That person already has an account.';
    }
    if (Object.keys(errors).length) {
      return res.status(422).render('admin/users', { users: await repos.users.list(), errors, form: { email, name }, tempPassword: null, section: 'users' });
    }
    const password = tempPassword();
    await repos.users.create({ email, name, password, mustChange: true });
    return res.render('admin/users', {
      users: await repos.users.list(),
      errors: {},
      form: {},
      tempPassword: { email, password },
      section: 'users',
    });
  });

  router.post('/users/:id/reset', async (req, res) => {
    const id = parseId(req.params.id);
    const user = id && (await repos.users.findById(id));
    if (!user) throw httpError(404, 'That user doesn’t exist.');
    if (user.id === req.admin.id) throw httpError(400, 'Use My account to change your own password.');
    const password = tempPassword();
    await repos.users.setPassword(user.id, password, { mustChange: true });
    res.render('admin/users', { users: await repos.users.list(), errors: {}, form: {}, tempPassword: { email: user.email, password }, section: 'users' });
  });

  router.post('/users/:id/delete', async (req, res) => {
    const id = parseId(req.params.id);
    if (!id) throw httpError(404, 'That user doesn’t exist.');
    if (id === req.admin.id) throw httpError(400, 'You can’t remove your own account.');
    if ((await repos.users.count()) <= 1) throw httpError(400, 'There must always be at least one account.');
    await repos.users.remove(id);
    flash(req, 'Account removed.');
    res.redirect('/admin/users');
  });

  // ---------- My account ----------
  router.get('/account', (req, res) => {
    res.render('admin/account', { errors: {}, section: 'account' });
  });

  router.post('/account', async (req, res) => {
    const current = String(req.body.current_password ?? '');
    const next = String(req.body.new_password ?? '');
    const confirm = String(req.body.confirm_password ?? '');
    const errors = {};
    if (!(await repos.users.verifyPassword(req.admin.id, current))) errors.current_password = 'That isn’t your current password.';
    const problem = validatePassword(next, req.admin.email);
    if (problem) errors.new_password = problem;
    else if (next === current) errors.new_password = 'Choose a password different from the current one.';
    if (next !== confirm) errors.confirm_password = 'The two new passwords don’t match.';
    if (Object.keys(errors).length) return res.status(422).render('admin/account', { errors, section: 'account' });

    await repos.users.setPassword(req.admin.id, next, { mustChange: false });
    // setPassword signs out all sessions; start a fresh one for this browser.
    return req.session.regenerate(() => {
      req.session.adminId = req.admin.id;
      req.session.flash = { message: 'Password changed.', type: 'success' };
      req.session.save(() => res.redirect('/admin'));
    });
  });

  return router;
};
