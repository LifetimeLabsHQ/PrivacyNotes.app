/**
 * Sandboxed PrivacyNotes Ninja palette UI (`origin: null`, zero React).
 * Uses `sandboxParent()` for strict extension-origin postMessage verification,
 * renders the real PrivacyNotes Ninja mascot with attentive eye gaze, enforces
 * `event.isTrusted` + `guardUntilMs`, and never injects raw HTML.
 */
import logos from '@web/looks/logos/providers.gen.json';
import type { SignInProvider } from '@notes/shared';
import { sandboxParent } from '../src/inlineSecurity';
import { buildNinjaSvg, svgEl, type PasswordSegment } from '../src/inlineTypes';
import type { PaletteRender, PaletteRow } from '../src/palette/types';

function makeProviderGlyph(id: SignInProvider): HTMLElement | SVGElement {
  const paths = (logos as Record<string, string[] | undefined>)[id];
  if (paths?.length) {
    const svg = svgEl('svg', { viewBox: '0 0 256 256', class: 'pn-glyph', fill: 'currentColor', 'aria-hidden': 'true' });
    for (const d of paths) svg.appendChild(svgEl('path', { d }));
    return svg;
  }
  const badge = document.createElement('span');
  badge.className = 'pn-glyph pn-glyph-letter';
  badge.setAttribute('aria-hidden', 'true');
  badge.textContent = id === 'yahoo' ? 'Y!' : id === 'yandex' ? 'Я' : id.slice(0, 1).toUpperCase();
  return badge;
}

function updateNinjaGaze(svg: SVGElement, queryLength: number, activeRow: number, typing: boolean): void {
  const x =
    queryLength <= 0
      ? 0
      : queryLength <= 2
        ? 1
        : queryLength <= 6
          ? 2
          : queryLength <= 11
            ? 3
            : queryLength <= 16
              ? 4
              : 5;
  const y = activeRow > 0 ? 'down' : typing && queryLength > 0 ? (queryLength % 2 === 0 ? 'mid' : 'up') : '';
  if (x) svg.setAttribute('data-gaze-x', String(x));
  else svg.removeAttribute('data-gaze-x');
  if (y) svg.setAttribute('data-gaze-y', y);
  else svg.removeAttribute('data-gaze-y');
}

