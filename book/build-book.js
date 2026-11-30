#!/usr/bin/env node
'use strict';

/**
 * Builds the sellable e-book editions of "Grace in the Waiting" from the
 * author's Word manuscript:
 *
 *   - A5 PDF: cover, title + copyright pages, contents with page numbers,
 *     styled chapter openers, page numbers, PDF bookmarks, tagged PDF.
 *   - EPUB 3: for Kindle (Send to Kindle), Apple Books, Google Play Books, Kobo.
 *
 * The manuscript and outputs live in book/private/, which is git-ignored
 * because this repository is public. Nothing from the book is committed.
 *
 * Requirements: pandoc, pdftotext (poppler-utils), and Playwright with Chromium.
 *
 * Usage:
 *   node book/build-book.js [--in book/private/Grace_in_the_Waiting.docx]
 *                           [--cover book/private/cover-front.jpg]
 *                           [--out book/private/out]
 */

const fs = require('node:fs/promises');
const path = require('node:path');
const { execFile } = require('node:child_process');
const { promisify } = require('node:util');

const run = promisify(execFile);

const BOOK = {
  title: 'Grace in the Waiting',
  subtitle: 'A memoir',
  author: 'Tanya Druez',
  year: 2026,
  lang: 'en-ZA',
  campaignUrl: 'https://www.backabuddy.co.za/campaign/faith-over-fear~2',
};

const NUMBER_WORDS = [
  '', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten',
  'Eleven', 'Twelve', 'Thirteen', 'Fourteen', 'Fifteen', 'Sixteen', 'Seventeen',
  'Eighteen', 'Nineteen', 'Twenty',
];

// The manuscript mixes UK and US spellings; it is overwhelmingly UK (en-ZA),
// so the few US forms are normalised. Whole words only, case preserved.
const SPELLING = { humor: 'humour', realize: 'realise', fiber: 'fibre' };

function parseArgs(argv) {
  const root = path.join(__dirname, 'private');
  const args = {
    in: path.join(root, 'Grace_in_the_Waiting.docx'),
    cover: path.join(root, 'cover-front.jpg'),
    out: path.join(root, 'out'),
  };
  for (let i = 0; i < argv.length; i += 2) {
    const key = argv[i]?.replace(/^--/, '');
    if (!(key in args) || argv[i + 1] === undefined) {
      throw new Error(`Unknown or incomplete argument: ${argv[i]}`);
    }
    args[key] = path.resolve(argv[i + 1]);
  }
  return args;
}

function escapeHtml(s) {
  return s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
}

function normaliseSpelling(text) {
  return text.replace(/\b(humor|realize|fiber)\b/gi, (w) => {
    const fixed = SPELLING[w.toLowerCase()];
    return w[0] === w[0].toUpperCase() ? fixed[0].toUpperCase() + fixed.slice(1) : fixed;
  });
}

/** Strips pandoc emphasis/span markup from a heading line: **[Chapter 7[:]{.mark}]{.underline}** -> Chapter 7: */
function plainText(line) {
  return line
    .replace(/\{[^}]*\}/g, '')
    .replace(/[[\]*_]/g, '')
    .replace(/\\(.)/g, '$1')
    .replace(/ -- /g, ' – ')
    .trim();
}

/**
 * Splits the manuscript markdown into sections. Chapter headings in the
 * manuscript are inconsistent (numerals vs words, missing colons, one missing
 * title, and the numbering skips 17), so chapters are renumbered in order.
 */
function splitSections(markdown) {
  const lines = markdown.split('\n');
  const sections = [];
  let current = null;
  let chapterNo = 0;

  const isChapterHeading = (l) => /^\*\*\[?Chapter\b/i.test(l.trim());
  const isBoldLine = (l) => /^\*{2,3}[^*].*\*{2,3}$/.test(l.trim());

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    const t = line.trim();

    if (t.startsWith('![')) continue; // embedded cover image; we use our own
    if (!current && plainText(t) === BOOK.title) continue; // manuscript title line

    if (/^\*\*Introduction\*\*$/.test(t)) {
      current = { kind: 'intro', label: null, title: 'Introduction', body: [] };
      sections.push(current);
      continue;
    }

    if (isChapterHeading(t)) {
      chapterNo += 1;
      // Title is the next non-empty line, if it is a bold/italic display line.
      let j = i + 1;
      while (j < lines.length && lines[j].trim() === '') j += 1;
      let title = null;
      if (j < lines.length && isBoldLine(lines[j]) && !isChapterHeading(lines[j])) {
        title = plainText(lines[j]);
        i = j;
      }
      current = {
        kind: 'chapter',
        number: chapterNo,
        sourceLabel: plainText(t).replace(/:$/, ''),
        label: `Chapter ${NUMBER_WORDS[chapterNo] ?? chapterNo}`,
        title,
        body: [],
      };
      sections.push(current);
      continue;
    }

    if (/^\*{3}The End\*{3}$/.test(t)) {
      current = { kind: 'end', body: [] };
      sections.push(current);
      continue;
    }

    if (!current) {
      if (t) throw new Error(`Unexpected text before the Introduction: "${t.slice(0, 60)}"`);
      continue;
    }
    current.body.push(line);
  }
  return sections;
}

