import { escapeHtml as esc } from '../../src/escapeHtml.ts';
import { bindSwitcher, frame, icon, switcher, type Controls, type Translate } from '../widgetParts.ts';

export const symbol = icon('M4 12 12 4a5.66 5.66 0 0 1 8 8l-8 8a5.66 5.66 0 0 1-8-8ZM8 8l8 8');

const initial = 12;
const pack = 30;

function refillDate(locale: string, supply: number, daily: number) {
  const date = Date.UTC(2026, 9, 12 + Math.floor(supply / daily));
  return new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeZone: 'UTC' }).format(date);
}

export function render(t: Translate, locale: string) {
  const number = new Intl.NumberFormat(locale);
  const dose = t('trackers:medication.dose');
  const supply = t('trackers:medication.supply');
  const taken = t('alpineExamples.meds.taken');
  return frame(t, {
    symbol, title: t('meds.med1'), subtitle: refillDate(locale, 0, 1),
    hint: `${taken} · ${number.format(0)}`, action: t('trackers:medication.logDose'), actionIcon: icon('m5 12 4 4L19 6'),
    body: `${switcher(dose, [1, 2].map(n => `${number.format(n)} / ${t('shell:calendar.views.day')}`))}
      <div class="ex-note ex-stock" data-locale="${esc(locale)}" data-taken="${esc(taken)}" data-refill="${esc(t('alpineExamples.meds.refill'))}">
        <div class="ex-stepper" role="group" aria-label="${esc(supply)}">
          <button type="button" class="ex-btn-sm" dir="ltr">−1</button>
          <span>${esc(supply)} <bdi>${number.format(initial)}</bdi></span>
          <button type="button" class="ex-btn-sm" dir="ltr">+1</button>
        </div>
        <div class="ex-bar"><span style="width:${100 * initial / pack}%"></span></div>
        <div aria-live="polite">${esc(t('alpineExamples.meds.date'))} · <b>${esc(refillDate(locale, initial, 1))}</b></div>
        <div class="ex-chips"><button type="button" aria-pressed="true">
          ${icon('M4 17h16l-2-4V9a6 6 0 0 0-12 0v4zM10 20q2 2 4 0')}${esc(t('trackers:medication.remind'))} <bdi dir="ltr">08:00</bdi>
        </button></div>
      </div>`,
  });
}

export function mount({ root, status, action }: Controls) {
  const panel = root.querySelector<HTMLElement>('.ex-stock')!;
  const locale = panel.dataset.locale!;
  const number = new Intl.NumberFormat(locale);
  const minus = panel.querySelector<HTMLButtonElement>('.ex-stepper button:first-child')!;
  const plus = panel.querySelector<HTMLButtonElement>('.ex-stepper button:last-child')!;
  const reminder = panel.querySelector<HTMLButtonElement>('.ex-chips button')!;
  const value = panel.querySelector('bdi')!;
  const date = panel.querySelector('b')!;
  const bar = panel.querySelector<HTMLElement>('.ex-bar span')!;
  const label = action.querySelector('span')!;
  const log = label.textContent;
  let supply = initial;
  let daily = 1;
  let taken = 0;

  function update() {
    value.textContent = number.format(supply);
    date.textContent = refillDate(locale, supply, daily);
    const low = supply / daily <= 7;
    date.style.color = low ? 'var(--cancel)' : '';
    bar.style.background = low ? 'var(--cancel)' : '';
    bar.style.width = 100 * supply / pack + '%';
    minus.disabled = supply === 0;
    plus.disabled = supply === pack;
    label.textContent = supply ? log : panel.dataset.refill!;
    status.textContent = `${panel.dataset.taken} · ${number.format(taken)}`;
  }

  bindSwitcher(root, index => {
    daily = index + 1;
    update();
  });
  reminder.onclick = () => reminder.setAttribute('aria-pressed', String(reminder.getAttribute('aria-pressed') !== 'true'));
  minus.onclick = () => { supply--; update(); };
  plus.onclick = () => { supply++; update(); };
  action.onclick = () => {
    if (supply === 0) supply = pack;
    else {
      supply--;
      taken++;
    }
    update();
  };
}
