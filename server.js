'use strict';

const { loadConfig } = require('./src/config');
const { createPool } = require('./src/db/pool');
const { migrate } = require('./src/db/migrate');
const { createApp } = require('./src/app');
const { validatePassword } = require('./src/repos/users');

async function bootstrapFirstAdmin(app, config) {
  const { users } = app.ctx.repos;
  if ((await users.count()) > 0) return;
  if (!config.bootstrapAdmin) {
    console.warn(
      config.bootstrapPartial
        ? 'No back-office account exists yet, and only one of ADMIN_EMAIL / ADMIN_PASSWORD is set. Set both to create the first account.'
        : 'No back-office account exists yet. Set ADMIN_EMAIL and ADMIN_PASSWORD in Railway and redeploy, or run: npm run admin:create',
    );
    return;
  }
  const { email, password } = config.bootstrapAdmin;
  const problem = validatePassword(password, email);
  if (problem) {
    console.error(`ADMIN_PASSWORD rejected: ${problem} No account was created.`);
    return;
  }
  await users.create({ email, name: '', password, mustChange: true });
  console.log('Created the first back-office account. Log in at /admin and choose a new password.');
}

async function main() {
  const config = loadConfig();
  const pool = createPool(config.databaseUrl);

  await migrate(pool);
  const app = createApp({ config, pool });
  await bootstrapFirstAdmin(app, config);

  const purge = () => app.ctx.analytics.purgeOld().catch((err) => console.error('Statistics clean-up failed:', err.message));
  const cancelOverdue = () =>
    app.ctx.orders
      .cancelOverdueEft()
      .then((n) => n && console.log(`Cancelled ${n} unpaid EFT order(s)`))
      .catch((err) => console.error('EFT clean-up failed:', err.message));
  purge();
  cancelOverdue();
  const purgeTimer = setInterval(purge, 24 * 60 * 60 * 1000);
  purgeTimer.unref();
  const eftTimer = setInterval(cancelOverdue, 60 * 60 * 1000);
  eftTimer.unref();

  const server = app.listen(config.port, config.host, () => {
    console.log(`Site listening on http://${config.host}:${config.port} (${config.nodeEnv})`);
  });
  server.on('error', (err) => {
    console.error('Server failed to start:', err);
    process.exit(1);
  });

  // Railway sends SIGTERM on redeploy: finish in-flight requests, close the pool, exit.
  let shuttingDown = false;
  const shutdown = (signal) => {
    if (shuttingDown) return;
    shuttingDown = true;
    console.log(`${signal} received, shutting down`);
    clearInterval(purgeTimer);
    clearInterval(eftTimer);
    setTimeout(() => process.exit(1), 10_000).unref();
    server.close(async (err) => {
      await pool.end().catch(() => {});
      process.exit(err ? 1 : 0);
    });
  };
  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));
}

main().catch((err) => {
  console.error('Startup failed:', err.message);
  process.exit(1);
});
