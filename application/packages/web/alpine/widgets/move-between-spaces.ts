import { escapeHtml as esc } from '../../src/escapeHtml.ts';
import { frame, icon, swapPath, type Controls, type Translate } from '../widgetParts.ts';

export const symbol = icon('M4 8h16l-4-4M20 16H4l4 4');

const FOLDER_ICON = 'M3 6a2 2 0 0 1 2-2h5l2 3h7a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z';
const NOTE_ICON = 'M5 3h10l4 4v14H5zM14 3v5h5M9 12h6m-6 4h4';

const ITEMS: readonly [string, number, 'folder' | 'note'][] = [
  ['shell:folders.seedTravel', 0, 'folder'],
  ['alpine.weekend', 0, 'note'],
  ['alpine.sampleLake', 0, 'note'],
  ['shell:folders.seedTeam', 1, 'folder'],
  ['notes:templates.starter.meetingName', 1, 'note'],
];

export function render(t: Translate, locale: string) {
  const num = new Intl.NumberFormat(locale);
  const spaces = [t('shell:spaces.personal'), t('shell:spaces.work')] as const;
  const folderLabel = t('looks:icons.folder');
  const noteLabel = t('notes:newMenu.note');
  const rowHtml = (idx: number) => {
    const [key, space, kind] = ITEMS[idx]!;
    const active = idx === 0;
    const style = active
      ? 'display:flex;align-items:center;gap:8px;width:100%;border:0;border-radius:7px;padding:7px 8px;text-align:start;background:var(--tint-wash);color:var(--tint-ink);font-weight:620'
      : 'display:flex;align-items:center;gap:8px;width:100%;border:0;border-radius:7px;padding:7px 8px;text-align:start;background:transparent;color:var(--ink)';
    return `<button type="button" data-item="${idx}" data-space="${space}" aria-pressed="${active}" style="${style}">
      ${icon(kind === 'folder' ? FOLDER_ICON : NOTE_ICON)}
      <span style="flex:1;min-width:0">${esc(t(key))}</span>
      <small style="color:var(--ink-3);font-size:.78em">${esc(kind === 'folder' ? folderLabel : noteLabel)}</small>
    </button>`;
  };
  const counts = [ITEMS.filter(([, s]) => s === 0).length, ITEMS.filter(([, s]) => s === 1).length];
  return frame(t, {
    symbol,
    title: t('alpineFeatures.name.move-between-spaces'),
    subtitle: t('shell:spaces.moveToSpaceTitle'),
    hint: `${t(ITEMS[0]![0])} · ${spaces[0]}`,
    action: t('shell:spaces.moveToSpaceTitle'),
    actionIcon: icon(swapPath),
    body: `<div class="ex-layout" data-mspace lang="${esc(locale)}" data-moved="${esc(t('shell:spaces.itemMovedToSpace'))}">
      <div class="ex-chips" role="group" aria-label="${esc(t('shell:spaces.moveToSpaceTitle'))}">
        ${spaces.map((name, s) =>
          `<button type="button" data-dest="${s}" aria-pressed="${s === 0}">${esc(name)} <bdi dir="ltr" data-chip-count="${s}">${esc(num.format(counts[s]!))}</bdi></button>`).join('')}
      </div>
      <div class="ex-split">
        ${spaces.map((name, s) => `<div class="ex-note" data-panel="${s}" style="display:grid;gap:6px;padding:10px">
          <div style="display:flex;align-items:center;justify-content:space-between;gap:8px">
            <b>${esc(name)}</b>
            <span class="ex-badge"${s === 0 ? ' data-tone="ok"' : ''}><bdi dir="ltr" data-count="${s}">${esc(num.format(counts[s]!))}</bdi></span>
          </div>
          <div class="ex-rows" data-list="${s}">${ITEMS.map((_, i) => ITEMS[i]![1] === s ? rowHtml(i) : '').join('')}</div>
        </div>`).join('')}
      </div>
    </div>`,
  });
}

export function mount({ root, status, action }: Controls) {
  const wrap = root.querySelector<HTMLElement>('[data-mspace]')!;
  const dests = Array.from(wrap.querySelectorAll<HTMLButtonElement>('[data-dest]'));
  const lists = [wrap.querySelector<HTMLElement>('[data-list="0"]')!, wrap.querySelector<HTMLElement>('[data-list="1"]')!];
  const items = Array.from(wrap.querySelectorAll<HTMLButtonElement>('[data-item]'));
  const num = new Intl.NumberFormat(wrap.lang);
  const spaceNames = [0, 1].map(s => wrap.querySelector(`[data-panel="${s}"] b`)!.textContent!);
  let selected = items[0]!;

  function syncUI() {
    const curSpace = Number(selected.dataset.space);
    dests.forEach((btn, s) => btn.setAttribute('aria-pressed', String(s === curSpace)));
    for (const item of items) {
      const on = item === selected;
      item.setAttribute('aria-pressed', String(on));
      item.style.background = on ? 'var(--tint-wash)' : 'transparent';
      item.style.color = on ? 'var(--tint-ink)' : 'var(--ink)';
      item.style.fontWeight = on ? '620' : '';
    }
    for (const s of [0, 1]) {
      const formatted = num.format(lists[s]!.childElementCount);
      wrap.querySelector(`[data-count="${s}"]`)!.textContent = formatted;
      wrap.querySelector(`[data-chip-count="${s}"]`)!.textContent = formatted;
    }
  }

  function moveTo(target: number) {
    const label = selected.querySelector('span')!.textContent!;
    if (Number(selected.dataset.space) !== target) {
      selected.dataset.space = String(target);
      lists[target]!.prepend(selected);
    }
    syncUI();
    status.textContent = `${label} · ${wrap.dataset.moved!.replace('{{space}}', spaceNames[target]!)}`;
  }

  items.forEach(item => item.addEventListener('click', () => {
    selected = item;
    syncUI();
    status.textContent = `${item.querySelector('span')!.textContent} · ${spaceNames[Number(item.dataset.space)]}`;
  }));
  dests.forEach((btn, s) => btn.addEventListener('click', () => moveTo(s)));
  action.addEventListener('click', () => moveTo(1 - Number(selected.dataset.space)));
}
