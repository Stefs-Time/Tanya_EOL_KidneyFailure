'use strict';

(() => {
  document.documentElement.classList.remove('no-js');

  // Current year in the footer.
  for (const el of document.querySelectorAll('[data-year]')) {
    el.textContent = String(new Date().getFullYear());
  }

  // Subtle border on the nav once the page scrolls.
  const nav = document.querySelector('.site-nav');
  if (nav) {
    const onScroll = () => nav.classList.toggle('is-scrolled', window.scrollY > 8);
    onScroll();
    window.addEventListener('scroll', onScroll, { passive: true });
  }

  // Close the mobile menu after choosing an in-page link.
  const collapseEl = document.getElementById('mainNav');
  if (collapseEl && window.bootstrap) {
    for (const link of collapseEl.querySelectorAll('a.nav-link, a.btn')) {
      link.addEventListener('click', () => {
        if (collapseEl.classList.contains('show')) {
          window.bootstrap.Collapse.getOrCreateInstance(collapseEl).hide();
        }
      });
    }
  }

  // ---- Cookie-free statistics: Buy/Donate clicks and journal reads ----
  const send = (payload) => {
    try {
      const body = JSON.stringify({ path: location.pathname, ...payload });
      if (!(navigator.sendBeacon && navigator.sendBeacon('/api/events', new Blob([body], { type: 'application/json' })))) {
        fetch('/api/events', { method: 'POST', body, headers: { 'Content-Type': 'application/json' }, keepalive: true }).catch(() => {});
      }
    } catch {
      /* statistics must never break the page */
    }
  };
  const TRACK_TYPES = { buy: 'buy_click', donate: 'donate_click', outbound: 'outbound_click' };
  document.addEventListener('click', (e) => {
    const link = e.target.closest && e.target.closest('a[data-track]');
    if (link && TRACK_TYPES[link.dataset.track]) send({ type: TRACK_TYPES[link.dataset.track], target: link.dataset.store || link.href });
  });

  // A post counts as "read" once the reader reaches the end after 15+ seconds.
  const article = document.querySelector('article[data-post-id]');
  const sentinel = document.querySelector('.read-sentinel');
  if (article && sentinel && 'IntersectionObserver' in window) {
    const started = Date.now();
    let reachedEnd = false;
    let sent = false;
    const maybeSend = () => {
      if (sent || !reachedEnd || Date.now() - started < 15000) return;
      sent = true;
      send({ type: 'read', postId: Number(article.dataset.postId) });
    };
    new IntersectionObserver((entries) => {
      if (entries.some((en) => en.isIntersecting)) {
        reachedEnd = true;
        maybeSend();
      }
    }).observe(sentinel);
    const timer = setInterval(() => {
      maybeSend();
      if (sent) clearInterval(timer);
    }, 3000);
  }

  // Gentle reveal-on-scroll; everything is visible if the API is unavailable.
  const items = document.querySelectorAll('.reveal');
  const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  if (!('IntersectionObserver' in window) || reduceMotion) {
    for (const el of items) el.classList.add('is-visible');
    return;
  }
  const io = new IntersectionObserver(
    (entries) => {
      for (const entry of entries) {
        if (entry.isIntersecting) {
          entry.target.classList.add('is-visible');
          io.unobserve(entry.target);
        }
      }
    },
    { rootMargin: '0px 0px -8% 0px', threshold: 0.08 },
  );
  for (const el of items) io.observe(el);
})();
