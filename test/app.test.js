'use strict';

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { createApp } = require('../src/app');

let server;
let base;

before(async () => {
  const app = createApp({ publicDir: path.join(__dirname, '..', 'public') });
  await new Promise((resolve) => {
    server = app.listen(0, '127.0.0.1', resolve);
  });
  base = `http://127.0.0.1:${server.address().port}`;
});

after(() => new Promise((resolve) => server.close(resolve)));

test('health check returns ok JSON', async () => {
  const res = await fetch(`${base}/healthz`);
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { success: true, data: { status: 'ok' } });
});

for (const route of ['/', '/kidney-failure', '/journal']) {
  test(`${route} serves HTML with security headers`, async () => {
    const res = await fetch(base + route);
    assert.equal(res.status, 200);
    assert.match(res.headers.get('content-type'), /text\/html/);
    assert.match(res.headers.get('content-security-policy'), /script-src 'self'/);
    assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(res.headers.get('x-powered-by'), null);
  });
}

test('pinned Bootstrap assets are served', async () => {
  for (const asset of ['/vendor/bootstrap/css/bootstrap.min.css', '/vendor/bootstrap/js/bootstrap.bundle.min.js']) {
    const res = await fetch(base + asset);
    assert.equal(res.status, 200, asset);
  }
});

test('unknown routes return the 404 page', async () => {
  const res = await fetch(`${base}/does-not-exist`);
  assert.equal(res.status, 404);
  assert.match(await res.text(), /Page not found/);
});

test('path traversal is not served', async () => {
  const res = await fetch(`${base}/..%2fpackage.json`);
  assert.notEqual(res.status, 200);
});
