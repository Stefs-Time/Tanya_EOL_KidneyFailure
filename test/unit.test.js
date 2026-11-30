'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { slugify, isValidSlug } = require('../src/lib/slug');
const { renderMarkdown, readingMinutes } = require('../src/lib/markdown');
const { BY_KEY, coerce } = require('../src/settings/schema');
const { referrerSource, deviceFromUa } = require('../src/analytics');
const { validatePassword } = require('../src/repos/users');
const { loadConfig } = require('../src/config');
const h = require('../src/views/helpers');

test('slugify makes clean, valid slugs', () => {
  assert.equal(slugify('The machine switches off. The illness doesn’t.'), 'the-machine-switches-off-the-illness-doesnt');
  assert.equal(slugify('  Café — Ümlaut!! '), 'cafe-umlaut');
  assert.ok(isValidSlug('a-b-1'));
  assert.ok(!isValidSlug('A-b'));
  assert.ok(!isValidSlug('a--b'));
});

test('markdown escapes raw HTML and unsafe links', () => {
  const html = renderMarkdown('<script>alert(1)</script>\n\n[x](javascript:alert(1)) <img src=x onerror=alert(1)>');
  assert.ok(!html.includes('<script>'));
  assert.ok(!html.includes('<img'));
  assert.ok(!html.includes('href="javascript:'));
});

test('markdown only allows uploaded images and opens external links safely', () => {
  const id = '0b8f8f4e-1111-4222-8333-944444444444';
  const html = renderMarkdown(`![a](https://evil.example/x.png)\n\n![b](/media/${id})\n\n[l](https://example.com)`);
  assert.ok(!html.includes('evil.example'));
  assert.ok(html.includes(`src="/media/${id}"`));
  assert.ok(html.includes('rel="noopener"'));
  assert.equal(readingMinutes('word '.repeat(600)), 3);
});

test('settings validation', () => {
  assert.deepEqual(coerce(BY_KEY.get('site_url'), 'https://www.example.co.za/path'), { value: 'https://www.example.co.za' });
  assert.ok(coerce(BY_KEY.get('site_url'), 'http://insecure.example').error);
  assert.ok(coerce(BY_KEY.get('book_buy_url'), 'javascript:alert(1)').error);
  assert.deepEqual(coerce(BY_KEY.get('campaign_enabled'), undefined), { value: false });
  assert.deepEqual(coerce(BY_KEY.get('journal_per_page'), '12'), { value: 12 });
  assert.ok(coerce(BY_KEY.get('journal_per_page'), '999').error);
  assert.ok(coerce(BY_KEY.get('book_price'), '   ').error);
  assert.deepEqual(coerce(BY_KEY.get('campaign_goal'), ''), { value: '' });
  assert.ok(coerce(BY_KEY.get('contact_email'), 'nope').error);
});

test('analytics helpers', () => {
  assert.equal(referrerSource('https://l.facebook.com/l.php?u=x', 'site.test'), 'facebook.com');
  assert.equal(referrerSource('https://www.google.co.za/', 'site.test'), 'google');
  assert.equal(referrerSource('https://site.test/journal', 'site.test'), null);
  assert.equal(referrerSource(null, 'site.test', 'Newsletter'), 'newsletter');
  assert.equal(deviceFromUa('Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) Mobile'), 'mobile');
  assert.equal(deviceFromUa('Mozilla/5.0 (iPad; CPU OS 18_0 like Mac OS X)'), 'tablet');
  assert.equal(deviceFromUa('Mozilla/5.0 (Windows NT 10.0; Win64; x64)'), 'desktop');
});

test('password rules', () => {
  assert.ok(validatePassword('short'));
  assert.ok(validatePassword('owner-is-my-password', 'owner@example.com'));
  assert.equal(validatePassword('dachshunds steal my spot', 'tanya@example.com'), null);
});

test('config fails clearly on missing or weak values', () => {
  assert.throws(() => loadConfig({ NODE_ENV: 'production' }), /DATABASE_URL/);
  assert.throws(() => loadConfig({ NODE_ENV: 'production', DATABASE_URL: 'postgres://x', SESSION_SECRET: 'short' }), /at least 32/);
  assert.throws(() => loadConfig({ DATABASE_URL: 'postgres://x', SESSION_SECRET: 'x'.repeat(40), ADMIN_EMAIL: 'a@b.co' }), /both/);
  const ok = loadConfig({ NODE_ENV: 'production', DATABASE_URL: 'postgres://x', SESSION_SECRET: 'x'.repeat(40) });
  assert.equal(ok.isProd, true);
});

test('view helpers escape before formatting', () => {
  assert.equal(h.emphasiseLast('Some <b>days'), 'Some <em>&lt;b&gt;days</em>');
  assert.equal(h.boldPhrase('Read <Grace>', '<Grace>'), 'Read <strong>&lt;Grace&gt;</strong>');
});
