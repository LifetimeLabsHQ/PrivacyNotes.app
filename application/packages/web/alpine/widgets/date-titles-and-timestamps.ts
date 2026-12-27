import { escapeHtml as esc } from '../../src/escapeHtml.ts';
import { bindSwitcher, frame, icon, switcher, type Controls, type Translate } from '../widgetParts.ts';

export const symbol = icon('M3 5h18v16H3zM7 3v4m10-4v4M3 10h18M7 14h10M7 17h6');

const patterns = ['YYYY-MM-DD', 'ddd, MMM D', 'YYYY-[W]WW'];
const sample = new Date(2026, 9, 14, 14, 30);

export function render(t: Translate, locale: string) {
  const label = t('settings:journals.customPattern');
  const time = new Intl.DateTimeFormat(locale, { timeStyle: 'short' }).format(sample);
  return frame(t, {
    symbol, title: t('alpineFeatures.name.date-titles-and-timestamps'), subtitle: t('notes:header.newNote'),
    hint: t('settings:journals.customPatternHelp'), action: t('alpineExamples.dateTitles.insertDate'), actionIcon: symbol,
    body: `<div class="ex-dtitle" lang="${esc(locale)}" data-time="${esc(time)}">
      ${switcher(t('settings:journals.titlesTitle'), patterns)}
      <label class="ex-layout-row"><span>${esc(label)}</span>
        <span class="ex-text"><input dir="ltr" value="${patterns[0]}" maxlength="80" spellcheck="false" autocomplete="off"></span>
      </label>
      <div class="ex-note">
        <b dir="auto" aria-live="polite" data-empty="${esc(t('common:state.untitled'))}">2026-10-14</b>
        <div class="ex-text"><textarea rows="2" dir="auto" aria-label="${esc(t('notes:newMenu.note'))}">${esc(t('alpineTour.board.trail'))}</textarea></div>
        <div class="ex-chips"><button type="button">${icon('M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0M12 7v5l4 2')}${esc(t('alpineExamples.dateTitles.insertTime'))}</button></div>
      </div>
    </div>`,
  });
}

export function mount({ root, action, status }: Controls) {
  const panel = root.querySelector<HTMLElement>('.ex-dtitle')!;
  const input = panel.querySelector('input')!;
  const title = panel.querySelector('b')!;
  const note = panel.querySelector('textarea')!;
  const hint = status.textContent;
  const tokens = new Map(Object.entries({
    YYYY: '2026', YY: '26', MM: '10', M: '10', DD: '14', D: '14', WW: '42',
    MMMM: sample.toLocaleString(panel.lang, { month: 'long' }),
    MMM: sample.toLocaleString(panel.lang, { month: 'short' }),
    dddd: sample.toLocaleString(panel.lang, { weekday: 'long' }),
    ddd: sample.toLocaleString(panel.lang, { weekday: 'short' }),
  }));
  function preview() {
    const formatted = input.value.replace(/\[([^\]]*)\]|YYYY|YY|MMMM|MMM|MM|M|DD|D|dddd|ddd|WW/g,
      (token, literal: string | undefined) => literal ?? tokens.get(token)!);
    title.textContent = formatted.trim() || title.dataset.empty!;
    action.disabled = !formatted.trim();
    status.textContent = hint;
  }
  const select = bindSwitcher(panel, index => {
    if (index >= 0) input.value = patterns[index]!;
    preview();
  });
  input.oninput = () => select(patterns.indexOf(input.value));
  note.setSelectionRange(note.value.length, note.value.length);
  function insert(value: string) {
    const { selectionStart: start, selectionEnd: end } = note;
    const before = /\S$/.test(note.value.slice(0, start)) ? ' ' : '';
    const after = /^\S/.test(note.value.slice(end)) ? ' ' : '';
    note.setRangeText(before + value + after, start, end, 'end');
    note.focus();
    status.textContent = value;
  }
  panel.querySelector<HTMLButtonElement>('.ex-chips button')!.onclick = () => insert(panel.dataset.time!);
  action.onclick = () => insert(title.textContent!);
}
