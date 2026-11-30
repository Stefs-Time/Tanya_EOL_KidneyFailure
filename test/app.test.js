'use strict';

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const sharp = require('sharp');
const { startTestApp, client, BROWSER_UA } = require('./helpers');

let t;
const ADMIN = { email: 'owner@example.com', password: 'temporary password 123' };
const NEW_PASSWORD = 'dachshunds steal my spot';

before(async () => {
  t = await startTestApp();
  await t.app.ctx.repos.users.create({ ...ADMIN, mustChange: true });
});
after(() => t.stop());

const get = (path, headers = {}) => fetch(t.base + path, { headers: { 'user-agent': BROWSER_UA, ...headers }, redirect: 'manual' });
const count = async (sql) => (await t.pool.query(sql)).rows[0].n;

async function loggedIn() {
  const c = client(t.base);
  const csrf = await c.csrf();
  let res = await c.request('/admin/login', { method: 'POST', form: { _csrf: csrf, email: ADMIN.email, password: NEW_PASSWORD } });
  if (res.status !== 302) {
    res = await c.request('/admin/login', { method: 'POST', form: { _csrf: csrf, email: ADMIN.email, password: ADMIN.password } });
  }
  assert.equal(res.status, 302);
  return c;
}

// ---------- Public site ----------

test('health check reports the database', async () => {
  const res = await get('/healthz');
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { success: true, data: { status: 'ok' } });
});

for (const path of ['/', '/kidney-failure', '/journal', '/journal/faith-in-the-waiting', '/privacy']) {
  test(`${path} renders with security headers and sets no cookie`, async () => {
    const res = await get(path);
    assert.equal(res.status, 200);
    assert.match(res.headers.get('content-type'), /text\/html/);
    assert.match(res.headers.get('content-security-policy'), /script-src 'self'/);
    assert.equal(res.headers.get('x-powered-by'), null);
    assert.equal(res.headers.getSetCookie().length, 0, 'visitors must not get cookies');
  });
}

test('journal lists the five seeded book excerpts, newest first, with the book box', async () => {
  const html = await (await get('/journal')).text();
  const order = ['a-little-sarcasm', 'the-glamorous-life', 'the-machine-switches-off', 'my-kidneys-did-not', 'faith-in-the-waiting'].map((s) => html.indexOf(`/journal/${s}`));
  assert.ok(order.every((i) => i > 0));
  assert.deepEqual([...order].sort((a, b) => a - b), order);
  const post = await (await get('/journal/the-machine-switches-off-the-illness-doesnt')).text();
  assert.match(post, /From the book · Chapter Nine · The Art of Being Biltong/);
  assert.match(post, /data-track="buy"/);
});

test('feed, sitemap and robots', async () => {
  assert.match(await (await get('/journal/feed.xml')).text(), /<rss version="2.0">[\s\S]*faith-in-the-waiting/);
  assert.match(await (await get('/sitemap.xml')).text(), /<loc>http:\/\/127\.0\.0\.1:\d+\/journal\/faith-in-the-waiting<\/loc>/);
  assert.match(await (await get('/robots.txt')).text(), /Disallow: \/admin/);
});

test('unknown pages, bad slugs and bad page numbers', async () => {
  assert.equal((await get('/nope')).status, 404);
  assert.equal((await get('/journal/does-not-exist')).status, 404);
  assert.equal((await get('/journal/..%2f..%2fetc')).status, 404);
  assert.equal((await get('/journal?page=abc')).status, 301);
  assert.equal((await get('/media/not-a-uuid')).status, 404);
  assert.notEqual((await get('/..%2fpackage.json')).status, 200);
});

// ---------- Statistics ----------

test('page views are counted for visitors but not bots', async () => {
  const before = await count('SELECT count(*)::int AS n FROM page_views');
  await get('/kidney-failure', { referer: 'https://l.facebook.com/' });
  await get('/kidney-failure', { 'user-agent': 'facebookexternalhit/1.1' });
  await new Promise((r) => setTimeout(r, 150));
  assert.equal(await count('SELECT count(*)::int AS n FROM page_views'), before + 1);
  const row = (await t.pool.query('SELECT referrer_host, device, length(visitor_hash) AS len FROM page_views ORDER BY id DESC LIMIT 1')).rows[0];
  assert.deepEqual(row, { referrer_host: 'facebook.com', device: 'desktop', len: 32 });
  const cols = (await t.pool.query(`SELECT column_name FROM information_schema.columns WHERE table_name = 'page_views'`)).rows.map((r) => r.column_name);
  assert.ok(!cols.some((c) => /ip/.test(c) && c !== 'visitor_hash'), 'no IP column');
});

