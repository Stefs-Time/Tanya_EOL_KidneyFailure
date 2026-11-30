'use strict';

const path = require('node:path');
const { createApp } = require('./src/app');

const PORT = Number.parseInt(process.env.PORT ?? '3000', 10);
const HOST = process.env.HOST ?? '0.0.0.0';

if (!Number.isInteger(PORT) || PORT <= 0 || PORT > 65535) {
  console.error(`Invalid PORT value: "${process.env.PORT}"`);
  process.exit(1);
}

const app = createApp({ publicDir: path.join(__dirname, 'public') });

const server = app.listen(PORT, HOST, () => {
  console.log(`Site listening on http://${HOST}:${PORT} (${process.env.NODE_ENV ?? 'development'})`);
});

server.on('error', (err) => {
  console.error('Server failed to start:', err);
  process.exit(1);
});

// Railway sends SIGTERM on redeploy; finish in-flight requests, then exit.
function shutdown(signal) {
  console.log(`${signal} received, shutting down`);
  server.close((err) => {
    if (err) {
      console.error('Error during shutdown:', err);
      process.exit(1);
    }
    process.exit(0);
  });
  setTimeout(() => process.exit(1), 10_000).unref();
}

process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));
