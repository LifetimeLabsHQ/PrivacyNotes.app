import { escapeHtml as esc } from '../../src/escapeHtml.ts';
import { frame, icon, type Controls, type Translate } from '../widgetParts.ts';

export const symbol = icon('M4 5h2m4 0h10M4 12h2m4 0h10M4 19h2m4 0h10');

export function render(t: Translate, locale: string) {
  const all = t('notes:vaultFilter.all');
  const folders = [all, t('shell:folders.seedTravel'), t('shell:spaces.work'), t('shell:folders.unfiled')];
  const tags = [all, t('alpineExamples.allItems.swiss'), `#${t('alpineExamples.bulk.urgent')}`, t('shell:tagsRail.untagged')];
  const search = esc(t('common:actions.search'));
  function chips(label: string, options: string[]) {
    return `<div class="ex-chips" role="group" aria-label="${esc(label)}">
      ${options.map((name, i) => `<button type="button" aria-pressed="${i === 0}">${esc(name)}</button>`).join('')}
    </div>`;
  }
  function row(type: string, title: string, folder: number, tag: number) {
    return `<div data-folder="${folder}" data-tag="${tag}">
      <span class="ex-badge">${esc(type)}</span> <b>${esc(title)}</b>
      <small>${esc(folders[folder]!)} · ${esc(tags[tag]!)}</small>
    </div>`;
  }
  return frame(t, {
    symbol, title: t('alpineFeatures.name.all-items-view'), subtitle: t('notes:search.filters'),
    hint: all, action: t('alpineExamples.allItems.cleanup'), actionIcon: icon('M3 5h18l-7 8v6l-4-2v-4z'),
    body: `<div class="ex-allv" lang="${esc(locale)}">
      <label class="ex-text">${icon('M17 10a7 7 0 1 1-14 0 7 7 0 1 1 14 0m-2 5 6 6')}<input type="search" aria-label="${search}" placeholder="${search}"></label>
      ${chips(t('looks:captionFolder'), folders)}
      ${chips(t('looks:captionTag'), tags)}
      <div class="ex-note ex-rows">
        ${row(t('notes:newMenu.note'), t('alpine.weekend'), 1, 1)}
        ${row(t('notes:newMenu.task'), t('alpineExamples.cli.call'), 2, 2)}
        ${row(t('notes:newMenu.bookmark'), t('alpineExamples.ninja.name'), 3, 1)}
        ${row(t('notes:newMenu.contact'), t('heroApp.contacts.name'), 3, 3)}
        ${row(t('notes:newMenu.task'), t('heroApp.canvas.step2'), 1, 2)}
        ${row(t('notes:newMenu.note'), t('alpineExamples.cli.summary'), 2, 3)}
        <div hidden>${esc(t('common:state.noResults'))}</div>
      </div>
    </div>`,
  });
}

export function mount({ root, status, action }: Controls) {
  const box = root.querySelector<HTMLElement>('.ex-allv')!;
  const input = box.querySelector('input')!;
  const groups = box.querySelectorAll('.ex-chips');
  const rows = box.querySelectorAll<HTMLElement>('[data-folder]');
  const empty = box.querySelector<HTMLElement>('.ex-rows > :last-child')!;
  const fmt = new Intl.NumberFormat(box.lang);
  let folder = 0, tag = 0;
  function draw() {
    const query = input.value.trim().toLocaleLowerCase(box.lang);
    groups.forEach((group, i) => group.querySelectorAll('button').forEach((button, j) => {
      button.setAttribute('aria-pressed', String(j === (i ? tag : folder)));
    }));
    let count = 0;
    rows.forEach(row => {
      row.hidden = (folder !== 0 && folder !== Number(row.dataset.folder))
        || (tag !== 0 && tag !== Number(row.dataset.tag))
        || !row.textContent.toLocaleLowerCase(box.lang).includes(query);
      if (!row.hidden) count++;
    });
    empty.hidden = count > 0;
    status.textContent = `${fmt.format(count)} / ${fmt.format(rows.length)}`;
    action.setAttribute('aria-pressed', String(folder === 3 && tag === 3));
  }
  groups.forEach((group, i) => group.querySelectorAll('button').forEach((button, j) => {
    button.onclick = () => {
      if (i) tag = tag === j ? 0 : j;
      else folder = folder === j ? 0 : j;
      draw();
    };
  }));
  input.oninput = draw;
  action.onclick = () => {
    folder = tag = folder === 3 && tag === 3 ? 0 : 3;
    draw();
  };
  draw();
}
