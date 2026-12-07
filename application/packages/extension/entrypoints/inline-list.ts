/**
 * Sandboxed inline autofill dropdown UI (classic IIFE, zero React, origin: null).
 *
 * Renders matching logins, live 2FA codes with circular countdown rings,
 * generated passwords with Regenerate + Save login, locked unlock card, and
 * 0-match empty card. Enforces `event.isTrusted` and `guardUntilMs` (350 ms)
 * on every pointer activation, never injects raw HTML, and supports full
 * keyboard navigation.
 * Spec: docs/internal/specs/inline-autofill-menu.md (sections 2.3, 6.2, 7 and 8.1)
 */
import { buildBrandSvg, svgEl, type InlineListRender, type InlineLoginItem, type InlineTotpItem, type PasswordSegment } from '../src/inlineTypes';

function makeEyeIcon(): SVGElement {
  const svg = svgEl('svg', { viewBox: '0 0 20 20', width: '15', height: '15', fill: 'none', 'aria-hidden': 'true' });
  svg.appendChild(
    svgEl('path', {
      d: 'M1.8 10s2.9-5.2 8.2-5.2S18.2 10 18.2 10s-2.9 5.2-8.2 5.2S1.8 10 1.8 10Z',
      stroke: 'currentColor',
      'stroke-width': '1.5',
      'stroke-linejoin': 'round',
    }),
  );
  svg.appendChild(svgEl('circle', { cx: '10', cy: '10', r: '2.4', stroke: 'currentColor', 'stroke-width': '1.5' }));
  return svg;
}

function makeRefreshIcon(): SVGElement {
  const svg = svgEl('svg', { viewBox: '0 0 20 20', width: '14', height: '14', fill: 'none', 'aria-hidden': 'true' });
  svg.appendChild(
    svgEl('path', {
      d: 'M16.5 10a6.5 6.5 0 1 1-1.6-4.3M16.5 3.5v3.2h-3.2',
      stroke: 'currentColor',
      'stroke-width': '1.6',
      'stroke-linecap': 'round',
      'stroke-linejoin': 'round',
    }),
  );
  return svg;
}

function makePlusIcon(): SVGElement {
  const svg = svgEl('svg', { viewBox: '0 0 16 16', width: '13', height: '13', fill: 'none', 'aria-hidden': 'true' });
  svg.appendChild(svgEl('path', { d: 'M8 3.2v9.6M3.2 8h9.6', stroke: 'currentColor', 'stroke-width': '1.8', 'stroke-linecap': 'round' }));
  return svg;
}

function makeTile(faviconUrl: string | null, letter: string): HTMLDivElement {
  const tile = document.createElement('div');
  tile.className = 'pn-tile';
  tile.textContent = letter;
  if (faviconUrl && faviconUrl.startsWith('https://privacynotes.app/')) {
    const img = document.createElement('img');
    img.src = faviconUrl;
    img.alt = '';
    img.referrerPolicy = 'no-referrer';
    img.addEventListener('load', () => {
      tile.textContent = '';
      tile.appendChild(img);
    });
    img.addEventListener('error', () => {
      img.remove();
    });
  }
  return tile;
}

function makeTotpRing(remainingSec: number, period: number): HTMLDivElement {
  const wrap = document.createElement('div');
  wrap.className = `pn-ring-wrap${remainingSec <= 5 ? ' is-low' : ''}`;
  const r = 9.5;
  const circ = 2 * Math.PI * r;
  const ratio = Math.max(0, Math.min(1, remainingSec / Math.max(1, period)));
  const svg = svgEl('svg', { viewBox: '0 0 24 24', class: 'pn-ring-svg', 'aria-hidden': 'true' });
  svg.appendChild(svgEl('circle', { cx: '12', cy: '12', r: String(r), class: 'pn-ring-track' }));
  svg.appendChild(
    svgEl('circle', {
      cx: '12',
      cy: '12',
      r: String(r),
      class: 'pn-ring-fill',
      'stroke-dasharray': circ.toFixed(2),
      'stroke-dashoffset': (circ * (1 - ratio)).toFixed(2),
    }),
  );
  const sec = document.createElement('span');
  sec.className = 'pn-ring-sec';
  sec.textContent = String(remainingSec);
  wrap.append(svg, sec);
  return wrap;
}

