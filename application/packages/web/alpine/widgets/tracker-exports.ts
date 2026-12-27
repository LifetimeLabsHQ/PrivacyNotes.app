import { escapeHtml as esc } from '../../src/escapeHtml.ts';
import { formatBytes } from '../../src/formatBytes.ts';
import { trackerCsv } from '../../src/trackerCsv.ts';
import type { TrackerDescriptor } from '../../src/wellnessTypes.ts';
import { bindSwitcher, frame, icon, swapPath, switcher, type Controls, type Translate } from '../widgetParts.ts';

export const symbol = icon('M3 4h18v16H3zM3 9h18M9 9v11M15 9v11M3 14h18');
const ids = ['mood', 'sleep', 'water'] as const;

export function render(t: Translate, locale: string) {
  const formats = [t('looks:icons.file-csv'), t('notes:share.formatJson')];
  return frame(t, {
    symbol, title: t('alpineFeatures.name.tracker-exports'), subtitle: t('stats:wellness.export.intro'),
    hint: formats[0]!, action: formats[1]!, actionIcon: icon(swapPath),
    body: `<div class="ex-texport ex-layout" lang="${esc(locale)}" data-date="${esc(t('stats:wellness.export.csvDate'))}" data-rows="${esc(t('shell:vaultItem.largeTypeRows'))}">
      <div>${switcher(t('stats:writing.timeRangeAria'), [t('stats:range.7d'), t('stats:range.30d')])}</div>
      <div class="ex-chips" role="group" aria-label="${esc(t('notes:settings.trackersLabel'))}">
        ${ids.map(id => `<button type="button" aria-pressed="true">${esc(t('trackers:labels.' + id))}</button>`).join('')}
      </div>
      <div>${switcher(t('notes:settings.dateTabFormat'), formats)}</div>
      <pre class="ex-note" dir="ltr" tabindex="0" aria-label="${esc(t('importExport:preview.previewLabel'))}"></pre>
    </div>`,
  });
}

export function mount({ root, status, action }: Controls) {
  const box = root.querySelector<HTMLElement>('.ex-texport')!;
  const preview = box.querySelector('pre')!;
  const chips = Array.from(box.querySelectorAll<HTMLButtonElement>('.ex-chips button'));
  const formats = box.querySelectorAll('.ex-choices')[1]!;
  const sample = Array.from({ length: 30 }, (_, i) => ({
    date: new Date(Date.UTC(2026, 9, i + 1)).toISOString().slice(0, 10),
    data: { mood: 5 + i * 3 % 5, sleep: { hours: 6 + (i * 5 % 7) / 2 }, water: 4 + i * 7 % 6 },
  }));
  const columns = ids.map<TrackerDescriptor>((id, i) => ({
    id, name: chips[i]!.textContent, source: 'builtin', color: '', aggregate: 'avg',
    kind: id === 'mood' ? 'scale' : 'measure', unit: id === 'sleep' ? 'h' : undefined,
    read: data => id === 'sleep' ? data.sleep?.hours : data[id],
  }));
  let days = 7;
  let json = false;
  function update() {
    const rows = sample.slice(-days);
    const included = columns.filter((_, i) => chips[i]!.getAttribute('aria-pressed') === 'true');
    chips.forEach((chip, i) => { chip.disabled = included.length === 1 && included[0] === columns[i]; });
    const output = json
      ? JSON.stringify(rows.map(({ date, data }) => ({
        date, ...Object.fromEntries(included.map(col => [col.id, col.read(data)])),
      })), null, 2)
      : trackerCsv(rows, included, { date: box.dataset.date!, name: col => col.name!, level: (_, value) => value });
    preview.textContent = output;
    preview.scrollTop = preview.scrollLeft = 0;
    status.textContent = `${box.dataset.rows} ${days.toLocaleString(box.lang)} · ${formatBytes(new TextEncoder().encode(output).length)}`;
    action.querySelector('span')!.textContent = formats.children[json ? 0 : 1]!.textContent;
  }
  chips.forEach(chip => chip.onclick = () => {
    chip.setAttribute('aria-pressed', String(chip.getAttribute('aria-pressed') !== 'true'));
    update();
  });
  bindSwitcher(box.firstElementChild as HTMLElement, index => { days = index ? 30 : 7; update(); });
  const select = bindSwitcher(formats.parentElement!, index => { json = index === 1; update(); });
  action.onclick = () => select(json ? 0 : 1);
  update();
}