test('events endpoint records reads and clicks and ignores junk', async () => {
  const postId = (await t.pool.query(`SELECT id FROM posts WHERE slug = 'faith-in-the-waiting'`)).rows[0].id;
  const post = (body, ua = BROWSER_UA) =>
    fetch(`${t.base}/api/events`, { method: 'POST', headers: { 'content-type': 'application/json', 'user-agent': ua }, body: JSON.stringify(body) });
  assert.equal((await post({ type: 'read', path: '/journal/faith-in-the-waiting', postId })).status, 204);
  assert.equal((await post({ type: 'buy_click', path: '/', target: 'https://payhip.com/b/x' })).status, 204);
  assert.equal((await post({ type: 'hack', path: '/' })).status, 204);
  assert.equal((await post({ type: 'read', path: 'no-slash' })).status, 204);
  assert.equal((await post({ type: 'read', path: '/x', postId: 999999 })).status, 204);
  assert.equal((await post({ type: 'read', path: '/x', postId }, 'curl/8.0')).status, 204);
  assert.equal(await count(`SELECT count(*)::int AS n FROM analytics_events WHERE type = 'read'`), 1);
  assert.equal(await count(`SELECT count(*)::int AS n FROM analytics_events WHERE type = 'buy_click'`), 1);
});

// ---------- Back office ----------

test('back office requires login and protects against CSRF', async () => {
  const res = await get('/admin');
  assert.equal(res.status, 302);
  assert.equal(res.headers.get('location'), '/admin/login');
  assert.equal(res.headers.get('cache-control'), 'no-store');

  const c = client(t.base);
  await c.csrf();
  const noToken = await c.request('/admin/login', { method: 'POST', form: { email: ADMIN.email, password: ADMIN.password } });
  assert.equal(noToken.status, 403);
});

test('wrong password is rejected without revealing which part was wrong', async () => {
  const c = client(t.base);
  const csrf = await c.csrf();
  const res = await c.request('/admin/login', { method: 'POST', form: { _csrf: csrf, email: ADMIN.email, password: 'wrong password entirely' } });
  assert.equal(res.status, 401);
  assert.match(res.text, /email and password don’t match/);
  const res2 = await c.request('/admin/login', { method: 'POST', form: { _csrf: csrf, email: 'nobody@example.com', password: 'wrong password entirely' } });
  assert.equal(res2.status, 401);
  assert.match(res2.text, /email and password don’t match/);
});

test('first login forces a password change, then the dashboard works', async () => {
  const c = client(t.base);
  const csrf = await c.csrf();
  const login = await c.request('/admin/login', { method: 'POST', form: { _csrf: csrf, ...ADMIN } });
  assert.equal(login.location, '/admin/account');
  assert.equal((await c.request('/admin/posts')).location, '/admin/account');

  const token = await c.csrf('/admin/account');
  const weak = await c.request('/admin/account', { method: 'POST', form: { _csrf: token, current_password: ADMIN.password, new_password: 'short', confirm_password: 'short' } });
  assert.equal(weak.status, 422);
  const ok = await c.request('/admin/account', {
    method: 'POST',
    form: { _csrf: token, current_password: ADMIN.password, new_password: NEW_PASSWORD, confirm_password: NEW_PASSWORD },
  });
  assert.equal(ok.location, '/admin');
  const dash = await c.request('/admin');
  assert.equal(dash.status, 200);
  assert.match(dash.text, /Page views/);
  assert.match(dash.text, /Journal reads/);
});

test('admin page views are not counted', async () => {
  const c = await loggedIn();
  const before = await count('SELECT count(*)::int AS n FROM page_views');
  await c.request('/');
  await new Promise((r) => setTimeout(r, 150));
  assert.equal(await count('SELECT count(*)::int AS n FROM page_views'), before);
});

