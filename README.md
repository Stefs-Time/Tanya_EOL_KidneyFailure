# Tanya Druez: Grace in the Waiting

Website for Tanya Druez, author of the memoir **Grace in the Waiting**. It sells the book (via Payhip), shares her story, links to her BackaBuddy campaign, explains kidney failure in plain language, and will host her journal (blog).

## Status

**Phase 1 (this version): static site served by Express.**

| Page | Route | Notes |
|---|---|---|
| Home | `/` | Hero, about Tanya, journey timeline, book, support/campaign, kidney-failure teaser, journal teaser |
| Kidney failure guide | `/kidney-failure` | General information + verified external resources |
| Journal | `/journal` | Empty state until the blog backend exists |
| 404 | any unknown route | |
| Health check | `/healthz` | `{"success":true,"data":{"status":"ok"}}` |

**Phase 2 (not built yet):** PostgreSQL-backed journal with an admin area for Tanya to write and publish posts. When that lands, the duplicated nav/footer in the HTML files moves into server-side templates.

## Stack

- Node.js ≥ 20, Express 5, Helmet 8 (CSP and security headers)
- Bootstrap 5.3 served from `node_modules` (pinned by `package-lock.json`, no script CDN)
- Google Fonts: Fraunces, Source Sans 3, Caveat
- No database yet

## Local development

```bash
npm install
npm run dev     # restarts on change, http://localhost:3000
npm test        # node:test smoke tests for routes and security headers
```

## Environment variables

See `.env.example`.

| Variable | Required | Notes |
|---|---|---|
| `PORT` | No | Railway sets it automatically. Defaults to 3000. |
| `NODE_ENV` | Recommended | Set to `production` on Railway (enables caching and `upgrade-insecure-requests`). |
| `HOST` | No | Defaults to `0.0.0.0`. |

## Deploying to Railway

1. Create a new Railway project → **Deploy from GitHub repo** → select this repo.
2. Railway detects Node and runs `npm ci` then `npm start`.
3. Add variable `NODE_ENV=production`.
4. Settings → Healthcheck path: `/healthz`.
5. Settings → Networking → generate a domain, or attach a custom domain.

The server handles `SIGTERM` for graceful redeploys. No persistent disk is used.

## Content sources

All content comes from Tanya's own public pages:

- Book: <https://payhip.com/b/qYOXC> (title, price R150, description, cover)
- Campaign: <https://www.backabuddy.co.za/campaign/faith-over-fear~2> (story excerpt, R100 000 goal, portrait photo)
- Back-cover blurb is transcribed from the cover image.

Hard-coded values to update if they change: **book price (R150)** and **campaign goal (R100 000)** in `public/index.html`.

## Project structure

```
server.js            # startup, PORT validation, graceful shutdown
src/app.js           # Express app: helmet/CSP, static files, 404, errors
public/              # HTML pages, css/, js/, images/
test/app.test.js     # route and header smoke tests
```

## Known limitations

- The nav and footer are repeated in each HTML file. They move into templates in Phase 2.
- No Open Graph image yet, because that needs the final absolute domain.
- Fonts load from Google Fonts, which is a third-party request.
