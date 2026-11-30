'use strict';

const COLUMNS = `p.id, p.slug, p.title, p.excerpt, p.body_md, p.book_reference, p.cover_media_id,
  p.cover_alt, p.status, p.published_at, p.created_at, p.updated_at`;

function createPostsRepo(pool) {
  return {
    async listPublished({ limit, offset }) {
      const [{ rows }, count] = await Promise.all([
        pool.query(
          `SELECT ${COLUMNS} FROM posts p WHERE p.status = 'published'
           ORDER BY p.published_at DESC, p.id DESC LIMIT $1 OFFSET $2`,
          [limit, offset],
        ),
        pool.query(`SELECT count(*)::int AS n FROM posts WHERE status = 'published'`),
      ]);
      return { posts: rows, total: count.rows[0].n };
    },

    async findPublishedBySlug(slug) {
      const { rows } = await pool.query(`SELECT ${COLUMNS} FROM posts p WHERE p.slug = $1 AND p.status = 'published'`, [slug]);
      return rows[0] ?? null;
    },

    async adjacent(post) {
      // Compare inside SQL: JavaScript Dates drop Postgres' microseconds,
      // which would make a post look newer than itself.
      const { rows } = await pool.query(
        `WITH cur AS (SELECT published_at, id FROM posts WHERE id = $1)
         (SELECT 'newer' AS dir, p.slug, p.title FROM posts p, cur
          WHERE p.status = 'published' AND (p.published_at, p.id) > (cur.published_at, cur.id)
          ORDER BY p.published_at, p.id LIMIT 1)
         UNION ALL
         (SELECT 'older' AS dir, p.slug, p.title FROM posts p, cur
          WHERE p.status = 'published' AND (p.published_at, p.id) < (cur.published_at, cur.id)
          ORDER BY p.published_at DESC, p.id DESC LIMIT 1)`,
        [post.id],
      );
      return Object.fromEntries(rows.map((r) => [r.dir, r]));
    },

    async listAll() {
      const { rows } = await pool.query(
        `SELECT ${COLUMNS} FROM posts p ORDER BY (p.status = 'draft') DESC, coalesce(p.published_at, p.updated_at) DESC`,
      );
      return rows;
    },

    async findById(id) {
      const { rows } = await pool.query(`SELECT ${COLUMNS} FROM posts p WHERE p.id = $1`, [id]);
      return rows[0] ?? null;
    },

    async slugTaken(slug, exceptId = null) {
      const { rows } = await pool.query('SELECT 1 FROM posts WHERE slug = $1 AND id IS DISTINCT FROM $2', [slug, exceptId]);
      return rows.length > 0;
    },

    async create(data, adminId) {
      const { rows } = await pool.query(
        `INSERT INTO posts (slug, title, excerpt, body_md, book_reference, cover_media_id, cover_alt, status, published_at, created_by)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, CASE WHEN $8 = 'published' THEN now() END, $9)
         RETURNING id`,
        [data.slug, data.title, data.excerpt, data.body_md, data.book_reference, data.cover_media_id, data.cover_alt, data.status, adminId],
      );
      return rows[0].id;
    },

    async update(id, data) {
      // published_at is set the first time a post is published and kept after
      // that, so unpublishing and republishing doesn't change its date.
      const { rowCount } = await pool.query(
        `UPDATE posts SET slug = $2, title = $3, excerpt = $4, body_md = $5, book_reference = $6,
                cover_media_id = $7, cover_alt = $8, status = $9,
                published_at = CASE WHEN $9 = 'published' THEN coalesce(published_at, now()) ELSE published_at END,
                updated_at = now()
         WHERE id = $1`,
        [id, data.slug, data.title, data.excerpt, data.body_md, data.book_reference, data.cover_media_id, data.cover_alt, data.status],
      );
      return rowCount === 1;
    },

    async remove(id) {
      const { rowCount } = await pool.query('DELETE FROM posts WHERE id = $1', [id]);
      return rowCount === 1;
    },

    async publishedForFeed(limit = 50) {
      const { rows } = await pool.query(
        `SELECT slug, title, excerpt, published_at, updated_at FROM posts
         WHERE status = 'published' ORDER BY published_at DESC LIMIT $1`,
        [limit],
      );
      return rows;
    },

    async countPublished() {
      return (await pool.query(`SELECT count(*)::int AS n FROM posts WHERE status = 'published'`)).rows[0].n;
    },
  };
}

module.exports = { createPostsRepo };