test('create a draft (hidden), then publish it (visible), with XSS neutralised', async () => {
  const c = await loggedIn();
  const csrf = await c.csrf('/admin/posts/new');
  const form = { _csrf: csrf, title: 'Test <b>post</b>', body_md: 'Hi <script>alert(1)</script>', excerpt: '', book_reference: '', slug: '', cover_media_id: '', cover_alt: '', status: 'draft' };
  const created = await c.request('/admin/posts', { method: 'POST', form });
  assert.equal(created.status, 302);
  const id = /\/admin\/posts\/(\d+)\/edit/.exec(created.location)[1];
  assert.equal((await get('/journal/test-bpostb')).status, 404, 'drafts are not public');

  const dup = await c.request('/admin/posts', { method: 'POST', form: { ...form, slug: 'faith-in-the-waiting' } });
  assert.equal(dup.status, 422);
  assert.match(dup.text, /already uses this web address/);

  const pub = await c.request(`/admin/posts/${id}`, { method: 'POST', form: { ...form, status: 'published', slug: 'test-post' } });
  assert.equal(pub.status, 302);
  const page = await (await get('/journal/test-post')).text();
  assert.ok(!page.includes('<script>alert'));
  assert.ok(page.includes('&lt;script&gt;'));
  assert.ok(page.includes('Test &lt;b&gt;post&lt;/b&gt;'));
});

test('image upload: rejects non-images, re-encodes photos to WebP', async () => {
  const c = await loggedIn();
  const csrf = await c.csrf('/admin');
  const upload = async (buf, name, type) => {
    const fd = new FormData();
    fd.append('image', new Blob([buf], { type }), name);
    const res = await fetch(`${t.base}/admin/media`, { method: 'POST', body: fd, headers: { cookie: c.cookie, 'x-csrf-token': csrf, 'user-agent': BROWSER_UA, accept: 'application/json' } });
    return { status: res.status, json: await res.json() };
  };
  const bad = await upload(Buffer.from('<?php echo 1; ?>'), 'evil.jpg', 'image/jpeg');
  assert.equal(bad.status, 422);
  const jpeg = await sharp({ create: { width: 3000, height: 2000, channels: 3, background: '#e8a87c' } })
    .withMetadata({ exif: { IFD0: { Copyright: 'secret-gps-placeholder' } } })
    .jpeg()
    .toBuffer();
  const ok = await upload(jpeg, 'photo.jpg', 'image/jpeg');
  assert.equal(ok.status, 201);
  assert.equal(ok.json.data.width, 1800);
  const served = await get(ok.json.data.url);
  assert.equal(served.headers.get('content-type'), 'image/webp');
  const bytes = Buffer.from(await served.arrayBuffer());
  assert.ok(!bytes.includes('secret-gps-placeholder'), 'metadata stripped');
});

