# Tanya Druez: Grace in the Waiting

Website and back office for Tanya Druez, author of the memoir **Grace in the Waiting**.

- **Public site:** homepage (her story, the book, a sample chapter, the fundraising campaign), a kidney-failure guide, the journal (blog), a privacy notice, RSS feed and sitemap.
- **Back office (`/admin`):** for a non-technical owner. Write and publish journal posts with photos, change every link, price and piece of site text in **Settings**, see visitor statistics on the **Dashboard**, follow the **Launch guide**, and manage who can log in.
- **E-book build:** turns the Word manuscript into a typeset PDF and EPUB. The book is sold and delivered by Payhip.

> **This repository is public.** The book manuscript, PDF and EPUB must never be committed. They live in `book/private/`, which is git-ignored.

---

## Handover in one paragraph

A developer sets up Railway once (section "Deploying to Railway" below, about 15 minutes). After that, everything is done in the back office: log in at `/admin`, open **Launch guide**, and work through the list. It checks itself where it can. Day to day, the owner only uses **Journal posts**, **Settings** and the **Dashboard**.

---

## Stack

| Part | Choice |
|---|---|
| Runtime | Node.js 22, Express 5 |
| Database | PostgreSQL (Railway Postgres) |
| Views | Server-rendered EJS templates, Bootstrap 5.3, no front-end framework |
| Auth | Email + password, argon2id hashes, server-side sessions stored in Postgres |
| Posts | Markdown with raw HTML disabled (XSS-safe), rendered on the server |
| Photos | Re-encoded to WebP with `sharp` (strips GPS/EXIF), stored in Postgres |
| Statistics | Own cookie-free analytics in Postgres; no third-party scripts |
| Hosting | Railway |

Architecture: a modular monolith.

```
server.js                startup: config check → migrations → first admin → listen; graceful shutdown
src/config.js            environment variables (validated at startup)
src/app.js               Express app: security headers, sessions, routes, errors
src/routes/public.js     public pages, journal, feed, sitemap, robots, /media/:id
src/routes/api.js        POST /api/events (reads, Buy/Donate clicks)
src/routes/admin.js      back office
src/settings/            the editable settings (schema.js lists every one) and their store
src/analytics/           cookie-free visitor statistics
src/launch/checklist.js  the Launch guide content and automatic checks
src/repos/               database access (users, posts, media)
src/lib/                 markdown, CSRF, slugs, image processing
src/db/migrations/       SQL/JS migrations, applied automatically at startup
src/db/seed/             the journal excerpts from the book (seeded once)
views/                   EJS templates (public + views/admin)
public/                  CSS, JS, images, favicon
book/                    e-book build tool (book/private/ is git-ignored)
test/                    unit + integration tests (real PostgreSQL)
```

---

## Selling directly (PayFast / Yoco)

Alongside Payhip and the other stores, the site can sell the PDF/EPUB itself:

