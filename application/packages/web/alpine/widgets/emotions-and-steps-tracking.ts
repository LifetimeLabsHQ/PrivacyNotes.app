import { escapeHtml as esc } from '../../src/escapeHtml.ts';
import { bindSwitcher, frame, icon, type Controls, type Translate } from '../widgetParts.ts';

export const symbol = icon('M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18ZM8 14s1.5 2 4 2 4-2 4-2M9 9h.01M15 9h.01');

const groups = [
  ['positive', ['happy', 'calm', 'grateful', 'motivated', 'focused', 'energetic']],
  ['neutral', ['tired', 'restless', 'distracted', 'numb', 'overwhelmed']],
  ['negative', ['anxious', 'stressed', 'frustrated', 'irritable', 'sad', 'lonely']],
] as const;

const milestones = [5000, 8000, 10000, 12000] as const;

export function render(t: Translate, locale: string) {
  const num = new Intl.NumberFormat(locale);
  const stepsUnit = t('trackers:units.steps_other');
  const valences = groups.map(([v]) => t('trackers:emotions.valence.' + v));
  return frame(t, {
    symbol,
    title: t('alpineFeatures.name.emotions-and-steps-tracking'),
    subtitle: t('heroCard.today'),
    hint: t('trackers:emotions.prompt'),
    action: t('trackers:labels.steps'),
    actionIcon: icon('M12 5v14M5 12h14'),
    body: `<div class="ex-layout" data-locale="${esc(locale)}" data-unit="${esc(stepsUnit)}"
      data-empty="${esc(t('shell:vaultItem.notRecorded'))}" style="grid-template-columns:minmax(0,1fr)">
      <div class="ex-choices" role="group" aria-label="${esc(t('trackers:labels.emotions'))}" style="margin-bottom:0;text-transform:capitalize">
        ${valences.map((label, i) => `<button type="button" aria-pressed="${i === 0}">${esc(label)}</button>`).join('')}
      </div>
      ${groups.map(([valence, keys], i) => `<div class="ex-chips" data-kind="${valence}"${i ? ' hidden' : ''}>
        ${keys.map(k => `<button type="button" data-tag="${k}" aria-pressed="${k === 'calm' || k === 'focused'}">${esc(t('trackers:emotions.tags.' + k))}</button>`).join('')}
      </div>`).join('')}
      <div class="ex-layout" style="gap:6px">
        <b style="font-size:.9em;color:var(--ink-2)">${esc(t('trackers:labels.steps'))}</b>
        <div class="ex-chips" role="group" aria-label="${esc(t('trackers:labels.steps'))}">
          ${milestones.map((n, i) => `<button type="button" data-steps="${n}" aria-pressed="${i === 1}"><bdi dir="ltr">${esc(num.format(n))}</bdi></button>`).join('')}
        </div>
      </div>
      <div class="ex-note ex-layout" style="gap:8px">
        <div style="display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:6px">
          <b>${esc(t('alpineExamples.checkIn.summary'))}</b>
          <span class="ex-badge" data-tone="ok" data-steps-badge><bdi dir="ltr"></bdi> ${esc(stepsUnit)}</span>
        </div>
        <div class="ex-bar" aria-hidden="true"><span data-bar style="width:0%"></span></div>
        <div class="ex-chips" data-picked></div>
      </div>
    </div>`,
  });
}

export function mount({ root, status, action }: Controls) {
  const wrap = root.querySelector<HTMLElement>('.ex-layout')!;
  const num = new Intl.NumberFormat(wrap.dataset.locale);
  const panels = Array.from(wrap.querySelectorAll<HTMLElement>('[data-kind]'));
  const tagBtns = Array.from(wrap.querySelectorAll<HTMLButtonElement>('[data-tag]'));
  const stepBtns = Array.from(wrap.querySelectorAll<HTMLButtonElement>('[data-steps]'));
  const badgeNum = wrap.querySelector<HTMLElement>('[data-steps-badge] bdi')!;
  const bar = wrap.querySelector<HTMLElement>('[data-bar]')!;
  const picked = wrap.querySelector<HTMLElement>('[data-picked]')!;
  let stepIdx = 1;

  function draw() {
    const steps = milestones[stepIdx]!;
    stepBtns.forEach((b, i) => b.setAttribute('aria-pressed', String(i === stepIdx)));
    badgeNum.textContent = num.format(steps);
    bar.style.width = `${Math.round(steps / milestones[milestones.length - 1]! * 100)}%`;

    const chosen = tagBtns.filter(b => b.getAttribute('aria-pressed') === 'true').map(b => b.textContent!.trim());
    picked.replaceChildren(...(chosen.length
      ? chosen.map(label => {
          const span = document.createElement('span');
          span.className = 'ex-badge';
          span.textContent = label;
          return span;
        })
      : [(() => {
          const empty = document.createElement('span');
          empty.style.color = 'var(--ink-3)';
          empty.style.fontSize = '.88em';
          empty.textContent = wrap.dataset.empty!;
          return empty;
        })()]));

    const head = chosen.length ? chosen.join(', ') : wrap.dataset.empty!;
    status.textContent = `${head} · ${num.format(steps)} ${wrap.dataset.unit}`;
  }

  bindSwitcher(wrap, index => {
    panels.forEach((p, i) => { p.hidden = i !== index; });
  });
  tagBtns.forEach(btn => btn.addEventListener('click', () => {
    btn.setAttribute('aria-pressed', String(btn.getAttribute('aria-pressed') !== 'true'));
    draw();
  }));
  stepBtns.forEach((btn, i) => btn.addEventListener('click', () => {
    stepIdx = i;
    draw();
  }));
  action.addEventListener('click', () => {
    stepIdx = (stepIdx + 1) % milestones.length;
    draw();
  });
  draw();
}
