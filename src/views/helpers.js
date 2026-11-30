'use strict';

/** Small helpers available in every EJS view as `h`. */

function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
}

/** Escapes text and wraps its final word in <em>, for the homepage heading style. */
function emphasiseLast(text) {
  const t = String(text ?? '').trim();
  const i = t.lastIndexOf(' ');
  if (i === -1) return `<em>${escapeHtml(t)}</em>`;
  return `${escapeHtml(t.slice(0, i))} <em>${escapeHtml(t.slice(i + 1))}</em>`;
}

/** Escapes text, then bolds occurrences of `phrase` (e.g. the book title). */
function boldPhrase(text, phrase) {
  const safe = escapeHtml(text);
  if (!phrase) return safe;
  const p = escapeHtml(phrase).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return safe.replace(new RegExp(p, 'g'), (m) => `<strong>${m}</strong>`);
}

const dateFmt = new Intl.DateTimeFormat('en-ZA', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Africa/Johannesburg' });
const dateTimeFmt = new Intl.DateTimeFormat('en-ZA', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: 'Africa/Johannesburg' });

const formatDate = (d) => (d ? dateFmt.format(new Date(d)) : '');
const formatDateTime = (d) => (d ? dateTimeFmt.format(new Date(d)) : '');
const isoDate = (d) => (d ? new Date(d).toISOString() : '');
const number = (n) => new Intl.NumberFormat('en-ZA').format(n ?? 0);

/** Hostname of a URL for compact display, or '' if invalid. */
function host(url) {
  try {
    return new URL(url).host.replace(/^www\./, '');
  } catch {
    return '';
  }
}

/** Attributes for any "Buy" link, given res.locals.buy. */
function buyAttrs(buy) {
  if (!buy.external) return `href="${escapeHtml(buy.href)}"`;
  return `href="${escapeHtml(buy.href)}" rel="noopener" target="_blank" data-track="buy" data-store="${escapeHtml(buy.store)}"`;
}

/** Attributes for a store link in a list (internal "Buy direct" stays in the tab). */
function storeAttrs(st) {
  if (st.internal) return `href="${escapeHtml(st.url)}" data-track-internal="direct"`;
  return `href="${escapeHtml(st.url)}" rel="noopener" target="_blank" data-track="buy" data-store="${escapeHtml(st.store)}"`;
}

module.exports = { storeAttrs, buyAttrs, escapeHtml, emphasiseLast, boldPhrase, formatDate, formatDateTime, isoDate, number, host };
