import { escapeHtml as esc } from '../../src/escapeHtml.ts';
import { formatBytes } from '../../src/formatBytes.ts';
import { frame, icon, type Controls, type Translate } from '../widgetParts.ts';

const trash = 'M3 6h18M9 6V3h6v3M5 6l1 15h12l1-15M10 10v7m4-7v7';
const quota = 50_000_000;
export const symbol = icon('M4 5h16v14H4zM4 12h16M8 9h1m-1 7h1');

export function render(t: Translate, locale: string) {
  const categories = [t('notes:vaultFilter.all'), t('shell:cli.localActPictures'), t('alpineExamples.storage.pdfs'),
    t('shell:tagsRail.notes'), t('shell:pillars.trash')];
  const items = [
    [1, t('alpine.sampleLake') + '.jpg', 16_000_000],
    [2, 'Kandersteg.pdf', 12_000_000],
    [4, 'IMG_0824.jpg', 8_000_000],
    [4, 'Bern.pdf', 6_000_000],
    [3, t('alpineExamples.local.notes'), 2_000_000],
  ] as const;
  const remove = t('common:actions.delete');
  const title = t('settings:storage.usage.barLabel');
  return frame(t, {
    title, symbol, subtitle: t('settings:storage.usage.largestScope'),
    hint: t('shell:noteOptionsMenu.size'), action: t('common:emptyTrash.title'), actionIcon: icon(trash),
    body: `<div class="ex-storage" lang="${esc(locale)}">
      <div class="ex-bar" aria-hidden="true">${categories.slice(1).map((_, i) => `<span data-kind="${i + 1}"></span>`).join('')}</div>
      <div class="ex-chips" role="group" aria-label="${esc(title)}">${categories.map((name, i) =>
        `<button type="button" data-kind="${i}">${esc(name)}<bdi></bdi></button>`).join('')}</div>
      <b>${esc(t('settings:storage.usage.largestHeading'))}</b>
      <div class="ex-rows">${items.map(([kind, name, size]) =>
        `<div data-kind="${kind}" data-size="${size}"><bdi>${esc(name)}</bdi><bdi>${formatBytes(size)}</bdi>
          ${kind === 4 ? `<button type="button" class="ex-btn-sm" aria-label="${esc(remove)} ${esc(name)}">${icon(trash)}${esc(remove)}</button>` : ''}
        </div>`).join('')}</div>
      <div class="ex-empty" hidden>${esc(t('notes:empty.trash'))}</div>
      <button type="button" class="ex-btn-sm" hidden>${esc(t('notes:editor.undo'))}</button>
    </div>`,
  });
}

export function mount({ root, status, action }: Controls) {
  const chips = root.querySelectorAll<HTMLButtonElement>('.ex-chips button');
  const segments = root.querySelectorAll<HTMLElement>('.ex-bar span');
  const rows = Array.from(root.querySelectorAll<HTMLElement>('[data-size]'));
  const undo = root.querySelector<HTMLButtonElement>('.ex-storage > button')!;
  const empty = root.querySelector<HTMLElement>('.ex-empty')!;
  const label = action.querySelector('span')!;
  const clear = label.textContent;
  const usage = status.textContent;
  const trashRows = rows.filter(row => row.dataset.kind === '4');
  const removed = new Set<HTMLElement>();
  let filter = 0;

  function update() {
    const sizes = Array<number>(chips.length).fill(0);
    for (const row of rows) {
      const kind = Number(row.dataset.kind);
      row.hidden = removed.has(row) || (filter !== 0 && filter !== kind);
      if (removed.has(row)) continue;
      sizes[kind]! += Number(row.dataset.size);
      sizes[0]! += Number(row.dataset.size);
    }
    chips.forEach((chip, i) => {
      chip.setAttribute('aria-pressed', String(filter === i));
      chip.querySelector('bdi')!.textContent = formatBytes(sizes[i]!);
    });
    segments.forEach((segment, i) => { segment.style.width = sizes[i + 1]! / quota * 100 + '%'; });
    const cleared = sizes[4] === 0;
    empty.hidden = filter !== 4 || !cleared;
    undo.hidden = !removed.size || cleared;
    label.textContent = cleared ? undo.textContent : clear;
    action.querySelector('path')!.setAttribute('d', cleared ? 'M9 4 3 10l6 6M3 10h11a6 6 0 0 1 0 12' : trash);
    const value = document.createElement('bdi');
    value.dir = 'ltr';
    value.textContent = `${formatBytes(sizes[0]!).replace(' ', '\u00a0')}\u00a0/\u00a0${formatBytes(quota).replace(' ', '\u00a0')}`;
    const [before, after = ''] = usage.split('{{size}}');
    status.replaceChildren(before ?? '', value, after);
  }

  chips.forEach((chip, i) => chip.addEventListener('click', () => { filter = i; update(); }));
  for (const row of trashRows) {
    row.querySelector('button')!.addEventListener('click', () => {
      removed.add(row);
      update();
      (undo.hidden ? action : undo).focus();
    });
  }
  undo.addEventListener('click', () => {
    removed.clear();
    update();
    action.focus();
  });
  action.addEventListener('click', () => {
    if (removed.size < trashRows.length) {
      for (const row of trashRows) removed.add(row);
    } else removed.clear();
    update();
  });
  update();
}
