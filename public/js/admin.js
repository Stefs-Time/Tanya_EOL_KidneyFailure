'use strict';

(() => {
  const csrf = document.body.dataset.csrf;

  // ---- Confirm before destructive actions ----
  for (const form of document.querySelectorAll('form[data-confirm]')) {
    form.addEventListener('submit', (e) => {
      if (!window.confirm(form.dataset.confirm)) e.preventDefault();
    });
  }

  // ---- Warn before leaving with unsaved changes ----
  for (const form of document.querySelectorAll('form[data-unsaved-warning]')) {
    let dirty = false;
    form.addEventListener('input', () => { dirty = true; });
    form.addEventListener('change', () => { dirty = true; });
    form.addEventListener('submit', () => { dirty = false; });
    window.addEventListener('beforeunload', (e) => {
      if (dirty) {
        e.preventDefault();
        e.returnValue = '';
      }
    });
  }

  // ---- Dashboard chart tooltip (hover and keyboard focus) ----
  const chart = document.querySelector('.bar-chart');
  const tip = document.querySelector('.chart-tip');
  if (chart && tip) {
    const show = (bar) => {
      tip.textContent = bar.dataset.tip;
      tip.hidden = false;
      const wrap = chart.getBoundingClientRect();
      const r = bar.getBoundingClientRect();
      const x = Math.min(Math.max(r.left + r.width / 2 - wrap.left, 60), wrap.width - 60);
      tip.style.left = `${x}px`;
      tip.style.top = '-2.2rem';
    };
    const hide = () => { tip.hidden = true; };
    for (const bar of chart.querySelectorAll('.bar')) {
      bar.addEventListener('pointerenter', () => show(bar));
      bar.addEventListener('focus', () => show(bar));
      bar.addEventListener('pointerleave', hide);
      bar.addEventListener('blur', hide);
    }
  }

  // ---- Photo upload helper ----
  async function uploadImage(file, statusEl) {
    if (!file) return null;
    if (statusEl) statusEl.textContent = 'Uploading…';
    const body = new FormData();
    body.append('image', file);
    try {
      const res = await fetch('/admin/media', { method: 'POST', body, headers: { 'X-CSRF-Token': csrf }, credentials: 'same-origin' });
      const json = await res.json().catch(() => null);
      if (!res.ok || !json?.success) throw new Error(json?.error?.message || 'Upload failed. Please try again.');
      if (statusEl) statusEl.textContent = 'Uploaded.';
      return json.data;
    } catch (err) {
      if (statusEl) statusEl.textContent = err.message;
      else window.alert(err.message);
      return null;
    }
  }

  // ---- Cover photo ----
  const coverInput = document.getElementById('cover-input');
  if (coverInput) {
    const hidden = document.getElementById('cover_media_id');
    const preview = document.querySelector('.cover-preview');
    const removeBtn = document.getElementById('cover-remove');
    const status = document.querySelector('.upload-status');
    const setCover = (id) => {
      hidden.value = id || '';
      preview.replaceChildren();
      preview.classList.toggle('is-empty', !id);
      if (id) {
        const img = document.createElement('img');
        img.src = `/media/${id}`;
        img.alt = '';
        preview.append(img);
      }
      removeBtn.hidden = !id;
      hidden.dispatchEvent(new Event('change', { bubbles: true }));
    };
    coverInput.addEventListener('change', async () => {
      const data = await uploadImage(coverInput.files[0], status);
      coverInput.value = '';
      if (data) setCover(data.id);
    });
    removeBtn.addEventListener('click', () => setCover(null));
  }

  // ---- Markdown editor toolbar ----
  const textarea = document.getElementById('body_md');
  if (!textarea) return;

  const wrap = (before, after = before, placeholder = 'text') => {
    const { selectionStart: s, selectionEnd: e, value } = textarea;
    const selected = value.slice(s, e) || placeholder;
    textarea.setRangeText(before + selected + after, s, e, 'end');
    textarea.setSelectionRange(s + before.length, s + before.length + selected.length);
    textarea.focus();
    textarea.dispatchEvent(new Event('input', { bubbles: true }));
  };
  const prefixLines = (prefix) => {
    const { selectionStart: s, selectionEnd: e, value } = textarea;
    const lineStart = value.lastIndexOf('\n', s - 1) + 1;
    const block = value.slice(lineStart, e) || 'text';
    const replaced = block.split('\n').map((l) => prefix + l).join('\n');
    textarea.setRangeText(replaced, lineStart, Math.max(e, lineStart), 'end');
    textarea.focus();
    textarea.dispatchEvent(new Event('input', { bubbles: true }));
  };
  const insertBlock = (text) => {
    const { selectionStart: s, value } = textarea;
    const pre = s > 0 && value[s - 1] !== '\n' ? '\n\n' : '';
    textarea.setRangeText(`${pre}${text}\n\n`, s, textarea.selectionEnd, 'end');
    textarea.focus();
    textarea.dispatchEvent(new Event('input', { bubbles: true }));
  };

  const inlineInput = document.getElementById('inline-image-input');
  inlineInput?.addEventListener('change', async () => {
    const data = await uploadImage(inlineInput.files[0], null);
    inlineInput.value = '';
    if (!data) return;
    const alt = (window.prompt('Describe the photo in a few words (helps people using screen readers):', '') || 'Photo').replace(/[[\]]/g, '');
    insertBlock(`![${alt}](${data.url})`);
  });

  const actions = {
    bold: () => wrap('**'),
    italic: () => wrap('*'),
    heading: () => prefixLines('## '),
    quote: () => prefixLines('> '),
    list: () => prefixLines('- '),
    link: () => {
      const url = window.prompt('Paste the web address (starting with https://):', 'https://');
      if (url && /^https?:\/\//i.test(url)) wrap('[', `](${url})`, 'link text');
    },
    image: () => inlineInput?.click(),
  };
  for (const btn of document.querySelectorAll('[data-md]')) {
    btn.addEventListener('click', () => actions[btn.dataset.md]?.());
  }

  // Write / Preview tabs. The preview is rendered by the server with the
  // exact same rules as the public site.
  const preview = document.querySelector('.editor-preview');
  for (const tab of document.querySelectorAll('.editor-tab')) {
    tab.addEventListener('click', async () => {
      const showPreview = tab.dataset.tab === 'preview';
      for (const t of document.querySelectorAll('.editor-tab')) {
        const active = t === tab;
        t.classList.toggle('is-active', active);
        t.setAttribute('aria-pressed', String(active));
      }
      textarea.hidden = showPreview;
      preview.hidden = !showPreview;
      if (!showPreview) return textarea.focus();
      preview.textContent = 'Loading preview…';
      try {
        const res = await fetch('/admin/preview', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': csrf },
          body: JSON.stringify({ body: textarea.value }),
          credentials: 'same-origin',
        });
        const json = await res.json();
        // Server output is Markdown rendered with raw HTML disabled.
        preview.innerHTML = json.success ? json.data.html || '<p><em>Nothing written yet.</em></p>' : '';
      } catch {
        preview.textContent = 'Preview unavailable. Check your connection.';
      }
      return undefined;
    });
  }
})();
