import { escapeHtml as esc } from '../../src/escapeHtml.ts';
import { frame, icon, type Controls, type Translate } from '../widgetParts.ts';

export const symbol = icon('M5 3h14q2 0 2 2v14q0 2-2 2H5q-2 0-2-2V5q0-2 2-2M7 12l3 3 7-7');

export function render(t: Translate, locale: string) {
  const number = new Intl.NumberFormat(locale);
  const names = ['mood', 'sleep', 'water'].map(key => esc(t('trackers:labels.' + key)));
  const prompts = [t('trackers:mood.prompt'), t('trackers:sleep.prompt'), t('trackers:water.prompt')];
  const glasses = esc(t('trackers:units.water.glasses'));
  const edit = esc(t('common:actions.edit'));
  return frame(t, {
    symbol, title: t('alpineFeatures.name.daily-check-in'), subtitle: t('heroCard.today'),
    hint: prompts[0]!, action: t('common:actions.next'), actionIcon: symbol,
    body: `<div class="ex-stock ex-checkin" data-locale="${esc(locale)}" data-skipped="${esc(t('trackers:medication.skipped'))}"
        data-saved="${esc(t('shell:checkIn.saved'))}" data-save="${esc(t('alpineExamples.checkIn.save'))}" data-restart="${esc(t('shell:checkIn.startOver'))}">
      <div class="ex-checkin-steps">${[...names, esc(t('alpineExamples.checkIn.summary'))].map((name, i) =>
        `<span>${number.format(i + 1)}. ${name}</span>`).join('')}</div>
      ${[10, 5].map((max, i) => `
        <div class="ex-stock" data-step ${i ? 'hidden' : ''}>
          <b>${esc(prompts[i]!)}</b>
          <div class="ex-chips" role="group" aria-label="${names[i]}">
            ${Array.from({ length: max }, (_, n) => `<button type="button" aria-pressed="false">${number.format(n + 1)}</button>`).join('')}
          </div>
          ${i ? '' : `<button type="button" class="ex-btn-sm">${esc(t('alpineExamples.checkIn.skipMood'))}</button>`}
        </div>`).join('')}
      <div class="ex-stock" data-step hidden>
        <b>${esc(prompts[2]!)}</b>
        <div class="ex-note ex-stepper" role="group" aria-label="${names[2]}">
          <button type="button" class="ex-btn-sm" dir="ltr">−${number.format(1)}</button>
          <div><bdi></bdi> ${glasses}</div>
          <button type="button" class="ex-btn-sm" dir="ltr">+${number.format(1)}</button>
        </div>
      </div>
      <div class="ex-note ex-rows" data-step hidden>
        ${names.map((name, i) => `<div class="ex-match"><b>${name}</b><span><bdi></bdi>${i === 2 ? ' ' + glasses : ''}</span>
          <button type="button" class="ex-btn-sm" aria-label="${edit} · ${name}">${edit}</button></div>`).join('')}
      </div>
    </div>`,
  });
}

export function mount({ root, status, action }: Controls) {
  const panel = root.querySelector<HTMLElement>('.ex-checkin')!;
  const number = new Intl.NumberFormat(panel.dataset.locale);
  const steps = panel.querySelectorAll<HTMLElement>('[data-step]');
  const labels = panel.querySelectorAll('.ex-checkin-steps span');
  const caption = action.querySelector('span')!;
  const next = caption.textContent;
  const water = steps[2]!;
  const minus = water.querySelector('button')!;
  const summary = steps[3]!;
  let step = 0;
  let editing = false;
  const values = [0, 0, 0];

  function refresh() {
    steps.forEach((section, i) => {
      section.hidden = step !== i;
      if (step === i) labels[i]!.setAttribute('aria-current', 'step');
      else labels[i]!.removeAttribute('aria-current');
      section.querySelectorAll('.ex-chips button').forEach((button, n) =>
        button.setAttribute('aria-pressed', String(n + 1 === values[i])));
    });
    const display = values.map((value, i) => {
      if (i === 2) return number.format(value);
      return value ? number.format(value) + '/' + number.format(i ? 5 : 10) : panel.dataset.skipped!;
    });
    minus.disabled = !values[2];
    water.querySelector('bdi')!.textContent = display[2]!;
    summary.querySelectorAll('bdi').forEach((el, i) => { el.textContent = display[i]!; });
    action.disabled = step < 2 && !values[step];
    caption.textContent = step === 3 ? panel.dataset.restart! : editing || step === 2 ? panel.dataset.save! : next;
    status.textContent = step === 3 ? panel.dataset.saved! : labels[step]!.textContent + (action.disabled ? '' : ' · ' + display[step]);
  }

  function go(to: number) {
    step = to;
    refresh();
    const section = steps[step]!;
    const selected = section.querySelector<HTMLButtonElement>('button[aria-pressed="true"]');
    (selected ?? section.querySelector('button:enabled') as HTMLButtonElement).focus();
  }

  [0, 1].forEach(i => {
    steps[i]!.querySelectorAll<HTMLButtonElement>('.ex-chips button').forEach((button, n) => {
      button.onclick = () => { values[i] = n + 1; refresh(); };
    });
  });
  steps[0]!.querySelector<HTMLButtonElement>('.ex-btn-sm')!.onclick = () => {
    values[0] = 0;
    go(editing ? 3 : 1);
  };
  minus.onclick = () => { values[2]!--; refresh(); };
  water.querySelectorAll('button')[1]!.onclick = () => { values[2]!++; refresh(); };
  summary.querySelectorAll('button').forEach((button, i) => {
    button.onclick = () => { editing = true; go(i); };
  });
  action.onclick = () => {
    if (step === 3) {
      values.fill(0);
      editing = false;
      go(0);
    } else go(editing ? 3 : step + 1);
  };
  refresh();
}
