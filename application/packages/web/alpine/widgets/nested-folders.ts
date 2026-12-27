import { escapeHtml as esc } from '../../src/escapeHtml.ts';
import { frame, icon, type Controls, type Translate } from '../widgetParts.ts';

export const symbol = icon('M3 6a2 2 0 0 1 2-2h5l2 3h7a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z');
const checked = 'M4 4h16v16H4zM8 12l3 3 5-6';

export function render(t: Translate, locale: string) {
  const folders = t('shell:browseToggle.folders');
  const travel = t('shell:folders.seedTravel');
  const alps = t('alpineTour.board.trip'), lisbon = t('heroApp.contacts.place');
  const folder = (id: string, name: string) =>
    `<button type="button" data-folder="${id}" aria-pressed="${id === 'travel'}">${symbol}${esc(name)}</button>`;
  const note = (id: string, title: string, parent?: string) =>
    `<div data-in="${id}">${esc(title)}${parent ? ` <span class="ex-badge">${esc(parent)}</span>` : ''}</div>`;
  return frame(t, {
    title: travel, subtitle: folders, symbol,
    body: `<div class="ex-split ex-folders" lang="${esc(locale)}">
      <div class="ex-chips" role="group" aria-label="${esc(folders)}">
        <div class="ex-chips">
          <button type="button" aria-expanded="true" aria-label="${esc(travel)}">${icon('M5 12h14')}</button>
          ${folder('travel', travel)}
        </div>
        <div class="ex-chips" data-children>${folder('alps', alps)}${folder('lisbon', lisbon)}</div>
        ${folder('personal', t('shell:spaces.personal'))}
        ${folder('unfiled', t('shell:folders.unfiled'))}
      </div>
      <div class="ex-note ex-rows">
        ${note('travel', t('heroCard.tripTitle'))}
        ${note('alps', t('alpine.sampleLake'), alps)}
        ${note('alps', t('alpineExamples.kanban.title'), alps)}
        ${note('lisbon', t('shell:calendar.seedDemo.conference'), lisbon)}
        ${note('personal', t('mdEditor.sampleTitle'))}
        ${note('unfiled', t('alpineExamples.smart.title'))}
      </div>
    </div>`,
    hint: t('shell:tagsRail.notes'), action: t('notes:folderChip.subfoldersLabel'), actionIcon: icon(checked),
  });
}

export function mount({ root, status, action }: Controls) {
  const box = root.querySelector<HTMLElement>('.ex-folders')!;
  const disclosure = box.querySelector<HTMLButtonElement>('[aria-expanded]')!;
  const children = box.querySelector<HTMLElement>('[data-children]')!;
  const folders = box.querySelectorAll<HTMLButtonElement>('[data-folder]');
  const notes = box.querySelectorAll<HTMLElement>('[data-in]');
  const number = new Intl.NumberFormat(box.lang);
  const hint = status.textContent;
  let selected = folders[0]!, include = true;

  function update() {
    const parent = selected === folders[0];
    folders.forEach(button => button.setAttribute('aria-pressed', String(button === selected)));
    root.querySelector('.ex-title')!.textContent = selected.textContent;
    action.hidden = !parent;
    action.setAttribute('aria-pressed', String(include));
    action.querySelector('path')!.setAttribute('d', include ? checked : 'M4 4h16v16H4z');
    let count = 0;
    for (const note of notes) {
      const badge = note.querySelector<HTMLElement>('.ex-badge');
      note.hidden = note.dataset.in !== selected.dataset.folder && !(parent && include && badge);
      if (badge) badge.hidden = !parent;
      if (!note.hidden) count++;
    }
    status.textContent = `${hint} · ${number.format(count)}`;
  }

  disclosure.addEventListener('click', () => {
    children.hidden = !children.hidden;
    disclosure.setAttribute('aria-expanded', String(!children.hidden));
    disclosure.querySelector('path')!.setAttribute('d', children.hidden ? 'M5 12h14M12 5v14' : 'M5 12h14');
  });
  folders.forEach(button => button.addEventListener('click', () => {
    selected = button;
    update();
  }));
  action.addEventListener('click', () => {
    include = !include;
    update();
  });
  update();
}
