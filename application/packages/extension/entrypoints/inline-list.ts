/**
 * Sandboxed inline autofill dropdown UI (classic IIFE, zero React, origin:
 * null). Enforces `event.isTrusted` and `guardUntilMs` (350 ms) on every
 * pointer activation and never injects raw HTML.
 */
import {
  buildBrandSvg,
  spacePicker,
  svgEl,
  type InlineCardItem,
  type InlineIdentityItem,
  type InlineListRender,
  type InlineLoginItem,
  type InlinePasskeyItem,
  type InlineTotpItem,
  type PasswordSegment,
} from '../src/inlineTypes';
import logos from '@web/looks/logos/providers.gen.json';
import { INLINE_CLICK_GUARD_MS, sandboxParent } from '../src/inlineSecurity';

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

function makePasskeyIcon(): SVGElement {
  const svg = svgEl('svg', { viewBox: '0 0 20 20', width: '15', height: '15', fill: 'none', 'aria-hidden': 'true' });
  svg.appendChild(svgEl('circle', { cx: '7.5', cy: '7', r: '3.2', stroke: 'currentColor', 'stroke-width': '1.6' }));
  svg.appendChild(svgEl('path', { d: 'M2.5 16.5c.6-2.9 2.7-4.5 5-4.5s4.4 1.6 5 4.5', stroke: 'currentColor', 'stroke-width': '1.6', 'stroke-linecap': 'round' }));
  svg.appendChild(svgEl('circle', { cx: '14.8', cy: '7.8', r: '2.1', stroke: 'currentColor', 'stroke-width': '1.5' }));
  svg.appendChild(svgEl('path', { d: 'M14.8 9.9v5.4M14.8 13.3h2.1', stroke: 'currentColor', 'stroke-width': '1.5', 'stroke-linecap': 'round' }));
  return svg;
}

function makeProhibitIcon(): SVGElement {
  const svg = svgEl('svg', { viewBox: '0 0 20 20', width: '14', height: '14', fill: 'none', 'aria-hidden': 'true' });
  svg.appendChild(svgEl('circle', { cx: '10', cy: '10', r: '7', stroke: 'currentColor', 'stroke-width': '1.6' }));
  svg.appendChild(svgEl('path', { d: 'M5.2 5.2l9.6 9.6', stroke: 'currentColor', 'stroke-width': '1.6', 'stroke-linecap': 'round' }));
  return svg;
}

function makeCardIcon(): SVGElement {
  const svg = svgEl('svg', { viewBox: '0 0 20 20', width: '15', height: '15', fill: 'none', 'aria-hidden': 'true' });
  svg.appendChild(svgEl('rect', { x: '2.2', y: '4.5', width: '15.6', height: '11', rx: '2', stroke: 'currentColor', 'stroke-width': '1.5' }));
  svg.appendChild(svgEl('path', { d: 'M2.5 8.5h15', stroke: 'currentColor', 'stroke-width': '1.5' }));
  svg.appendChild(svgEl('path', { d: 'M5.5 12.2h3.5', stroke: 'currentColor', 'stroke-width': '1.5', 'stroke-linecap': 'round' }));
  return svg;
}