1. The buyer chooses **Buy direct** on `/buy`, enters their email, and accepts the terms of sale.
2. **PayFast:** a signed form sends the buyer to PayFast. **Yoco:** the server creates a hosted checkout and redirects to it.
3. The provider confirms the payment server-to-server, and only that confirmation can mark an order paid:
   - **PayFast ITN** (`POST /payments/payfast/notify`) runs the four documented checks: signature (with passphrase), source address (PayFast's published ranges plus DNS), amount and merchant ID, and server confirmation (`/eng/query/validate` must answer `VALID`).
   - **Yoco webhook** (`POST /payments/yoco/webhook`) checks the HMAC-SHA256 signature (`webhook-id.timestamp.body`, 3-minute tolerance), the checkout ID, the amount and the currency. The order page also asks Yoco's API directly if the webhook is late.
4. On payment the buyer's order page (`/order/<private key>`) shows download buttons, and the same link is emailed. Downloads are counted (default 10) and expire (default 30 days). Both can be reset from **Orders**.

**EFT (manual bank transfer)** is a third option. The buyer gets the bank details and their order number (e.g. `GW-ABCD2345`) as the payment reference, on their order page and by email. The owner gets an alert email, and the Dashboard shows a banner. When the money reflects, the owner presses **Payment received: approve & send download** on the order (logged-in admin, CSRF-protected, confirmation required), which marks it paid and emails the link. Bank details are never shown on public pages. Unpaid EFT orders are cancelled automatically after the configured days (checked hourly); a late payment can still be approved. The setup guide warns never to approve on a "proof of payment" alone.

Implementation notes:
- **Processing order:** payment notification routes are mounted before the body parsers, so signatures are checked against the exact bytes received. `markPaid` is transactional and idempotent: duplicate notifications are harmless, and amount mismatches flag the order instead of paying it.
- **Book files:** stored in Postgres (`book_files`), checked by content (PDF/EPUB magic bytes), never publicly addressable.
- **Order links:** order access keys are random (192-bit). The DB stores a SHA-256 hash for lookup plus an encrypted copy, so the same link can be re-sent.
- **Secrets:** payment keys and the SMTP password are entered in the back office and stored AES-256-GCM-encrypted with a key derived from `SESSION_SECRET`. They are never rendered back. **Changing `SESSION_SECRET` makes them unreadable; re-enter them afterwards.**
- **Security policy:** the checkout pages' CSP `form-action` additionally allows `*.payfast.co.za` and `*.yoco.com`; all other pages stay `'self'`.
- **What was checked against the real providers:** the PayFast payment form and signature were submitted to PayFast's sandbox and accepted, including special characters. Note that PayFast's shared sandbox merchant (10000100) has **no** passphrase, despite the docs listing one. ITN and Yoco flows are covered by automated tests with simulated provider responses. Do one real test purchase in sandbox/test mode after deploying (it's in the Launch guide).

## Reading online (buyers)

Every paid direct-sale order gets **Read online** on its order page (`/order/<key>/read`): a page-turning reader for the book PDF, built on **PDF.js** (`pdfjs-dist`, Apache-2.0), served from this site at `/vendor/pdfjs/` (no CDN). It has:

- single pages on phones and two-page spreads on wide screens (cover alone, like a printed book)
- arrows, keyboard, swipe and tap-to-turn
- a contents menu built from the PDF's bookmarks, and a page slider
- resume where you left off (stored in the browser)
- paper, sepia and night page colours, and full screen
- a faint "Licensed to <name> · <order>" mark drawn into each page

Rules:
- Reading doesn't use up downloads and doesn't expire, but stops if the order is refunded.
- The PDF behind it (`/order/<key>/read/book.pdf`) is `no-store`, only for paid orders, and limited to 60 loads per order per hour.
- Anything a browser can display can be saved by a determined person; the licence mark is a deterrent, not DRM.
- The reader draws pages as images, so screen-reader users should use the downloadable EPUB/PDF instead.

## Email (Gmail, no third-party service)

The app sends download links, EFT payment details, sale alerts, password-reset links and test emails from the Google account **trixiedruez@gmail.com** through Gmail's SMTP server (Nodemailer).

- **Locked settings:** the server (`smtp.gmail.com`), port (`465`, SSL/TLS from the start), login account and From address are **fixed in code** (`src/settings/schema.js`, `GMAIL_ACCOUNT`, settings marked `locked`). They can't be changed in the back office, and any value in the database is ignored. To change the account, edit `GMAIL_ACCOUNT` and redeploy.
- **What the owner sets:** only the **Google App Password** (stored encrypted, never shown), the sender name, and where sale alerts go (default: the same account). **Back office → Email** has a step-by-step guide: turn on 2-Step Verification, create the password at `myaccount.google.com/apppasswords`, paste it in, then press **Send a test email**.
- **Changing the Google account password cancels all App Passwords** (Google's documentation). Emails then fail with a clear message until a new one is created and pasted in.
- **Sending limits:** a personal Gmail account can send to about 500 recipients a day (Google's documentation). That's ample for book sales.

> **Railway blocks outbound SMTP on the Free, Trial and Hobby plans; it is only available on Pro and above** (Railway docs, "Outbound networking"). That includes Gmail. Upgrade to Pro and redeploy before relying on email. Otherwise buyers won't receive emails, although their order page still shows the downloads and EFT details.

With email working, **"Forgotten your password?"** on the login page sends a one-hour, single-use reset link.

## What can be changed where

| Change | Where |
|---|---|
| Journal posts, photos | Back office → Journal posts |
| Book price, buy link, format, length | Back office → Settings → The book |
| Campaign on/off, link, goal, text | Back office → Settings → Fundraising campaign |
| Homepage heading and introduction; show/hide the book sample and organ-donor message | Back office → Settings → Homepage |
| Site name, description, public address, author, location | Back office → Settings → Website |
| Facebook, Instagram, contact email | Back office → Settings → Contact & social |
| Statistics on/off, how long they are kept | Back office → Settings → Visitor statistics |
| Who can log in, password resets | Back office → Users |
| Stores (Payhip, Amazon, Apple, …), order, notes | Back office → Where to buy |
| Direct sales on/off, price, download limits, seller details, refund policy, EFT bank details | Back office → Payments |
| Approving EFT payments | Back office → Orders (or the Dashboard banner) |
| PayFast / Yoco keys (with setup guides) | Back office → Payments |
| Gmail App Password (with setup guide), sender name, sale alerts | Back office → Email |
| The PDF/EPUB buyers receive | Back office → Book files |
| Orders: resend link, reset downloads, refund | Back office → Orders |
| Long-form page text ("Meet Tanya", "Her journey" timeline, book blurb, kidney-failure guide) | Code: `views/index.ejs`, `views/kidney-failure.ejs` (developer) |
| Database, session secret, first admin | Railway variables (developer, once) |

The long-form page sections are deliberately in templates: they are carefully laid-out narrative, not settings. Making them editable would need a page builder, which is not justified yet.

---

## Environment variables

Copy `.env.example` to `.env` for local development.

| Variable | Required | Notes |
|---|---|---|
| `DATABASE_URL` | Yes | Postgres connection string. On Railway: reference `${{Postgres.DATABASE_URL}}`. Add `?sslmode=require` only if your database requires SSL (e.g. connecting over the public internet). |
| `SESSION_SECRET` | Yes | At least 32 characters; use 48+ random characters. **Set once and keep it**: changing it logs everyone out and makes the encrypted payment keys and SMTP password unreadable (re-enter them in the back office). Generate: `node -e "console.log(require('crypto').randomBytes(48).toString('base64url'))"` |
| `NODE_ENV` | Yes on Railway | `production`: secure cookies, HTTPS upgrade, caching. |
| `ADMIN_EMAIL`, `ADMIN_PASSWORD` | Recommended | Create the first back-office account **only when the database has no accounts**; otherwise ignored. The password must be 12+ characters, and the owner is forced to change it at first login, after which this value no longer logs anyone in. Safe to leave set permanently; if the database is ever restored empty, it recreates a login. Either can be removed without affecting startup. |
| `PORT` | No | Railway sets it. Defaults to 3000. |
| `HOST` | No | Defaults to `0.0.0.0`. |
| `PG_POOL_MAX` | No | Database connections per instance. Default 10. |
| `APP_TIMEZONE` | No | Day boundaries in statistics. Default `Africa/Johannesburg`. |
| `TEST_DATABASE_URL` | Tests only | Database the test suite may wipe. |

Everything else is a **setting** in the back office, stored in the database.

---

## Local development

Prerequisites: Node.js 22, PostgreSQL 14+.

```bash
npm install
cp .env.example .env        # then fill in DATABASE_URL and SESSION_SECRET
npm run dev                 # http://localhost:3000, back office at /admin
```

Migrations run automatically at startup (`npm run migrate` runs them on their own). With `ADMIN_EMAIL`/`ADMIN_PASSWORD` set in `.env`, the first start creates the first account.

### Tests

The integration tests use a real PostgreSQL database and **wipe it** on every run. Point them at a dedicated database:

```bash
createdb tanya_test
TEST_DATABASE_URL=postgres://user:pass@localhost:5432/tanya_test npm test
```

They cover the public pages and security headers, XSS handling, drafts, the CSRF and login protections, the forced password change, settings validation, image re-encoding, statistics (including bot and admin exclusion), the launch guide and user management.

### Emergency account tools

If nobody can log in (e.g. the only admin forgot their password and no second user exists), run these with the production `DATABASE_URL`. You can use Railway's CLI: `railway run npm run admin:reset`.

```bash
npm run admin:reset     # set a new password for an existing account
npm run admin:create    # create another account
```

---

## Deploying to Railway

1. **Create the project.** In Railway: New Project → Deploy from GitHub repo → select this repository and the branch to deploy.
2. **Add the database.** In the project: Create → Database → PostgreSQL.
3. **Set variables** on the website service (Variables tab):
   - `DATABASE_URL` = `${{Postgres.DATABASE_URL}}`
   - `SESSION_SECRET` = a freshly generated value (see above)
   - `NODE_ENV` = `production`
   - `ADMIN_EMAIL` = the owner's email, and `ADMIN_PASSWORD` = a temporary password of 12+ characters
4. **Health check.** Service → Settings → Deploy → Healthcheck Path: `/healthz`. It returns 200 only when the database is reachable.
5. **Domain.** Service → Settings → Networking → Generate Domain (or add a custom domain and copy the DNS record into your registrar).
6. **Deploy.** Railway builds with Railpack (`npm ci`, then `npm start`). Node 22 is taken from `engines` in `package.json`. Migrations run at startup, guarded by a Postgres advisory lock so overlapping deploys can't run them twice.
7. **First login.** Open `https://<your-domain>/admin`, log in with `ADMIN_EMAIL`/`ADMIN_PASSWORD` and choose a new password. Leave both variables in Railway; they are ignored while any account exists.
8. **Finish in the back office:** Settings → Website → Website address, then the Launch guide.
9. **Backups:** Postgres service → Backups → enable scheduled backups. All posts, photos, settings and statistics live in this one database.

Notes:
- **Single instance assumed.** Login rate limiting and the settings cache are in memory. If you ever scale to several replicas, move rate limiting to a shared store; settings already refresh every 30 seconds.
- No `railway.json` is used. Railway's config-as-code file is deprecated (supported until 2027-01-01), so the health check is set in the dashboard.
- No persistent disk is used. Photos are stored in Postgres (fine for a personal blog; revisit if it grows to thousands of large photos).

---

## Security summary

- **Passwords:** argon2id (19 MiB, t=2), 12-character minimum, a forced change of temporary passwords, and all of a user's sessions ended when their password changes.
- **Sessions:** server-side in Postgres; cookie is `HttpOnly`, `SameSite=Lax`, `Secure` in production, 8-hour rolling expiry. A new session ID is issued at login.
- **Requests:** CSRF tokens on every back-office form and fetch. Login is rate limited (10 failures per 15 minutes per IP), and failed logins give the same answer for unknown emails and wrong passwords.
- **Content:** a strict Content-Security-Policy (no inline scripts or styles), and Markdown with raw HTML disabled. Images are only served from our own uploads.
- **Uploads:** 15 MB limit, decoded and re-encoded by `sharp` (so non-images are rejected and metadata stripped), served as WebP.
- **Visitor privacy:** no cookies for visitors, IP addresses never stored, and visitor hashes use a daily salt that is then deleted. Statistics are purged after the retention period. See `/privacy`.
- **Back office:** `no-store` caching and `noindex` on every page.

---

## E-book build (PDF + EPUB)

`book/build-book.js` turns the Word manuscript into a typeset A5 PDF and an EPUB. The PDF has a cover, title and copyright pages, a contents page with verified page numbers, clean bookmarks, and PDF tagging for accessibility.

Requirements: `pandoc`, `pdftotext`/`pdfinfo` (poppler-utils), Python 3 with `pypdf`, and Playwright with Chromium. Fonts load from Google Fonts at build time.

```bash
# put the manuscript and the front-cover image in book/private/
npm run book:build -- --in book/private/Grace_in_the_Waiting.docx --cover book/private/cover-front.jpg --out book/private/out
```

The build prints the chapter list it detected. Check it after every manuscript edit: chapters are renumbered in order, and missing titles are reported. Upload the results to the Payhip product, replacing any previous files.

---

## Known limitations

- **Password reset by email isn't available:** there is no email service. Another back-office user resets it, or the developer uses `npm run admin:reset`.
- **Long-form page text is code:** see "What can be changed where".
- **Fonts come from Google:** they load from Google Fonts, a third-party request mentioned in the privacy notice.
- **Statistics are approximate:** visitors who block JavaScript still count as page views, but not as reads or clicks.
