// In-browser book reader for buyers, built on PDF.js (served from this site).
import * as pdfjsLib from '/vendor/pdfjs/pdf.min.mjs';

pdfjsLib.GlobalWorkerOptions.workerSrc = '/vendor/pdfjs/pdf.worker.min.mjs';

const root = document.getElementById('reader');
const stage = document.getElementById('reader-stage');
const spreadEl = document.getElementById('reader-spread');
const loading = document.getElementById('reader-loading');
const progress = document.getElementById('reader-progress');
const count = document.getElementById('reader-count');
const toc = document.getElementById('reader-toc');
const prevBtn = document.getElementById('reader-prev');
const nextBtn = document.getElementById('reader-next');
const MARK = root.dataset.mark;
const STORE = `reader:${root.dataset.ref}`;
const THEMES = ['theme-paper', 'theme-sepia', 'theme-night'];

const store = {
  get(k) { try { return JSON.parse(localStorage.getItem(`${STORE}:${k}`)); } catch { return null; } },
  set(k, v) { try { localStorage.setItem(`${STORE}:${k}`, JSON.stringify(v)); } catch { /* private mode */ } },
};

let doc;
let page = 1; // first page currently shown
let renderToken = 0;
const cache = new Map(); // `${n}@${w}x${h}` -> canvas

// Two-page spreads on wide landscape screens; the cover stands alone, like a printed book.
const isSpread = () => window.innerWidth >= 900 && window.innerWidth > window.innerHeight * 1.1;
const pagesFor = (p) => {
  if (!isSpread() || p === 1) return [p];
  const left = p % 2 === 0 ? p : p - 1;
  return [left, left + 1].filter((n) => n >= 2 && n <= doc.numPages);
};
const step = () => (isSpread() ? 2 : 1);

function normalise(p) {
  p = Math.min(Math.max(1, p), doc.numPages);
  if (isSpread() && p > 1 && p % 2 === 1) p -= 1; // spreads start on even pages
  return p;
}

async function renderPage(n, boxW, boxH) {
  const key = `${n}@${boxW}x${boxH}`;
  if (cache.has(key)) return cache.get(key);
  const pdfPage = await doc.getPage(n);
  const base = pdfPage.getViewport({ scale: 1 });
  const scale = Math.min(boxW / base.width, boxH / base.height);
  const dpr = Math.min(window.devicePixelRatio || 1, 2.5);
  const viewport = pdfPage.getViewport({ scale: scale * dpr });
  const canvas = document.createElement('canvas');
  canvas.width = Math.floor(viewport.width);
  canvas.height = Math.floor(viewport.height);
  canvas.style.width = `${Math.floor(viewport.width / dpr)}px`;
  canvas.style.height = `${Math.floor(viewport.height / dpr)}px`;
  canvas.className = 'reader-page';
  canvas.setAttribute('role', 'img');
  canvas.setAttribute('aria-label', `Page ${n}`);
  const ctx = canvas.getContext('2d');
  await pdfPage.render({ canvasContext: ctx, viewport, canvas }).promise;
  if (n > 1) {
    // Personal licence mark, drawn into the page itself.
    ctx.save();
    ctx.font = `${Math.round(9 * scale * dpr)}px "Source Sans 3", sans-serif`;
    ctx.fillStyle = 'rgba(60, 40, 70, 0.28)';
    ctx.textAlign = 'center';
    ctx.fillText(MARK, canvas.width / 2, canvas.height - Math.round(9 * scale * dpr));
    ctx.restore();
  }
  cache.set(key, canvas);
  if (cache.size > 12) cache.delete(cache.keys().next().value);
  return canvas;
}

async function show(p, direction = 0) {
  page = normalise(p);
  const token = ++renderToken;
  const nums = pagesFor(page);
  const gap = nums.length > 1 ? 0 : 0;
  const boxW = Math.floor((stage.clientWidth - 2 * (window.innerWidth < 600 ? 8 : 64) - gap) / nums.length);
  const boxH = Math.floor(stage.clientHeight - 24);
  const canvases = await Promise.all(nums.map((n) => renderPage(n, boxW, boxH)));
  if (token !== renderToken) return; // a newer turn happened meanwhile
  spreadEl.replaceChildren(...canvases.map((c) => c.cloneNode(false)));
  spreadEl.querySelectorAll('canvas').forEach((c, i) => c.getContext('2d').drawImage(canvases[i], 0, 0));
  spreadEl.classList.toggle('is-spread', nums.length > 1);
  spreadEl.classList.remove('turn-next', 'turn-prev');
  if (direction) {
    void spreadEl.offsetWidth; // restart the animation
    spreadEl.classList.add(direction > 0 ? 'turn-next' : 'turn-prev');
  }
  const last = nums[nums.length - 1];
  count.textContent = nums.length > 1 ? `Pages ${nums[0]}–${last} of ${doc.numPages}` : `Page ${nums[0]} of ${doc.numPages}`;
  progress.value = String(page);
  prevBtn.disabled = page <= 1;
  nextBtn.disabled = last >= doc.numPages;
  store.set('page', page);
  // Prepare the next pages so turning feels instant.
  const ahead = last + 1;
  if (ahead <= doc.numPages) pagesFor(normalise(ahead)).forEach((n) => renderPage(n, boxW, boxH).catch(() => {}));
}

