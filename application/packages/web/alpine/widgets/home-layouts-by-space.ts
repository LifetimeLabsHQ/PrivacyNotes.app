import { escapeHtml as esc } from '../../src/escapeHtml.ts';
import { bindSwitcher, frame, icon, swapPath, switcher, type Controls, type Translate } from '../widgetParts.ts';

export const symbol = icon('M3 11l9-8 9 8M5 9v12h14V9M10 21v-8h4v8');

export function render(t: Translate, locale: string) {
  const names = [t('shell:spaces.personal'), t('shell:spaces.work')];
  const widgets = [
    [t('notes:newMenu.journal'), t('alpine.sampleLake')],
    [t('alpineExamples.hspaces.moodHabits'), t('trackers:labels.sleep') + ' · ' + new Intl.NumberFormat(locale, { style: 'unit', unit: 'hour' }).format(8)],
    [t('cli.sampleNote2'), t('alpine.weekend')],
    [t('alpineExamples.hspaces.deadlines'), t('heroCard.today') + ' · ' + t('settings:appearance.nestedNumbersExample1')],
    [t('alpineExamples.hspaces.activeProjects'), t('shell:calendar.seedDemo.conference')],
    [t('notes:templates.starter.meetingName'), t('cli.sampleNote1')],
  ] as const;
  return frame(t, {
    symbol, title: t('alpineFeatures.name.home-layouts-by-space'), subtitle: t('shell:tagsRail.dashboardTooltip'),
    hint: names[0]!, action: t('settings:ninjaGuide.modes.spacesTitle'), actionIcon: icon(swapPath),
    body: `<div class="ex-hspaces" lang="${esc(locale)}">
      ${switcher(t('settings:appearance.spacesTitle'), names)}
      <div class="ex-chips" role="group" aria-label="${esc(t('shell:dashboard.allWidgets'))}">
        ${widgets.map(([name], i) => `<button type="button" aria-pressed="${i < 3}">${esc(name)}</button>`).join('')}
      </div>
      <div class="ex-hspaces-grid">${widgets.map(([name, sample], i) =>
        `<div class="ex-note"${i < 3 ? '' : ' hidden'}><b>${esc(name)}</b><br><small>${esc(sample)}</small></div>`).join('')}</div>
    </div>`,
  });
}

export function mount({ root, status, action }: Controls) {
  const box = root.querySelector<HTMLElement>('.ex-hspaces')!;
  const chips = box.querySelectorAll('.ex-chips button');
  const cards = box.querySelectorAll<HTMLElement>('.ex-note');
  const layouts = [new Set([0, 1, 2]), new Set([3, 4, 5])];
  const number = new Intl.NumberFormat(box.lang);
  let space = 0;

  const select = bindSwitcher(box, index => {
    space = index;
    const layout = layouts[index]!;
    chips.forEach((chip, i) => {
      chip.setAttribute('aria-pressed', String(layout.has(i)));
      cards[i]!.hidden = !layout.has(i);
    });
    status.textContent = `${box.querySelector('.ex-choices [aria-pressed="true"]')!.textContent} · ${number.format(layout.size)}`;
  });
  chips.forEach((chip, i) => chip.addEventListener('click', () => {
    const layout = layouts[space]!;
    if (!layout.delete(i)) layout.add(i);
    select(space);
  }));
  action.addEventListener('click', () => select(1 - space));
  select(0);
}
