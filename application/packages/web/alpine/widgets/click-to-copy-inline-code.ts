import { escapeHtml as esc } from '../../src/escapeHtml.ts';
import { bindSwitcher, frame, icon, switcher, type Controls, type Translate } from '../widgetParts.ts';

export const symbol = icon('M8 8 4 12l4 4m8-8 4 4-4 4m-5-10-2 12');
const copyIcon = icon('M9 9h10v10H9zM5 15H4a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1h10a1 1 0 0 1 1 1v1');

const ITEMS = [
  { labelKey: 'alpine.source', cmd: 'git status' },
  { labelKey: 'alpine.command', cmd: 'pnpm build' },
  { labelKey: 'alpineFeatures.name.ssh-keys', cmd: 'ssh-keygen -t ed25519' },
] as const;

export function render(t: Translate, locale: string) {
  const editing = t('common:hotkeys.groups.drawEditing');
  const readOnly = t('notes:noteRow.readOnly');
  const copy = t('common:actions.copy');
  const copied = t('shell:markdown.braveCopied');
  return frame(t, {
    symbol,
    title: t('alpineFeatures.name.click-to-copy-inline-code'),
    subtitle: t('editor:toolbar.inlineCode'),
    hint: `${editing} · Cmd/Ctrl + ${copy}`,
    action: copy,
    actionIcon: copyIcon,
    body: `<div class="ex-layout" lang="${esc(locale)}" data-edit="${esc(editing)}" data-ro="${esc(readOnly)}"
      data-copy="${esc(copy)}" data-copied="${esc(copied)}">
      ${switcher(t('editor:toolbar.inlineCode'), [editing, readOnly])}
      <div class="ex-note" style="display:grid;gap:10px;min-width:0">
        <div style="display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:6px">
          <span class="ex-badge" data-mode-badge></span>
          <span class="ex-badge" data-tone="ok" data-copied-badge hidden></span>
        </div>
        <div class="ex-rows">
          ${ITEMS.map((item, i) => `<div style="display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:6px 10px;padding-block:7px">
            <span style="color:var(--ink-2);font-size:.9em">${esc(t(item.labelKey))}</span>
            <button type="button" data-cmd="${esc(item.cmd)}" data-i="${i}" aria-pressed="false"
              style="padding:3px 9px;border:1px solid var(--rule);border-radius:6px;background:var(--sheet);color:var(--tint-ink);font:600 .86em ui-monospace,SFMono-Regular,Menlo,monospace;max-width:100%;overflow-wrap:anywhere">
              <bdi dir="ltr">${esc(item.cmd)}</bdi>
            </button>
          </div>`).join('')}
        </div>
      </div>
    </div>`,
  });
}

export function mount({ root, status, action }: Controls) {
  const wrap = root.querySelector<HTMLElement>('.ex-layout')!;
  const modeBadge = wrap.querySelector<HTMLElement>('[data-mode-badge]')!;
  const copiedBadge = wrap.querySelector<HTMLElement>('[data-copied-badge]')!;
  const codeButtons = Array.from(wrap.querySelectorAll<HTMLButtonElement>('[data-cmd]'));
  const { edit, ro, copy, copied } = wrap.dataset;
  let mode = 0;
  let lastIndex = -1;

  function renderMode() {
    modeBadge.replaceChildren();
    if (mode === 0) {
      const bdi = document.createElement('bdi');
      bdi.dir = 'ltr';
      bdi.textContent = 'Cmd/Ctrl';
      modeBadge.append(bdi, ` + ${copy}`);
    } else {
      modeBadge.textContent = `${ro} · ${copy}`;
    }
    if (lastIndex < 0) status.textContent = mode === 0 ? `${edit} · Cmd/Ctrl + ${copy}` : `${ro} · ${copy}`;
  }

  function copyItem(index: number) {
    lastIndex = index;
    const cmd = codeButtons[index]!.dataset.cmd!;
    void navigator.clipboard?.writeText(cmd).catch(() => {});
    codeButtons.forEach((btn, i) => {
      const active = i === index;
      btn.setAttribute('aria-pressed', String(active));
      btn.style.background = active ? 'var(--tint-wash)' : 'var(--sheet)';
      btn.style.borderColor = active ? 'var(--tint)' : 'var(--rule)';
    });
    copiedBadge.hidden = false;
    copiedBadge.replaceChildren(`${copied} · `);
    const bdi = document.createElement('bdi');
    bdi.dir = 'ltr';
    bdi.textContent = cmd;
    copiedBadge.append(bdi);
    status.textContent = `${copied} · ${cmd}`;
  }

  bindSwitcher(wrap, i => { mode = i; renderMode(); });
  codeButtons.forEach((btn, i) => btn.addEventListener('click', () => copyItem(i)));
  action.addEventListener('click', () => copyItem((lastIndex + 1) % codeButtons.length));
  renderMode();
}
