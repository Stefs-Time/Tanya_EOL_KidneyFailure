'use strict';

/**
 * Last-resort account tool for the developer, e.g. if every admin is locked out.
 *   npm run admin:create   create an account (prompts for email and password)
 *   npm run admin:reset    set a new password for an existing account
 * Requires DATABASE_URL. Passwords are typed at a hidden prompt, never passed as arguments.
 */
const readline = require('node:readline');
const { createPool } = require('../db/pool');
const { migrate } = require('../db/migrate');
const { createUsersRepo, validatePassword } = require('../repos/users');

function ask(question, { hidden = false } = {}) {
  return new Promise((resolve) => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: true });
    if (hidden) {
      rl._writeToOutput = (s) => {
        if (s.includes(question)) rl.output.write(s);
      };
    }
    rl.question(question, (answer) => {
      rl.close();
      if (hidden) process.stdout.write('\n');
      resolve(answer.trim());
    });
  });
}

async function main() {
  const mode = process.argv[2];
  if (!['create', 'reset'].includes(mode)) throw new Error('Usage: node src/cli/admin.js create|reset');
  if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL is required');

  const pool = createPool(process.env.DATABASE_URL);
  try {
    await migrate(pool, { log: () => {} });
    const users = createUsersRepo(pool);
    const email = (await ask('Email: ')).toLowerCase();
    const password = await ask('New password (hidden): ', { hidden: true });
    const problem = validatePassword(password, email);
    if (problem) throw new Error(problem);
    if ((await ask('Repeat password (hidden): ', { hidden: true })) !== password) throw new Error('Passwords do not match');

    if (mode === 'create') {
      await users.create({ email, password, mustChange: false });
      console.log(`Account created for ${email}.`);
    } else {
      const { rows } = await pool.query('SELECT id FROM admin_users WHERE email = $1', [email]);
      if (!rows[0]) throw new Error(`No account for ${email}`);
      await users.setPassword(rows[0].id, password, { mustChange: false });
      console.log(`Password reset for ${email}. They have been signed out everywhere.`);
    }
  } finally {
    await pool.end();
  }
}

main().catch((err) => {
  console.error(err.message);
  process.exit(1);
});
