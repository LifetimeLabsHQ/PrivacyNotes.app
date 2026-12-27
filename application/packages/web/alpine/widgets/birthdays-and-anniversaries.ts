import { escapeHtml as esc } from '../../src/escapeHtml.ts';
import { frame, icon, type Controls, type Translate } from '../widgetParts.ts';

export const symbol = icon('M3 20h18M4 20v-8h16v8M4 15q2 3 4 0 2 3 4 0 2 3 4 0 2 3 4 0M8 12V8m8 4V8m-4 4V6M8 5V4m8 1V4m-4-1V2');

export function render(t: Translate, locale: string) {
  const next = t('stats:wellness.pixels.nextYear');
  const birthday = t('shell:contacts.labels.birthday');
  const plural = new Intl.PluralRules(locale);
  const forms = new Set(Array.from({ length: 100 }, (_, i) => plural.select(i + 1)));
  const ages = Array.from(forms, form => `data-${form}="${esc(t('shell:calendar.birthdayAge_' + form))}"`);
  return frame(t, {
    symbol, title: t('alpineFeatures.name.birthdays-and-anniversaries'), subtitle: t('shell:tagsRail.calendar'),
    hint: birthday, action: next, actionIcon: icon('M4 12h16m-6-6 6 6-6 6'),
    body: `<div class="ex-bday" lang="${esc(locale)}" ${ages.join(' ')}>
      <div class="ex-chips">
        <button type="button" aria-label="${esc(t('stats:wellness.pixels.prevYear'))}">−</button>
        <b></b><button type="button" aria-label="${esc(next)}">+</button>
      </div>
      <div class="ex-note">
        <div><b>Ana · ${esc(birthday)}</b> <time></time></div>
        <div><b>Leo · ${esc(t('shell:contacts.labels.anniversary'))}</b> <time></time></div>
      </div>
      <div class="ex-list-row">
        <label class="ex-task"><input type="checkbox" checked>${esc(t('alpineExamples.bday.includeYear'))}</label>
        <label class="ex-text">Ana<input type="number" inputmode="numeric" min="1900" max="2025" value="1992"
          aria-label="Ana · ${esc(birthday)} · ${esc(t('shell:repeat.units.year_one'))}" required></label>
      </div>
    </div>`,
  });
}

export function mount({ root, action, status }: Controls) {
  const panel = root.querySelector<HTMLElement>('.ex-bday')!;
  const previous = panel.querySelector('button')!;
  const next = panel.querySelector<HTMLButtonElement>('button:last-child')!;
  const yearLabel = panel.querySelector('b')!;
  const dates = panel.querySelectorAll('time');
  const include = panel.querySelector('input')!;
  const birth = panel.querySelector<HTMLInputElement>('input[type="number"]')!;
  const birthday = status.textContent;
  const date = new Intl.DateTimeFormat(panel.lang, { weekday: 'short', month: 'short', day: 'numeric', calendar: 'gregory' });
  const number = new Intl.NumberFormat(panel.lang, { useGrouping: false });
  const plural = new Intl.PluralRules(panel.lang);
  let year = 2026;

  function update() {
    yearLabel.textContent = number.format(year);
    previous.disabled = year === 2026;
    next.disabled = action.disabled = year === 9999;
    dates[0]!.textContent = date.format(new Date(year, 4, 12));
    dates[1]!.textContent = date.format(new Date(year, 8, 23));
    birth.disabled = !include.checked;
    const age = year - birth.valueAsNumber;
    status.textContent = include.checked && birth.validity.valid
      ? panel.dataset[plural.select(age)]!.replace('{{name}}', 'Ana').replace('{{count}}', number.format(age))
      : birthday;
  }
  previous.onclick = () => { year--; update(); };
  action.onclick = next.onclick = () => { year++; update(); };
  panel.oninput = update;
  update();
}
