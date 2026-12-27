import { escapeHtml as esc } from '../../src/escapeHtml.ts';
import { formatBytes } from '../../src/formatBytes.ts';
import { frame, icon, type Controls, type Translate } from '../widgetParts.ts';

export const symbol = icon('M3 6h7l2 2h9v13H3zM9 14v-2a3 3 0 0 1 6 0v2m-7 0h8v5H8z');

export function render(t: Translate, locale: string) {
  const notes = [t('alpineExamples.rollup.trip'), t('alpineTour.board.trail'), t('notes:templates.starter.packingName')];
  const size = formatBytes(1_400_000);
  return frame(t, {
    title: t('alpineFeatures.name.encrypted-files'), subtitle: t('shell:tagsRail.files'),
    hint: t('alpineExamples.efiles.storage') + ' · ' + size,
    action: t('notes:selection.selectAll'), actionIcon: icon('M4 12l5 5L20 6'),
    body: `<div class="ex-efiles" lang="${esc(locale)}">
      <div class="ex-note"><bdi>alpine-lake.webp · ${size}</bdi>
        <output class="ex-badge" data-one="${esc(t('alpineExamples.efiles.used_one'))}"
          data-other="${esc(t('alpineExamples.efiles.used_other'))}"></output>
      </div>
      ${notes.map((note, i) => `<label class="ex-task"><input type="checkbox"${i ? '' : ' checked'}><bdi>${esc(note)}</bdi>
        <img src="/onboarding/alpine-lake.webp" width="36" height="28" alt="" loading="lazy"></label>`).join('')}
    </div>`,
  });
}

export function mount({ root, action }: Controls) {
  const box = root.querySelector<HTMLElement>('.ex-efiles')!;
  const checks = Array.from(box.querySelectorAll('input'));
  const badge = box.querySelector('output')!;
  const number = new Intl.NumberFormat(box.lang);
  const plural = new Intl.PluralRules(box.lang);
  function update() {
    for (const check of checks) check.parentElement!.querySelector('img')!.hidden = !check.checked;
    const count = checks.filter(check => check.checked).length;
    const label = plural.select(count) === 'one' ? badge.dataset.one! : badge.dataset.other!;
    badge.textContent = label.replace('{{count}}', number.format(count));
    action.disabled = count === checks.length;
  }
  checks.forEach(check => { check.onchange = update; });
  action.onclick = () => {
    checks.forEach(check => { check.checked = true; });
    update();
  };
  update();
}
