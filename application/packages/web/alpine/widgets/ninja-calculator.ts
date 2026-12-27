import { escapeHtml as esc } from '../../src/escapeHtml.ts';
import { evaluateTable, formatFormulaValue } from '../../src/tableFormula.ts';
import { bindSwitcher, frame, icon, switcher, type Controls, type Translate } from '../widgetParts.ts';

export const symbol = icon('M5 3h14v18H5zM8 7h8M8 11h1m3 0h1m3 0h.1M8 15h1m3 0h1m3 0v3M8 18h5');
const expressions = ['=48/4', '=(36+98+40)/3', '=1250*0.18', '=SQRT(144)+8'];

export function render(t: Translate, locale: string) {
  const title = t('alpineFeatures.name.ninja-calculator');
  const note = t('alpineTour.board.trip');
  return frame(t, {
    symbol, title, subtitle: t('alpineExamples.ninja.label'),
    body: `<div class="ex-calc" lang="${esc(locale)}" data-done="${esc(t('common:actions.done'))}">
      <div dir="ltr" translate="no">${switcher(title, expressions)}</div>
      <label class="ex-text"><input dir="ltr" aria-label="${esc(title)}" value="${esc(expressions[0]!)}"
        autocomplete="off" autocapitalize="off" spellcheck="false"></label>
      <output dir="ltr">${esc(formatFormulaValue(12, locale))}</output>
      <button type="button" class="ex-btn-sm">${esc(t('alpineExamples.calc.keep'))}</button>
      <label class="ex-note">${esc(note)}<span class="ex-text"><textarea rows="2" dir="auto"
        aria-label="${esc(t('notes:newMenu.note'))}">${esc(t('alpineTour.board.cabin'))}</textarea></span></label>
    </div>`,
    hint: note, action: t('media:pdfEdit.insertIntoNote'), actionIcon: icon('M12 4v16M4 12h16'),
  });
}

export function mount({ root, status, action }: Controls) {
  const panel = root.querySelector<HTMLElement>('.ex-calc')!;
  const input = panel.querySelector('input')!;
  const output = panel.querySelector('output')!;
  const keep = panel.querySelector<HTMLButtonElement>('.ex-btn-sm')!;
  const note = panel.querySelector('textarea')!;
  const hint = status.textContent;
  let answer: number | undefined;

  function update() {
    const text = input.value.trim();
    const expr = text.startsWith('=') ? text : '=' + text;
    const result = evaluateTable([[expr]])[0]![0];
    answer = result && 'value' in result ? result.value : undefined;
    output.textContent = answer === undefined ? '–' : formatFormulaValue(answer, panel.lang);
    keep.disabled = action.disabled = answer === undefined;
    if (action.disabled) action.setAttribute('aria-disabled', 'true');
    else action.removeAttribute('aria-disabled');
    status.textContent = hint;
    panel.querySelectorAll('.ex-choices button').forEach((button, i) =>
      button.setAttribute('aria-pressed', String(expr === expressions[i])));
  }

  function edit(expr: string) {
    input.value = expr;
    input.focus();
    input.setSelectionRange(expr.length, expr.length);
    update();
  }
  bindSwitcher(panel, i => edit(expressions[i]!));
  input.addEventListener('input', update);
  keep.addEventListener('click', () => {
    if (answer !== undefined) edit('=' + answer.toLocaleString('en-US', { useGrouping: false, maximumSignificantDigits: 17 }));
  });
  action.addEventListener('click', () => {
    if (answer === undefined) return;
    note.value += (note.value && !note.value.endsWith('\n') ? '\n' : '') + output.textContent;
    note.scrollTop = note.scrollHeight;
    status.textContent = `${panel.dataset.done} · ${output.textContent}`;
  });
  update();
}
