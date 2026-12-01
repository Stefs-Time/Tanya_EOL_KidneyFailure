'use strict';

/**
 * Every value the site owner can change in Back office → Settings.
 *
 * Adding a setting: add an entry here and use `settings.<key>` in a view.
 * Defaults apply until the owner saves a value, so a fresh database works.
 *
 * Types: text, textarea, url, email, number, boolean.
 */

/** The Google account the website sends email from (fixed). */
const GMAIL_ACCOUNT = 'trixiedruez@gmail.com';

const GROUPS = [
  // page: which back-office screen shows the group (general = Settings).
  { id: 'site', page: 'general', title: 'Website', help: 'How the site introduces itself, in browser tabs, search results and link previews.' },
  { id: 'home', page: 'general', title: 'Homepage', help: 'The words visitors see first.' },
  { id: 'book', page: 'general', title: 'The book', help: 'Details shown wherever the book is mentioned. Where people can buy it is managed under Where to buy.' },
  { id: 'campaign', page: 'general', title: 'Fundraising campaign', help: 'The BackaBuddy campaign section on the homepage.' },
  { id: 'social', page: 'general', title: 'Contact & social', help: 'Links shown in the footer. Leave blank to hide.' },
  { id: 'journal', page: 'general', title: 'Journal', help: 'How journal posts are listed and the book box shown on excerpt posts.' },
  { id: 'analytics', page: 'general', title: 'Visitor statistics', help: 'Cookie-free statistics. No personal information or IP addresses are stored.' },
  { id: 'sales', page: 'payments', title: 'Selling directly', help: 'Sell the PDF and EPUB from this website. Buyers pay with PayFast or Yoco and get a private download link straight away, by email too.' },
  { id: 'seller', page: 'payments', title: 'Seller details', help: 'South African law for online sales (the ECT Act) expects these details to be shown to buyers. They appear on the Terms of sale page.' },
  { id: 'payfast', page: 'payments', title: 'PayFast', help: 'Card, instant EFT, SnapScan and more. See the setup guide on this page.' },
  { id: 'yoco', page: 'payments', title: 'Yoco', help: 'Card payments. See the setup guide on this page.' },
  { id: 'eft', page: 'payments', title: 'EFT / bank transfer', help: 'Buyers pay into your bank account using their order number as the reference. You approve each order once the money reflects, and the download link is then emailed automatically. No fees, but it needs you to check your account.' },
  { id: 'email', page: 'email', title: 'Gmail account', help: 'The website sends its emails (download links, EFT payment details, sale alerts and password resets) from this Google account. The server settings are fixed; only the App Password needs entering.' },
];

