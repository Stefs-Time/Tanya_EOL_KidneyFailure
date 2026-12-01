'use strict';

/**
 * The launch guide shown in Back office → Launch guide.
 *
 * "auto" items are checked by the app itself every time the page loads.
 * "manual" items are ticked off by whoever completes them; ticks are stored
 * in the launch_checklist table with who ticked them and when.
 *
 * Written for a non-technical owner. "Who" says whether the developer
 * (one-off Railway setup) or the site owner does it.
 */

const SECTIONS = [
  {
    id: 'hosting',
    title: '1. Hosting setup (one-off, developer)',
    intro:
      'These are done once in Railway, the service that runs the website. After launch they rarely change. If you are not technical, ask your developer to do this section with you.',
    items: [
      { key: 'database', kind: 'auto', who: 'Developer', title: 'Database connected', how: 'Add a PostgreSQL database to the Railway project. Railway gives the website its address automatically as the DATABASE_URL variable.' },
      { key: 'production', kind: 'auto', who: 'Developer', title: 'Running in production mode', how: 'In Railway → the website service → Variables, set NODE_ENV to production.' },
      { key: 'https', kind: 'auto', who: 'Developer', title: 'Secure connection (HTTPS)', how: 'Railway provides HTTPS automatically. Open the site using the https:// address. If this shows as not done while you are on https://, contact your developer.' },
      { key: 'healthcheck', kind: 'manual', who: 'Developer', title: 'Health check configured', how: 'In Railway → the website service → Settings → Deploy, set the Healthcheck Path to /healthz. Railway then only switches to a new version once it is working.' },
      { key: 'backups', kind: 'manual', who: 'Developer', title: 'Database backups turned on', how: 'In Railway → the Postgres service → Backups, enable scheduled backups. All journal posts, photos and settings live in this database.' },
      { key: 'railway_pro', kind: 'manual', who: 'Developer', title: 'Railway plan allows email (Pro)', how: 'Railway only allows sending email over SMTP on the Pro plan and above (Free, Trial and Hobby block it). Upgrade the project to Pro, then redeploy. Without it, buyers won’t receive download emails.' },
      { key: 'domain', kind: 'manual', who: 'Developer', title: 'Own domain connected (optional)', how: 'In Railway → Settings → Networking → Custom Domain, add the domain and copy the DNS record Railway shows into your domain registrar. Then set the Website address in Settings.' },
    ],
  },
  {
    id: 'accounts',
    title: '2. Your back-office account',
    intro: 'Keep access to the back office safe, and make sure you can never be locked out.',
    items: [
      { key: 'password_changed', kind: 'auto', who: 'Owner', title: 'Temporary password replaced', how: 'Go to My account and choose a new password of at least 12 characters. A short sentence you will remember works well.' },
      { key: 'second_admin', kind: 'auto', who: 'Owner', title: 'A second person can log in (recommended)', how: 'Go to Users and add someone you trust. If you ever forget your password, they can reset it for you.' },
    ],
  },
  {
    id: 'settings',
    title: '3. Website details',
    intro: 'Check these in Settings. They control the links, prices and text across the site.',
    items: [
      { key: 'site_url', kind: 'auto', who: 'Owner', title: 'Website address set', how: 'In Settings → Website, enter the public address (for example https://www.yourname.co.za). Link previews on Facebook and WhatsApp need it.' },
      { key: 'buy_link', kind: 'auto', who: 'Owner', title: 'At least one store listed', how: 'Open Where to buy and make sure at least one store is switched on. Add Amazon Kindle, Apple Books and others there once the book is live on them; each store explains where to find its link.' },
      { key: 'contact_email', kind: 'auto', who: 'Owner', title: 'Contact email added', how: 'In Settings → Contact & social, add the email address readers can use. It also appears in the privacy notice.' },
    ],
  },
  {
    id: 'book',
    title: '4. Selling the book',
    intro: 'Payhip takes payment and emails the download to the buyer automatically.',
    items: [
      { key: 'payhip_files', kind: 'manual', who: 'Owner', title: 'PDF and EPUB uploaded to Payhip', how: 'In Payhip, edit the Grace in the Waiting product, remove the Word (DOCX) file and upload the PDF and EPUB. Then check the Format and Length in Settings → The book match.' },
      { key: 'payhip_stamping', kind: 'manual', who: 'Owner', title: 'PDF stamping turned on (if available)', how: 'In Payhip, check the product settings for PDF stamping. It prints the buyer’s email on the pages, which discourages sharing.' },
      { key: 'test_purchase', kind: 'manual', who: 'Owner', title: 'Test purchase completed', how: 'Buy the book once yourself (or with a friend) from the website. Check the email arrives and both files open on a phone.' },
    ],
  },
  {
    id: 'direct',
    title: '5. Selling directly (PayFast / Yoco)',
    intro: 'Optional, but it keeps the most money for Tanya. Buyers pay on this website and download straight away. Each step is explained on the page it mentions.',
    items: [
      { key: 'email_tested', kind: 'manual', who: 'Owner', title: 'Email server set up and tested', how: 'Back office → Email: follow the guide to create a Google App Password for the Gmail account, paste it in, and press “Send a test email”. This ticks itself when the test succeeds.' },
      { key: 'book_files', kind: 'auto', who: 'Owner', title: 'Book PDF uploaded', how: 'Back office → Book files: upload the PDF (and EPUB) buyers will receive.' },
      { key: 'gateway_ready', kind: 'auto', who: 'Owner', title: 'A payment method set up (PayFast, Yoco or EFT)', how: 'Back office → Payments: follow the PayFast, Yoco or EFT guide, enter the details and switch it on. For Yoco, press Connect.' },
      { key: 'test_sale', kind: 'manual', who: 'Owner', title: 'Test purchase completed in test mode', how: 'With PayFast in sandbox mode or a Yoco sk_test_ key, buy the book on the website, check the download page and email, then check the order in Orders.' },
      { key: 'direct_live', kind: 'auto', who: 'Owner', title: 'Direct sales switched on', how: 'After a successful test purchase: in Back office → Payments, change PayFast to Live with your live details (and/or save the sk_live_ Yoco key and press Connect again), then switch on “Sell directly from this website”.' },
    ],
  },
  {
    id: 'content',
    title: '6. Approve the words',
    intro: 'Read these before the site goes public. Everything was taken from the book and your public pages, but you should be happy with every word.',
    items: [
      { key: 'approve_story', kind: 'manual', who: 'Owner', title: 'Homepage story and timeline approved', how: 'Read “Meet Tanya” and “Her journey” on the homepage, including the entry about Nathaniel. Ask your developer for any changes to these sections.' },
      { key: 'approve_excerpts', kind: 'manual', who: 'Owner', title: 'Journal excerpts approved', how: 'Open Posts. The five excerpt posts come straight from the book. Edit or unpublish any you would rather keep for readers of the full book.' },
      { key: 'published_post', kind: 'auto', who: 'Owner', title: 'At least one journal post published', how: 'Open Posts and publish at least one post.' },
      { key: 'book_numbering', kind: 'manual', who: 'Owner', title: 'Book chapter numbering confirmed', how: 'The manuscript skips from Chapter 16 to Chapter 18 and Chapter 16 has no title. Confirm the numbering (and a title, if any) with your developer so the PDF can be rebuilt.' },
      { key: 'approve_copyright', kind: 'manual', who: 'Owner', title: 'Copyright and thank-you pages approved', how: 'Read the copyright page (page 3) and the “Thank you for reading” page at the end of the PDF.' },
    ],
  },
  {
    id: 'launch',
    title: '7. Go live',
    intro: 'Once everything above is done:',
    items: [
      { key: 'share', kind: 'manual', who: 'Owner', title: 'Shared the website', how: 'Post the website address on Facebook. Tip: add ?utm_source=facebook to the link so the Dashboard shows how many visitors came from that post.' },
    ],
  },
];

