'use strict';

/**
 * Stores the owner can list on the "Where to buy" page.
 *
 * Each entry explains, in plain language, how to find the link to paste.
 * `hosts` limits which web addresses are accepted, so a link pasted into the
 * wrong store is caught immediately. Store menus change over time; the steps
 * describe where to look rather than exact button names where possible.
 */

const CATALOG = [
  {
    key: 'payhip',
    name: 'Payhip',
    format: 'PDF & EPUB download',
    defaultNote: 'Instant download, delivered by email. The most direct way to support Tanya.',
    hosts: /(^|\.)payhip\.com$/,
    example: 'https://payhip.com/b/AbCd1',
    help: [
      'Log in at payhip.com and open Products.',
      'Open the book and copy its product link (it looks like payhip.com/b/ followed by a short code).',
      'Paste it below. This is the store already selling the book.',
    ],
  },
  {
    key: 'amazon_kindle',
    name: 'Amazon Kindle',
    format: 'Kindle ebook',
    defaultNote: 'Read on a Kindle or the free Kindle app.',
    // Amazon's own country domains only, so look-alikes (amazon.com.example) are rejected.
    hosts: /(^|\.)amazon\.(com|ca|com\.mx|com\.br|co\.uk|de|fr|es|it|nl|se|pl|com\.be|com\.tr|ae|sa|eg|in|sg|com\.au|co\.jp|co\.za|ie)$|^amzn\.(to|eu)$/,
    example: 'https://www.amazon.com/dp/B0XXXXXXXX',
    help: [
      'The ebook is published through Kindle Direct Publishing (kdp.amazon.com), using the EPUB file.',
      'Once it is live, open your KDP Bookshelf and use the option to view the book on Amazon.',
      'Copy the address from the browser. The short form amazon.com/dp/ followed by the 10-character ASIN works best.',
    ],
    warning:
      'If the book is enrolled in KDP Select (Kindle Unlimited), Amazon requires the ebook to be sold only on Amazon while enrolled. That would conflict with selling the PDF/EPUB on Payhip, Apple, Kobo or this website. Choose KDP without Select if you want to sell in several places.',
  },
  {
    key: 'apple_books',
    name: 'Apple Books',
    format: 'Apple Books ebook',
    defaultNote: 'Read on iPhone, iPad and Mac.',
    hosts: /(^|\.)books\.apple\.com$|(^|\.)apple\.co$/,
    example: 'https://books.apple.com/za/book/grace-in-the-waiting/id0000000000',
    help: [
      'The ebook is published through Apple Books for Authors (authors.apple.com) or an aggregator such as Draft2Digital.',
      'Once it is live, find the book in the Apple Books app or at books.apple.com.',
      'Use Share → Copy Link, and paste it here.',
    ],
  },
  {
    key: 'google_play',
    name: 'Google Play Books',
    format: 'Google Play ebook',
    defaultNote: 'Read on Android phones and tablets.',
    hosts: /^play\.google\.com$/,
    example: 'https://play.google.com/store/books/details?id=XXXXXXXXXXXX',
    help: [
      'The ebook is published through the Google Play Books Partner Center (play.google.com/books/publish).',
      'Once it is live, open the book on play.google.com.',
      'Copy the address from the browser (it contains /store/books/details?id=).',
    ],
  },
  {
    key: 'kobo',
    name: 'Kobo',
    format: 'Kobo ebook',
    defaultNote: 'Read on a Kobo e-reader or the free Kobo app.',
    hosts: /(^|\.)kobo\.com$/,
    example: 'https://www.kobo.com/za/en/ebook/grace-in-the-waiting',
    help: [
      'The ebook is published through Kobo Writing Life (kobo.com/writinglife).',
      'Once it is live, search for the book on kobo.com.',
      'Copy the address of the book’s page from the browser.',
    ],
  },
  {
    key: 'barnes_noble',
    name: 'Barnes & Noble',
    format: 'Nook ebook',
    defaultNote: 'Read on a Nook or the free Nook app.',
    hosts: /(^|\.)barnesandnoble\.com$/,
    example: 'https://www.barnesandnoble.com/w/grace-in-the-waiting-tanya-druez/0000000000',
    help: [
      'The ebook is published through Barnes & Noble Press (press.barnesandnoble.com) or an aggregator.',
      'Once it is live, search for the book on barnesandnoble.com.',
      'Copy the address of the book’s page from the browser.',
    ],
  },
  {
    key: 'books2read',
    name: 'Books2Read (all stores)',
    format: 'One link to every store',
    defaultNote: 'Choose your favourite ebook store from one page.',
    hosts: /(^|\.)books2read\.com$/,
    example: 'https://books2read.com/u/xxxxxx',
    help: [
      'If the book is distributed through Draft2Digital, it gets a free “Universal Book Link” on books2read.com that points to every store.',
      'In your Draft2Digital dashboard, open the book and copy its Universal Book Link.',
      'Paste it here. Useful as a single “all other stores” option.',
    ],
  },
  {
    key: 'takealot',
    name: 'Takealot',
    format: 'Print copy',
    defaultNote: 'Printed paperback, delivered in South Africa.',
    hosts: /(^|\.)takealot\.com$/,
    example: 'https://www.takealot.com/grace-in-the-waiting/PLID00000000',
    help: [
      'Only relevant if a printed edition is sold on Takealot (usually through a publisher or Takealot Marketplace seller account).',
      'Search for the book on takealot.com, open its page and copy the address from the browser.',
    ],
  },
  {
    key: 'custom',
    name: 'Other store',
    format: '',
    defaultNote: '',
    hosts: null,
    example: 'https://',
    help: [
      'Use this for any other shop, for example a local bookshop’s web page.',
      'Open the book’s page on that shop’s website, copy the address from the browser, and paste it here.',
      'Give it a clear name so visitors know where they are going.',
    ],
  },
];

const BY_KEY = new Map(CATALOG.map((s) => [s.key, s]));

/** Validates a store link for a catalog entry. Returns { value } or { error }. */
function validateStoreUrl(storeKey, raw) {
  const def = BY_KEY.get(storeKey);
  if (!def) return { error: 'Unknown store.' };
  const str = String(raw ?? '').trim();
  if (!str) return { error: 'Paste the link to the book on this store.' };
  let u;
  try {
    u = new URL(str);
  } catch {
    return { error: 'That isn’t a full web address. It should start with https://' };
  }
  if (u.protocol !== 'https:') return { error: 'The address must start with https://' };
  if (str.length > 500) return { error: 'That link is too long.' };
  if (def.hosts && !def.hosts.test(u.hostname.toLowerCase())) {
    return { error: `That doesn’t look like a link to ${def.name}. It should look like ${def.example}` };
  }
  return { value: u.toString() };
}

module.exports = { CATALOG, BY_KEY, validateStoreUrl };