function makeIdentityIcon(): SVGElement {
  const svg = svgEl('svg', { viewBox: '0 0 20 20', width: '15', height: '15', fill: 'none', 'aria-hidden': 'true' });
  svg.appendChild(svgEl('circle', { cx: '10', cy: '7', r: '3.2', stroke: 'currentColor', 'stroke-width': '1.5' }));
  svg.appendChild(svgEl('path', { d: 'M4 16.5c.8-3 3.2-4.6 6-4.6s5.2 1.6 6 4.6', stroke: 'currentColor', 'stroke-width': '1.5', 'stroke-linecap': 'round' }));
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

const TOTP_RING_RADIUS = 9.5;
const TOTP_RING_CIRCUMFERENCE = 2 * Math.PI * TOTP_RING_RADIUS;

function updateTotpRing(
  wrap: HTMLDivElement,
  fill: SVGElement,
  sec: HTMLSpanElement,
  remainingSec: number,
  period: number,
): void {
  wrap.classList.toggle('is-low', remainingSec <= 5);
  const ratio = Math.max(0, Math.min(1, remainingSec / Math.max(1, period)));
  fill.setAttribute('stroke-dashoffset', (TOTP_RING_CIRCUMFERENCE * (1 - ratio)).toFixed(2));
  sec.textContent = String(remainingSec);
}

function makeTotpRing(remainingSec: number, period: number): {
  wrap: HTMLDivElement;
  fill: SVGElement;
  sec: HTMLSpanElement;
} {
  const wrap = document.createElement('div');
  wrap.className = 'pn-ring-wrap';
  const svg = svgEl('svg', { viewBox: '0 0 24 24', class: 'pn-ring-svg', 'aria-hidden': 'true' });
  svg.appendChild(svgEl('circle', { cx: '12', cy: '12', r: String(TOTP_RING_RADIUS), class: 'pn-ring-track' }));
  const fill = svgEl('circle', {
    cx: '12',
    cy: '12',
    r: String(TOTP_RING_RADIUS),
    class: 'pn-ring-fill',
    'stroke-dasharray': TOTP_RING_CIRCUMFERENCE.toFixed(2),
  });
  svg.appendChild(fill);
  const sec = document.createElement('span');
  sec.className = 'pn-ring-sec';
  wrap.append(svg, sec);
  updateTotpRing(wrap, fill, sec, remainingSec, period);
  return { wrap, fill, sec };
}

interface TotpRowDom {
  itemId: string;
  name: string;
  username: string;
  faviconUrl: string | null;
  letter: string;
  codeEl: HTMLDivElement;
  ringWrap: HTMLDivElement;
  ringFill: SVGElement;
  ringSec: HTMLSpanElement;
}

interface SelectableEntry {
  rowEl: HTMLElement;
  activateMain: () => void;
  viewBtn?: HTMLButtonElement;
  activateView?: () => void;
}

export default defineUnlistedScript(() => {
  if (self.origin !== 'null') return;
  const root = document.getElementById('root');
  if (!root) return;

  const { accept, send } = sandboxParent();
  let current: InlineListRender | null = null;
  let activeIndex = -1;
  let focusViewBtn = false;
  let entries: SelectableEntry[] = [];
  let totpRows: TotpRowDom[] | null = null;
  let ro: ResizeObserver | null = null;

  const guardBlocksPointer = (): boolean => {
    if (!current) return true;
    return Date.now() < current.guardUntilMs;
  };

  // Track pointer over/down so the host blur timer never closes the list mid-click.
  document.addEventListener('mouseenter', () => send({ cmd: 'pointerState', over: true }));
  document.addEventListener('mouseleave', () => send({ cmd: 'pointerState', over: false, down: false }));
  document.addEventListener('mousedown', (e) => {
    if (!e.isTrusted) return;
    if (!(e.target instanceof HTMLSelectElement) || guardBlocksPointer()) e.preventDefault();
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
    while (entries[activeIndex]?.rowEl.hidden) activeIndex = (activeIndex + delta + entries.length) % entries.length;
    updateHighlight();
  }

  window.addEventListener('keydown', (e) => {
    if (!e.isTrusted || !current) return;
    if (e.target instanceof HTMLSelectElement && (e.target.classList.contains('pn-select') || !['Escape', 'Enter', 'Tab'].includes(e.key))) return;
    const rtl = current.dir === 'rtl';
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      stepHighlight(e.key === 'ArrowDown' ? 1 : -1);
      if (activeIndex >= 0) send({ cmd: 'listNavigation', guardUntilMs: current.guardUntilMs });
    } else if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
      const cur = entries[activeIndex];
      if (!cur?.viewBtn) return;
      e.preventDefault();
      const towardView = rtl ? e.key === 'ArrowLeft' : e.key === 'ArrowRight';
      if (!towardView && !focusViewBtn) cur.rowEl.querySelector('select')?.focus();
      focusViewBtn = towardView;
      updateHighlight();
    } else if (e.key === 'Enter' || e.key === ' ') {
      if (activeIndex < 0) return;
      const cur = entries[activeIndex];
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

  function makeExcludeIconButton(label: string): HTMLButtonElement {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'pn-footer-icon-btn pn-tip';
    btn.tabIndex = -1;
    btn.dataset.tip = label;
    btn.setAttribute('aria-label', label);
    btn.appendChild(makeProhibitIcon());
    btn.addEventListener('click', (e) => {
      if (!e.isTrusted || guardBlocksPointer()) return;
      e.preventDefault();
      send({ cmd: 'excludeSite' });
    });
    return btn;
  }

  function makeExcludeOnlyFooter(label: string): HTMLDivElement {
    const footer = document.createElement('div');
    footer.className = 'pn-footer';
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'pn-footer-muted-btn';
    btn.tabIndex = -1;
    btn.append(makeProhibitIcon(), document.createTextNode(label));
    btn.addEventListener('click', (e) => {
      if (!e.isTrusted || guardBlocksPointer()) return;
      e.preventDefault();
      send({ cmd: 'excludeSite' });
    });
    footer.appendChild(btn);
    return footer;
  }

  function itemRow(
    mainBtn: HTMLButtonElement,
    item: Pick<InlineLoginItem, 'name' | 'itemId'>,
    viewLabel: string,
    activateMain: () => void,
  ): HTMLElement {
    const row = document.createElement('div');
    row.className = 'pn-row';
    row.setAttribute('role', 'option');
    row.setAttribute('aria-selected', 'false');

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

  function renderPasskeyRow(item: InlinePasskeyItem, passkeyBadge: string, viewLabel: string): HTMLElement {
    const mainBtn = document.createElement('button');
    mainBtn.type = 'button';
    mainBtn.className = 'pn-row-main';
    mainBtn.tabIndex = -1;

    const tile = document.createElement('div');
    tile.className = 'pn-tile pn-tile-passkey';
    tile.appendChild(makePasskeyIcon());

    const text = document.createElement('div');
    text.className = 'pn-row-text';
    const nameEl = document.createElement('div');
    nameEl.className = 'pn-row-name';
    nameEl.textContent = item.username || item.name;
    const subEl = document.createElement('div');
    subEl.className = 'pn-row-sub';
    subEl.textContent = item.name && item.name !== item.username ? `${item.name} · ${passkeyBadge}` : passkeyBadge;
    text.append(nameEl, subEl);

    mainBtn.append(tile, text);
    const activateMain = () => send({ cmd: 'usePasskey', requestId: item.requestId, credentialId: item.credentialId });
    return itemRow(mainBtn, item, viewLabel, activateMain);
  }

  function actionButton(label: string, cls: string, activateMain: () => void) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = cls;
    button.textContent = label;
    button.addEventListener('click', (e) => {
      if (e.isTrusted && !guardBlocksPointer()) activateMain();
    });
    const idx = entries.length;
    button.addEventListener('mouseenter', () => {
      activeIndex = idx;
      focusViewBtn = false;
      updateHighlight();
    });
    entries.push({ rowEl: button, activateMain });
    return button;
  }

  function renderLoginRow(item: InlineLoginItem, data: Extract<InlineListRender, { mode: 'logins' }>, rowKeys?: string): HTMLElement {
    const viewLabel = data.labels.viewItem;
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

    let usernames: HTMLSelectElement | undefined;
    if (data.customLabel) {
      mainBtn.classList.add('pn-custom-field');
      const label = document.createElement('div');
      label.className = 'pn-row-meta';
      label.textContent = data.customLabel;
      text.appendChild(label);
    }
    if (item.usernames && item.usernames.length > 1) {
      usernames = document.createElement('select');
      usernames.className = 'pn-usernames';
      usernames.setAttribute('aria-label', data.labels.usernameLabel);
      usernames.dir = 'auto';
      for (const name of item.usernames) {
        const option = new Option(name, name, false, name === item.username);
        option.dir = 'auto';
        usernames.appendChild(option);
      }
    } else if (item.username) {
      const subEl = document.createElement('div');
      subEl.className = 'pn-row-sub';
      subEl.textContent = item.username;
      text.appendChild(subEl);
    }
    if (item.provider) {
      const { id, label } = item.provider;
      const provider = document.createElement('div');
      provider.className = 'pn-provider pn-row-meta';
      if (id === 'yahoo' || id === 'yandex') provider.textContent = id === 'yahoo' ? 'Y!' : 'Я';
      else {
        const icon = svgEl('svg', { viewBox: '0 0 256 256', width: '13', height: '13', fill: 'currentColor', 'aria-hidden': 'true' });
        for (const d of logos[id]) icon.appendChild(svgEl('path', { d }));
        provider.appendChild(icon);
      }
      provider.append(document.createTextNode(label));
      text.appendChild(provider);
    }
    const space = data.spaces?.options.find(s => s.id === item.spaceId);
    if (item.savedFor || space) {
      const metaEl = document.createElement('div');
      metaEl.className = 'pn-row-meta';
      metaEl.textContent = [space?.name, item.savedFor].filter(Boolean).join(' · ');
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

    const choice = { requestId: data.requestId, itemId: item.itemId };
    const activateMain = () => send(data.customLabel
      ? { cmd: 'fillCustom', ...choice, index: item.customIndex }
      : { cmd: 'fillLogin', ...choice, index: usernames?.selectedIndex ?? 0 });
    const row = itemRow(mainBtn, item, viewLabel, activateMain);
    if (usernames) row.appendChild(usernames);
    if (item.fields?.length) {
      const more = actionButton(data.labels.moreFields, 'pn-footer-muted-btn pn-more-fields', () => {
        const expanded = more.getAttribute('aria-expanded') === 'true';
        more.setAttribute('aria-expanded', String(!expanded));
        for (const button of copies) button.hidden = expanded;
      });
      more.setAttribute('aria-expanded', 'false');
      const copies = item.fields.map(({ index, label }) => {
        const button = actionButton(label, 'pn-footer-btn pn-copy-field', () => send({ cmd: 'copyField', ...choice, index }));
        button.setAttribute('aria-label', `${data.labels.copyField}: ${label}`);
        button.hidden = true;
        return button;
      });
      row.append(more, ...copies);
    }
    return row;
  }

  function renderStructuredRow(
    icon: SVGElement,
    name: string,
    sub: string,
    itemId: string,
    requestId: string,
    cmd: 'fillCard' | 'fillIdentity',
    viewLabel: string,
  ): HTMLElement {
    const mainBtn = document.createElement('button');
    mainBtn.type = 'button';
    mainBtn.className = 'pn-row-main';
    mainBtn.tabIndex = -1;

    const tile = document.createElement('div');
    tile.className = 'pn-tile';
    tile.appendChild(icon);

    const text = document.createElement('div');
    text.className = 'pn-row-text';
    const nameEl = document.createElement('div');
    nameEl.className = 'pn-row-name';
    nameEl.textContent = name;
    text.appendChild(nameEl);
    if (sub) {
      const subEl = document.createElement('div');
      subEl.className = 'pn-row-sub';
      subEl.textContent = sub;
      text.appendChild(subEl);
    }

    mainBtn.append(tile, text);
    const activateMain = () => send({ cmd, itemId, requestId });
    return itemRow(mainBtn, { name, itemId }, viewLabel, activateMain);
  }

  function renderCardRow(item: InlineCardItem, requestId: string, viewLabel: string): HTMLElement {
    const sub = [item.summary, item.expiry].filter(Boolean).join(' · ');
    return renderStructuredRow(makeCardIcon(), item.name, sub, item.itemId, requestId, 'fillCard', viewLabel);
  }

  function renderIdentityRow(item: InlineIdentityItem, requestId: string, viewLabel: string): HTMLElement {
    return renderStructuredRow(makeIdentityIcon(), item.name, item.subtitle, item.itemId, requestId, 'fillIdentity', viewLabel);
  }

  function renderTotpRow(item: InlineTotpItem, requestId: string): HTMLElement {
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

    const ring = makeTotpRing(item.remainingSec, item.period);
    mainBtn.append(tile, text, ring.wrap);
    totpRows?.push({
      itemId: item.itemId,
      name: item.name,
      username: item.username,
      faviconUrl: item.faviconUrl,
      letter: item.letter,
      codeEl,
      ringWrap: ring.wrap,
      ringFill: ring.fill,
      ringSec: ring.sec,
    });

    const activateMain = () => send({ cmd: 'fillTotp', itemId: item.itemId, requestId });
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

  function render(data: InlineListRender, filter = ''): void {
    // Patch live 2FA countdown ticks in place so `.pn-list-shell` never remounts
    // or replays its entrance animation every second.
    if (
      data.mode === 'totp' &&
      current?.mode === 'totp' &&
      current.requestId === data.requestId &&
      totpRows &&
      current.theme === data.theme &&
      current.dir === data.dir &&
      current.insecureHttp === data.insecureHttp &&
      current.labels.listLabel === data.labels.listLabel &&
      current.labels.excludeSite === data.labels.excludeSite &&
      totpRows.length === data.items.length &&
      data.items.every((item, i) => {
        const prev = totpRows![i]!;
        return (
          prev.itemId === item.itemId &&
          prev.name === item.name &&
          prev.username === item.username &&
          prev.faviconUrl === item.faviconUrl &&
          prev.letter === item.letter
        );
      })
    ) {
      const guardChanged = current.guardUntilMs !== data.guardUntilMs;
      current = data;
      for (let i = 0; i < data.items.length; i++) {
        const item = data.items[i]!;
        const dom = totpRows[i]!;
        dom.codeEl.textContent = item.code;
        updateTotpRing(dom.ringWrap, dom.ringFill, dom.ringSec, item.remainingSec, item.period);
      }
      if (guardChanged) {
        activeIndex = -1;
        focusViewBtn = false;
        updateHighlight();
      }
      return;
    }

    const resetSelection = current?.mode !== data.mode || current.guardUntilMs !== data.guardUntilMs || data.mode === 'logins' || data.mode === 'warning';
    current = data;
    totpRows = null;
    document.documentElement.dataset.theme = data.theme;
    document.documentElement.dir = data.dir;

    entries = [];
    if (resetSelection) {
      activeIndex = -1;
      focusViewBtn = false;
    }

    const shell = document.createElement('div');
    shell.className = 'pn-list-shell';
    const isList = data.mode === 'logins' || data.mode === 'totp' || data.mode === 'cards' || data.mode === 'identities';
    shell.setAttribute('role', isList ? 'listbox' : 'menu');
    shell.setAttribute('aria-label', data.labels.listLabel);

    if (data.insecureHttp) {
      const warn = document.createElement('div');
      warn.className = 'pn-http-banner';
      warn.textContent = data.labels.httpWarning;
      shell.appendChild(warn);
    }

    if (data.mode === 'warning') {
      const localGuard = Date.now() + INLINE_CLICK_GUARD_MS;
      const card = document.createElement('div');
      card.className = 'pn-card';
      card.style.overflowWrap = 'anywhere';
      card.style.minHeight = '0';
      const title = document.createElement('div');
      title.className = 'pn-card-title';
      title.textContent = data.title;
      const body = document.createElement('div');
      body.style.overflowY = 'auto';
      body.textContent = data.body;
      card.append(title, body);
      for (const host of data.hosts ?? []) {
        const line = document.createElement('bdi');
        line.style.display = 'block';
        line.textContent = host;
        body.appendChild(line);
      }
      const actions = document.createElement('div');
      actions.className = 'pn-actions';
      if (data.confirm && data.requestId) {
        const confirm = actionButton(data.confirm, 'pn-primary-btn', () => {
          if (current !== data || guardBlocksPointer() || Date.now() < localGuard) return;
          send({ cmd: data.hosts ? 'confirmDestination' : 'trustSite', requestId: data.requestId });
        });
        confirm.style.overflowWrap = 'anywhere';
        confirm.style.maxHeight = '76px';
        confirm.style.overflowY = 'auto';
        actions.appendChild(confirm);
      }
      actions.appendChild(actionButton(data.cancel, 'pn-secondary-btn', () => send({ cmd: 'closeList', refocus: true })));
      card.appendChild(actions);
      shell.appendChild(card);
    } else if (data.mode === 'locked') {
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
      shell.appendChild(makeExcludeOnlyFooter(data.labels.excludeSite));
    } else if (data.mode === 'logins') {
      if (data.spaces && data.spaces.options.length > 1) {
        const picker = spacePicker(data.spaces, filter, true);
        picker.addEventListener('change', e => {
          if (e.isTrusted && current === data && !guardBlocksPointer()) render(data, picker.value);
          else picker.value = filter;
        });
        shell.appendChild(picker);
      }
      const passkeys = filter ? [] : data.passkeys ?? [];
      const items = filter ? data.items.filter(item => item.spaceId === filter) : data.items;
      if (passkeys.length > 0 || items.length > 0) {
        const list = document.createElement('div');
        list.className = 'pn-items';
        for (const pk of passkeys) {
          list.appendChild(renderPasskeyRow(pk, data.labels.passkeyBadge, data.labels.viewItem));
        }
        let showedKey = false;
        for (const item of items) {
          const showKeyHere = !filter && !item.itemId.startsWith('shared:') && !data.customLabel && !showedKey && item.tier >= 2 && Boolean(data.fillKeys);
          if (showKeyHere) showedKey = true;
          list.appendChild(renderLoginRow(item, data, showKeyHere ? data.fillKeys : undefined));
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

      if (data.customLabel) shell.appendChild(makeExcludeOnlyFooter(data.labels.excludeSite));
      else {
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
        footer.append(addBtn, makeExcludeIconButton(data.labels.excludeSite));
        shell.appendChild(footer);
      }
    } else if (data.mode === 'totp') {
      totpRows = [];
      const list = document.createElement('div');
      list.className = 'pn-items';
      for (const item of data.items) {
        list.appendChild(renderTotpRow(item, data.requestId));
      }
      shell.appendChild(list);
      shell.appendChild(makeExcludeOnlyFooter(data.labels.excludeSite));
    } else if (data.mode === 'cards') {
      const list = document.createElement('div');
      list.className = 'pn-items';
      for (const item of data.items) {
        list.appendChild(renderCardRow(item, data.requestId, data.labels.viewItem));
      }
      shell.appendChild(list);
      shell.appendChild(makeExcludeOnlyFooter(data.labels.excludeSite));
    } else if (data.mode === 'identities') {
      const list = document.createElement('div');
      list.className = 'pn-items';
      for (const item of data.items) {
        list.appendChild(renderIdentityRow(item, data.requestId, data.labels.viewItem));
      }
      shell.appendChild(list);
      shell.appendChild(makeExcludeOnlyFooter(data.labels.excludeSite));
    } else if (data.mode === 'alias') {
      const card = document.createElement('div');
      card.className = 'pn-card';
      const heading = document.createElement('div');
      heading.className = 'pn-eyebrow';
      heading.textContent = data.labels.aliasLabel;
      const alias = document.createElement('div');
      alias.className = 'pn-pw-box pn-alias';
      alias.textContent = data.alias;
      const actions = document.createElement('div');
      actions.className = 'pn-actions';
      const action = (cmd: string, label: string, cls: string) =>
        actionButton(label, cls, () => send({ cmd, requestId: data.requestId }));
      actions.append(action('fillAlias', data.labels.useAlias, 'pn-primary-btn pn-use-alias'),
        action('newAlias', data.labels.newAlias, 'pn-secondary-btn pn-new-alias'));
      card.append(heading, alias, actions, action('openGenerator', data.labels.openGenerator, 'pn-footer-btn pn-open-generator'));
      shell.append(card, makeExcludeOnlyFooter(data.labels.excludeSite));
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
      const activateFill = () => send({ cmd: 'fillGenerated', requestId: data.requestId });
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
        footer.append(saveBtn, makeExcludeIconButton(data.labels.excludeSite));
        shell.appendChild(footer);
      } else {
        shell.appendChild(makeExcludeOnlyFooter(data.labels.excludeSite));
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
    if (!accept(event)) return;
    const msg = event.data as { type?: string; data?: InlineListRender; guardUntilMs?: number; key?: 'ArrowDown' | 'ArrowUp' | 'Escape' } | null;
    if (!msg || typeof msg !== 'object') return;
    if (msg.type === 'layout' && current && typeof msg.guardUntilMs === 'number') {
      current.guardUntilMs = msg.guardUntilMs;
      activeIndex = -1;
      focusViewBtn = false;
      updateHighlight();
    } else if (msg.type === 'render' && msg.data) {
      render(msg.data);
    } else if (msg.type === 'key' && msg.key) {
      if (msg.key === 'ArrowDown') stepHighlight(1);
      else if (msg.key === 'ArrowUp') stepHighlight(-1);
      else if (msg.key === 'Escape') send({ cmd: 'closeList', refocus: true });
    }
  });

  window.parent.postMessage({ pnInnerReady: true }, '*');
});
