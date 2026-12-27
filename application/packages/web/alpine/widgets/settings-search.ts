import { escapeHtml as esc } from '../../src/escapeHtml.ts';
import { frame, icon, swapPath, type Controls, type Translate } from '../widgetParts.ts';

export const symbol = icon('M18 10.5a7.5 7.5 0 1 1-15 0 7.5 7.5 0 1 1 15 0ZM16 16l5 5');

const CHIPS: readonly [string, string][] = [
  ['pin', 'security:modal.tabPin'],
  ['theme', 'common:ninja.themes.word'],
  ['backup', 'notes:settings.backupLabel'],
  ['sync', 'settings:tabs.sync'],
];

const ROWS: readonly [string, string, string, string][] = [
  ['pin', 'settings:overview.privacy', 'security:biometricTab.appLockHeading', 'pin lock security'],
  ['pin', 'settings:overview.privacy', 'security:lockScreen.recoveryPhrase', 'pin recovery phrase'],
  ['theme', 'settings:overview.appearance', 'common:palette.groups.themes', 'theme color dark light'],
  ['theme', 'settings:overview.appearance', 'settings:appearance.iconWeightTitle', 'theme icon weight'],
  ['backup', 'settings:overview.backup', 'importExport:auto.title', 'backup export restore'],
  ['sync', 'settings:overview.account', 'settings:overview.syncOptions', 'sync account device'],
];

export function render(t: Translate, locale: string) {
  const num = new Intl.NumberFormat(locale);
  const searchLabel = t('settings:overview.search');
  const chips = CHIPS.map(([kind, key]) =>
    `<button type="button" data-kind="${kind}" aria-pressed="false">${esc(t(key))}</button>`).join('');
  const rows = ROWS.map(([kind, sectionKey, optionKey, extra], i) => {
    const section = t(sectionKey);
    const option = t(optionKey);
    const terms = `${option} ${section} ${t(CHIPS.find(([k]) => k === kind)![1])} ${extra}`.toLowerCase();
    const active = i === 0;
    const style = active
      ? 'display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:6px;width:100%;border:0;border-inline-start:3px solid var(--tint);border-radius:7px;padding:8px 10px;text-align:start;background:var(--tint-wash);color:var(--tint-ink)'
      : 'display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:6px;width:100%;border:0;border-inline-start:3px solid transparent;border-radius:7px;padding:8px 10px;text-align:start;background:transparent;color:var(--ink)';
    return `<button type="button" data-row data-kind="${kind}" data-terms="${esc(terms)}" aria-current="${active}" style="${style}">
      <b style="font-size:.92em">${esc(option)}</b>
      <span class="ex-badge">${esc(section)}</span>
    </button>`;
  }).join('');
  const firstOption = t(ROWS[0]![2]);
  return frame(t, {
    symbol,
    title: t('alpineFeatures.name.settings-search'),
    subtitle: searchLabel,
    hint: `${firstOption} · ${num.format(ROWS.length)} / ${num.format(ROWS.length)}`,
    action: t('common:actions.next'),
    actionIcon: icon(swapPath),
    body: `<div class="ex-layout" data-ssearch lang="${esc(locale)}" data-empty="${esc(t('common:state.noResults'))}">
      <label class="ex-text" style="margin-bottom:0">${symbol}<input type="search" dir="auto" autocomplete="off" spellcheck="false" placeholder="${esc(searchLabel)}" aria-label="${esc(searchLabel)}"></label>
      <div class="ex-chips" role="group" aria-label="${esc(searchLabel)}">${chips}</div>
      <div class="ex-note ex-rows" style="padding:6px">${rows}</div>
      <div class="ex-empty" hidden style="text-align:center;color:var(--ink-3);padding:10px 0">${esc(t('common:state.noResults'))}</div>
    </div>`,
  });
}

export function mount({ root, status, action }: Controls) {
  const wrap = root.querySelector<HTMLElement>('[data-ssearch]')!;
  const input = wrap.querySelector<HTMLInputElement>('input[type="search"]')!;
  const chips = Array.from(wrap.querySelectorAll<HTMLButtonElement>('.ex-chips button'));
  const rows = Array.from(wrap.querySelectorAll<HTMLButtonElement>('[data-row]'));
  const list = wrap.querySelector<HTMLElement>('.ex-note')!;
  const empty = wrap.querySelector<HTMLElement>('.ex-empty')!;
  const num = new Intl.NumberFormat(wrap.lang);
  let chipCursor = -1;

  function highlight(target: HTMLButtonElement | null, visible: number) {
    for (const row of rows) {
      const on = row === target;
      row.setAttribute('aria-current', String(on));
      row.style.background = on ? 'var(--tint-wash)' : 'transparent';
      row.style.color = on ? 'var(--tint-ink)' : 'var(--ink)';
      row.style.borderInlineStartColor = on ? 'var(--tint)' : 'transparent';
    }
    status.textContent = target
      ? `${target.querySelector('b')!.textContent} · ${num.format(visible)} / ${num.format(rows.length)}`
      : wrap.dataset.empty!;
  }

  function filter(raw: string) {
    const query = raw.trim().toLowerCase();
    chips.forEach(chip => chip.setAttribute('aria-pressed', String(query !== '' && chip.textContent!.trim().toLowerCase() === query)));
    const visible: HTMLButtonElement[] = [];
    for (const row of rows) {
      const show = !query || row.dataset.terms!.includes(query);
      row.hidden = !show;
      if (show) visible.push(row);
    }
    list.hidden = visible.length === 0;
    empty.hidden = visible.length > 0;
    highlight(visible[0] ?? null, visible.length);
  }

  input.addEventListener('input', () => {
    chipCursor = -1;
    filter(input.value);
  });
  chips.forEach((chip, i) => chip.addEventListener('click', () => {
    const active = chip.getAttribute('aria-pressed') === 'true';
    chipCursor = active ? -1 : i;
    input.value = active ? '' : chip.textContent!;
    filter(input.value);
  }));
  rows.forEach(row => row.addEventListener('click', () => {
    const visible = rows.filter(r => !r.hidden).length;
    highlight(row, visible);
  }));
  action.addEventListener('click', () => {
    chipCursor = (chipCursor + 1) % (chips.length + 1);
    input.value = chipCursor < chips.length ? chips[chipCursor]!.textContent! : '';
    filter(input.value);
  });
}
