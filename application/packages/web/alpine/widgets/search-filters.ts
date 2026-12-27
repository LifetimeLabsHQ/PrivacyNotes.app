import { escapeHtml as esc } from '../../src/escapeHtml.ts';
import { appendMatches, frame, icon, type Controls, type Translate } from '../widgetParts.ts';

const glass = 'M18 10.5a7.5 7.5 0 1 1-15 0 7.5 7.5 0 1 1 15 0ZM16 16l5 5';
export const symbol = icon('M3 7h4m4 0h10M3 17h10m4 0h4M7 7a2 2 0 1 0 4 0 2 2 0 0 0-4 0m6 10a2 2 0 1 0 4 0 2 2 0 0 0-4 0');

export function render(t: Translate, locale: string) {
  const swiss = t('alpine.swissTag'), food = t('heroApp.notes.tag2');
  const notes = [
    [t('alpineExamples.ninja.name'), t('alpineExamples.ninja.trail'), [swiss]],
    [t('alpine.sampleLake'), t('alpine.sampleTrip'), [swiss, food]],
    [t('alpineExamples.smart.title'), t('alpineExamples.smart.receipt'), [food]],
  ] as const;
  const example = t('alpineExamples.ninja.lake');
  const search = t('notes:search.placeholderNotes');
  return frame(t, {
    title: t('alpineExamples.local.notes'), subtitle: t('alpineFeatures.name.search-filters'), symbol,
    body: `<div class="ex-find" lang="${esc(locale)}" data-query="${esc(example)}" data-clear="${esc(t('common:actions.clearSearch'))}">
      <label class="ex-text">${icon(glass)}<input type="search" autocomplete="off" maxlength="100" dir="auto"
        aria-label="${esc(search)}" placeholder="${esc(search)}"></label>
      <div role="group" aria-label="${esc(t('notes:search.filters'))}">
        ${[swiss, food].map(tag => `<button type="button" aria-pressed="false">${icon('M5 12h14M12 5v14')}${icon('M5 12l5 5L20 7')}${esc(tag)}</button>`).join('')}
      </div>
      ${notes.map(([title, body, tags]) => `<div class="ex-match">
        <b>${esc(title)}</b>${tags.map(tag => `<bdi>${esc(tag)}</bdi>`).join('')}
        <p>${esc(body.replace(/<\/?mark>/g, ''))}</p>
      </div>`).join('')}
      <p class="ex-empty" hidden>${esc(t('common:state.noResults'))}</p>
    </div>`,
    hint: t('shell:tagsRail.notes'), action: t('alpineExamples.ninja.try').replace('{{example}}', () => example),
    actionIcon: icon(glass),
  });
}

export function mount({ root, action, status }: Controls) {
  const box = root.querySelector<HTMLElement>('.ex-find')!;
  const input = box.querySelector('input')!;
  const chips = Array.from(box.querySelectorAll('button'));
  const rows = box.querySelectorAll<HTMLElement>('.ex-match');
  const number = new Intl.NumberFormat(box.lang);
  const label = action.querySelector('span')!;
  const hint = status.textContent, prompt = label.textContent;
  let filtered = false;
  function update() {
    const query = input.value.trim();
    const match = query && window.pnSearch.queryMatchesFields(query);
    const ranges = query && window.pnSearch.highlightRanges(query);
    const tags = chips.filter(chip => chip.getAttribute('aria-pressed') === 'true');
    let count = 0;
    for (const row of rows) {
      const fields = Array.from(row.children, field => field.textContent!);
      row.hidden = !tags.every(tag => fields.includes(tag.textContent!)) || (!!match && !match(fields));
      if (row.hidden) continue;
      count++;
      fields.forEach((text, i) => {
        const field = row.children[i]!;
        field.textContent = '';
        appendMatches(field, text, ranges);
      });
    }
    filtered = !!query || tags.length > 0;
    status.textContent = `${hint} · ${number.format(count)} / ${number.format(rows.length)}`;
    box.querySelector<HTMLElement>('.ex-empty')!.hidden = count > 0;
    label.textContent = filtered ? box.dataset.clear! : prompt;
    action.querySelector('path')!.setAttribute('d', filtered ? 'M6 6l12 12M18 6 6 18' : glass);
  }
  chips.forEach(chip => chip.addEventListener('click', () => {
    chip.setAttribute('aria-pressed', String(chip.getAttribute('aria-pressed') !== 'true'));
    update();
  }));
  input.addEventListener('input', update);
  action.addEventListener('click', () => {
    input.value = filtered ? '' : box.dataset.query!;
    chips.forEach(chip => chip.setAttribute('aria-pressed', 'false'));
    update();
  });
  update();
}