const SETTINGS = [
  // Website
  { key: 'site_title', group: 'site', type: 'text', label: 'Site name', default: 'Tanya Druez · Grace in the Waiting', max: 80, help: 'Shown in the browser tab and search results.' },
  { key: 'site_description', group: 'site', type: 'textarea', label: 'Site description', default: 'Grace in the Waiting, a memoir by Tanya Druez: chronic illness, dialysis, loss, grief, impossible dreams and the stubborn hope that refuses to disappear.', max: 300, help: 'One or two sentences for search engines and link previews (Facebook, WhatsApp).' },
  { key: 'site_url', group: 'site', type: 'url', label: 'Website address', default: '', max: 200, help: 'The public address, e.g. https://www.yourname.co.za. Needed for link previews, the RSS feed and the sitemap.' },
  { key: 'author_name', group: 'site', type: 'text', label: 'Author name', default: 'Tanya Druez', max: 80 },
  { key: 'location', group: 'site', type: 'text', label: 'Location', default: 'Benoni, South Africa', max: 80 },

  // Homepage
  { key: 'hero_heading', group: 'home', type: 'text', label: 'Main heading', default: 'Some days, faith is just staying.', max: 120, help: 'The large heading at the top of the homepage.' },
  { key: 'hero_lede', group: 'home', type: 'textarea', label: 'Introduction', default: 'Wife, mother, daughter, sister, bonus mom and animal lover, living with kidney failure and still laughing. Grace in the Waiting is her story of dialysis, hospital waiting rooms, family, and a faith that refuses to let go.', max: 400 },
  { key: 'show_excerpt', group: 'home', type: 'boolean', label: 'Show the “Read the opening” book sample', default: true },
  { key: 'show_organ_donation', group: 'home', type: 'boolean', label: 'Show the organ donor message', default: true },

  // Book
  { key: 'book_title', group: 'book', type: 'text', label: 'Book title', default: 'Grace in the Waiting', max: 120 },
  { key: 'book_price', group: 'book', type: 'text', label: 'Price (as shown)', default: 'R150', max: 20, help: 'Exactly as it should appear, e.g. R150. Prices on other stores are set on those stores.' },
  { key: 'book_format', group: 'book', type: 'text', label: 'Format', default: 'PDF & EPUB', max: 40, help: 'What buyers get when buying directly (e.g. on Payhip). Must match the files uploaded there.' },
  { key: 'book_length', group: 'book', type: 'text', label: 'Length', default: '217 pages', max: 40 },
  { key: 'book_inside_heading', group: 'book', type: 'text', label: '“What’s inside” heading', default: 'Seventeen chapters. Zero sugar-coating.', max: 120 },

  // Campaign
  { key: 'campaign_enabled', group: 'campaign', type: 'boolean', label: 'Show the campaign section', default: true },
  { key: 'campaign_name', group: 'campaign', type: 'text', label: 'Campaign name', default: 'Faith over Fear', max: 80 },
  { key: 'campaign_url', group: 'campaign', type: 'url', label: 'Campaign link', default: 'https://www.backabuddy.co.za/campaign/faith-over-fear~2', max: 300 },
  { key: 'campaign_goal', group: 'campaign', type: 'text', label: 'Goal (as shown)', default: 'R100 000', max: 30, help: 'Leave blank to hide the goal.' },
  { key: 'campaign_text', group: 'campaign', type: 'textarea', label: 'Campaign text', default: 'Living with kidney failure is relentless, physically, emotionally and financially. Tanya’s verified BackaBuddy campaign helps her family carry the ongoing costs of treatment and care during one of the hardest seasons of their lives.', max: 600 },

  // Social
  { key: 'facebook_url', group: 'social', type: 'url', label: 'Facebook page', default: 'https://web.facebook.com/tanya.druez', max: 300 },
  { key: 'instagram_url', group: 'social', type: 'url', label: 'Instagram', default: '', max: 300 },
  { key: 'contact_email', group: 'social', type: 'email', label: 'Public contact email', default: '', max: 200, help: 'Shown in the footer and privacy notice. Leave blank to hide.' },

  // Journal
  { key: 'journal_per_page', group: 'journal', type: 'number', label: 'Posts per page', default: 9, min: 3, max: 30 },
  { key: 'journal_book_callout', group: 'journal', type: 'textarea', label: 'Book box text on excerpt posts', default: 'This is a short excerpt. The full story, with everything that came before and after, is told in Grace in the Waiting.', max: 300, help: 'Shown at the end of any post that has a “From the book” reference.' },

  // Analytics
  { key: 'analytics_enabled', group: 'analytics', type: 'boolean', label: 'Collect visitor statistics', default: true },
  { key: 'analytics_retention_days', group: 'analytics', type: 'number', label: 'Keep statistics for (days)', default: 400, min: 30, max: 1100, help: 'Older statistics are deleted automatically.' },

  // Direct sales
  { key: 'direct_enabled', group: 'sales', type: 'boolean', label: 'Sell directly from this website', default: false, help: 'Can only be switched on once a payment provider, the email server and the book files are set up.' },
  { key: 'direct_label', group: 'sales', type: 'text', label: 'Name shown to buyers', default: 'Buy direct from Tanya', max: 60 },
  { key: 'direct_note', group: 'sales', type: 'textarea', label: 'Short note shown to buyers', default: 'Pay securely by card or instant EFT and download the PDF and EPUB straight away. The most direct way to support Tanya.', max: 200 },
  { key: 'direct_price', group: 'sales', type: 'money', label: 'Price in rand', default: 15000, help: 'What buyers pay here, e.g. 150 or 149.99.' },
  { key: 'download_limit', group: 'sales', type: 'number', label: 'Downloads allowed per purchase', default: 10, min: 1, max: 50, help: 'Counts each file download. Generous enough for several devices, but limits sharing.' },
  { key: 'download_days', group: 'sales', type: 'number', label: 'Download link works for (days)', default: 30, min: 1, max: 365, help: 'You can always send a buyer a fresh link from Orders.' },

  // Seller details (ECT Act section 43)
  { key: 'seller_name', group: 'seller', type: 'text', label: 'Seller name', default: 'Tanya Druez', max: 120, help: 'Your full name, or your business name if you trade as a business.' },
  { key: 'seller_address', group: 'seller', type: 'textarea', label: 'Physical address for legal notices', default: '', max: 300, help: 'Required by the ECT Act for online sellers. Shown only on the Terms of sale page.' },
  { key: 'seller_phone', group: 'seller', type: 'text', label: 'Phone number (optional)', default: '', max: 40 },
  { key: 'refund_policy', group: 'seller', type: 'textarea', label: 'Refund policy', default: 'Because the book is a digital download that is available immediately, purchases are not normally refundable once a file has been downloaded. If a download doesn’t work, or you were charged twice, email us and we will put it right or refund you.', max: 1500 },

  // PayFast
  { key: 'payfast_enabled', group: 'payfast', type: 'boolean', label: 'Offer PayFast at checkout', default: false },
  { key: 'payfast_mode', group: 'payfast', type: 'select', label: 'Mode', default: 'sandbox', options: [['sandbox', 'Testing (sandbox): no real money'], ['live', 'Live: real payments']], help: 'Test with sandbox first, then switch to Live with your live details.' },
  { key: 'payfast_merchant_id', group: 'payfast', type: 'text', label: 'Merchant ID', default: '', max: 20, pattern: /^\d{5,12}$/, patternError: 'The Merchant ID is a number, e.g. 10000100.' },
  { key: 'payfast_merchant_key', group: 'payfast', type: 'secret', label: 'Merchant Key', max: 40, pattern: /^[a-z0-9]{10,20}$/i, patternError: 'The Merchant Key is a short code of letters and numbers.' },
  { key: 'payfast_passphrase', group: 'payfast', type: 'secret', label: 'Salt Passphrase', max: 100, help: 'Must match the passphrase set in your PayFast dashboard exactly (leave empty if none is set there). Strongly recommended for your live account.' },

  // Yoco
  { key: 'yoco_enabled', group: 'yoco', type: 'boolean', label: 'Offer Yoco at checkout', default: false },
  { key: 'yoco_secret_key', group: 'yoco', type: 'secret', label: 'Secret key', max: 200, pattern: /^sk_(test|live)_[A-Za-z0-9_]+$/, patternError: 'Yoco secret keys start with sk_test_ or sk_live_.', help: 'sk_test_… for testing, sk_live_… for real payments.' },

  // Set by the “Connect” button on the Payments page; never typed in.
  { key: 'yoco_webhook_secret', group: 'yoco', type: 'secret', label: 'Webhook secret', max: 300, hidden: true },

  // EFT (manual bank transfer)
  { key: 'eft_enabled', group: 'eft', type: 'boolean', label: 'Offer EFT / bank transfer at checkout', default: false },
  { key: 'eft_account_holder', group: 'eft', type: 'text', label: 'Account holder', default: '', max: 100, help: 'The name on the bank account.' },
  { key: 'eft_bank_name', group: 'eft', type: 'text', label: 'Bank', default: '', max: 60, help: 'e.g. Capitec, FNB, Standard Bank, Absa, Nedbank.' },
  { key: 'eft_account_number', group: 'eft', type: 'text', label: 'Account number', default: '', max: 20, pattern: /^\d{6,16}$/, patternError: 'Enter the account number as digits only, no spaces.' },
  { key: 'eft_branch_code', group: 'eft', type: 'text', label: 'Branch code', default: '', max: 10, pattern: /^\d{5,6}$/, patternError: 'Branch codes are 5 or 6 digits, e.g. 470010 for Capitec or 250655 for FNB.' },
  { key: 'eft_account_type', group: 'eft', type: 'select', label: 'Account type', default: 'cheque', options: [['cheque', 'Cheque / current'], ['savings', 'Savings'], ['transmission', 'Transmission']] },
  { key: 'eft_days', group: 'eft', type: 'number', label: 'Days a buyer has to pay', default: 5, min: 1, max: 30, help: 'Unpaid EFT orders are cancelled automatically after this many days.' },
  { key: 'eft_note', group: 'eft', type: 'textarea', label: 'Extra note for buyers (optional)', default: 'Payments between different banks can take 1–2 working days to reflect. Your download link is emailed as soon as the payment is confirmed.', max: 400 },

  // Email
  // Email is sent from Tanya's Google account through Gmail's SMTP server.
  // These are locked (fixed in code, not editable in the back office);
  // only the App Password, sender name and alert address can be changed.
  { key: 'smtp_host', group: 'email', type: 'text', label: 'Mail server', default: 'smtp.gmail.com', locked: true },
  { key: 'smtp_port', group: 'email', type: 'number', label: 'Port', default: 465, locked: true },
  { key: 'smtp_security', group: 'email', type: 'select', label: 'Security', default: 'tls', options: [['tls', 'SSL/TLS']], locked: true },
  { key: 'smtp_user', group: 'email', type: 'email', label: 'Google account', default: GMAIL_ACCOUNT, locked: true },
  { key: 'mail_from_email', group: 'email', type: 'email', label: 'Emails are sent from', default: GMAIL_ACCOUNT, locked: true, help: 'Gmail only sends from the account that logs in.' },
  { key: 'smtp_password', group: 'email', type: 'secret', label: 'Google App Password', max: 40, normalize: (v) => v.replace(/\s+/g, ''), pattern: /^[A-Za-z0-9]{16}$/, patternError: 'An App Password is 16 characters. Copy it exactly as Google shows it (spaces are fine).', help: 'Not your normal Gmail password. Create one with the guide above.' },
  { key: 'mail_from_name', group: 'email', type: 'text', label: 'Sender name buyers see', default: 'Tanya Druez', max: 80 },
  { key: 'sales_notify_email', group: 'email', type: 'email', label: 'Send sale alerts to', default: GMAIL_ACCOUNT, max: 200, help: 'Gets an email for every direct sale and new EFT order. Leave blank for none.' },
];

