import { escapeHtml as esc } from '../../src/escapeHtml.ts';
import { bindSwitcher, frame, icon, switcher, type Controls, type Translate } from '../widgetParts.ts';

export const symbol = icon('M3 4v16h18M7 15l4-5 4 2 6-8M16 4h5v5');

const ranges = [
  { words: 1380, notes: 6, tags: [4, 2, 1] },
  { words: 5520, notes: 24, tags: [9, 15, 5] },
  { words: 11960, notes: 58, tags: [22, 26, 34] },
];

export function render(t: Translate, locale: string) {
  const tags = ['notes:canvas.preset.brainstormIdeas', 'shell:spaces.work', 'shell:folders.seedTravel'];
  const bar = '<div class="ex-bar" aria-hidden="true"><span></span></div>';
  return frame(t, {
    symbol, title: t('alpineFeatures.name.personal-statistics'), subtitle: t('stats:tabs.writing'),
    hint: t('stats:overview.streakNudge'), action: t('alpineExamples.pstats.write'), actionIcon: icon('M5 19h4L21 7l-4-4L5 15v4M14 6l4 4'),
    body: `${switcher(t('stats:writing.timeRangeAria'), [t('shell:calendar.views.week'), t('shell:calendar.views.month'), t('alpineExamples.pstats.allTime')])}
      <div class="ex-pstats ex-layout" lang="${esc(locale)}" data-delete="${esc(t('common:palette.commands.moveToTrash'))}"
        data-kept="${esc(t('stats:overview.streakKept'))}" data-deleted="${esc(t('alpineExamples.pstats.deleted'))}">
        <div class="ex-review-summary" aria-live="polite">
          ${['stats:overview.streak', 'stats:writing.notes', 'stats:writing.words'].map(key => `<div>${esc(t(key))}<bdi></bdi></div>`).join('')}
        </div>
        <span data-reading="${esc(t('stats:writingTab.readTime_other'))}"></span>
        <b>${esc(t('stats:writingTab.topTags'))}</b>
        <div class="ex-layout">${tags.map(key => `<div class="ex-pstats-tag"><bdi>#${esc(t(key))}</bdi>${bar}<b></b></div>`).join('')}</div>
        <div class="ex-note ex-layout">
          <b>${esc(t('stats:milestones.heading'))} · ${esc(t('stats:milestone.streak').replace('{{count}}', (14).toLocaleString(locale)))}</b>
          <span data-progress="${esc(t('stats:milestones.ofTarget'))}"></span>${bar}
        </div>
      </div>`,
  });
}

export function mount({ root, status, action }: Controls) {
  const panel = root.querySelector<HTMLElement>('.ex-pstats')!;
  const format = new Intl.NumberFormat(panel.lang).format;
  const summary = panel.querySelectorAll('.ex-review-summary bdi');
  const reading = panel.querySelector<HTMLElement>('[data-reading]')!;
  const progress = panel.querySelector<HTMLElement>('[data-progress]')!;
  const tags = panel.querySelectorAll<HTMLElement>('.ex-pstats-tag');
  const write = action.innerHTML;
  let range = 0;
  let written = false;
  let present = false;

  function update() {
    const base = ranges[range]!;
    const streak = written ? 13 : 12;
    const words = base.words + (present ? 230 : 0);
    summary[0]!.textContent = streak.toLocaleString(panel.lang, { style: 'unit', unit: 'day', unitDisplay: 'long' });
    summary[1]!.textContent = format(base.notes + Number(present));
    summary[2]!.textContent = format(words);
    reading.textContent = reading.dataset.reading!.replace('{{count}}', format(Math.round(words / 230)));
    const counts = base.tags.map((count, i) => count + Number(present && i === 0));
    tags.forEach((tag, i) => {
      const count = counts[i]!;
      tag.style.order = String(-count);
      tag.querySelector('b')!.textContent = format(count);
      tag.querySelector<HTMLElement>('.ex-bar span')!.style.width = count / Math.max(...counts) * 100 + '%';
    });
    progress.textContent = progress.dataset.progress!.replace('{{current}}', format(streak)).replace('{{target}}', format(14));
    panel.querySelector<HTMLElement>('.ex-note .ex-bar span')!.style.width = streak / 14 * 100 + '%';
  }
  const select = bindSwitcher(root, index => { range = index; update(); });
  action.onclick = () => {
    written = true;
    present = !present;
    action.innerHTML = present ? icon('M3 6h18M9 6V3h6v3M5 6l1 15h12l1-15') + '<span></span>' : write;
    if (present) action.querySelector('span')!.textContent = panel.dataset.delete!;
    status.textContent = present ? panel.dataset.kept! : panel.dataset.deleted!;
    update();
  };
  select(0);
}
