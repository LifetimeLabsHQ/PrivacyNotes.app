import { escapeHtml as esc } from '../../src/escapeHtml.ts';
import { frame, icon, type Controls, type Translate } from '../widgetParts.ts';

export const symbol = icon('M5 9h15M4 15h15M10 3 7 21M17 3l-3 18');

export function render(t: Translate, locale: string) {
  const tags = [t('heroApp.notes.tag1'), '#people/katie', '#alps'];
  const filter = t('settings:ninjaGuide.modes.tagsTitle');
  return frame(t, {
    symbol, title: t('shell:tagsRail.tags'), subtitle: t('alpineExamples.local.notes'),
    hint: filter, action: t('common:actions.add'), actionIcon: icon('M5 12h14M12 5v14'),
    body: `<div class="ex-tags" lang="${esc(locale)}">
      <div class="ex-note">
        <label class="ex-text"><textarea dir="auto" rows="3" maxlength="1000" aria-label="${esc(t('notes:newMenu.note'))}">${esc(t('alpine.sampleLake'))}
${esc(tags.join(' '))}</textarea></label>
        <div class="ex-chips"></div>
      </div>
      <label class="ex-text">${icon('M18 10.5a7.5 7.5 0 1 1-15 0 7.5 7.5 0 1 1 15 0ZM16 16l5 5')}
        <input type="search" dir="auto" autocomplete="off" value="katie" placeholder="${esc(filter)}" aria-label="${esc(filter)}">
      </label>
      <div class="ex-rows">${[...tags, t('heroApp.notes.tag2')].map(tag => `<div><bdi>${esc(tag.slice(1))}</bdi></div>`).join('')}</div>
      <div class="ex-empty" hidden>${esc(t('common:state.noResults'))}</div>
    </div>`,
  });
}

export function mount({ root, status, action }: Controls) {
  const box = root.querySelector<HTMLElement>('.ex-tags')!;
  const note = box.querySelector('textarea')!;
  const chips = box.querySelector<HTMLElement>('.ex-chips')!;
  const search = box.querySelector('input')!;
  const rows = box.querySelectorAll<HTMLElement>('.ex-rows > div');
  const empty = box.querySelector<HTMLElement>('.ex-empty')!;
  const label = action.querySelector('span')!;
  const add = label.textContent;
  const number = new Intl.NumberFormat(box.lang);
  const fold = (text: string) => text.toLocaleLowerCase(box.lang);
  let insertion = '';

  function filter() {
    const query = fold(search.value.trim().replace(/^#/, ''));
    const matches = (tag: string) => !!query && fold(tag).includes(query);
    let count = 0;
    for (const row of rows) {
      row.hidden = !!query && !matches(row.textContent!);
      if (!row.hidden) count++;
    }
    for (const chip of chips.querySelectorAll('button')) {
      chip.setAttribute('aria-pressed', String(matches(chip.textContent!.slice(1))));
    }
    empty.hidden = count > 0;
    status.textContent = `${search.placeholder} · ${number.format(count)} / ${number.format(rows.length)}`;
  }

  function update() {
    const tags = new Set<string>();
    const inline = /(?:^|[\s([])(#[\p{L}_][\p{L}\p{N}\p{M}_-]*(?:\/[\p{L}\p{N}\p{M}_-]+)*)/gu;
    for (const match of note.value.matchAll(inline)) tags.add(match[1]!);
    chips.replaceChildren();
    for (const tag of tags) {
      const chip = document.createElement('button');
      chip.type = 'button';
      chip.dir = 'auto';
      chip.textContent = tag;
      chip.addEventListener('click', () => {
        search.value = search.value === tag.slice(1) ? '' : tag.slice(1);
        filter();
      });
      chips.append(chip);
    }
    const sample = tags.has('#packed') ? '#trail' : '#packed';
    insertion = /\S$/.test(note.value) ? ' ' + sample : sample;
    label.textContent = `${add} ${sample}`;
    action.disabled = tags.has(sample) || note.value.length + insertion.length > note.maxLength;
    filter();
  }

  note.addEventListener('input', update);
  search.addEventListener('input', filter);
  action.addEventListener('click', () => {
    note.value += insertion;
    note.focus();
    note.setSelectionRange(note.value.length, note.value.length);
    update();
  });
  update();
}
