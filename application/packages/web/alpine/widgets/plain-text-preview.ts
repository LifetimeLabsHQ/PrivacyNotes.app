import { escapeHtml as esc } from '../../src/escapeHtml.ts';
import { appendMatches, bindSwitcher, frame, icon, swapPath, switcher, type Controls, type Translate } from '../widgetParts.ts';

export const symbol = icon('M5 3h9l5 5v13H5zM14 3v5h5M8 12h8m-8 4h6');

export function render(t: Translate, locale: string) {
  const table = t('editor:toolbar.table'), raw = t('alpineExamples.csv.raw');
  const search = esc(t('common:actions.search'));
  const headings = [t('alpineTour.board.trip'), 'CHF'] as const;
  const csv = [
    headings,
    [t('alpineExamples.markdown.tickets'), 36],
    [t('alpineTour.board.cabin'), 98],
    [t('looks:icons.coffee'), 4],
    [t('looks:icons.boat'), 40],
  ] as const;
  const lines = csv.map(([item, cost]) => `"${item.replaceAll('"', '""')}",${cost}`);
  return frame(t, {
    title: t('alpineExamples.ninja.name') + '.csv', subtitle: t('alpineFeatures.name.plain-text-preview'), symbol,
    body: `<div class="ex-csv" lang="${esc(locale)}">
      ${switcher(t('alpineExamples.markdown.label'), [table, raw])}
      <label class="ex-text">${icon('M18 10.5a7.5 7.5 0 1 1-15 0 7.5 7.5 0 1 1 15 0ZM16 16l5 5')}
        <input type="search" dir="auto" autocomplete="off" maxlength="100" placeholder="${search}" aria-label="${search}"></label>
      <table class="ex-costs"><thead><tr>${headings.map(name =>
        `<th scope="col"><button type="button">${esc(name)} <span aria-hidden="true">↕</span></button></th>`).join('')}
      </tr></thead><tbody></tbody></table>
      <pre class="ex-note" dir="ltr" hidden>${esc(lines.join('\n'))}</pre>
      <p class="ex-empty" hidden>${esc(t('common:state.noResults'))}</p>
    </div>`,
    hint: table, action: raw, actionIcon: icon(swapPath),
  });
}

export function mount({ root, status, action }: Controls) {
  const box = root.querySelector<HTMLElement>('.ex-csv')!;
  const input = box.querySelector('input')!;
  const table = box.querySelector('table')!;
  const pre = box.querySelector('pre')!;
  const empty = box.querySelector<HTMLElement>('.ex-empty')!;
  const views = box.querySelectorAll('.ex-choices button');
  const headers = table.querySelectorAll('th');
  const [heading, ...lines] = pre.textContent!.split('\n');
  // The sample always has one quoted label and one integer, even when a label contains commas.
  const rows = lines.map(line => {
    const split = line.lastIndexOf(',');
    return { line, fields: [line.slice(1, split - 1).replaceAll('""', '"'), line.slice(split + 1)] };
  });
  const number = new Intl.NumberFormat(box.lang);
  const order = new Intl.Collator(box.lang, { numeric: true });
  let raw = false, column = -1, ascending = true;
  function update() {
    const query = input.value.trim();
    const matches = query && window.pnSearch.queryMatchesFields(query);
    const ranges = query && window.pnSearch.highlightRanges(query);
    const visible = rows.filter(row => !matches || matches(row.fields));
    table.hidden = raw;
    pre.hidden = !raw;
    empty.hidden = visible.length > 0;
    if (raw) {
      pre.textContent = heading!;
      for (const row of visible) {
        pre.append('\n');
        appendMatches(pre, row.line, ranges);
      }
    } else {
      if (column >= 0) visible.sort((a, b) => order.compare(a.fields[column]!, b.fields[column]!) * (ascending ? 1 : -1));
      const body = table.tBodies[0]!;
      body.replaceChildren();
      for (const row of visible) {
        const tr = body.insertRow();
        for (const field of row.fields) appendMatches(tr.insertCell(), field, ranges);
      }
    }
    status.textContent = `${views[raw ? 1 : 0]!.textContent} · ${number.format(visible.length)} / ${number.format(rows.length)}`;
    action.querySelector('span')!.textContent = views[raw ? 0 : 1]!.textContent;
  }
  headers.forEach((header, index) => header.querySelector('button')!.addEventListener('click', () => {
    ascending = column !== index || !ascending;
    column = index;
    headers.forEach((cell, i) => {
      if (i === column) cell.setAttribute('aria-sort', ascending ? 'ascending' : 'descending');
      else cell.removeAttribute('aria-sort');
      cell.querySelector('span')!.textContent = i !== column ? '↕' : ascending ? '↑' : '↓';
    });
    update();
  }));
  const select = bindSwitcher(root, index => {
    raw = index === 1;
    update();
  });
  input.addEventListener('input', update);
  action.addEventListener('click', () => select(raw ? 0 : 1));
  update();
}
