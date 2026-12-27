import { escapeHtml as esc } from '../../src/escapeHtml.ts';
import { frame, icon, type Controls, type Translate } from '../widgetParts.ts';

export const symbol = icon('M3 4h7l3 3h8v13H3zM8 13l3 3 5-5');

export function render(t: Translate, locale: string) {
  const folder = t('shell:folders.chipUnfiled'), tags = t('shell:tagsRail.tags');
  const labels = [`${folder}: ${t('shell:folders.seedTravel')}`, '#alps',
    '#' + t('looks:icons.person-simple-hike').toLocaleLowerCase(locale),
    '#' + t('alpineExamples.ninja.picnic').toLocaleLowerCase(locale)];
  const apply = t('editor:link.apply'), dismiss = t('shell:importPrompt.dismiss');
  return frame(t, {
    symbol, title: t('settings:plugins.smart.suggestions'), subtitle: t('settings:plugins.onDevice'),
    hint: t('notes:graph.suggestedToggle'), action: t('alpineExamples.suggestions.all'),
    actionIcon: icon('M3 12l5 5L18 7M13 17l8-8'),
    body: `<div class="ex-suggestions" lang="${esc(locale)}" data-hidden="${esc(t('editor:formatBar.hidden'))}"
      data-count="${esc(t('alpineExamples.suggestions.applied'))}">
      <div class="ex-note">
        <div class="ex-chips" data-header>
          <small>${esc(folder)} · ${esc(tags)}</small>
          ${labels.map(label => `<bdi hidden class="ex-badge">${esc(label)}</bdi>`).join('')}
        </div>
        <b>${esc(t('alpineExamples.ninja.name'))}</b>
        <div>${esc(t('alpineExamples.suggestions.note'))}</div>
      </div>
      <div class="ex-chips" data-options>
        ${labels.map(label => `<span>
          <button type="button" aria-label="${esc(apply)} ${esc(label)}"><bdi>${esc(label)}</bdi></button>
          <button type="button" aria-label="${esc(dismiss)} · ${esc(label)}">×</button>
        </span>`).join('')}
      </div>
    </div>`,
  });
}

export function mount({ root, status, action }: Controls) {
  const box = root.querySelector<HTMLElement>('.ex-suggestions')!;
  const badges = box.querySelectorAll<HTMLElement>('.ex-badge');
  const options = Array.from(box.querySelectorAll<HTMLElement>('[data-options] > span'));
  const number = new Intl.NumberFormat(box.lang);

  function update(index: number, dismissed = '') {
    const applied = Array.from(badges).filter(badge => !badge.hidden).length;
    box.querySelector('small')!.hidden = applied > 0;
    const count = box.dataset.count!.replace('{{count}}', number.format(applied))
      .replace('{{total}}', number.format(options.length));
    status.textContent = dismissed ? `${dismissed} · ${count}` : count;
    const next = options.slice(index + 1).find(option => !option.hidden) ?? options.find(option => !option.hidden);
    action.hidden = !next;
    (next?.querySelector('button') ?? root.querySelector<HTMLButtonElement>('.ex-reset'))?.focus();
  }

  options.forEach((option, i) => {
    const [apply, dismiss] = option.querySelectorAll('button');
    apply!.addEventListener('click', () => {
      option.hidden = true;
      badges[i]!.hidden = false;
      update(i);
    });
    dismiss!.addEventListener('click', () => {
      option.hidden = true;
      update(i, `${box.dataset.hidden} · ${badges[i]!.textContent}`);
    });
  });
  action.addEventListener('click', () => {
    options.forEach((option, i) => {
      if (!option.hidden) badges[i]!.hidden = false;
      option.hidden = true;
    });
    update(-1);
  });
}