const BY_KEY = new Map(SETTINGS.map((s) => [s.key, s]));

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/**
 * Validates and coerces a raw form value. Returns { value } or { error }.
 * Booleans come from checkboxes: absent means false.
 */
function coerce(def, raw) {
  if (def.locked) return { keep: true }; // fixed in code; form input is ignored
  if (def.type === 'boolean') return { value: raw === 'on' || raw === 'true' || raw === true };

  if (def.type === 'secret') {
    // Blank means "keep the saved value"; secrets are never shown back.
    let str = typeof raw === 'string' ? raw.trim() : '';
    if (str === '') return { keep: true };
    if (def.normalize) str = def.normalize(str);
    if (str.length > def.max) return { error: `Keep this under ${def.max} characters.` };
    if (def.pattern && !def.pattern.test(str)) return { error: def.patternError };
    return { value: str };
  }

  if (def.type === 'select') {
    if (raw === undefined) return { value: def.default };
    return def.options.some(([v]) => v === raw) ? { value: raw } : { error: 'Choose one of the options.' };
  }

  if (def.type === 'money') {
    const str = typeof raw === 'string' ? raw.trim().replace(/^R\s*/i, '').replace(/\s/g, '') : '';
    if (!/^\d{1,6}([.,]\d{1,2})?$/.test(str)) return { error: 'Enter an amount in rand, e.g. 150 or 149.99.' };
    const cents = Math.round(Number(str.replace(',', '.')) * 100);
    if (cents < 500) return { error: 'The minimum is R5.' };
    return { value: cents };
  }

  const str = typeof raw === 'string' ? raw.trim() : '';

  if (def.type === 'number') {
    if (!/^\d+$/.test(str)) return { error: 'Enter a whole number.' };
    const n = Number(str);
    if (n < def.min || n > def.max) return { error: `Enter a number from ${def.min} to ${def.max}.` };
    return { value: n };
  }

  if (str.length > (def.max ?? 1000)) return { error: `Keep this under ${def.max} characters.` };

  if (def.type === 'url') {
    if (str === '') return { value: '' };
    let u;
    try {
      u = new URL(str);
    } catch {
      return { error: 'Enter a full web address starting with https://' };
    }
    if (u.protocol !== 'https:') return { error: 'The address must start with https://' };
    return { value: def.key === 'site_url' ? u.origin : u.toString() };
  }

  if (def.type === 'email') {
    if (str === '') return { value: '' };
    if (!EMAIL_RE.test(str)) return { error: 'Enter a valid email address.' };
    return { value: str.toLowerCase() };
  }

  if (str !== '' && def.pattern && !def.pattern.test(str)) return { error: def.patternError };

  // text / textarea: required unless the default is blank.
  if (str === '' && def.default !== '' && def.key !== 'campaign_goal') {
    return { error: 'This can’t be empty.' };
  }
  return { value: def.type === 'text' ? str.replace(/\s+/g, ' ') : str.replace(/\r\n/g, '\n') };
}

const SECRET_KEYS = new Set(SETTINGS.filter((s) => s.type === 'secret').map((s) => s.key));

/** Rand display for cents, e.g. 15000 -> "R150", 14999 -> "R149.99". */
function formatRand(cents) {
  const r = cents / 100;
  return `R${Number.isInteger(r) ? r : r.toFixed(2)}`;
}

module.exports = { GMAIL_ACCOUNT, GROUPS, SETTINGS, BY_KEY, SECRET_KEYS, coerce, formatRand };