interface SelectableEntry {
  rowEl: HTMLElement;
  activateMain: () => void;
  viewBtn?: HTMLButtonElement;
  activateView?: () => void;
}

export default defineUnlistedScript(() => {
  const root = document.getElementById('root');
  if (!root) return;

  let token = '';
  let current: InlineListRender | null = null;
  let activeIndex = -1;
  let focusViewBtn = false;
  let entries: SelectableEntry[] = [];
  let ro: ResizeObserver | null = null;

  const send = (payload: Record<string, unknown>) => {
    if (!token) return;
    window.parent.postMessage({ ...payload, token }, '*');
  };

  const guardBlocksPointer = (): boolean => {
    if (!current) return true;
    return Date.now() < current.guardUntilMs;
  };

  // Track pointer over/down so the host blur timer never closes the list mid-click.
  document.addEventListener('mouseenter', () => send({ cmd: 'pointerState', over: true }));
  document.addEventListener('mouseleave', () => send({ cmd: 'pointerState', over: false, down: false }));
  document.addEventListener('mousedown', (e) => {
    if (!e.isTrusted) return;
    e.preventDefault();
    send({ cmd: 'pointerState', over: true, down: true });
  });
  document.addEventListener('mouseup', () => send({ cmd: 'pointerState', over: true, down: false }));

  function updateHighlight(): void {
    entries.forEach((entry, i) => {
      const active = i === activeIndex;
      entry.rowEl.classList.toggle('is-active', active);
      entry.rowEl.setAttribute('aria-selected', active ? 'true' : 'false');
      if (entry.viewBtn) {
        entry.viewBtn.classList.toggle('is-focused', active && focusViewBtn);
      }
      if (active) {
        entry.rowEl.scrollIntoView({ block: 'nearest' });
      }
    });
  }

  function stepHighlight(delta: number): void {
    if (!entries.length) return;
    focusViewBtn = false;
    if (activeIndex < 0) {
      activeIndex = delta > 0 ? 0 : entries.length - 1;
    } else {
      activeIndex = (activeIndex + delta + entries.length) % entries.length;
    }
    updateHighlight();
  }

  window.addEventListener('keydown', (e) => {
    if (!e.isTrusted || !current) return;
    const rtl = current.dir === 'rtl';
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      stepHighlight(1);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      stepHighlight(-1);
    } else if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
      const cur = entries[activeIndex];
      if (!cur?.viewBtn) return;
      e.preventDefault();
      const towardView = rtl ? e.key === 'ArrowLeft' : e.key === 'ArrowRight';
      focusViewBtn = towardView;
      updateHighlight();
    } else if (e.key === 'Enter' || e.key === ' ') {
      const cur = entries[activeIndex] ?? entries[0];
      if (!cur) return;
      e.preventDefault();
      // Keyboard Enter after deliberate navigation bypasses pointer click guard.
      if (focusViewBtn && cur.activateView) cur.activateView();
      else cur.activateMain();
    } else if (e.key === 'Escape') {
      e.preventDefault();
      send({ cmd: 'closeList', refocus: true });
    } else if (e.key === 'Tab') {
      e.preventDefault();
      send({ cmd: 'redirectFocus', direction: e.shiftKey ? 'prev' : 'next' });
    }
  });

  function renderLoginRow(item: InlineLoginItem, viewLabel: string, rowKeys?: string): HTMLElement {
    const row = document.createElement('div');
    row.className = 'pn-row';
    row.setAttribute('role', 'option');
    row.setAttribute('aria-selected', 'false');

    const mainBtn = document.createElement('button');
    mainBtn.type = 'button';
    mainBtn.className = 'pn-row-main';
    mainBtn.tabIndex = -1;

    const tile = makeTile(item.faviconUrl, item.letter);
    const text = document.createElement('div');
    text.className = 'pn-row-text';
    const nameEl = document.createElement('div');
    nameEl.className = 'pn-row-name';
    nameEl.textContent = item.name;
    text.appendChild(nameEl);

    if (item.username) {
      const subEl = document.createElement('div');
      subEl.className = 'pn-row-sub';
      subEl.textContent = item.username;
      text.appendChild(subEl);
    }
    if (item.savedFor) {
      const metaEl = document.createElement('div');
      metaEl.className = 'pn-row-meta';
      metaEl.textContent = item.savedFor;
      text.appendChild(metaEl);
    }

    mainBtn.append(tile, text);
    if (rowKeys) {
      const kbd = document.createElement('kbd');
      kbd.className = 'pn-kbd';
      kbd.setAttribute('aria-hidden', 'true');
      kbd.textContent = rowKeys;
      mainBtn.appendChild(kbd);
    }

    const activateMain = () => send({ cmd: 'fillLogin', itemId: item.itemId });
    mainBtn.addEventListener('click', (e) => {
      if (!e.isTrusted || guardBlocksPointer()) return;
      e.preventDefault();
      activateMain();
    });

    const dirArrow = document.documentElement.dir === 'rtl' ? '←' : '→';
    const viewBtn = document.createElement('button');
    viewBtn.type = 'button';
    viewBtn.className = 'pn-view-btn pn-tip';
    viewBtn.tabIndex = -1;
    viewBtn.dataset.tip = `${viewLabel} (${dirArrow})`;
    viewBtn.setAttribute('aria-label', `${viewLabel}: ${item.name}`);
    viewBtn.appendChild(makeEyeIcon());

    const activateView = () => send({ cmd: 'openViewItem', itemId: item.itemId });
    viewBtn.addEventListener('click', (e) => {
      if (!e.isTrusted || guardBlocksPointer()) return;
      e.preventDefault();
      e.stopPropagation();
      activateView();
    });

    row.append(mainBtn, viewBtn);
    const idx = entries.length;
    row.addEventListener('mouseenter', () => {
      activeIndex = idx;
      focusViewBtn = false;
      updateHighlight();
    });
    entries.push({ rowEl: row, activateMain, viewBtn, activateView });
    return row;
  }

  function renderTotpRow(item: InlineTotpItem): HTMLElement {
    const row = document.createElement('div');
    row.className = 'pn-row';
    row.setAttribute('role', 'option');
    row.setAttribute('aria-selected', 'false');

    const mainBtn = document.createElement('button');
    mainBtn.type = 'button';
    mainBtn.className = 'pn-row-main';
    mainBtn.tabIndex = -1;

    const tile = makeTile(item.faviconUrl, item.letter);
    const text = document.createElement('div');
    text.className = 'pn-row-text';
    const nameEl = document.createElement('div');
    nameEl.className = 'pn-row-name';
    nameEl.textContent = item.username ? `${item.name} · ${item.username}` : item.name;
    const codeEl = document.createElement('div');
    codeEl.className = 'pn-totp-code';
    codeEl.dir = 'ltr';
    codeEl.textContent = item.code;
    text.append(nameEl, codeEl);

    mainBtn.append(tile, text, makeTotpRing(item.remainingSec, item.period));

    const activateMain = () => send({ cmd: 'fillTotp', itemId: item.itemId });
    mainBtn.addEventListener('click', (e) => {
      if (!e.isTrusted || guardBlocksPointer()) return;
      e.preventDefault();
      activateMain();
    });

    row.appendChild(mainBtn);
    const idx = entries.length;
    row.addEventListener('mouseenter', () => {
      activeIndex = idx;
      focusViewBtn = false;
      updateHighlight();
    });
    entries.push({ rowEl: row, activateMain });
    return row;
  }

  function renderPasswordSegments(segments: readonly PasswordSegment[]): HTMLDivElement {
    const box = document.createElement('div');
    box.className = 'pn-pw-box';
    for (const seg of segments) {
      const span = document.createElement('span');
      if (seg.cls !== 'plain') span.className = `pn-pw-${seg.cls}`;
      span.textContent = seg.text;
      box.appendChild(span);
    }
    return box;
  }

  function render(data: InlineListRender): void {
    const prevMode = current?.mode;
    current = data;
    document.documentElement.dataset.theme = data.theme;
    document.documentElement.dir = data.dir;

    entries = [];
    if (prevMode !== data.mode) {
      activeIndex = -1;
      focusViewBtn = false;
    }

    const shell = document.createElement('div');
    shell.className = 'pn-list-shell';
    shell.setAttribute('role', data.mode === 'logins' || data.mode === 'totp' ? 'listbox' : 'menu');
    shell.setAttribute('aria-label', data.labels.listLabel);

    if (data.insecureHttp) {
      const warn = document.createElement('div');
      warn.className = 'pn-http-banner';
      warn.textContent = data.labels.httpWarning;
      shell.appendChild(warn);
    }

    if (data.mode === 'locked') {
      const card = document.createElement('div');
      card.className = 'pn-card';
      const head = document.createElement('div');
      head.className = 'pn-card-row';
      head.appendChild(buildBrandSvg(true, 22));
      const title = document.createElement('div');
      title.className = 'pn-card-title';
      title.textContent = data.labels.lockedTitle;
      head.appendChild(title);

      const unlockBtn = document.createElement('button');
      unlockBtn.type = 'button';
      unlockBtn.className = 'pn-primary-btn';
      unlockBtn.textContent = data.labels.unlockAction;
      const activateUnlock = () => send({ cmd: 'openUnlock' });
      unlockBtn.addEventListener('click', (e) => {
        if (!e.isTrusted || guardBlocksPointer()) return;
        e.preventDefault();
        activateUnlock();
      });
      entries.push({ rowEl: unlockBtn, activateMain: activateUnlock });

      card.append(head, unlockBtn);
      shell.appendChild(card);
    } else if (data.mode === 'logins') {
      if (data.items.length > 0) {
        const list = document.createElement('div');
        list.className = 'pn-items';
        let showedKey = false;
        for (const item of data.items) {
          const showKeyHere = !showedKey && item.tier >= 2 && Boolean(data.fillKeys);
          if (showKeyHere) showedKey = true;
          list.appendChild(renderLoginRow(item, data.labels.viewItem, showKeyHere ? data.fillKeys : undefined));
        }
        shell.appendChild(list);
      } else {
        const empty = document.createElement('div');
        empty.className = 'pn-card';
        const title = document.createElement('div');
        title.className = 'pn-row-sub';
        title.textContent = data.labels.emptyTitle;
        empty.appendChild(title);
        shell.appendChild(empty);
      }

      const footer = document.createElement('div');
      footer.className = 'pn-footer';
      const addBtn = document.createElement('button');
      addBtn.type = 'button';
      addBtn.className = 'pn-footer-btn';
      addBtn.append(makePlusIcon(), document.createTextNode(data.labels.addLogin));
      if (data.addLoginKeys) {
        const kbd = document.createElement('kbd');
        kbd.className = 'pn-kbd';
        kbd.setAttribute('aria-hidden', 'true');
        kbd.textContent = data.addLoginKeys;
        addBtn.appendChild(kbd);
      }
      const activateAdd = () => send({ cmd: 'openAddLogin', saveGenerated: false });
      addBtn.addEventListener('click', (e) => {
        if (!e.isTrusted || guardBlocksPointer()) return;
        e.preventDefault();
        activateAdd();
      });
      entries.push({ rowEl: addBtn, activateMain: activateAdd });
      footer.appendChild(addBtn);
      shell.appendChild(footer);
    } else if (data.mode === 'totp') {
      const list = document.createElement('div');
      list.className = 'pn-items';
      for (const item of data.items) {
        list.appendChild(renderTotpRow(item));
      }
      shell.appendChild(list);
    } else if (data.mode === 'generate') {
      const card = document.createElement('div');
      card.className = 'pn-card';
      const eyebrow = document.createElement('div');
      eyebrow.className = 'pn-eyebrow';
      eyebrow.textContent = data.labels.suggestedPassword;

      const pwBox = renderPasswordSegments(data.segments);

      const actions = document.createElement('div');
      actions.className = 'pn-actions';
      const fillBtn = document.createElement('button');
      fillBtn.type = 'button';
      fillBtn.className = 'pn-primary-btn';
      fillBtn.textContent = data.labels.fillPassword;
      const activateFill = () => send({ cmd: 'fillGenerated' });
      fillBtn.addEventListener('click', (e) => {
        if (!e.isTrusted || guardBlocksPointer()) return;
        e.preventDefault();
        activateFill();
      });
      entries.push({ rowEl: fillBtn, activateMain: activateFill });

      const regenBtn = document.createElement('button');
      regenBtn.type = 'button';
      regenBtn.className = 'pn-secondary-btn pn-tip';
      regenBtn.dataset.tip = data.labels.regenerate;
      regenBtn.setAttribute('aria-label', data.labels.regenerate);
      regenBtn.appendChild(makeRefreshIcon());
      regenBtn.addEventListener('click', (e) => {
        if (!e.isTrusted || guardBlocksPointer()) return;
        e.preventDefault();
        send({ cmd: 'regeneratePassword' });
      });

      actions.append(fillBtn, regenBtn);
      card.append(eyebrow, pwBox, actions);
      shell.appendChild(card);

      if (data.canSaveLogin) {
        const footer = document.createElement('div');
        footer.className = 'pn-footer';
        const saveBtn = document.createElement('button');
        saveBtn.type = 'button';
        saveBtn.className = 'pn-footer-btn';
        saveBtn.append(makePlusIcon(), document.createTextNode(data.labels.saveGenerated));
        if (data.addLoginKeys) {
          const kbd = document.createElement('kbd');
          kbd.className = 'pn-kbd';
          kbd.setAttribute('aria-hidden', 'true');
          kbd.textContent = data.addLoginKeys;
          saveBtn.appendChild(kbd);
        }
        const activateSave = () => send({ cmd: 'openAddLogin', saveGenerated: true });
        saveBtn.addEventListener('click', (e) => {
          if (!e.isTrusted || guardBlocksPointer()) return;
          e.preventDefault();
          activateSave();
        });
        entries.push({ rowEl: saveBtn, activateMain: activateSave });
        footer.appendChild(saveBtn);
        shell.appendChild(footer);
      }
    }

    if (!root) return;
    root.replaceChildren(shell);
    if (activeIndex >= entries.length) activeIndex = entries.length - 1;
    updateHighlight();

    const reportHeight = () => {
      const h = Math.ceil(shell.getBoundingClientRect().height);
      if (h > 0) send({ cmd: 'resizeList', height: h });
    };
    reportHeight();
    requestAnimationFrame(reportHeight);
    ro?.disconnect();
    if (typeof ResizeObserver === 'function') {
      ro = new ResizeObserver(reportHeight);
      ro.observe(shell);
    }
  }

  window.addEventListener('message', (event) => {
    if (event.source !== window.parent) return;
    const msg = event.data as { type?: string; token?: string; data?: InlineListRender; key?: 'ArrowDown' | 'ArrowUp' | 'Escape' } | null;
    if (!msg || typeof msg !== 'object') return;
    if (msg.type === 'init' && typeof msg.token === 'string') {
      token = msg.token;
      return;
    }
    if (msg.type === 'render' && msg.data) {
      render(msg.data);
    } else if (msg.type === 'key' && msg.key) {
      if (msg.key === 'ArrowDown') stepHighlight(1);
      else if (msg.key === 'ArrowUp') stepHighlight(-1);
      else if (msg.key === 'Escape') send({ cmd: 'closeList', refocus: true });
    }
  });

  window.parent.postMessage({ pnInnerReady: true }, '*');
});
