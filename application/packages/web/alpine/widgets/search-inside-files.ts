import { escapeHtml as esc } from '../../src/escapeHtml.ts';
import { appendMatches, frame, icon, type Controls, type Translate } from '../widgetParts.ts';

export const symbol = icon('M14 21H4V3h10l5 5v3M14 3v5h5M18 15a4 4 0 1 1-8 0 4 4 0 1 1 8 0m-1 3 4 4');

export function render(t: Translate, locale: string) {
  const trail = t('alpineExamples.sfiles.trail');
  const gondola = t('alpineExamples.sfiles.gondola');
  const time = '17:30';
  const files = [
    ['Kandersteg.pdf', t('shell:fileTypes.pdf'), t('notes:editor.pageNumber').replace('{{value}}', new Intl.NumberFormat(locale).format(4)),
      t('alpineExamples.sfiles.pdf').replace('{{trail}}', trail).replace('{{time}}', time), t('alpineExamples.ocr.trail')],
    ['Signpost.jpg', t('notes:share.formatPicture'), 'OCR',
      `${trail} → ${gondola} · ${time}`, t('alpineExamples.ninja.name')],
    ['Cabin-memo.m4a', t('alpineExamples.voice.label'), '0:42',
      t('alpineExamples.sfiles.memo').replace('{{gondola}}', gondola).replace('{{time}}', time), t('alpineExamples.voice.text')],
  ] as const;
  return frame(t, {
    symbol, title: t('notes:search.files.title'), subtitle: t('notes:search.files.searchable_other')
      .replace('{{count}}', new Intl.NumberFormat(locale).format(files.length)),
    hint: t('alpineHelp.results'), action: t('common:actions.clearSearch'), actionIcon: icon('M6 6l12 12M18 6 6 18'),
    body: `<div class="ex-sfiles" lang="${esc(locale)}" data-empty="${esc(t('common:state.noResults'))}">
      <label class="ex-text">${esc(t('common:actions.search'))}<input type="search" autocomplete="off" dir="auto" maxlength="100" value="${time}"></label>
      <div class="ex-chips">${[trail, time, gondola].map(word => `<button type="button">${esc(word)}</button>`).join('')}</div>
      ${files.map(([name, kind, jump, line, context]) => `<div class="ex-match">
        <span class="ex-badge">${esc(kind)}</span><b dir="ltr">${name}</b>
        <button type="button" class="ex-btn-sm" aria-expanded="false">${esc(jump)}</button>
        <p tabindex="-1" dir="auto">${esc(line)}</p><small hidden>${esc(context)}</small>
      </div>`).join('')}
    </div>`,
  });
}

export function mount({ root, status, action }: Controls) {
  const box = root.querySelector<HTMLElement>('.ex-sfiles')!;
  const input = box.querySelector('input')!;
  const chips = box.querySelectorAll<HTMLButtonElement>('.ex-chips button');
  const rows = box.querySelectorAll<HTMLElement>('.ex-match');
  const number = new Intl.NumberFormat(box.lang);
  const hint = status.textContent;
  function search() {
    const query = input.value.trim();
    const ranges = query && window.pnSearch.highlightRanges(query);
    let count = 0;
    for (const row of rows) {
      row.querySelector('button')!.setAttribute('aria-expanded', 'false');
      row.querySelector('small')!.hidden = true;
      const line = row.querySelector('p')!;
      const text = line.textContent;
      line.replaceChildren();
      const matched = appendMatches(line, text, ranges);
      row.hidden = !!query && !matched;
      if (!row.hidden) count++;
    }
    chips.forEach(chip => chip.setAttribute('aria-pressed', String(query === chip.textContent)));
    status.textContent = count ? `${hint} · ${number.format(count)}` : box.dataset.empty!;
    action.disabled = !input.value;
  }
  for (const row of rows) {
    const jump = row.querySelector('button')!;
    const context = row.querySelector('small')!;
    jump.onclick = () => {
      context.hidden = !context.hidden;
      jump.setAttribute('aria-expanded', String(!context.hidden));
      if (!context.hidden) row.querySelector('p')!.focus();
    };
  }
  chips.forEach(chip => { chip.onclick = () => { input.value = chip.textContent; search(); }; });
  input.oninput = search;
  action.onclick = () => { input.value = ''; search(); input.focus(); };
  search();
}