async function pandoc(args, input) {
  return new Promise((resolve, reject) => {
    const child = require('node:child_process').execFile(
      'pandoc',
      args,
      { maxBuffer: 64 * 1024 * 1024 },
      (err, stdout, stderr) => (err ? reject(new Error(`pandoc failed: ${stderr || err.message}`)) : resolve(stdout)),
    );
    if (input !== undefined) child.stdin.end(input);
  });
}

function sectionId(s) {
  return s.kind === 'intro' ? 'introduction' : `chapter-${s.number}`;
}

async function buildHtml(sections, coverDataUri, tocPages) {
  const content = sections.filter((s) => s.kind !== 'end');
  const parts = [];

  for (const s of content) {
    const bodyHtml = await pandoc(['-f', 'markdown', '-t', 'html5', '--wrap=none'], s.body.join('\n'));
    const heading =
      s.kind === 'intro'
        ? `<h1 class="ch-title"><span class="ch-name">Introduction</span></h1>`
        : `<h1 class="ch-title"><span class="ch-label">${escapeHtml(s.label)}</span>${
            s.title ? ` <span class="ch-name">${escapeHtml(s.title)}</span>` : ''
          }</h1>`;
    parts.push(`
      <section class="chapter" id="${sectionId(s)}">
        <header class="ch-head">
          ${heading}
          <div class="ornament" aria-hidden="true">✦</div>
        </header>
        <div class="ch-body">${bodyHtml}</div>
      </section>`);
  }

  const tocItems = content
    .map((s) => {
      const page = tocPages?.[sectionId(s)] ?? '';
      const label = s.kind === 'intro' ? '' : `<span class="toc-num">${s.number}</span>`;
      const title = s.kind === 'intro' ? 'Introduction' : s.title ?? s.label;
      return `<li><a href="#${sectionId(s)}">${label}<span class="toc-title">${escapeHtml(title)}</span><span class="toc-dots" aria-hidden="true"></span><span class="toc-page">${page}</span></a></li>`;
    })
    .join('\n');

  const css = await fs.readFile(path.join(__dirname, 'book.css'), 'utf8');

  return `<!doctype html>
<html lang="${BOOK.lang}">
<head>
<meta charset="utf-8">
<title>${escapeHtml(BOOK.title)} · ${escapeHtml(BOOK.author)}</title>
<meta name="author" content="${escapeHtml(BOOK.author)}">
<meta name="description" content="${escapeHtml(BOOK.subtitle)} by ${escapeHtml(BOOK.author)}">
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Caveat:wght@600&family=Fraunces:ital,wght@0,400;0,500;1,400;1,500&family=Source+Serif+4:ital,wght@0,400;0,600;1,400&display=block">
<style>${css}</style>
</head>
<body>
  <section class="cover"><img src="${coverDataUri}" alt="Cover of ${escapeHtml(BOOK.title)} by ${escapeHtml(BOOK.author)}"></section>

  <section class="front title-page">
    <p class="tp-kicker">${escapeHtml(BOOK.subtitle)}</p>
    <p class="tp-title">${escapeHtml(BOOK.title)}</p>
    <div class="ornament" aria-hidden="true">✦</div>
    <p class="tp-tagline">Some days, faith is just staying.</p>
    <p class="tp-author">${escapeHtml(BOOK.author)}</p>
  </section>

  <section class="front copyright-page">
    <div>
      <p><strong>${escapeHtml(BOOK.title)}</strong><br>Copyright © ${BOOK.year} ${escapeHtml(BOOK.author)}. All rights reserved.</p>
      <p>No part of this book may be reproduced, stored, shared or transmitted in any form or by any means without the author’s written permission, except for brief quotations in reviews.</p>
      <p>This e-book is licensed for the personal use of the original purchaser only. Please don’t share or resell it. If someone would love this book, point them to their own copy, because every purchase directly supports Tanya and her family.</p>
      <p>This is a memoir. It reflects the author’s own experiences and recollections, and nothing in it is medical advice.</p>
      <p>First digital edition, ${BOOK.year}.</p>
    </div>
  </section>

  <nav class="front toc" aria-labelledby="toc-heading">
    <h2 id="toc-heading" class="toc-heading">Contents</h2>
    <ol>${tocItems}</ol>
  </nav>

  ${parts.join('\n')}

  <section class="the-end">
    <p class="end-mark">The End</p>
    <div class="ornament" aria-hidden="true">✦</div>
  </section>

  <section class="afterword">
    <h2 class="aw-heading">Thank you for reading</h2>
    <p>If this book meant something to you, there are a few small ways to pass that on.</p>
    <ul>
      <li><strong>Tell someone about it.</strong> Recommend it to a friend who is waiting on something of their own.</li>
      <li><strong>Leave a review</strong> where you bought it. It helps other readers find Tanya’s story.</li>
      <li><strong>Stand with Tanya’s family</strong> through her <em>Faith over Fear</em> campaign:<br><a href="${BOOK.campaignUrl}">backabuddy.co.za/campaign/faith-over-fear~2</a></li>
      <li><strong>Register as an organ donor,</strong> and tell your family your wishes.</li>
    </ul>
    <p class="aw-sign">Still here. Still laughing.<br><span>Tanya</span></p>
  </section>
</body>
</html>`;
}

