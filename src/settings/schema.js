'use strict';

/**
 * Every value the site owner can change in Back office → Settings.
 *
 * Adding a setting: add an entry here and use `settings.<key>` in a view.
 * Defaults apply until the owner saves a value, so a fresh database works.
 *
 * Types: text, textarea, url, email, number, boolean.
 */

const GROUPS = [
  { id: 'site', title: 'Website', help: 'How the site introduces itself, in browser tabs, search results and link previews.' },
  { id: 'home', title: 'Homepage', help: 'The words visitors see first.' },
  { id: 'book', title: 'The book', help: 'Details shown wherever the book is mentioned. Keep these in step with Payhip.' },
  { id: 'campaign', title: 'Fundraising campaign', help: 'The BackaBuddy campaign section on the homepage.' },
  { id: 'social', title: 'Contact & social', help: 'Links shown in the footer. Leave blank to hide.' },
  { id: 'journal', title: 'Journal', help: 'How journal posts are listed and the book box shown on excerpt posts.' },
  { id: 'analytics', title: 'Visitor statistics', help: 'Cookie-free statistics. No personal information or IP addresses are stored.' },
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
  { key: 'book_price', group: 'book', type: 'text', label: 'Price (as shown)', default: 'R150', max: 20, help: 'Exactly as it should appear, e.g. R150. Change it on Payhip too.' },
  { key: 'book_buy_url', group: 'book', type: 'url', label: 'Buy link', default: 'https://payhip.com/b/qYOXC', max: 300, help: 'Where every “Buy” button goes, normally the Payhip product page.' },
  { key: 'book_format', group: 'book', type: 'text', label: 'Format', default: 'PDF & EPUB', max: 40, help: 'Must match the files uploaded to Payhip.' },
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
];

const BY_KEY = new Map(SETTINGS.map((s) => [s.key, s]));

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/**
 * Validates and coerces a raw form value. Returns { value } or { error }.
 * Booleans come from checkboxes: absent means false.
 */
function coerce(def, raw) {
  if (def.type === 'boolean') return { value: raw === 'on' || raw === 'true' || raw === true };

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

  // text / textarea: required unless the default is blank.
  if (str === '' && def.default !== '' && def.key !== 'campaign_goal') {
    return { error: 'This can’t be empty.' };
  }
  return { value: def.type === 'text' ? str.replace(/\s+/g, ' ') : str.replace(/\r\n/g, '\n') };
}

module.exports = { GROUPS, SETTINGS, BY_KEY, coerce };