test('settings: invalid values are rejected, valid ones update the site', async () => {
  const c = await loggedIn();
  const csrf = await c.csrf('/admin/settings');
  const page = await c.request('/admin/settings');
  // Re-submit the current form values with changes.
  const form = { _csrf: csrf };
  for (const m of page.text.matchAll(/<input class="form-control[^"]*" id="s-(\w+)" name="\w+" value="([^"]*)"/g)) form[m[1]] = m[2].replace(/&amp;/g, '&').replace(/&#39;/g, "'").replace(/&quot;/g, '"');
  for (const m of page.text.matchAll(/<textarea class="form-control[^"]*" id="s-(\w+)"[^>]*>([^<]*)<\/textarea>/g)) form[m[1]] = m[2].replace(/&amp;/g, '&').replace(/&#39;/g, "'");
  for (const m of page.text.matchAll(/id="s-(\w+)" name="\w+" checked/g)) form[m[1]] = 'on';

  const bad = await c.request('/admin/settings', { method: 'POST', form: { ...form, facebook_url: 'javascript:alert(1)' } });
  assert.equal(bad.status, 422);
  const good = await c.request('/admin/settings', { method: 'POST', form: { ...form, book_price: 'R199', campaign_enabled: '' } });
  assert.equal(good.status, 302);
  const home = await (await get('/')).text();
  assert.ok(home.includes('R199'));
  assert.ok(!home.includes('id="support"'), 'campaign section hidden when switched off');
});

test('launch guide: manual items can be ticked; unknown keys rejected', async () => {
  const c = await loggedIn();
  const csrf = await c.csrf('/admin/launch');
  assert.equal((await c.request('/admin/launch/backups', { method: 'POST', form: { _csrf: csrf, done: 'true' } })).status, 302);
  const row = (await t.pool.query(`SELECT done, done_by IS NOT NULL AS by FROM launch_checklist WHERE key = 'backups'`)).rows[0];
  assert.deepEqual(row, { done: true, by: true });
  assert.equal((await c.request('/admin/launch/database', { method: 'POST', form: { _csrf: csrf, done: 'true' } })).status, 404);
});

test('users: add with a one-time password; cannot remove yourself', async () => {
  const c = await loggedIn();
  const csrf = await c.csrf('/admin/users');
  const added = await c.request('/admin/users', { method: 'POST', form: { _csrf: csrf, email: 'Helper@Example.com', name: 'Helper' } });
  assert.equal(added.status, 200);
  assert.match(added.text, /Temporary password for helper@example\.com/);
  const me = (await t.pool.query(`SELECT id FROM admin_users WHERE email = $1`, [ADMIN.email])).rows[0].id;
  assert.equal((await c.request(`/admin/users/${me}/delete`, { method: 'POST', form: { _csrf: csrf } })).status, 400);
});


// ---------- Where to buy ----------

test('the old Buy link setting became the first store; one store links straight to it', async () => {
  const rows = (await t.pool.query('SELECT store, url, enabled FROM store_links')).rows;
  assert.deepEqual(rows, [{ store: 'payhip', url: 'https://payhip.com/b/qYOXC', enabled: true }]);
  t.app.ctx.repos.stores.invalidate();
  const home = await (await get('/')).text();
  assert.match(home, /href="https:\/\/payhip\.com\/b\/qYOXC" rel="noopener" target="_blank" data-track="buy" data-store="payhip"/);
});

test('adding stores: wrong-store links rejected, then visitors choose on /buy', async () => {
  const c = await loggedIn();
  const csrf = await c.csrf('/admin/stores');
  const form = { _csrf: csrf, store: 'amazon_kindle', url: 'https://payhip.com/b/qYOXC', label: '', note: '', enabled: 'on' };
  const wrong = await c.request('/admin/stores', { method: 'POST', form });
  assert.equal(wrong.status, 422);
  assert.match(wrong.text, /look like a link to Amazon Kindle/);
  const help = await c.request('/admin/stores/new?store=amazon_kindle');
  assert.match(help.text, /KDP Select/);

  const ok = await c.request('/admin/stores', { method: 'POST', form: { ...form, url: 'https://www.amazon.com/dp/B0ABCDEFGH' } });
  assert.equal(ok.status, 302);

  const home = await (await get('/')).text();
  assert.match(home, /class="store-btn" href="https:\/\/www\.amazon\.com\/dp\/B0ABCDEFGH"[^>]*data-store="amazon_kindle"/);
  assert.match(home, /class="btn btn-grace btn-lg" href="\/buy"/, 'Buy buttons now open the chooser');
  const buy = await (await get('/buy')).text();
  assert.ok(buy.indexOf('Payhip') < buy.indexOf('Amazon Kindle'), 'store order respected');

  // Move Amazon to the top.
  const amazonId = (await t.pool.query(`SELECT id FROM store_links WHERE store = 'amazon_kindle'`)).rows[0].id;
  await c.request(`/admin/stores/${amazonId}/move`, { method: 'POST', form: { _csrf: csrf, direction: 'up' } });
  const buy2 = await (await get('/buy')).text();
  assert.ok(buy2.indexOf('Amazon Kindle') < buy2.indexOf('Payhip'));
});

test('hiding every store shows a clear message instead of broken links', async () => {
  await t.pool.query('UPDATE store_links SET enabled = false');
  t.app.ctx.repos.stores.invalidate();
  const buy = await (await get('/buy')).text();
  assert.match(buy, /isn’t available to buy right now/);
  await t.pool.query('UPDATE store_links SET enabled = true');
  t.app.ctx.repos.stores.invalidate();
});

test('buy clicks are recorded per store', async () => {
  await fetch(`${t.base}/api/events`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'user-agent': BROWSER_UA },
    body: JSON.stringify({ type: 'buy_click', path: '/buy', target: 'amazon_kindle' }),
  });
  const s = await t.app.ctx.analytics.summary(30);
  assert.ok(s.buyByStore.some((r) => r.store === 'amazon_kindle' && r.clicks >= 1));
});

// Runs last: it uses up the login allowance for this IP.
test('login is rate limited', async () => {
  const c = client(t.base);
  const csrf = await c.csrf();
  let last;
  for (let i = 0; i < 12; i += 1) {
    last = await c.request('/admin/login', { method: 'POST', form: { _csrf: csrf, email: 'x@example.com', password: 'wrong password entirely' } });
  }
  assert.equal(last.status, 429);
});
