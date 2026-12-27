import { escapeHtml as esc } from '../../src/escapeHtml.ts';
import { bindSwitcher, frame, icon, swapPath, switcher, type Controls, type Translate } from '../widgetParts.ts';

export const symbol = icon('M12 3 2 8l10 5 10-5zM2 12l10 5 10-5M2 16l10 5 10-5');

export function render(t: Translate, locale: string) {
  const title = t('settings:appearance.spacesTitle');
  const names = [t('shell:spaces.personal'), t('shell:spaces.work'), t('shell:spaces.allSpaces')];
  const note = (space: number, key: string) =>
    `<div data-space="${space}"><bdi>${esc(t(key))}</bdi>
      <span class="ex-badge"${space === 0 ? ' data-tone="ok"' : ''}>${esc(names[space]!)}</span></div>`;
  return frame(t, {
    title, subtitle: t('shell:spaces.sectionsPerSpace'), symbol,
    body: `<div class="ex-spaces" lang="${esc(locale)}">
      ${switcher(title, names)}
      <div class="ex-split">
        <div class="ex-note ex-rows">
          <b>${esc(t('settings:appearance.custom.seed.sidebar'))}</b>
          <div>${esc(t('shell:tagsRail.notes'))}</div>
          <div data-journals>${esc(t('shell:tagsRail.journals'))}</div>
          <div>${esc(t('shell:tagsRail.tasks'))}</div>
          <div data-wellness>${esc(t('alpineFeatures.name.wellness-trackers'))}
            <span class="ex-badge">${esc(t('trackers:labels.sleep'))} · ${new Intl.NumberFormat(locale, { style: 'unit', unit: 'hour' }).format(8)}</span>
          </div>
        </div>
        <div class="ex-note ex-rows">
          ${note(0, 'heroCard.tripTitle')}${note(1, 'notes:templates.starter.meetingName')}
          ${note(0, 'alpine.sampleLake')}${note(1, 'shell:calendar.seedDemo.conference')}
          ${note(0, 'alpine.weekend')}
        </div>
      </div>
      <div class="ex-chips"><button type="button" aria-pressed="true">${esc(t('alpineExamples.spaces.showWellness'))}</button></div>
      <small>${esc(t('shell:spaces.showTrackersInHelp'))}</small>
    </div>`,
    hint: t('shell:tagsRail.notes'), action: t('settings:ninjaGuide.modes.spacesTitle'), actionIcon: icon(swapPath),
  });
}

export function mount({ root, status, action }: Controls) {
  const box = root.querySelector<HTMLElement>('.ex-spaces')!;
  const choices = box.querySelectorAll('.ex-choices button');
  const chip = box.querySelector<HTMLButtonElement>('.ex-chips button')!;
  const notes = box.querySelectorAll<HTMLElement>('[data-space]');
  const number = new Intl.NumberFormat(box.lang);
  const wellness = [true, false];
  let current = 0;

  function show(index: number) {
    current = index;
    const all = index === wellness.length;
    chip.hidden = all;
    chip.setAttribute('aria-pressed', String(!!wellness[index]));
    box.querySelector<HTMLElement>('[data-journals]')!.hidden = index === 1;
    box.querySelector<HTMLElement>('[data-wellness]')!.hidden = all ? !wellness.every(Boolean) : !wellness[index];
    let count = 0;
    for (const note of notes) {
      note.hidden = !all && Number(note.dataset.space) !== index;
      if (!note.hidden) count++;
    }
    status.textContent = `${choices[index]!.textContent} · ${number.format(count)}`;
  }

  const select = bindSwitcher(box, show);
  chip.addEventListener('click', () => {
    wellness[current] = !wellness[current];
    show(current);
  });
  action.addEventListener('click', () => select((current + 1) % choices.length));
  show(0);
}
