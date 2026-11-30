'use strict';

const path = require('node:path');
const express = require('express');
const helmet = require('helmet');

/**
 * Builds the Express app. Kept separate from server.js so tests can
 * exercise it without binding a port.
 */
function createApp({ publicDir }) {
  const app = express();
  const isProd = process.env.NODE_ENV === 'production';

  app.disable('x-powered-by');
  // Railway terminates TLS at its proxy; trust one hop so req.secure/req.ip are correct.
  app.set('trust proxy', 1);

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
      // Allow outbound links to Payhip/BackaBuddy to know where visitors came from.
      referrerPolicy: { policy: 'strict-origin-when-cross-origin' },
    }),
  );

  app.get('/healthz', (req, res) => {
    res.json({ success: true, data: { status: 'ok' } });
  });

  // Bootstrap is served from the installed package so versions stay pinned
  // by package-lock.json and no third-party script CDN is needed.
  app.use(
    '/vendor/bootstrap',
    express.static(path.join(path.dirname(require.resolve('bootstrap/package.json')), 'dist'), {
      maxAge: isProd ? '30d' : 0,
      index: false,
    }),
  );

  app.use(
    express.static(publicDir, {
      extensions: ['html'], // /kidney-failure -> kidney-failure.html
      maxAge: isProd ? '1h' : 0,
      setHeaders(res, filePath) {
        if (filePath.endsWith('.html')) {
          res.setHeader('Cache-Control', 'no-cache');
        }
      },
    }),
  );

  app.use((req, res) => {
    res.status(404).sendFile(path.join(publicDir, '404.html'));
  });

  // eslint-disable-next-line no-unused-vars
  app.use((err, req, res, next) => {
    console.error(err);
    res.status(err.status && err.status < 500 ? err.status : 500).type('text/plain').send('Something went wrong.');
  });

  return app;
}

module.exports = { createApp };
