'use strict';

const { loadConfig } = require('../src/config');
const { createPool } = require('../src/db/pool');
const { migrate } = require('../src/db/migrate');
const { createApp } = require('../src/app');

const TEST_DB = process.env.TEST_DATABASE_URL;
if (!TEST_DB) {
  throw new Error('Set TEST_DATABASE_URL to a database the tests may wipe (see README → Tests).');
}

/** Fresh schema, migrated, app listening on a random port. */
async function startTestApp() {
  const config = loadConfig({ NODE_ENV: 'test', TEST_DATABASE_URL: TEST_DB });
  const pool = createPool(config.databaseUrl);
  await pool.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  await migrate(pool, { log: () => {} });
  const app = createApp({ config, pool });
  const server = await new Promise((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  const base = `http://127.0.0.1:${server.address().port}`;
  return {
    app,
    pool,
    base,
    async stop() {
      await new Promise((r) => server.close(r));
      await pool.end();
    },
  };
}

const BROWSER_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0 Safari/537.36';

/** Minimal cookie-keeping client for back-office flows. */
function client(base) {
  let cookie = '';
  async function request(path, { method = 'GET', form, json, headers = {}, body } = {}) {
    const h = { 'user-agent': BROWSER_UA, ...headers };
    if (cookie) h.cookie = cookie;
    let payload = body;
    if (form) {
      h['content-type'] = 'application/x-www-form-urlencoded';
      payload = new URLSearchParams(form).toString();
    }
    if (json) {
      h['content-type'] = 'application/json';
      payload = JSON.stringify(json);
    }
    const res = await fetch(base + path, { method, headers: h, body: payload, redirect: 'manual' });
    const set = res.headers.getSetCookie();
    if (set.length) cookie = set.map((c) => c.split(';')[0]).join('; ');
    const text = await res.text();
    return { status: res.status, headers: res.headers, text, location: res.headers.get('location') };
  }
  return {
    request,
    async csrf(path = '/admin/login') {
      const { text } = await request(path);
      const m = /name="_csrf" value="([^"]+)"/.exec(text) || /data-csrf="([^"]+)"/.exec(text);
      if (!m) throw new Error(`No CSRF token on ${path}`);
      return m[1];
    },
    get cookie() {
      return cookie;
    },
  };
}

module.exports = { startTestApp, client, BROWSER_UA };
