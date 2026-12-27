import { escapeHtml as esc } from '../../src/escapeHtml.ts';
import { evaluateTable, formatFormulaValue } from '../../src/tableFormula.ts';
import { frame, icon, swapPath, type Controls, type Translate } from '../widgetParts.ts';

export const symbol = icon('M3 4h18v16H3zM3 9h18M3 14h18M13 9v11');

function calculate(values: string[], average: boolean, locale: string) {
  const formula = `=${average ? 'AVERAGE' : 'SUM'}(B2:B${values.length + 1})`;
  const result = evaluateTable([[], ...values.map(value => ['', value]), ['', formula]]).at(-1)![1];
  const answer = result && 'value' in result ? formatFormulaValue(result.value, locale) : '–';
  return { formula, answer };
}

export function render(t: Translate, locale: string) {
  const costs = [
    [t('alpineExamples.kanban.tickets'), '36'],
    [t('alpineTour.board.cabin'), '98'],
    [t('looks:icons.boat'), '40'],
  ] as const;
  const price = t('header.price') + ' · CHF';
  const { formula, answer } = calculate(costs.map(([, value]) => value), false, locale);
  return frame(t, {
    title: t('alpineExamples.ninja.name'), subtitle: t('alpineFeatures.name.table-formulas'), symbol,
    body: `<table class="ex-costs" lang="${esc(locale)}">
      <thead><tr><th scope="col">${esc(t('alpineTour.board.trip'))}</th><th scope="col">${esc(price)}</th></tr></thead>
      <tbody>${costs.map(([label, value], i) => `<tr>
        <th scope="row">${esc(label)}</th>
        <td><label><bdi dir="ltr">B${i + 2}</bdi>
          <input type="number" inputmode="decimal" step="any" autocomplete="off" value="${esc(value)}"
            aria-label="${esc(label)} · ${esc(price)}"></label></td>
      </tr>`).join('')}</tbody>
      <tfoot><tr><th scope="row"><code dir="ltr">${esc(formula)}</code></th>
        <td><output>${esc(answer)}</output></td></tr></tfoot>
    </table>`,
    hint: t('editor:table.formula.SUM'), action: t('editor:table.formula.AVERAGE'), actionIcon: icon(swapPath),
  });
}

export function mount({ root, action, status }: Controls) {
  const table = root.querySelector('table')!;
  const fields = table.querySelectorAll('input');
  const code = table.querySelector('code')!;
  const output = table.querySelector('output')!;
  const label = action.querySelector('span')!;
  let average = false;
  function update() {
    const { formula, answer } = calculate(Array.from(fields, field => field.value), average, table.lang);
    code.textContent = formula;
    output.textContent = answer;
  }
  table.addEventListener('input', update);
  action.addEventListener('click', () => {
    average = !average;
    [status.textContent, label.textContent] = [label.textContent, status.textContent];
    update();
  });
}
