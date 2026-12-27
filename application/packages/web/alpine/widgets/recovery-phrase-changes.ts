import { escapeHtml as esc } from '../../src/escapeHtml.ts';
import { bindSwitcher, frame, icon, swapPath, switcher, type Controls, type Translate } from '../widgetParts.ts';

export const symbol = icon('M3 4v6h6M3 10a9 9 0 1 1 2 8M12 10v5M12 8h.1');
const sample = 'chalet creek spruce orchard fern ridge pebble summit meadow trail willow frost canyon alpine brook cedar moss valley lantern birch glade cabin lake pine'.split(' ');

export function render(t: Translate, locale: string) {
  const number = new Intl.NumberFormat(locale);
  const lengths = [12, 24].map(n => t('editor:wordCount.words_other').replace('{{formatted}}', number.format(n)));
  const counts = [['shell:tagsRail.notes', 142], ['shell:tagsRail.files', 28], ['alpineExamples.phraseChange.snapshots', 64]] as const;
  return frame(t, {
    symbol, title: t('alpineFeatures.name.recovery-phrase-changes'), subtitle: t('alpineExamples.recovery.sample'),
    hint: t('security:phraseChange.lengthHint'), action: t('alpineExamples.phraseChange.replace'), actionIcon: icon(swapPath),
    body: `${switcher(t('security:phraseChange.lengthGroup'), lengths)}
      <div class="ex-rchange ex-layout" data-done="${esc(t('alpineExamples.phraseChange.done'))}">
        <div class="ex-note" dir="ltr" translate="no">${sample.map((word, i) =>
          `<span${i >= 12 ? ' hidden' : ''}><small>${number.format(i + 1)}</small> <b>${word}</b></span>`).join('')}</div>
        <div class="ex-chips" aria-live="polite">${counts.map(([key, count]) =>
          `<span>${esc(t(key))} <b>${number.format(count)}<span hidden> / ${number.format(count)}</span></b></span>`).join('')}</div>
      </div>`,
  });
}

export function mount({ root, status, action }: Controls) {
  const panel = root.querySelector<HTMLElement>('.ex-rchange')!;
  const words = panel.querySelectorAll<HTMLElement>('.ex-note span');
  const hint = status.textContent;
  const totals = panel.querySelectorAll<HTMLElement>('.ex-chips b span');
  let offset = 0;
  bindSwitcher(root, index => {
    words.forEach((word, i) => { word.hidden = index === 0 && i >= 12; });
    totals.forEach(total => { total.hidden = true; });
    status.textContent = hint;
  });
  action.onclick = () => {
    offset = (offset + 7) % sample.length;
    words.forEach((word, i) => { word.querySelector('b')!.textContent = sample[(offset + i * 5) % sample.length]!; });
    totals.forEach(total => { total.hidden = false; });
    status.textContent = panel.dataset.done!;
  };
}
