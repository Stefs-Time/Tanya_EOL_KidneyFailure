'use strict';

/**
 * "Where to buy" links. Moves the old single "Buy link" setting into the
 * first store row so nothing changes for visitors after the upgrade.
 */
async function up(client) {
  await client.query(`
    CREATE TABLE store_links (
      id          bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
      store       text NOT NULL,
      label       text NOT NULL,
      url         text NOT NULL CHECK (url LIKE 'https://%' AND length(url) <= 500),
      note        text NOT NULL DEFAULT '',
      enabled     boolean NOT NULL DEFAULT true,
      sort_order  integer NOT NULL DEFAULT 0,
      created_at  timestamptz NOT NULL DEFAULT now(),
      updated_at  timestamptz NOT NULL DEFAULT now(),
      CONSTRAINT store_links_label_len CHECK (length(label) BETWEEN 1 AND 60),
      CONSTRAINT store_links_note_len CHECK (length(note) <= 200)
    );
    CREATE INDEX store_links_order_idx ON store_links (sort_order, id);
  `);

  const { rows } = await client.query(`SELECT value FROM settings WHERE key = 'book_buy_url'`);
  const url = rows[0]?.value || 'https://payhip.com/b/qYOXC';
  const isPayhip = /^https:\/\/([a-z0-9-]+\.)*payhip\.com\//i.test(url);
  await client.query(
    `INSERT INTO store_links (store, label, url, note, sort_order) VALUES ($1, $2, $3, $4, 0)`,
    isPayhip
      ? ['payhip', 'Payhip', url, 'Instant download, delivered by email. The most direct way to support Tanya.']
      : ['custom', 'Buy the book', url, ''],
  );
  await client.query(`DELETE FROM settings WHERE key = 'book_buy_url'`);
}

module.exports = { up };