const next = () => { if (!nextBtn.disabled) show(page === 1 ? 2 : page + step(), 1); };
const prev = () => { if (!prevBtn.disabled) show(page - step(), -1); };

async function buildContents() {
  const outline = await doc.getOutline().catch(() => null);
  if (!outline?.length) return;
  const opts = [];
  for (const item of outline) {
    try {
      const dest = typeof item.dest === 'string' ? await doc.getDestination(item.dest) : item.dest;
      if (!dest) continue;
      const index = await doc.getPageIndex(dest[0]);
      opts.push([item.title, index + 1]);
    } catch { /* skip unresolvable entries */ }
  }
  if (!opts.length) return;
  toc.replaceChildren(new Option('Contents', ''), ...opts.map(([t, n]) => new Option(t, String(n))));
  toc.disabled = false;
  toc.addEventListener('change', () => {
    if (toc.value) show(Number(toc.value), 1);
    toc.value = '';
  });
}

function wireControls() {
  nextBtn.addEventListener('click', next);
  prevBtn.addEventListener('click', prev);
  document.addEventListener('keydown', (e) => {
    if (e.target.closest('select, input')) return;
    if (['ArrowRight', 'PageDown', ' '].includes(e.key)) { e.preventDefault(); next(); }
    if (['ArrowLeft', 'PageUp'].includes(e.key)) { e.preventDefault(); prev(); }
    if (e.key === 'Home') show(1, -1);
    if (e.key === 'End') show(doc.numPages, 1);
  });
  // Tap the left/right side of the page, or swipe.
  let startX = null;
  let startY = null;
  stage.addEventListener('pointerdown', (e) => { startX = e.clientX; startY = e.clientY; });
  stage.addEventListener('pointerup', (e) => {
    if (startX === null || e.target.closest('button')) return;
    const dx = e.clientX - startX;
    const dy = e.clientY - startY;
    startX = null;
    if (Math.abs(dx) > 40 && Math.abs(dx) > Math.abs(dy)) return dx < 0 ? next() : prev();
    if (Math.abs(dx) < 10 && Math.abs(dy) < 10) {
      const rect = stage.getBoundingClientRect();
      const x = (e.clientX - rect.left) / rect.width;
      if (x > 0.6) next();
      else if (x < 0.4) prev();
    }
    return undefined;
  });
  progress.addEventListener('input', () => { count.textContent = `Page ${progress.value} of ${doc.numPages}`; });
  progress.addEventListener('change', () => show(Number(progress.value)));

  const themeBtn = document.getElementById('reader-theme');
  let theme = THEMES.indexOf(store.get('theme'));
  if (theme < 0) theme = 0;
  const applyTheme = () => {
    document.body.classList.remove(...THEMES);
    document.body.classList.add(THEMES[theme]);
    themeBtn.setAttribute('aria-label', `Page colour: ${THEMES[theme].replace('theme-', '')}`);
  };
  applyTheme();
  themeBtn.addEventListener('click', () => { theme = (theme + 1) % THEMES.length; store.set('theme', THEMES[theme]); applyTheme(); });

  const fullBtn = document.getElementById('reader-full');
  if (!document.fullscreenEnabled) fullBtn.hidden = true;
  fullBtn.addEventListener('click', () => (document.fullscreenElement ? document.exitFullscreen() : root.requestFullscreen()).catch(() => {}));

  let resizeTimer;
  let wasSpread = isSpread();
  window.addEventListener('resize', () => {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(() => {
      cache.clear();
      if (wasSpread !== isSpread()) wasSpread = isSpread();
      show(page);
    }, 150);
  });
}

try {
  doc = await pdfjsLib.getDocument({ url: root.dataset.src, isEvalSupported: false, enableXfa: false }).promise;
  progress.max = String(doc.numPages);
  progress.disabled = false;
  wireControls();
  await show(store.get('page') || 1);
  loading.remove();
  buildContents();
} catch (err) {
  loading.replaceChildren(document.createTextNode(
    err?.status === 429
      ? 'This book has been opened many times in the last hour. Please try again a little later.'
      : 'Sorry, the book couldn’t be opened here. You can still download it from your order page.',
  ));
  console.error(err);
}
