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
