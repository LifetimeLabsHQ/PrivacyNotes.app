import { escapeHtml as esc } from '../../src/escapeHtml.ts';
import { frame, icon, swapPath, type Controls, type Translate } from '../widgetParts.ts';

export const symbol = icon('M3 3h8v8H3zM13 3h8v5h-8zM13 10h8v11h-8zM3 13h8v8H3z');

const PRESETS: readonly { key: string; tiles: readonly string[]; wide?: string }[] = [
  { key: 'shell:dashboard.layout.everyday', tiles: ['calendar', 'tasks', 'recent', 'pinned'] },
  { key: 'notes:newMenu.journal', tiles: ['today', 'onThisDay', 'calendar'], wide: 'today' },
  { key: 'shell:dashboard.layout.planner', tiles: ['upcoming', 'tasks', 'calendar'], wide: 'upcoming' },
  { key: 'shell:dashboard.layout.writer', tiles: ['quick', 'recent', 'pinned'], wide: 'quick' },
  { key: 'shell:dashboard.layout.wellness', tiles: ['checkIn', 'today', 'calendar'], wide: 'checkIn' },
];

const TILES: readonly [string, string, string, string][] = [
  ['calendar', 'M4 5h16v16H4zM8 3v5m8-5v5M4 10h16', 'shell:tagsRail.calendar', 'heroCard.today'],
  ['tasks', 'M3 4h18v16H3zM7 12l3 3 7-7', 'shell:dashboard.w.tasks.name', 'alpine.tickets'],
  ['recent', 'M5 3h10l4 4v14H5zM14 3v5h5M9 12h6', 'shell:dashboard.w.recent.name', 'alpineTour.board.trail'],
  ['pinned', 'M7 3h10l-2 7 4 4v1H5v-1l4-4zM12 15v6', 'shell:tagsRail.pinned', 'notes:templates.starter.packingName'],
  ['today', 'M4 4h16v16H4zM8 8h8M8 12h8M8 16h5', 'shell:dashboard.w.today.name', 'alpine.sampleLake'],
  ['onThisDay', 'M12 8v4l3 2M3 12a9 9 0 1 0 3-6.7L3 8', 'shell:dashboard.w.onThisDay.name', 'alpine.weekend'],
  ['upcoming', 'M12 6v6l4 2M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0Z', 'shell:dashboard.w.upcoming.name', 'shell:calendar.seedDemo.conference'],
  ['quick', 'M12 5v14M5 12h14', 'shell:dashboard.w.quickCapture.name', 'alpine.weekend'],
  ['checkIn', 'M12 20s-7-4.5-7-10a4 4 0 0 1 7-2.6A4 4 0 0 1 19 10c0 5.5-7 10-7 10Z', 'shell:dashboard.w.checkIn.name', 'trackers:labels.sleep'],
];

export function render(t: Translate, locale: string) {
  const num = new Intl.NumberFormat(locale);
  const title = t('alpineFeatures.name.home-layout-presets');
  const first = PRESETS[0]!;
  const initialSet = new Set(first.tiles);
  const chips = PRESETS.map((p, i) =>
    `<button type="button" data-preset="${i}" aria-pressed="${i === 0}">${esc(t(p.key))}</button>`).join('');
  const cards = TILES.map(([id, path, nameKey, sampleKey]) =>
    `<div class="ex-note" data-tile="${id}"${initialSet.has(id) ? '' : ' hidden'} style="display:grid;gap:4px;align-content:start;padding:10px 12px;min-width:0">
      <div style="display:flex;align-items:center;gap:6px;color:var(--tint-ink)">${icon(path)}<b style="color:var(--ink);font-size:.9em">${esc(t(nameKey))}</b></div>
      <small style="color:var(--ink-3);font-size:.82em">${esc(t(sampleKey))}</small>
    </div>`).join('');
  return frame(t, {
    symbol,
    title,
    subtitle: t('shell:dashboard.layouts'),
    hint: `${t(first.key)} · ${num.format(first.tiles.length)}`,
    action: t('common:actions.next'),
    actionIcon: icon(swapPath),
    body: `<div class="ex-layout" data-hlp lang="${esc(locale)}">
      <div class="ex-chips" role="group" aria-label="${esc(t('shell:dashboard.layouts'))}">${chips}</div>
      <div data-grid style="display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:8px">${cards}</div>
    </div>`,
  });
}

export function mount({ root, status, action }: Controls) {
  const wrap = root.querySelector<HTMLElement>('[data-hlp]')!;
  const chips = Array.from(wrap.querySelectorAll<HTMLButtonElement>('[data-preset]'));
  const grid = wrap.querySelector<HTMLElement>('[data-grid]')!;
  const tiles = new Map(Array.from(grid.querySelectorAll<HTMLElement>('[data-tile]')).map(el => [el.dataset.tile!, el]));
  const num = new Intl.NumberFormat(wrap.lang);
  let current = 0;

  function apply(index: number) {
    current = index;
    const preset = PRESETS[index]!;
    const active = new Set(preset.tiles);
    chips.forEach((chip, i) => chip.setAttribute('aria-pressed', String(i === index)));
    for (const [id, tile] of tiles) {
      tile.hidden = !active.has(id);
      tile.style.gridColumn = '';
      tile.style.borderInlineStart = '';
    }
    for (const id of preset.tiles) {
      const tile = tiles.get(id)!;
      if (preset.wide === id) {
        tile.style.gridColumn = '1 / -1';
        tile.style.borderInlineStart = '3px solid var(--tint)';
      }
      grid.append(tile);
    }
    status.textContent = `${chips[index]!.textContent} · ${num.format(preset.tiles.length)}`;
  }

  chips.forEach((chip, i) => chip.addEventListener('click', () => apply(i)));
  action.addEventListener('click', () => apply((current + 1) % PRESETS.length));
}
