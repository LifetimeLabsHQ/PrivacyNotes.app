import { escapeHtml as esc } from '../../src/escapeHtml.ts';
import { bindSwitcher, frame, icon, switcher, type Controls, type Translate } from '../widgetParts.ts';

export const symbol = icon('M5 3h10l4 4v14H5zM15 3v5h4M9 13h6m-3-3v6');

export function render(t: Translate, locale: string) {
  const ranges = [t('stats:range.30d'), t('trackers:healthSync.preset90d')];
  const labels = [t('common:customForm.fields.medications'), t('trackers:labels.mood') + ' / ' + t('trackers:labels.sleep'),
    t('trackers:labels.bloodPressure'), t('alpineExamples.docpdf.notes')];
  const number = new Intl.NumberFormat(locale);
  const pressure = (a: number, b: number) => number.format(a) + '/' + number.format(b) + ' ' + t('trackers:units.mmHg');
  return frame(t, {
    symbol, title: t('stats:wellness.export.doctorPDF'), subtitle: t('alpineExamples.prompt.sample'),
    hint: t('media:pdfEdit.tabPages'), action: t('settings:appearance.custom.details'), actionIcon: icon('M4 6h16M4 12h16M4 18h16'),
    body: switcher(t('stats:writing.timeRangeAria'), ranges) + `
      <div class="ex-chips">${labels.map(label => `<button type="button" aria-pressed="true">${esc(label)}</button>`).join('')}</div>
      <div class="ex-docpdf ex-note ex-rows" lang="${esc(locale)}" aria-live="polite">
        <strong>${esc(t('stats:wellness.report.documentTitle'))} · <span></span></strong>
        <p hidden>${esc(t('alpineExamples.docpdf.empty'))}</p>
        ${[30, 90].map((days, i) => {
          const readings = Array.from({ length: days / 3 }, (_, k) => {
            const offset = [-1, 2, -2, 1, 0][k % 5]!;
            return pressure((k < 10 ? 119 : 123) + offset, (k < 10 ? 76 : 80) + offset);
          });
          const rows = [
            [t('meds.med1') + ' · ' + t('meds.dose1'), t('stats:wellness.report.columnTaken') + ' ' + number.format(i ? 81 : 28) + '/' + number.format(days)],
            [t('stats:wellness.aiPrompt.avgMood').replace('{{mood}}', number.format(i ? 6.8 : 7.4)),
              t('stats:wellness.aiPrompt.avgSleep').replace('{{hours}}', number.format(i ? 7.1 : 7.5))],
            [t('stats:wellness.report.columnAverage') + ' ' + (i ? pressure(122, 79) : pressure(119, 76)), readings.join(' · ')],
            [t('alpineExamples.prompt.month'), t('alpineExamples.prompt.week')],
          ];
          return rows.map(([summary, detail], j) => `<div hidden data-lines="${j === 2 ? readings.length : 3}"><b>${esc(labels[j]!)}</b><br>${esc(summary!)}
            <small hidden>${esc(detail!)}</small></div>`).join('');
        }).join('')}
      </div>`,
  });
}

export function mount({ root, status, action }: Controls) {
  const paper = root.querySelector<HTMLElement>('.ex-docpdf')!;
  const pages = status.textContent;
  const number = new Intl.NumberFormat(paper.lang);
  const chips = root.querySelectorAll<HTMLButtonElement>('.ex-chips button');
  const ranges = root.querySelectorAll('.ex-choices button');
  let range = 0, detailed = false;
  function update() {
    paper.querySelector('span')!.textContent = ranges[range]!.textContent;
    let lines = 0;
    paper.querySelectorAll('div').forEach((row, i) => {
      const section = i % chips.length;
      row.hidden = Math.floor(i / chips.length) !== range || chips[section]!.getAttribute('aria-pressed') !== 'true';
      row.querySelector('small')!.hidden = !detailed && section !== 1;
      if (!row.hidden) lines += 4 + (detailed ? Number(row.dataset.lines) : 0);
    });
    paper.querySelector('p')!.hidden = lines > 0;
    status.textContent = pages + ' ≈ ' + number.format(Math.ceil(lines / 36));
    action.setAttribute('aria-pressed', String(detailed));
    action.disabled = !lines;
  }
  chips.forEach(chip => {
    chip.onclick = () => {
      chip.setAttribute('aria-pressed', String(chip.getAttribute('aria-pressed') !== 'true'));
      update();
    };
  });
  bindSwitcher(root, i => { range = i; update(); });
  action.onclick = () => { detailed = !detailed; update(); };
  update();
}
