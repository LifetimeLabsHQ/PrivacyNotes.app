import { bindSwitcher } from './widgetParts.ts';
import { engineWords, parseQuickAdd, readWords } from '../src/quickAdd.ts';
import { toLocalIso, hhmm, parseDay, localeDateOrder } from '../src/localDate.ts';
import english from '../src/locales/en/quickAdd.json';

function quickAdd(box: HTMLElement) {
  const input = box.querySelector('input')!;
  const locale = box.dataset.locale!;
  const words = readWords(JSON.parse(box.dataset.words!), english.words);
  const engine = engineWords(locale, localeDateOrder(locale));
  const day = new Intl.DateTimeFormat(locale, { weekday: 'short', month: 'short', day: 'numeric', numberingSystem: 'latn' });
  const clock = new Intl.DateTimeFormat(locale, { hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZone: 'UTC', numberingSystem: 'latn' });
  const tokens = box.querySelector('.ex-tokens')!;
  const reset = box.querySelector('button')!;
  function update() {
    const now = new Date();
    const value = input.value.trim().replace(/^\+/, '');
    const result = parseQuickAdd(value, { words, engine, today: toLocalIso(now), now: hhmm(now) });
    tokens.replaceChildren(...result.parts.map(part => {
      const code = document.createElement('code');
      code.textContent = part.text;
      return code;
    }));
    const date = result.day && day.format(parseDay(result.day));
    const time = [result.time, result.timeEnd].filter(Boolean).map(value => clock.format(new Date('2000-01-01T' + value + 'Z'))).join(' – ');
    const title = document.createElement('b');
    title.dir = 'auto';
    title.textContent = result.title || (value ? box.dataset.untitled! : box.dataset.hint!);
    box.querySelector('output')!.replaceChildren(title, [date, time].filter(Boolean).join(' · '));
    reset.hidden = input.value === input.defaultValue;
  }
  input.addEventListener('input', update);
  reset.addEventListener('click', () => {
    input.value = input.defaultValue;
    input.focus({ preventScroll: true });
    update();
  });
  update();
}

