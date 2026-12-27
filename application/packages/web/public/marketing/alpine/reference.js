(() => {
  'use strict';
  const find = (selector, parent = document) => parent.querySelector(selector);
  const all = (selector, parent = document) => [...parent.querySelectorAll(selector)];
  const current = (list, selected) => {
    for (const link of list) {
      if (link.hash === '#' + selected) link.setAttribute('aria-current', 'location');
      else link.removeAttribute('aria-current');
    }
  };

  // Keep links and text available if the browser declines clipboard access.
  for (const button of all('[data-copy]')) button.hidden = false;
  document.addEventListener('click', async event => {
    const button = event.target.closest('[data-copy]');
    if (!button || button.classList.contains('done')) return;
    const value = button.dataset.copy || find(button.dataset.source).innerText;
    const label = find('span', button);
    const original = label.textContent;
    try {
      await navigator.clipboard.writeText(value);
      button.classList.add('done');
      label.textContent = document.body.dataset.copied;
      setTimeout(() => {
        label.textContent = original;
        button.classList.remove('done');
      }, 1600);
    } catch {
      window.prompt(document.body.dataset.copyText, value);
    }
  });

  const recommendation = find('[data-recommend]');
  if (recommendation) {
    const ua = navigator.userAgent;
    const platform = /Android/.test(ua) ? 'Android, Google Play'
      : /iPad|iPhone/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1) ? 'iPhone and iPad'
      : /Windows/.test(ua) ? 'Windows' : /Macintosh/.test(ua) ? 'macOS' : '';
    const row = find('[data-platform="' + platform + '"]');
    if (row) {
      recommendation.href = find('.btn', row).href;
      find('span', recommendation).textContent = row.dataset.get;
      row.classList.add('recommended');
    } else if (/Linux/.test(ua)) {
      find('span', recommendation).textContent = recommendation.dataset.linux;
    }
  }

  if (find('[data-zoom]')) {
    const open = window.pnLightbox();
    document.addEventListener('click', event => {
      const trigger = event.target.closest('[data-zoom]');
      if (!trigger || event.metaKey || event.ctrlKey || event.shiftKey) return;
      event.preventDefault();
      const links = all('[data-zoom]', trigger.closest('.release, .assets')).filter(link => link.getClientRects().length);
      const shots = links.map(link => {
        const image = all('img', link).find(img => img.getClientRects().length);
        return { src: link.closest('.press-shot') ? link.href : image.src, alt: image.alt, el: link };
      });
      open(shots, links.indexOf(trigger), trigger);
    });
  }

  const sheet = find('.shortcuts .sheet');
  if (sheet) {
    // static-pages.js resolves the platform and deep links for both designs.
    for (const radio of all('.shortcuts input[type=radio]')) {
      const key = radio.name === 'os' ? 'hkOs' : 'hkApp';
      radio.checked = radio.value === sheet.dataset[key];
      radio.addEventListener('change', () => { sheet.dataset[key] = radio.value; });
    }
    find('[data-print]').addEventListener('click', () => window.print());
  }

  const night = find('#night');
  if (night) {
    const system = matchMedia('(prefers-color-scheme: dark)');
    const preferredDark = () => document.documentElement.dataset.theme
      ? document.documentElement.dataset.theme === 'dark'
      : system.matches;
    const selectTheme = () => { find(preferredDark() ? '#night' : '#day').checked = true; };
    selectTheme();
    system.addEventListener('change', () => {
      if (!document.documentElement.dataset.theme) selectTheme();
    });
    new MutationObserver(selectTheme).observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
  }

  const progress = find('.check-progress');
  if (progress) {
    const boxes = all('.steps input');
    const completed = find('output span', progress);
    const update = () => {
      const done = boxes.filter(box => box.checked).length;
      find('progress', progress).value = done;
      completed.textContent = done.toLocaleString(document.documentElement.lang);
      find('[data-uncheck]', progress).disabled = !done;
    };
    boxes.forEach(box => box.addEventListener('change', update));
    find('[data-uncheck]', progress).addEventListener('click', () => {
      boxes.forEach(box => { box.checked = false; });
      update();
    });
    update();
  }

  const normalize = term => term.toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '');
  for (const root of all('[data-filter]')) {
    const input = find('input[type=search]', root);
    if (root.dataset.filter === 'licenses') {
      for (const group of all('.lic', root)) {
        group.dataset.group = '';
        const label = find('h2', group).textContent;
        for (const entry of all('.lp, .crates li', group)) {
          const title = find('summary', entry) || entry;
          entry.dataset.q = label + ' ' + title.textContent;
        }
      }
    }
    const rows = all('[data-q]', root).map(row => [row, normalize(row.dataset.q)]);
    const groups = all('[data-group]', root);
    const filters = all('[data-kind]', root);
    const kindSelect = filters.length ? document.createElement('select') : null;
    if (kindSelect) {
      kindSelect.className = 'jump-select';
      kindSelect.setAttribute('aria-label', filters[0].parentElement.getAttribute('aria-label'));
      for (const button of filters) kindSelect.add(new Option(button.textContent.trim(), button.dataset.kind));
      filters[0].parentElement.after(kindSelect);
      kindSelect.addEventListener('change', () => { kind = kindSelect.value; run(); });
    }
    const maker = find('[data-maker]', root);
    const color = find('[data-color]', root);
    const order = find('[data-order]', root);
    const grid = find('.tgrid', root);
    const count = find('[data-count]', root);
    const resultForms = JSON.parse(document.body.dataset.results);
    const plural = new Intl.PluralRules(document.documentElement.lang);
    const numbers = new Intl.NumberFormat(document.documentElement.lang);
    const topics = all('[data-topic]', root);
    const select = find('[data-topic-select]', root);
    const months = all('[data-month]', root);
    const archive = all('a[href^="#m-"]', root);
    const monthSelect = find('[data-month-select]', root);
    const openMonths = new Set();

    const params = new URLSearchParams(location.search);
    let kind = filters.find(b => b.dataset.kind === params.get('t'))?.dataset.kind ?? 'all';
    let monthKey = archive.find(a => a.hash === '#m-' + params.get('m'))?.hash.slice(1);
    const topicSections = topics.map(a => document.getElementById(a.hash.slice(1))).filter(Boolean);

    function run() {
      const terms = normalize(input.value).trim().split(/\s+/).filter(Boolean);
      const match = input.value.trim() && window.pnSearch?.textMatcher(input.value.trim());
      const active = terms.length > 0 || kind !== 'all' || !!monthKey || (grid && (maker.value !== 'all' || color.value !== 'all'));
      let total = 0;
      for (const [row, text] of rows) {
        const matches = grid
          ? (maker.value === 'all' || row.dataset.by === maker.value) && (color.value === 'all' || row.dataset.mode === color.value)
          : kind === 'all' || (row.dataset.k || '').split(' ').includes(kind);
        row.hidden = (monthKey && row.closest('[id^=m-]')?.id !== monthKey) || !matches || !(match ? match(row.dataset.q) : terms.every(word => text.includes(word)));
        if (!row.hidden) total++;
      }
      for (const group of groups) {
        group.hidden = active ? !find('[data-q]:not([hidden])', group) : false;
      }
      if (root.dataset.filter === 'licenses') {
        for (const link of all('.rail a', root)) link.hidden = document.getElementById(link.hash.slice(1)).hidden;
      }
      if (topics.length) {
        find('[data-featured]', root).hidden = active;
        find('[data-import-link]', root).hidden = active;
        if (active) {
          current(topics, '');
          select.value = '';
        } else {
          highlightTopic();
        }
      }
      for (const month of months) month.open = active ? !month.hidden : openMonths.has(month);
      for (const link of archive) {
        const target = document.getElementById(link.hash.slice(1));
        link.hidden = target.hidden;
        monthSelect.querySelector(`[value="${target.id}"]`).disabled = target.hidden;
      }
      if (grid) grid.classList.toggle('newest', order.value === 'new');
      if (archive.length) highlightMonth();
      if (kindSelect) kindSelect.value = kind;
      filters.forEach(button => button.setAttribute('aria-pressed', String(button.dataset.kind === kind)));
      count.parentElement.hidden = !active;
      count.textContent = total
        ? resultForms[plural.select(total)].replace('{{formatted}}', numbers.format(total))
        : document.body.dataset.noResults;
    }

    function highlightTopic() {
      const shown = topicSections.filter(section => !section.hidden);
      const picked = shown.filter(section => section.getBoundingClientRect().top < 135).at(-1) || shown[0];
      const id = picked?.id ?? 'faq';
      current(topics, id);
      select.value = id;
    }

    function highlightMonth() {
      const shown = archive.filter(link => !link.hidden);
      const picked = shown.filter(link => document.getElementById(link.hash.slice(1)).getBoundingClientRect().top < 135).at(-1) || shown[0];
      const id = picked?.hash.slice(1) ?? '';
      current(archive, id);
      monthSelect.value = id;
    }

    function jump(hash, scroll) {
      const target = document.getElementById(hash.slice(1));
      const month = target?.closest('[data-month]');

      if (month) openMonths.add(month);
      if (topics.length && target?.matches('details[data-q]')) target.open = true;
      if (target?.matches('.release')) { input.value = ''; kind = 'all'; monthKey = null; }
      run();
      if (scroll && target && !target.matches('.tc')) target.scrollIntoView({ block: 'start' });
    }

    function reset() {
      kind = 'all'; monthKey = null;
      if (grid) maker.value = color.value = 'all';
      input.value = '';
      run();
    }
    if (archive.length) {
      let queued = false;
      addEventListener('scroll', () => {
        if (!queued) requestAnimationFrame(() => { highlightMonth(); queued = false; });
        queued = true;
      }, { passive: true });
      for (const month of months) {
        find('summary', month).addEventListener('click', () => {
          if (month.open) openMonths.delete(month);
          else openMonths.add(month);
        });
      }
      monthSelect.addEventListener('change', () => { location.hash = monthSelect.value; });
      archive.forEach(a => a.addEventListener('click', () => jump(a.hash, false)));
    }
    if (topics.length) {
      let queued = false;
      addEventListener('scroll', () => {
        if (input.value.trim()) return;
        if (!queued) requestAnimationFrame(() => { highlightTopic(); queued = false; });
        queued = true;
      }, { passive: true });
      function showTopic(hash) {
        input.value = '';
        if (hash !== location.hash) {
          try { history.pushState(null, '', hash); }
          catch { location.hash = hash; }
        }
        jump(hash, true);
        const id = hash.slice(1);
        current(topics, id);
        select.value = id;
      }
      select.addEventListener('change', () => showTopic('#' + select.value));
      for (const a of [...topics, find('[data-import-link]', root)]) {
        a.addEventListener('click', e => {
          if (e.ctrlKey || e.metaKey || e.shiftKey) return;
          e.preventDefault();
          showTopic(a.hash);
        });
      }
    }
    if (!grid) addEventListener('hashchange', () => {
      if (topics.length) input.value = '';
      jump(location.hash, true);
    });
    input.addEventListener('input', run);
    document.addEventListener('keydown', e => {
      if (e.ctrlKey || e.metaKey || e.altKey || find('.cl-lb:not([hidden])')) return;
      if (e.key === '/' && !/INPUT|TEXTAREA|SELECT/.test(e.target.tagName)) {
        e.preventDefault();
        input.focus();
      }
      if (e.key === 'Escape' && document.activeElement === input) { input.value = ''; run(); }
    });
    filters.forEach(button => button.addEventListener('click', () => { kind = button.dataset.kind; run(); }));
    if (grid) for (const control of [maker, color, order]) control.addEventListener('change', run);
    find('[data-reset]', root).addEventListener('click', () => { reset(); input.focus(); });
    input.value = new URLSearchParams(location.search).get('q') ?? '';
    jump(location.hash, Boolean(location.hash));
  }
})();
