import { escapeHtml as esc } from '../../src/escapeHtml.ts';
import { frame, icon, type Controls, type Translate } from '../widgetParts.ts';

export const symbol = icon('M2 5h20v14H2zM6 9h.1m4 0h.1m4 0h.1m4 0h.1M8 15h8');

const ACCOUNTS = ['ana@example.com', 'ana.work@example.com', 'admin@example.com'] as const;
const SAMPLES = ['v7#K2p!9mQ4x', 'R4$mL9!wT2bN', 'q8!Z5n#H3vP6'] as const;

export function render(t: Translate, locale: string) {
  const cmds = [
    ['fill', 'Alt+L', t('extension:menu.fillLogin')],
    ['lock', 'Alt+Shift+L', t('extension:manifest.commandLock')],
    ['gen', 'Alt+G', t('extension:manifest.commandGenerate')],
    ['save', 'Alt+S', t('extension:menu.savePageNote')],
  ] as const;
  const fill = t('extension:menu.fillLogin');
  return frame(t, {
    symbol, title: t('alpineFeatures.name.extension-keyboard-shortcuts'), subtitle: t('alpineTour.vault.sample'),
    hint: `Alt+L · ${fill}`, action: fill, actionIcon: icon('M13 2 4 14h7l-1 8 9-12h-7z'),
    body: `<div class="ex-layout" data-locale="${esc(locale)}" data-fill="${esc(t('extension:logins.fill'))}"
      data-locked="${esc(t('extension:logins.lock'))}" data-copied="${esc(t('shell:vaultItem.copied'))}"
      data-saved="${esc(t('extension:notice.noteSaved'))}">
      <div class="ex-chips" role="group" aria-label="${esc(t('alpineFeatures.name.extension-keyboard-shortcuts'))}">
        ${cmds.map(([id, keys, label]) =>
          `<button type="button" data-cmd="${id}" aria-pressed="false"><bdi dir="ltr" style="font-family:monospace">${keys}</bdi><span>${esc(label)}</span></button>`).join('')}
      </div>
      <div class="ex-note ex-layout">
        <div style="display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:8px">
          <bdi dir="ltr" style="font-weight:700;color:var(--ink)">cloud.example.com</bdi>
          <span style="display:inline-flex;align-items:center;gap:6px">
            <bdi dir="ltr" class="ex-badge" data-window hidden>3 s</bdi>
            <span class="ex-badge" data-state>${esc(t('extension:logins.fill'))}</span>
          </span>
        </div>
        <div class="ex-bar" aria-hidden="true"><span data-cycle-bar style="width:0%;transition:width .2s"></span></div>
        <div class="ex-rows" data-accounts>
          ${ACCOUNTS.map((email, i) =>
            `<div data-account="${i}" style="display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:6px;padding-block:7px">
              <bdi dir="ltr" style="font-weight:600;color:var(--ink)">${email}</bdi>
              <bdi dir="ltr" class="ex-badge" data-tone="ok" hidden>${i + 1} / ${ACCOUNTS.length}</bdi>
            </div>`).join('')}
        </div>
        <div data-output hidden style="padding-top:4px;font-size:.9em;color:var(--ink-2)"></div>
      </div>
    </div>`,
  });
}

export function mount({ root, status, action }: Controls) {
  const panel = root.querySelector<HTMLElement>('.ex-layout')!;
  const buttons = Array.from(panel.querySelectorAll<HTMLButtonElement>('[data-cmd]'));
  const stateBadge = panel.querySelector<HTMLElement>('[data-state]')!;
  const windowBadge = panel.querySelector<HTMLElement>('[data-window]')!;
  const cycleBar = panel.querySelector<HTMLElement>('[data-cycle-bar]')!;
  const accountsBox = panel.querySelector<HTMLElement>('[data-accounts]')!;
  const rows = Array.from(accountsBox.querySelectorAll<HTMLElement>('[data-account]'));
  const output = panel.querySelector<HTMLElement>('[data-output]')!;
  const fmt = new Intl.NumberFormat(panel.dataset.locale);
  let activeAccount = -1;
  let lastFillAt = 0;
  let genIdx = 0;

  function clearCycle() {
    lastFillAt = 0;
    windowBadge.hidden = true;
    cycleBar.style.width = '0%';
  }

  function runFill() {
    buttons.forEach(btn => btn.setAttribute('aria-pressed', String(btn.dataset.cmd === 'fill')));
    accountsBox.hidden = false;
    output.hidden = true;
    const now = Date.now();
    activeAccount = lastFillAt && now - lastFillAt < 3000 ? (activeAccount + 1) % ACCOUNTS.length : 0;
    lastFillAt = now;
    windowBadge.hidden = false;
    cycleBar.style.width = `${Math.round(((activeAccount + 1) / ACCOUNTS.length) * 100)}%`;
    stateBadge.textContent = panel.dataset.fill!;
    stateBadge.dataset.tone = 'ok';
    rows.forEach((row, i) => {
      const active = i === activeAccount;
      const badge = row.querySelector<HTMLElement>('.ex-badge')!;
      badge.hidden = !active;
      badge.textContent = `${fmt.format(i + 1)} / ${fmt.format(ACCOUNTS.length)}`;
    });
    status.textContent = `Alt+L · ${ACCOUNTS[activeAccount]} · ${fmt.format(activeAccount + 1)} / ${fmt.format(ACCOUNTS.length)}`;
  }

  function runCommand(id: string) {
    if (id === 'fill') return runFill();
    clearCycle();
    buttons.forEach(btn => btn.setAttribute('aria-pressed', String(btn.dataset.cmd === id)));
    if (id === 'lock') {
      activeAccount = -1;
      accountsBox.hidden = true;
      output.hidden = false;
      output.textContent = stateBadge.textContent = panel.dataset.locked!;
      stateBadge.dataset.tone = 'warn';
      status.textContent = `Alt+Shift+L · ${panel.dataset.locked}`;
    } else if (id === 'gen') {
      const pw = SAMPLES[genIdx++ % SAMPLES.length]!;
      const code = document.createElement('bdi');
      code.dir = 'ltr';
      code.style.cssText = 'font-family:monospace;color:var(--tint-ink);font-weight:700';
      code.textContent = pw;
      accountsBox.hidden = output.hidden = false;
      output.replaceChildren(code, ` · ${panel.dataset.copied!}`);
      stateBadge.textContent = panel.dataset.copied!;
      stateBadge.dataset.tone = 'ok';
      status.textContent = `Alt+G · ${pw} · ${panel.dataset.copied}`;
    } else if (id === 'save') {
      accountsBox.hidden = output.hidden = false;
      output.textContent = stateBadge.textContent = panel.dataset.saved!;
      stateBadge.dataset.tone = 'ok';
      status.textContent = `Alt+S · ${panel.dataset.saved}`;
    }
  }

  buttons.forEach(btn => btn.addEventListener('click', () => runCommand(btn.dataset.cmd!)));
  action.addEventListener('click', runFill);
  return clearCycle;
}
