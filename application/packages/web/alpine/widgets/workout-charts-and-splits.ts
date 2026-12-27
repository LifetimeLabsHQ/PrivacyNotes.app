import { escapeHtml as esc } from '../../src/escapeHtml.ts';
import { RTL_LOCALES } from '../../src/localeRoutes.ts';
import { bindSwitcher, frame, icon, switcher, type Controls, type Translate } from '../widgetParts.ts';

export const symbol = icon('M3 4v16h18M6 15l4-6 4 3 6-8');

const splits = [
  { points: '8,55 23,39 42,43 55,22 74,16 84,29', values: [312, 148, 45] },
  { points: '84,29 75,45 87,57 113,51 126,32 160,38', values: [336, 164, 72] },
  { points: '160,38 172,18 194,11 213,22 205,37 226,46', values: [284, 139, -28] },
  { points: '226,46 242,57 263,52 270,31 288,19 312,26', values: [301, 156, 16] },
];

export function render(t: Translate, locale: string) {
  const metrics = [t('notes:location.modePace'), t('notes:location.statHeartRate'), t('notes:location.tabElevation')];
  const km = new Intl.NumberFormat(locale, { style: 'unit', unit: 'kilometer' });
  const unit = km.formatToParts(1).find(part => part.type === 'unit')!.value;
  const meters = new Intl.NumberFormat(locale, { style: 'unit', unit: 'meter', signDisplay: 'always' });
  const seconds = new Intl.NumberFormat(locale, { minimumIntegerDigits: 2 });
  const dir = (RTL_LOCALES as readonly string[]).includes(locale) ? 'rtl' : 'ltr';
  return frame(t, {
    symbol, title: t('alpineFeatures.name.workout-charts-and-splits'),
    subtitle: t('alpineTour.board.trail') + ' · ' + km.format(splits.length),
    hint: t('notes:location.splitClickHint'), action: t('alpineExamples.workout.next'),
    actionIcon: icon('M4 12h16m-6-6 6 6-6 6'),
    body: `${switcher(t('stats:wellness.report.columnMetric'), metrics)}
      <svg width="100%" viewBox="0 0 320 68" fill="none" stroke="var(--rule-2)" stroke-width="4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
        ${splits.map(split => `<polyline points="${split.points}"/>`).join('')}
      </svg>
      <div class="ex-km ex-rows" role="group" aria-label="${esc(t('notes:location.tabSplits'))}">
        ${splits.map(({ values }, i) => {
          const pace = Math.floor(values[0]! / 60).toLocaleString(locale) + ':' + seconds.format(values[0]! % 60);
          return `<button type="button">
            <bdi>${esc(unit)} ${(i + 1).toLocaleString(locale)}</bdi>
            <bdi>${pace}/${esc(unit)}</bdi>
            <bdi>${values[1]!.toLocaleString(locale)} ${esc(t('trackers:units.bpm'))}</bdi>
            <bdi dir="${dir}">${esc(meters.format(values[2]!))}</bdi>
            <span class="ex-bar"><span></span></span>
          </button>`;
        }).join('')}
      </div>`,
  });
}

export function mount({ root, status, action }: Controls) {
  const rows = root.querySelectorAll<HTMLButtonElement>('.ex-km button');
  const segments = root.querySelectorAll('polyline');
  let selected = 0;
  let metric = 0;
  function select(index: number) {
    selected = index;
    rows.forEach((row, i) => {
      row.setAttribute('aria-pressed', String(i === index));
      segments[i]!.setAttribute('stroke', i === index ? 'var(--tint)' : 'var(--rule-2)');
      segments[i]!.setAttribute('stroke-width', i === index ? '7' : '4');
    });
    const cells = rows[index]!.querySelectorAll('bdi');
    status.textContent = cells[0]!.textContent + ' · ' + cells[metric + 1]!.textContent;
  }
  rows.forEach((row, i) => { row.onclick = () => select(i); });
  action.onclick = () => select((selected + 1) % rows.length);
  bindSwitcher(root, index => {
    metric = index;
    const values = splits.map(split => Math.abs(split.values[index]!));
    const max = Math.max(...values);
    rows.forEach((row, i) => {
      row.querySelector<HTMLElement>('.ex-bar span')!.style.width = 100 * values[i]! / max + '%';
      row.querySelectorAll('bdi').forEach((cell, j) => cell.classList.toggle('ex-metric', j === index + 1));
    });
    select(selected);
  })(0);
}
