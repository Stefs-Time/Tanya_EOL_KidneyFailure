'use strict';

const express = require('express');
const { renderMarkdown, readingMinutes } = require('../lib/markdown');
const { escapeHtml } = require('../views/helpers');

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const SLUG_RE = /^[a-z0-9]+(-[a-z0-9]+)*$/;

function decoratePost(post) {
  return {
    ...post,
    url: `/journal/${post.slug}`,
    coverUrl: post.cover_media_id ? `/media/${post.cover_media_id}` : null,
    minutes: readingMinutes(post.body_md),
  };
}

module.exports = function publicRoutes({ repos }) {
  const router = express.Router();

  // Public pages are counted in visitor statistics.
  router.use((req, res, next) => {
    res.locals.trackPageView = true;
    next();
  });

  router.get('/', async (req, res) => {
    const { posts } = await repos.posts.listPublished({ limit: 3, offset: 0 });
    res.render('index', { latestPosts: posts.map(decoratePost) });
  });

  router.get('/kidney-failure', (req, res) => res.render('kidney-failure'));
  router.get('/privacy', (req, res) => res.render('privacy'));
  router.get('/buy', (req, res) => res.render('buy'));

  router.get('/journal', async (req, res) => {
    const perPage = res.locals.settings.journal_per_page;
    const raw = req.query.page ?? '1';
    const page = /^\d{1,4}$/.test(String(raw)) ? Number(raw) : NaN;
    if (!Number.isInteger(page) || page < 1) return res.redirect(301, '/journal');
    const { posts, total } = await repos.posts.listPublished({ limit: perPage, offset: (page - 1) * perPage });
    const pages = Math.max(1, Math.ceil(total / perPage));
    if (page > pages) return res.redirect(302, '/journal');
    return res.render('journal/index', { posts: posts.map(decoratePost), page, pages, total });
  });

  router.get('/journal/feed.xml', async (req, res) => {
    const origin = res.locals.siteOrigin;
    const s = res.locals.settings;
    const posts = await repos.posts.publishedForFeed(30);
    const items = posts
      .map(
        (p) => `  <item>
    <title>${escapeHtml(p.title)}</title>
    <link>${origin}/journal/${p.slug}</link>
    <guid isPermaLink="true">${origin}/journal/${p.slug}</guid>
    <pubDate>${new Date(p.published_at).toUTCString()}</pubDate>
    <description>${escapeHtml(p.excerpt)}</description>
  </item>`,
      )
      .join('\n');
    res.type('application/rss+xml').send(`<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0">
<channel>
  <title>${escapeHtml(s.author_name)} · Journal</title>
  <link>${origin}/journal</link>
  <description>${escapeHtml(s.site_description)}</description>
  <language>en-za</language>
${items}
</channel>
</rss>`);
  });

  router.get('/journal/:slug', async (req, res, next) => {
    if (!SLUG_RE.test(req.params.slug)) return next();
    const post = await repos.posts.findPublishedBySlug(req.params.slug);
    if (!post) return next();
    res.locals.trackPostId = post.id;
    const adjacent = await repos.posts.adjacent(post);
    return res.render('journal/post', { post: decoratePost(post), bodyHtml: renderMarkdown(post.body_md), adjacent, preview: false });
  });

  router.get('/media/:id', async (req, res, next) => {
    if (!UUID_RE.test(req.params.id)) return next();
    const media = await repos.media.get(req.params.id);
    if (!media) return next();
    res.set({
      'Content-Type': media.mime_type,
      'Content-Length': media.byte_size,
      'Cache-Control': 'public, max-age=31536000, immutable',
    });
    return res.end(media.data);
  });

  router.get('/robots.txt', (req, res) => {
    res.type('text/plain').send(`User-agent: *\nDisallow: /admin\nDisallow: /api\n\nSitemap: ${res.locals.siteOrigin}/sitemap.xml\n`);
  });

  router.get('/sitemap.xml', async (req, res) => {
    const origin = res.locals.siteOrigin;
    const posts = await repos.posts.publishedForFeed(1000);
    const urls = [
      { loc: `${origin}/` },
      { loc: `${origin}/journal` },
      { loc: `${origin}/kidney-failure` },
      { loc: `${origin}/buy` },
      ...posts.map((p) => ({ loc: `${origin}/journal/${p.slug}`, lastmod: new Date(p.updated_at).toISOString() })),
    ];
    res.type('application/xml').send(
      `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls
        .map((u) => `  <url><loc>${escapeHtml(u.loc)}</loc>${u.lastmod ? `<lastmod>${u.lastmod}</lastmod>` : ''}</url>`)
        .join('\n')}\n</urlset>`,
    );
  });

  return router;
};

module.exports.decoratePost = decoratePost;