const ITEMS = SECTIONS.flatMap((s) => s.items);
const MANUAL_KEYS = new Set(ITEMS.filter((i) => i.kind === 'manual').map((i) => i.key));

/** Computes the automatic checks. */
async function autoStatus({ req, config, settings, pool }) {
  const [{ rows: users }, { rows: posts }, { rows: stores }] = await Promise.all([
    pool.query('SELECT count(*)::int AS n, bool_or(must_change_password) AS pending FROM admin_users'),
    pool.query(`SELECT count(*)::int AS n FROM posts WHERE status = 'published'`),
    pool.query('SELECT count(*)::int AS n FROM store_links WHERE enabled'),
  ]);
  const { rows: files } = await pool.query(`SELECT count(*)::int AS n FROM book_files WHERE kind = 'pdf'`);
  const payfastOk = settings.payfast_enabled && settings.payfast_merchant_id && settings.payfast_merchant_key;
  const yocoOk = settings.yoco_enabled && settings.yoco_secret_key && settings.yoco_webhook_secret;
  return {
    database: true,
    production: config.isProd,
    https: req.secure,
    password_changed: users[0].pending === false,
    second_admin: users[0].n >= 2,
    site_url: Boolean(settings.site_url),
    buy_link: stores[0].n > 0,
    contact_email: Boolean(settings.contact_email),
    published_post: posts[0].n > 0,
    book_files: files[0].n > 0,
    gateway_ready: Boolean(payfastOk || yocoOk || (settings.eft_enabled && settings.eft_account_number && settings.eft_branch_code)),
    direct_live: settings.direct_enabled === true,
  };
}

async function loadGuide(ctx) {
  const [auto, { rows }] = await Promise.all([
    autoStatus(ctx),
    ctx.pool.query(
      `SELECT c.key, c.done, c.done_at, a.email AS done_by
       FROM launch_checklist c LEFT JOIN admin_users a ON a.id = c.done_by`,
    ),
  ]);
  const manual = Object.fromEntries(rows.map((r) => [r.key, r]));
  let done = 0;
  const sections = SECTIONS.map((s) => ({
    ...s,
    items: s.items.map((item) => {
      const state =
        item.kind === 'auto'
          ? { done: Boolean(auto[item.key]) }
          : { done: Boolean(manual[item.key]?.done), doneAt: manual[item.key]?.done_at, doneBy: manual[item.key]?.done_by };
      if (state.done) done += 1;
      return { ...item, ...state };
    }),
  }));
  return { sections, done, total: ITEMS.length };
}

async function setManual(pool, key, done, adminId) {
  if (!MANUAL_KEYS.has(key)) return false;
  await pool.query(
    `INSERT INTO launch_checklist (key, done, done_by, done_at)
     VALUES ($1, $2, $3, CASE WHEN $2 THEN now() END)
     ON CONFLICT (key) DO UPDATE SET done = EXCLUDED.done, done_by = EXCLUDED.done_by, done_at = EXCLUDED.done_at`,
    [key, done, done ? adminId : null],
  );
  return true;
}

module.exports = { SECTIONS, loadGuide, setManual };
