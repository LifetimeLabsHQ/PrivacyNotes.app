import { escapeHtml as esc } from '../../src/escapeHtml.ts';
import { formatBytes } from '../../src/formatBytes.ts';
import { bindSwitcher, frame, icon, switcher, type Controls, type Translate } from '../widgetParts.ts';

const trash = icon('M3 6h18M9 6V3h6v3M5 6l1 15h12l1-15M10 10v7m4-7v7');
export const symbol = icon('M3 5h7l2 3h9v12H3zM8 14l3 3 5-6');

export function render(t: Translate, locale: string) {
  const unused = t('shell:filesList.filterUnused');
  const filters = [t('shell:filesList.filterAll'), unused, t('shell:cli.localActPictures'), t('alpineExamples.storage.pdfs')];
  const trip = t('alpineExamples.local.notes');
  const files = [
    [2, 'Oeschinensee.jpg', 3_200_000, [trip, t('alpine.sampleLake')]],
    [2, 'IMG_0824.jpg', 4_800_000, []],
    [3, 'Kandersteg.pdf', 1_500_000, [t('alpineExamples.markdown.tickets')]],
    [0, 'REC_0312.m4a', 2_400_000, []],
  ] as const;
  const used = t('notes:connections.usedIn');
  return frame(t, {
    symbol, title: t('alpineFeatures.name.file-cleanup'), subtitle: t('shell:tagsRail.files'),
    hint: t('alpineExamples.cleanup.freed'), action: t('alpineExamples.cleanup.deleteUnused'), actionIcon: trash,
    body: `<div class="ex-fclean" lang="${esc(locale)}">
      ${switcher(t('shell:filesList.filterLabel'), filters)}
      <div class="ex-rows">${files.map(([kind, name, size, notes]) =>
        `<div data-kind="${kind}" data-size="${size}">
          <button type="button" class="ex-btn-sm" aria-expanded="false"><bdi>${name}</bdi><bdi>${formatBytes(size)}</bdi>
            <span class="ex-badge">${notes.length ? esc(used) + ' · ' + notes.length : esc(unused)}</span>
          </button>
          ${notes.length ? '' : `<button type="button" class="ex-btn-sm" aria-label="${esc(t('common:actions.delete'))} ${name}">${trash}</button>`}
          <div class="ex-note" hidden>${notes.length ? notes.map(note => `<div dir="auto">${esc(note)}</div>`).join('') : esc(unused)}</div>
        </div>`).join('')}</div>
      <div class="ex-empty" hidden>${esc(t('shell:filesList.noUnusedFiles'))}</div>
      <button type="button" class="ex-btn-sm" hidden>${esc(t('notes:editor.undo'))}</button>
    </div>`,
  });
}

export function mount({ root, status, action }: Controls) {
  const rows = Array.from(root.querySelectorAll<HTMLElement>('.ex-fclean [data-size]'));
  const unused = rows.filter(row => row.querySelector('button + button'));
  const undo = root.querySelector<HTMLButtonElement>('.ex-fclean > button')!;
  const empty = root.querySelector<HTMLElement>('.ex-empty')!;
  const hint = status.textContent;
  const history: HTMLElement[][] = [];
  let filter = 0;

  function update() {
    const deleted = history.flat();
    for (const row of rows) {
      row.hidden = deleted.includes(row) || (filter === 1 ? !unused.includes(row) : filter !== 0 && Number(row.dataset.kind) !== filter);
    }
    action.disabled = deleted.length === unused.length;
    empty.hidden = filter !== 1 || !action.disabled;
    undo.hidden = !deleted.length;
    const freed = deleted.reduce((sum, row) => sum + Number(row.dataset.size), 0);
    status.textContent = hint.replace('{{size}}', formatBytes(freed));
  }

  function remove(batch: HTMLElement[]) {
    history.push(batch);
    update();
    undo.focus();
  }

  for (const row of rows) {
    const inspect = row.querySelector('button')!;
    const panel = row.querySelector<HTMLElement>('.ex-note')!;
    inspect.addEventListener('click', () => {
      panel.hidden = !panel.hidden;
      inspect.setAttribute('aria-expanded', String(!panel.hidden));
    });
    row.querySelector('button + button')?.addEventListener('click', () => remove([row]));
  }
  bindSwitcher(root, index => { filter = index; update(); });
  action.addEventListener('click', () => remove(unused.filter(row => !history.flat().includes(row))));
  undo.addEventListener('click', () => {
    history.pop();
    update();
    if (undo.hidden) action.focus();
  });
  update();
}