/** Finds the first page (1-based) on which each section's opening heading appears. */
async function findSectionPages(pdfPath, sections) {
  const { stdout } = await run('pdftotext', ['-layout', pdfPath, '-'], { maxBuffer: 64 * 1024 * 1024 });
  const pages = stdout.split('\f');
  const norm = (s) => s.replace(/[’']/g, "'").replace(/\s+/g, ' ').toLowerCase();
  const tocEnd = pages.findIndex((p) => /contents/i.test(p)) + 1;
  const result = {};
  for (const s of sections.filter((x) => x.kind !== 'end')) {
    const needle = norm(s.kind === 'intro' ? 'Introduction' : s.label);
    const titleStart = s.title ? norm(s.title).split(' ').slice(0, 3).join(' ') : null;
    let found = -1;
    for (let p = Math.max(tocEnd, 1); p < pages.length; p += 1) {
      const head = norm(pages[p]).slice(0, 300);
      if (head.includes(needle) && (!titleStart || head.includes(titleStart))) {
        found = p + 1;
        break;
      }
    }
    if (found === -1) throw new Error(`Could not locate "${needle}" in the PDF`);
    result[sectionId(s)] = found;
  }
  return result;
}

async function renderPdf(browser, html, outPath, workDir) {
  const htmlPath = path.join(workDir, 'book.html');
  await fs.writeFile(htmlPath, html);
  const page = await browser.newPage();
  try {
    await page.goto(`file://${htmlPath}`, { waitUntil: 'networkidle' });
    await page.evaluate(() => document.fonts.ready);
    const missing = await page.evaluate(() =>
      ['Fraunces', 'Source Serif 4'].filter((f) => !document.fonts.check(`16px "${f}"`)),
    );
    if (missing.length) throw new Error(`Fonts failed to load: ${missing.join(', ')}`);
    await page.pdf({
      path: outPath,
      preferCSSPageSize: true,
      printBackground: true,
      tagged: true,
    });
  } finally {
    await page.close();
  }
}

async function finalisePdf(src, dst, sections, tocPages, workDir) {
  const { stdout } = await run('pdfinfo', [src]);
  const pageCount = Number(/Pages:\s+(\d+)/.exec(stdout)[1]);
  const bookmarks = [
    { title: 'Cover', page: 1 },
    { title: 'Contents', page: 4 },
    ...sections
      .filter((s) => s.kind !== 'end')
      .map((s) => ({
        title: s.kind === 'intro' ? 'Introduction' : s.title ? `${s.number}. ${s.title}` : `${s.number}. ${s.label}`,
        page: tocPages[sectionId(s)],
      })),
    { title: 'Thank you for reading', page: pageCount },
  ];
  const specPath = path.join(workDir, 'pdf-spec.json');
  await fs.writeFile(
    specPath,
    JSON.stringify({ title: BOOK.title, author: BOOK.author, subject: `${BOOK.subtitle} by ${BOOK.author}`, bookmarks }),
  );
  await run('python3', ['-I', path.join(__dirname, 'finalise_pdf.py'), src, dst, specPath]);
}

async function buildEpub(sections, args, workDir, outPath) {
  const md = [];
  for (const s of sections.filter((x) => x.kind !== 'end')) {
    const heading = s.kind === 'intro' ? 'Introduction' : s.title ? `${s.label}: ${s.title}` : s.label;
    md.push(`# ${heading} {#${sectionId(s)}}`, '', ...s.body, '');
  }
  md.push(
    '# Thank you for reading {.unnumbered}',
    '',
    'If this book meant something to you, tell someone about it, leave a review where you bought it, and consider standing with Tanya’s family through her *Faith over Fear* campaign:',
    '',
    `<${BOOK.campaignUrl}>`,
    '',
  );
  const mdPath = path.join(workDir, 'book-epub.md');
  const metaPath = path.join(workDir, 'epub-meta.yaml');
  await fs.writeFile(mdPath, md.join('\n'));
  await fs.writeFile(
    metaPath,
    [
      '---',
      `title: "${BOOK.title}"`,
      `subtitle: "${BOOK.subtitle}"`,
      `author: "${BOOK.author}"`,
      `lang: ${BOOK.lang}`,
      `date: "${BOOK.year}"`,
      `rights: "Copyright © ${BOOK.year} ${BOOK.author}. All rights reserved. Licensed for the personal use of the purchaser only."`,
      '---',
      '',
    ].join('\n'),
  );
  await run('pandoc', [
    metaPath,
    mdPath,
    '-f', 'markdown',
    '-o', outPath,
    '--epub-cover-image', args.cover,
    '--css', path.join(__dirname, 'epub.css'),
    '--toc', '--toc-depth=1',
    '--split-level=1',
  ], { maxBuffer: 64 * 1024 * 1024 });
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  await fs.mkdir(args.out, { recursive: true });
  const workDir = await fs.mkdtemp(path.join(args.out, '.work-'));

  try {
    console.log(`Reading ${args.in}`);
    const markdown = normaliseSpelling(
      await pandoc([args.in, '-f', 'docx', '-t', 'markdown', '--wrap=none']),
    );
    const sections = splitSections(markdown);
    const chapters = sections.filter((s) => s.kind === 'chapter');
    console.log(`Found introduction + ${chapters.length} chapters:`);
    for (const c of chapters) {
      const note = c.sourceLabel.replace(/^Chapter\s*/i, '') !== String(c.number) &&
        c.sourceLabel.toLowerCase() !== `chapter ${NUMBER_WORDS[c.number].toLowerCase()}`
        ? `   (manuscript: "${c.sourceLabel}")` : '';
      console.log(`  ${String(c.number).padStart(2)}. ${c.title ?? '[no title in manuscript]'}${note}`);
    }

    const cover = await fs.readFile(args.cover);
    const coverDataUri = `data:image/jpeg;base64,${cover.toString('base64')}`;

    const { chromium } = require('playwright');
    const browser = await chromium.launch();
    const pdfPath = path.join(args.out, 'Grace-in-the-Waiting-Tanya-Druez.pdf');
    try {
      // Pass 1 lays out the book; pass 2 fills in the contents page numbers.
      const draft = path.join(workDir, 'draft.pdf');
      await renderPdf(browser, await buildHtml(sections, coverDataUri, null), draft, workDir);
      const tocPages = await findSectionPages(draft, sections);
      const rawPdf = path.join(workDir, 'final-raw.pdf');
      await renderPdf(browser, await buildHtml(sections, coverDataUri, tocPages), rawPdf, workDir);
      const check = await findSectionPages(rawPdf, sections);
      for (const [id, p] of Object.entries(tocPages)) {
        if (check[id] !== p) throw new Error(`Contents page number for ${id} drifted (${p} -> ${check[id]})`);
      }
      await finalisePdf(rawPdf, pdfPath, sections, tocPages, workDir);
    } finally {
      await browser.close();
    }
    const { stdout: info } = await run('pdfinfo', [pdfPath]);
    console.log(`PDF:  ${pdfPath}  (${/Pages:\s+(\d+)/.exec(info)[1]} pages)`);

    const epubPath = path.join(args.out, 'Grace-in-the-Waiting-Tanya-Druez.epub');
    await buildEpub(sections, args, workDir, epubPath);
    console.log(`EPUB: ${epubPath}`);
  } finally {
    await fs.rm(workDir, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error(err.message);
  process.exit(1);
});