function wireExamples() {
  for (const pick of document.querySelectorAll<HTMLAnchorElement>('.tour-pick')) {
    const tour = pick.closest('.tour')!;
    pick.setAttribute('role', 'button');
    pick.setAttribute('aria-pressed', String(pick.hasAttribute('aria-current')));
    pick.addEventListener('keydown', event => {
      if (event.key === ' ') {
        event.preventDefault();
        pick.click();
      }
    });
    pick.addEventListener('click', event => {
      if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      event.preventDefault();
      for (const other of tour.querySelectorAll('.tour-pick')) {
        other.setAttribute('aria-pressed', String(pick === other));
        document.getElementById(other.getAttribute('aria-controls')!)!.hidden = pick !== other;
        other.removeAttribute('aria-current');
      }
      pick.setAttribute('aria-current', 'true');
    });
  }

  for (const example of document.querySelectorAll<HTMLElement>('[data-example]:not([data-widget])')) {
    const results = example.querySelectorAll<HTMLElement>('.ex-results > div');
    const choose = bindSwitcher(example, index => {
      results.forEach((result, i) => { result.hidden = i !== index; });
    });
    const source = example.querySelector('select');
    if (source) source.addEventListener('change', () => choose(source.selectedIndex));
    const voice = example.querySelector<HTMLElement>('[data-voice]');
    const transcript = example.querySelector<HTMLElement>('[data-transcript]');
    if (voice && transcript) {
      const button = voice.querySelector('button')!;
      button.addEventListener('click', () => {
        voice.hidden = true;
        transcript.hidden = false;
        transcript.querySelector('textarea')!.focus({ preventScroll: true });
      });
      transcript.querySelector('button')!.addEventListener('click', () => {
        transcript.hidden = true;
        voice.hidden = false;
        button.focus({ preventScroll: true });
      });
    }
    const add = example.querySelector<HTMLElement>('.ex-add');
    if (add) quickAdd(add);
    const page = example.querySelector<HTMLElement>('.ex-page > div');
    if (page) {
      let rotation = -90;
      const output = example.querySelector('output')!;
      example.querySelector('button')!.addEventListener('click', () => {
        rotation = (rotation + 90) % 360;
        page.style.rotate = rotation + 'deg';
        output.value = output.dataset.angle!.replace('{{angle}}', String(rotation));
      });
    }
    const burn = example.querySelector<HTMLElement>('.ex-burn');
    if (burn) {
      let step = 0;
      const action = example.querySelector('button')!;
      const labels = [action.textContent, action.dataset.close, action.dataset.reset];
      action.addEventListener('click', () => {
        step = (step + 1) % burn.children.length;
        Array.from(burn.children).forEach((message, i) => message.toggleAttribute('hidden', i !== step));
        action.textContent = labels[step]!;
      });
    }
    const markdown = example.querySelector('pre');
    if (markdown) {
      const tasks = example.querySelectorAll<HTMLInputElement>('input[type=checkbox]');
      const heading = markdown.textContent.split('\n')[0];
      const refresh = () => {
        markdown.textContent = heading + '\n\n' + Array.from(tasks, task =>
          `- [${task.checked ? 'x' : ' '}] ${task.parentElement!.textContent.trim()}`).join('\n');
      };
      tasks.forEach(task => task.addEventListener('change', refresh));
      refresh();
    }
    const board = example.querySelector<HTMLElement>('.ex-board');
    if (!board) continue;
    for (const card of board.querySelectorAll('button')) {
      card.addEventListener('click', () => {
        const next = card.parentElement!.nextElementSibling ?? board.firstElementChild!;
        next.append(card);
        board.nextElementSibling!.textContent = board.dataset.moved!.replace(/\{\{(card|column)\}\}/g,
          (_, key) => key === 'card' ? card.textContent : next.querySelector('b')!.textContent);
        card.focus({ preventScroll: true });
      });
    }
  }
  const gallery = document.querySelector<HTMLButtonElement>('[data-ninja-shot]');
  if (gallery) gallery.addEventListener('click', () => window.pnLightbox!()(JSON.parse(gallery.dataset.shots!), 0, gallery));
  document.addEventListener('click', event => {
    const link = (event.target as Element).closest<HTMLAnchorElement>('[data-feature-shot]');
    if (!link || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    window.pnLightbox!()(JSON.parse(link.dataset.featureShot!), 0, link);
  });
}

function browse(root: HTMLElement) {
  const controls = root.querySelector<HTMLElement>('.feature-filters')!;
  const spotlight = root.querySelector<HTMLElement>('[data-spotlight]');
  const numbers = new Intl.NumberFormat(document.documentElement.lang);
  const input = controls.querySelector('input')!;
  const clearSearch = controls.querySelector<HTMLButtonElement>('.search-clear');
  const group = controls.querySelector('select')!;
  const tiers = controls.querySelectorAll<HTMLButtonElement>('[data-tier]');
  const threatButtons = controls.querySelectorAll<HTMLButtonElement>('[data-threat-filter]');
  const validThreats = new Set(Array.from(threatButtons, button => button.dataset.threatFilter!));
  const status = controls.querySelector<HTMLElement>('.filter-status')!;
  const output = status.querySelector('output')!;
  const empty = root.querySelector<HTMLElement>('.feature-empty')!;
  const desk = root.querySelector<HTMLElement>('.feature-desk')!;
  const wide = matchMedia('(min-width: 861px)');
  const searchAll = input.placeholder;
  const compact = input.dataset.compact!;
  const resizeSearch = () => { input.placeholder = input.clientWidth < 330 ? compact : searchAll; };
  const syncFilterHeight = () => {
    const h = Math.ceil(controls.getBoundingClientRect().height);
    if (h > 0) root.style.setProperty('--filters-h', h + 'px');
  };
  new ResizeObserver(resizeSearch).observe(input);
  new ResizeObserver(syncFilterHeight).observe(controls);
  const groups = Array.from(root.querySelectorAll<HTMLElement>('.feature-group'), section => {
    const heading = section.querySelector('h2')!;
    const name = heading.firstChild!.textContent!.trim();
    const items = Array.from(section.querySelectorAll<HTMLDetailsElement>(':scope > details'), row => {
      const threatText = Array.from(row.querySelectorAll('.feature-threat-mark, .feature-threat, .feature-threat-pill'), el => el.textContent.trim());
      return {
        row, panel: row.querySelector('article')!, summary: row.querySelector('summary')!,
        interactive: !!row.querySelector('[data-example]'),
        plan: row.querySelector<HTMLElement>('[data-plan]')!.dataset.plan!,
        threats: row.dataset.threats ? row.dataset.threats.split(' ') : [],
        standout: row.dataset.standout === '1',
        fields: [name, row.querySelector('.feature-name')!.textContent, row.querySelector('.feature-info > p')!.textContent, ...threatText],
      };
    });
    return { section, key: section.dataset.group, items, count: heading.querySelector('span')! };
  });
  type Item = (typeof groups)[number]['items'][number];
  const all = groups.flatMap(section => section.items);
  let active: Item | undefined;
  let plan = '';
  const initialThreat = new URLSearchParams(location.search).get('threat') ?? '';
  let threat = validThreats.has(initialThreat) ? initialThreat : '';

  function syncUrl(hash = '') {
    const params = new URLSearchParams(location.search);
    if (threat) params.set('threat', threat);
    else params.delete('threat');
    const qs = params.toString();
    history.replaceState(null, '', location.pathname + (qs ? '?' + qs : '') + hash);
  }

  // Move the actual example, so rotating a phone preserves edits and selection.
  function select(item?: Item) {
    if (active) {
      active.row.open = false;
      if (active.panel.parentNode !== active.row) active.row.append(active.panel);
    }
    active = item;
    if (item) {
      if (wide.matches) {
        desk.append(item.panel);
        desk.scrollTop = 0;
      }
      item.row.open = true;
    }
  }

  function filter() {
    const query = input.value.trim();
    const match = query && window.pnSearch.queryMatchesFields(query);
    const filtered = Boolean(query || group.value || plan || threat);
    let total = 0;
    for (const family of groups) {
      let count = 0;
      for (const item of family.items) {
        const topic = group.value === '@examples' ? item.interactive : !group.value || group.value === family.key;
        const threatMatch = !threat || (threat === 'standout' ? item.standout : item.threats.includes(threat));
        const matches = topic && threatMatch && (!plan || item.plan.includes(plan)) &&
          (!match || match(item.fields));
        item.row.hidden = !matches;
        if (matches) count++;
      }
      total += count;
      family.section.hidden = !count;
      family.count.textContent = numbers.format(count);
    }
    tiers.forEach(button => button.setAttribute('aria-pressed', String(button.dataset.tier === plan)));
    threatButtons.forEach(button => button.setAttribute('aria-pressed', String(button.dataset.threatFilter === threat)));
    if (spotlight) spotlight.hidden = filtered;
    if (clearSearch) clearSearch.hidden = !input.value;
    status.hidden = !filtered;
    output.value = output.dataset.results!.replace('{{shown}}', numbers.format(total));
    empty.hidden = total !== 0;
    if (!active || active.row.hidden) select(wide.matches ? all.find(item => !item.row.hidden) : undefined);
  }

  function change() {
    select();
    filter();
    const keepHash = location.hash && location.hash === '#' + active?.row.id ? location.hash : '';
    syncUrl(keepHash);
    if (controls.getBoundingClientRect().top < 0) controls.scrollIntoView({ behavior: 'instant' });
  }
  function reset() {
    input.value = group.value = plan = threat = '';
  }
  function reveal(targetId = location.hash.slice(1)) {
    const item = all.find(entry => entry.row.id === targetId);
    if (!item) return;
    if (item.row.hidden) {
      reset();
      filter();
      syncUrl('#' + item.row.id);
    }
    select(item);
    item.row.scrollIntoView({ behavior: 'instant', block: 'start' });
  }

  for (const item of all) {
    const { row, summary, panel } = item;
    summary.addEventListener('click', event => {
      event.preventDefault();
      select(!wide.matches && item === active ? undefined : item);
      syncUrl(active ? '#' + row.id : '');
      if (!wide.matches && active) {
        const bounds = row.getBoundingClientRect();
        if (bounds.top < controls.getBoundingClientRect().bottom || bounds.bottom > innerHeight) row.scrollIntoView({ block: 'start' });
      }
      if (wide.matches && event.detail === 0) panel.focus({ preventScroll: true });
    });
    panel.addEventListener('keydown', event => {
      if (event.key === 'Escape') summary.focus();
    });
    for (const pick of panel.querySelectorAll<HTMLButtonElement>('[data-pick-threat]')) {
      pick.addEventListener('click', () => {
        const next = pick.dataset.pickThreat!;
        if (!validThreats.has(next)) return;
        threat = threat === next ? '' : next;
        change();
      });
    }
  }

  for (const card of root.querySelectorAll<HTMLAnchorElement>('[data-spotlight-id]')) {
    card.addEventListener('click', event => {
      if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      event.preventDefault();
      const id = card.dataset.spotlightId!;
      reveal(id);
      syncUrl('#' + id);
    });
  }

  for (const link of document.querySelectorAll<HTMLAnchorElement>('[data-hero-filter]')) {
    link.addEventListener('click', event => {
      if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      event.preventDefault();
      reset();
      const mode = link.dataset.heroFilter;
      if (mode === 'examples') group.value = '@examples';
      else if (mode === 'free') plan = 'Free';
      change();
      controls.scrollIntoView({ behavior: 'instant' });
    });
  }

  for (const link of document.querySelectorAll<HTMLAnchorElement>('[data-hero-group]')) {
    link.addEventListener('click', event => {
      if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      event.preventDefault();
      reset();
      group.value = link.dataset.heroGroup!;
      change();
      controls.scrollIntoView({ behavior: 'instant' });
    });
  }

  input.addEventListener('input', change);
  input.addEventListener('keydown', event => {
    if (event.key === 'Escape' && input.value) {
      event.preventDefault();
      input.value = '';
      change();
    }
  });
  if (clearSearch) {
    clearSearch.addEventListener('click', () => {
      input.value = '';
      change();
      input.focus({ preventScroll: true });
    });
  }
  group.addEventListener('change', change);
  for (const button of tiers) button.addEventListener('click', () => {
    plan = button.dataset.tier!;
    change();
  });
  for (const button of threatButtons) button.addEventListener('click', () => {
    const next = button.dataset.threatFilter!;
    threat = threat === next && next !== '' ? '' : next;
    change();
  });
  status.querySelector('button')!.addEventListener('click', () => {
    reset();
    change();
    input.focus({ preventScroll: true });
  });
  document.addEventListener('keydown', event => {
    if (event.key === '/' && !event.ctrlKey && !event.metaKey && !event.altKey &&
      !(event.target as Element).closest('input, textarea, select, [contenteditable]')) {
      event.preventDefault();
      input.focus();
    }
  });
  wide.addEventListener('change', () => {
    select(active);
    filter();
  });
  controls.hidden = false;
  root.classList.add('interactive');
  syncFilterHeight();
  filter();
  reveal();
  addEventListener('hashchange', () => reveal());
}

function wireTemplatesCatalog(root: HTMLElement) {
  root.addEventListener('click', async event => {
    const target = event.target as Element;
    const spoiler = target.closest<HTMLElement>('.pn-spoiler');
    if (spoiler) {
      spoiler.dataset.revealed = spoiler.dataset.revealed === '1' ? '0' : '1';
      return;
    }
    const modeBtn = target.closest<HTMLButtonElement>('[data-tpl-mode]');
    if (modeBtn) {
      const sheet = document.getElementById(modeBtn.dataset.sheet!);
      const raw = document.getElementById(modeBtn.dataset.raw!);
      if (!sheet || !raw) return;
      const isRaw = modeBtn.dataset.tplMode === 'raw';
      sheet.hidden = isRaw;
      raw.hidden = !isRaw;
      const group = modeBtn.parentElement;
      if (group) {
        for (const btn of group.querySelectorAll<HTMLButtonElement>('[data-tpl-mode]')) {
          btn.setAttribute('aria-pressed', String(btn === modeBtn));
        }
      }
      return;
    }
    const copyBtn = target.closest<HTMLButtonElement>('[data-copy-md]');
    if (copyBtn) {
      const raw = document.getElementById(copyBtn.dataset.copyMd!);
      if (!raw?.textContent) return;
      try {
        await navigator.clipboard.writeText(raw.textContent);
        const label = copyBtn.querySelector('span');
        if (label) {
          const prev = copyBtn.dataset.prevLabel ?? (label.textContent ?? '');
          copyBtn.dataset.prevLabel = prev;
          label.textContent = document.body.dataset.copied || 'Copied';
          const restore = () => {
            label.textContent = prev;
            copyBtn.removeEventListener('blur', restore);
            copyBtn.removeEventListener('mouseleave', restore);
          };
          copyBtn.addEventListener('blur', restore, { once: true });
          copyBtn.addEventListener('mouseleave', restore, { once: true });
        }
      } catch { /* Clipboard unavailable in restricted contexts. */ }
      return;
    }
    const dlBtn = target.closest<HTMLButtonElement>('[data-download-md]');
    if (dlBtn) {
      const raw = document.getElementById(dlBtn.dataset.downloadMd!);
      if (!raw?.textContent) return;
      const a = document.createElement('a');
      a.href = 'data:text/markdown;charset=utf-8,' + encodeURIComponent(raw.textContent);
      a.download = dlBtn.dataset.filename || 'template.md';
      a.click();
    }
  });
}

declare global {
  interface Window {
    pnSearch: typeof import('../src/textMatch.ts');
  }
}
wireExamples();
const catalog = document.querySelector<HTMLElement>('[data-catalog]');
if (catalog) {
  browse(catalog);
  if (catalog.hasAttribute('data-templates-catalog')) wireTemplatesCatalog(catalog);
}
