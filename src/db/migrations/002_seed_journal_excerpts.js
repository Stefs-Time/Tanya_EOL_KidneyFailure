'use strict';

/**
 * Seeds the journal with short excerpts from Grace in the Waiting, each
 * pointing readers to the full chapter in the book. Runs once; deleting or
 * editing these posts later in the back office is safe.
 */
const excerpts = require('../seed/journal-excerpts.json');

async function up(client) {
  for (const p of excerpts) {
    await client.query(
      `INSERT INTO posts (slug, title, excerpt, body_md, book_reference, status, published_at)
       VALUES ($1, $2, $3, $4, $5, 'published', now() - make_interval(days => $6))
       ON CONFLICT (slug) DO NOTHING`,
      [p.slug, p.title, p.excerpt, p.body, p.book_reference, p.days_ago],
    );
  }
}

module.exports = { up };
