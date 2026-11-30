'use strict';

const MarkdownIt = require('markdown-it');

/**
 * Journal posts are written in Markdown. Raw HTML is disabled, so authors
 * cannot (accidentally or otherwise) inject scripts. Links are restricted to
 * http(s)/mailto by markdown-it's validateLink; images must be uploaded media.
 */
const md = new MarkdownIt({ html: false, linkify: true, typographer: true, breaks: false });

const MEDIA_SRC = /^\/media\/[0-9a-f-]{36}$/;

const defaultImage = md.renderer.rules.image;
md.renderer.rules.image = (tokens, idx, options, env, self) => {
  const token = tokens[idx];
  const src = token.attrGet('src') || '';
  if (!MEDIA_SRC.test(src)) return ''; // only images uploaded through the back office
  token.attrSet('loading', 'lazy');
  token.attrSet('decoding', 'async');
  return defaultImage(tokens, idx, options, env, self);
};

const defaultLinkOpen =
  md.renderer.rules.link_open || ((tokens, idx, options, env, self) => self.renderToken(tokens, idx, options));
md.renderer.rules.link_open = (tokens, idx, options, env, self) => {
  const href = tokens[idx].attrGet('href') || '';
  if (/^https?:\/\//i.test(href)) {
    tokens[idx].attrSet('target', '_blank');
    tokens[idx].attrSet('rel', 'noopener');
  }
  return defaultLinkOpen(tokens, idx, options, env, self);
};

function renderMarkdown(source) {
  return md.render(source || '');
}

/** Plain-text word count, used for "x min read". */
function readingMinutes(source) {
  const words = (source || '').replace(/[#*_>`[\]()!-]/g, ' ').split(/\s+/).filter(Boolean).length;
  return Math.max(1, Math.round(words / 200));
}

module.exports = { renderMarkdown, readingMinutes };
