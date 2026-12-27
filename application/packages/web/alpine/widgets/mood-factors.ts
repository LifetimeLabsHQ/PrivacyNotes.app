import { escapeHtml as esc } from '../../src/escapeHtml.ts';
import { frame, icon, swapPath, type Controls, type Translate } from '../widgetParts.ts';

export const symbol = icon('M4 4v16h16M8 15v-4m5 4V6m5 9V9');
const scores = [8, 5, 9, 6, 4, 7];

export function render(t: Translate, locale: string) {
  const factors = [t('alpineExamples.mood.walk'), t('trackers:factors.starter.travel'), t('trackers:factors.starter.deadline')];
  const narrow = new Intl.DateTimeFormat(locale, { weekday: 'narrow' });
  const full = new Intl.DateTimeFormat(locale, { weekday: 'long' });
  const days = scores.map((score, i) => {
    const date = new Date(2026, 9, 12 + i);
    return `<button type="button" data-day="${esc(full.format(date))}">${esc(narrow.format(date))}<br><bdi dir="ltr">${score.toLocaleString(locale)}/${(10).toLocaleString(locale)}</bdi><br><span aria-hidden="true"></span></button>`;
  });
  const groups = [t('stats:wellness.effects.withLabel'), t('stats:wellness.effects.withoutLabel')];
  return frame(t, {
    symbol, title: t('alpineFeatures.name.mood-factors'), subtitle: t('trackers:factors.prompt'),
    hint: t('trackers:labels.factors'), action: t('common:actions.next'), actionIcon: icon(swapPath),
    body: `<div class="ex-factors" data-locale="${esc(locale)}" data-missing="${esc(t('shell:vaultItem.notRecorded'))}">
      <div class="ex-chips" role="group" aria-label="${esc(t('trackers:labels.factors'))}">${factors.map(name => `<button type="button">${esc(name)}</button>`).join('')}</div>
      <div class="ex-choices" role="group" aria-label="${esc(t('trackers:labels.mood'))}">${days.join('')}</div>
      <b>${esc(t('stats:wellness.report.avgMood'))}</b>
      ${groups.map(label => `<div data-group="${esc(label)}">${esc(label)} <bdi dir="ltr"></bdi><div class="ex-bar" aria-hidden="true"><span></span></div></div>`).join('')}
    </div>`,
  });
}

export function mount({ root, status, action }: Controls) {
  const grid = root.querySelector<HTMLElement>('.ex-factors')!;
  const chips = grid.querySelectorAll<HTMLButtonElement>('.ex-chips button');
  const days = grid.querySelectorAll<HTMLButtonElement>('[data-day]');
  const groups = grid.querySelectorAll<HTMLElement>('[data-group]');
  const number = new Intl.NumberFormat(grid.dataset.locale, { maximumFractionDigits: 1 });
  const tags = ['101001', '010100', '010010'].map(seed => Array.from(seed, bit => bit === '1'));
  let current = 0;

  function select(index: number) {
    current = index;
    const name = chips[index]!.textContent;
    const tagged = tags[index]!;
    chips.forEach((chip, i) => chip.setAttribute('aria-pressed', String(i === index)));
    days.forEach((button, i) => {
      button.setAttribute('aria-pressed', String(tagged[i]));
      button.setAttribute('aria-label', `${button.dataset.day} · ${button.querySelector('bdi')!.textContent} · ${name}`);
      button.querySelector('span')!.textContent = tagged[i] ? '✓' : '+';
    });
    const summary = [name];
    groups.forEach((group, i) => {
      const values = scores.filter((_, day) => tagged[day] === (i === 0));
      const mean = values.length ? values.reduce((a, b) => a + b) / values.length : 0;
      const value = values.length ? `${number.format(mean)}/${number.format(10)}` : '−';
      group.querySelector('bdi')!.textContent = value;
      group.querySelector<HTMLElement>('.ex-bar span')!.style.width = `${mean * 10}%`;
      summary.push(`${group.dataset.group} ${values.length ? value : grid.dataset.missing}`);
    });
    status.textContent = summary.join(' · ');
  }
  chips.forEach((chip, i) => { chip.onclick = () => select(i); });
  days.forEach((button, i) => {
    button.onclick = () => {
      const tagged = tags[current]!;
      tagged[i] = !tagged[i];
      select(current);
    };
  });
  action.onclick = () => select((current + 1) % chips.length);
  select(0);
}
