'use strict';

const SLUG_RE = /^[a-z0-9]+(-[a-z0-9]+)*$/;

function slugify(input) {
  return (input || '')
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/['’]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 100)
    .replace(/-+$/g, '');
}

module.exports = { slugify, isValidSlug: (s) => typeof s === 'string' && s.length <= 100 && SLUG_RE.test(s) };