export default defineUnlistedScript(() => {
  const root = document.getElementById('root');
  if (!root) return;

  const parent = sandboxParent();
  let current: PaletteRender | null = null;
  let lastViewKey = '';
  let entries: { el: HTMLElement; run: () => void }[] = [];
  let active = 0;
  let typing = false;
  let typingTimer: number | null = null;

  const make = <K extends keyof HTMLElementTagNameMap>(tag: K, className: string, text = ''): HTMLElementTagNameMap[K] => {
    const node = document.createElement(tag);
    node.className = className;
    if (text) node.textContent = text;
    return node;
  };

  const shell = make('div', 'pn-pal');
  shell.setAttribute('role', 'dialog');
  const head = make('div', 'pn-pal-head');
  const ninjaWrap = make('span', 'pn-ninja-open');
  ninjaWrap.setAttribute('aria-hidden', 'true');
  const slash = make('span', 'pn-jump-charge');
  const ninjaSvg = buildNinjaSvg(36);
  ninjaWrap.append(slash, ninjaSvg);
  const input = make('input', 'pn-pal-input');
  input.type = 'search';
  input.autocomplete = 'off';
  input.spellcheck = false;
  input.maxLength = 200;
  const title = make('div', 'pn-pal-title');
  head.append(ninjaWrap, input, title, make('span', 'pn-kbd', 'Esc'));
  const status = make('div', 'pn-pal-status');
  status.setAttribute('role', 'status');
  const list = make('div', 'pn-pal-list');
  list.setAttribute('role', 'listbox');
  const listFade = make('div', 'pn-pal-fade');
  listFade.setAttribute('aria-hidden', 'true');
  const foot = make('div', 'pn-pal-foot');
  const tools = make('div', 'pn-pal-tools');
  const hints = make('div', 'pn-pal-hints');
  foot.append(tools, hints);
  shell.append(head, status, list, foot);
  root.append(shell);

  function updateListFade(): void {
    const more = list.scrollHeight - list.clientHeight - list.scrollTop > 8;
    listFade.classList.toggle('is-shown', more);
  }
  list.addEventListener('scroll', updateListFade, { passive: true });
  if (typeof ResizeObserver === 'function') {
    new ResizeObserver(updateListFade).observe(list);
  }

  function refreshGaze(): void {
    updateNinjaGaze(ninjaSvg, input.value.length, active, typing);
  }

  input.addEventListener('input', (e) => {
    if (!e.isTrusted) return;
    active = 0;
    typing = input.value.length > 0;
    if (typingTimer !== null) window.clearTimeout(typingTimer);
    typingTimer = typing
      ? window.setTimeout(() => {
          typing = false;
          typingTimer = null;
          refreshGaze();
        }, 620)
      : null;
    refreshGaze();
    parent.send({ cmd: 'query', query: input.value.slice(0, 200) });
  });

  function highlight(): void {
    entries.forEach((entry, i) => {
      const on = i === active;
      entry.el.classList.toggle('is-active', on);
      entry.el.setAttribute('aria-selected', on ? 'true' : 'false');
      if (on) entry.el.scrollIntoView({ block: 'nearest' });
    });
    refreshGaze();
  }

  function add(button: HTMLButtonElement, into: HTMLElement, run: () => void): void {
    const index = entries.length;
    button.type = 'button';
    button.tabIndex = -1;
    button.setAttribute('role', 'option');
    button.addEventListener('mousedown', (e) => e.isTrusted && e.preventDefault());
    button.addEventListener('click', (e) => {
      if (!e.isTrusted || !current || Date.now() < current.guardUntilMs) return;
      e.preventDefault();
      active = index;
      run();
    });
    entries.push({ el: button, run });
    into.append(button);
  }

  function enterCap(): HTMLSpanElement {
    const cap = make('span', 'pn-kbd pn-row-enter', '↵');
    cap.setAttribute('aria-hidden', 'true');
    return cap;
  }

  function rowButton(row: PaletteRow, kind: string): HTMLButtonElement {
    const button = make('button', 'pn-pal-row');
    const tile = make('span', 'pn-tile', row.letter);
    if (row.faviconUrl && row.faviconUrl.startsWith('https://privacynotes.app/')) {
      const img = make('img', '');
      img.alt = '';
      img.referrerPolicy = 'no-referrer';
      img.src = row.faviconUrl;
      img.addEventListener('load', () => {
        tile.textContent = '';
        tile.append(img);
      });
      img.addEventListener('error', () => img.remove());
    }
    const text = make('span', 'pn-row-text');
    text.append(make('span', 'pn-row-name', row.name), make('span', 'pn-row-sub', row.sub));
    if (row.signIn && row.signInName && current) {
      const meta = make('span', 'pn-row-sub pn-row-oauth');
      meta.append(makeProviderGlyph(row.signIn), document.createTextNode(current.labels.oauthHint.split('{{provider}}').join(row.signInName)));
      text.append(meta);
    }
    button.append(tile, text, make('span', 'pn-row-kind', kind), enterCap());
    return button;
  }

  function actionButton(label: string): HTMLButtonElement {
    const button = make('button', 'pn-pal-row');
    const text = make('span', 'pn-row-text');
    text.append(make('span', 'pn-row-name', label));
    button.append(text, enterCap());
    return button;
  }

  function renderGeneratedValue(value: string, segments?: PasswordSegment[]): HTMLDivElement {
    const box = make('div', 'pn-pal-value');
    if (segments?.length) {
      for (const seg of segments) {
        const span = document.createElement('span');
        if (seg.cls !== 'plain') span.className = `pn-pw-${seg.cls}`;
        span.textContent = seg.text;
        box.append(span);
      }
    } else {
      box.textContent = value;
    }
    return box;
  }

  function renderHints(data: PaletteRender): void {
    hints.replaceChildren();
    const pair = (key: string, label: string) => {
      const span = make('span', 'pn-hint');
      span.append(make('span', 'pn-kbd', key), document.createTextNode(label));
      return span;
    };
    hints.append(
      pair('↑↓', data.labels.moveHint),
      pair('↵', data.labels.openHint),
      pair('Esc', data.detail || data.generated ? data.labels.back : data.labels.closeHint),
    );
  }

  function render(data: PaletteRender): void {
    current = data;
    document.documentElement.dir = data.dir;
    document.documentElement.dataset.theme = data.theme;
    shell.setAttribute('aria-label', data.labels.title);
    input.placeholder = data.labels.placeholder;
    input.setAttribute('aria-label', data.labels.placeholder);
    entries = [];
    list.replaceChildren();
    tools.replaceChildren();
    status.hidden = !data.status;
    status.textContent = data.status ?? '';
    const inner = data.detail ?? data.generated;
    input.hidden = data.locked || !!inner;
    title.hidden = !input.hidden;

    if (data.locked) {
      title.textContent = data.labels.title;
      add(make('button', 'pn-pal-unlock', data.labels.unlock), list, () => parent.send({ cmd: 'tool', action: 'unlock' }));
    } else if (data.detail) {
      const { row, code } = data.detail;
      title.textContent = row.name;
      if (code) list.append(make('div', 'pn-pal-code', code.replace(/^(\d{3})(\d{3})$/, '$1 $2')));
      for (const action of row.actions) {
        add(actionButton(data.labels.actions[action]), list, () =>
          parent.send({ cmd: 'act', itemId: row.itemId, action }),
        );
      }
    } else if (data.generated) {
      title.textContent = data.labels.tools[data.generated.kind === 'password' ? 'generatePassword' : 'generateAlias'];
      list.append(renderGeneratedValue(data.generated.value, data.generated.segments));
      if (data.generated.canFill) {
        add(actionButton(data.labels.actions.fillGenerated), list, () =>
          parent.send({ cmd: 'tool', action: 'fillGenerated' }),
        );
      }
      add(actionButton(data.labels.actions.copyGenerated), list, () =>
        parent.send({ cmd: 'tool', action: 'copyGenerated' }),
      );
      if (data.generated.kind === 'password') {
        add(actionButton(data.labels.actions.regeneratePassword), list, () =>
          parent.send({ cmd: 'tool', action: 'regeneratePassword' }),
        );
      }
    } else {
      if (!data.query.trim() && data.rows.length && data.siteHost) {
        list.append(make('div', 'pn-pal-section', `${data.labels.forSite} · ${data.siteHost}`));
      }
      for (const row of data.rows) {
        add(rowButton(row, data.labels.kinds[row.kind]), list, () =>
          parent.send({ cmd: 'choose', itemId: row.itemId }),
        );
      }
      if (!data.rows.length) list.append(make('div', 'pn-pal-empty', data.labels.empty));
      for (const tool of data.tools) {
        add(make('button', 'pn-pal-tool', data.labels.tools[tool]), tools, () =>
          parent.send({ cmd: 'tool', action: tool }),
        );
      }
    }
    if (inner) add(make('button', 'pn-pal-tool', data.labels.back), tools, () => parent.send({ cmd: 'back' }));
    tools.hidden = !tools.childElementCount;
    list.append(listFade);
    renderHints(data);
    const viewKey = data.locked
      ? 'locked'
      : data.detail
        ? `detail:${data.detail.row.itemId}`
        : data.generated
          ? `gen:${data.generated.kind}`
          : 'list';
    if (viewKey !== lastViewKey || active >= entries.length) active = 0;
    lastViewKey = viewKey;
    highlight();
    updateListFade();
    if (!input.hidden && document.hasFocus()) input.focus();
  }

  window.addEventListener('keydown', (e) => {
    if (!e.isTrusted || !current) return;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp' || e.key === 'Tab') {
      e.preventDefault();
      if (!entries.length) return;
      const step = e.key === 'ArrowUp' || (e.key === 'Tab' && e.shiftKey) ? -1 : 1;
      active = (active + step + entries.length) % entries.length;
      highlight();
    } else if (e.key === 'Enter') {
      if (Date.now() < current.guardUntilMs) return;
      e.preventDefault();
      entries[active]?.run();
    } else if (e.key === 'Escape') {
      e.preventDefault();
      parent.send(current.detail || current.generated ? { cmd: 'back' } : { cmd: 'close' });
    }
  });

  window.addEventListener('message', (event) => {
    if (!parent.accept(event)) return;
    const msg = event.data as { type?: string; data?: PaletteRender } | null;
    if (!msg || typeof msg !== 'object') return;
    if (msg.type === 'focus' && !input.hidden) input.focus();
    else if (msg.type === 'render' && msg.data) render(msg.data);
  });

  window.parent.postMessage({ pnInnerReady: true }, '*');
});
