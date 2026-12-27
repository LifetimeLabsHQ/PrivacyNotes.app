import { escapeHtml as esc } from '../../src/escapeHtml.ts';
import { frame, icon, type Controls, type Translate } from '../widgetParts.ts';

export const symbol = icon('M4 5h16v16H4zM8 3v4m8-4v4M4 10h16M12 16a2 2 0 1 0 0-4 2 2 0 0 0 0 4Z');

type DaySeed = { source: 'checkin' | 'health' | 'none'; mood: number; steps: number; sleep: number };
const seeds: readonly DaySeed[] = [
  { source: 'checkin', mood: 8, steps: 9400, sleep: 7.5 },
  { source: 'health', mood: 0, steps: 11200, sleep: 8.0 },
  { source: 'checkin', mood: 7, steps: 6800, sleep: 6.5 },
  { source: 'health', mood: 0, steps: 8300, sleep: 7.0 },
  { source: 'checkin', mood: 9, steps: 10500, sleep: 8.5 },
  { source: 'checkin', mood: 6, steps: 5100, sleep: 6.0 },
  { source: 'none', mood: 0, steps: 0, sleep: 0 },
];

export function render(t: Translate, locale: string) {
  const num = new Intl.NumberFormat(locale);
  const narrow = new Intl.DateTimeFormat(locale, { weekday: 'narrow' });
  const full = new Intl.DateTimeFormat(locale, { weekday: 'long', month: 'short', day: 'numeric' });
  const checkInLabel = t('shell:calendar.wellnessCheckIn');
  const healthLabel = t('shell:calendar.healthImport');
  const days = seeds.map((s, i) => {
    const d = new Date(2026, 9, 12 + i);
    return `<button type="button" data-day="${i}" data-date="${esc(full.format(d))}" aria-pressed="${i === 0}"
      style="display:grid;justify-items:center;gap:4px;padding:7px 2px;border:1px solid var(--rule);border-radius:9px;background:var(--paper);color:var(--ink);font-weight:620;min-width:0">
      <span style="font-size:.76em;color:var(--ink-3)">${esc(narrow.format(d))}</span>
      <bdi dir="ltr" style="font-variant-numeric:tabular-nums">${esc(num.format(d.getDate()))}</bdi>
      <span data-mark aria-hidden="true" style="width:8px;height:8px;border-radius:50%;box-sizing:border-box"></span>
    </button>`;
  });
  return frame(t, {
    symbol,
    title: t('alpineFeatures.name.calendar-wellness-mark'),
    subtitle: t('shell:calendar.wellnessMarkHelp'),
    hint: t('shell:calendar.count.pickDay'),
    action: t('shell:calendar.nextDay'),
    actionIcon: icon('M4 12h16m-6-6 6 6-6 6'),
    body: `<div class="ex-layout" data-locale="${esc(locale)}" data-checkin="${esc(checkInLabel)}"
      data-health="${esc(healthLabel)}" data-empty="${esc(t('stats:wellness.explore.cells.missing'))}"
      data-steps-unit="${esc(t('trackers:units.steps_other'))}" style="grid-template-columns:minmax(0,1fr)">
      <div style="display:flex;flex-wrap:wrap;gap:12px;font-size:.82em;color:var(--ink-3)">
        <span style="display:inline-flex;align-items:center;gap:6px"><i style="width:8px;height:8px;border-radius:50%;background:var(--tint);display:inline-block"></i>${esc(checkInLabel)}</span>
        <span style="display:inline-flex;align-items:center;gap:6px"><i style="width:8px;height:8px;border-radius:50%;border:1.5px solid var(--tint);display:inline-block;box-sizing:border-box"></i>${esc(healthLabel)}</span>
      </div>
      <div role="group" aria-label="${esc(t('shell:calendar.count.pickDay'))}" style="display:grid;grid-template-columns:repeat(7,minmax(0,1fr));gap:4px">${days.join('')}</div>
      <div class="ex-note ex-layout" style="gap:9px">
        <div style="display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:6px">
          <b data-heading></b>
          <span class="ex-badge" data-source></span>
        </div>
        <div style="display:flex;flex-wrap:wrap;gap:8px;font-size:.86em;color:var(--ink-2)" data-metrics></div>
        <div class="ex-layout" style="gap:6px">
          <div style="display:flex;align-items:center;justify-content:space-between;gap:6px;font-size:.88em">
            <span>${esc(t('trackers:labels.mood'))}</span>
            <b data-mood-val style="color:var(--tint-ink)"><bdi dir="ltr"></bdi></b>
          </div>
          <div class="ex-chips" role="group" aria-label="${esc(t('trackers:mood.prompt'))}">
            ${Array.from({ length: 10 }, (_, n) => `<button type="button" data-rating="${n + 1}" style="min-width:30px;padding:4px 7px;justify-content:center"><bdi dir="ltr">${esc(num.format(n + 1))}</bdi></button>`).join('')}
          </div>
        </div>
      </div>
    </div>`,
  });
}

export function mount({ root, status, action }: Controls) {
  const wrap = root.querySelector<HTMLElement>('.ex-layout')!;
  const num = new Intl.NumberFormat(wrap.dataset.locale);
  const hours = new Intl.NumberFormat(wrap.dataset.locale, { style: 'unit', unit: 'hour', unitDisplay: 'narrow', maximumFractionDigits: 1 });
  const dayBtns = Array.from(wrap.querySelectorAll<HTMLButtonElement>('[data-day]'));
  const scoreBtns = Array.from(wrap.querySelectorAll<HTMLButtonElement>('[data-rating]'));
  const heading = wrap.querySelector<HTMLElement>('[data-heading]')!;
  const badge = wrap.querySelector<HTMLElement>('[data-source]')!;
  const metrics = wrap.querySelector<HTMLElement>('[data-metrics]')!;
  const moodOut = wrap.querySelector<HTMLElement>('[data-mood-val] bdi')!;
  const state = seeds.map(s => ({ ...s }));
  let current = 0;

  function draw() {
    dayBtns.forEach((btn, i) => {
      const s = state[i]!;
      const active = i === current;
      btn.setAttribute('aria-pressed', String(active));
      btn.style.borderColor = active ? 'var(--tint)' : 'var(--rule)';
      btn.style.background = active ? 'var(--tint-wash)' : 'var(--paper)';
      const mark = btn.querySelector<HTMLElement>('[data-mark]')!;
      mark.style.background = s.source === 'checkin' ? 'var(--tint)' : 'transparent';
      mark.style.border = s.source === 'health' ? '1.5px solid var(--tint)' : 'none';
      mark.style.opacity = s.source === 'none' ? '0' : '1';
    });
    const d = state[current]!;
    const dateText = dayBtns[current]!.dataset.date!;
    heading.textContent = dateText;
    const sourceText = d.source === 'checkin' ? wrap.dataset.checkin! : d.source === 'health' ? wrap.dataset.health! : wrap.dataset.empty!;
    badge.textContent = sourceText;
    badge.dataset.tone = d.source === 'checkin' ? 'ok' : '';
    metrics.textContent = d.steps
      ? `${num.format(d.steps)} ${wrap.dataset.stepsUnit} · ${hours.format(d.sleep)}`
      : wrap.dataset.empty!;
    moodOut.textContent = d.mood ? `${num.format(d.mood)} / ${num.format(10)}` : '-';
    scoreBtns.forEach((b, i) => b.setAttribute('aria-pressed', String(d.mood === i + 1)));
    status.textContent = `${dateText} · ${sourceText}${d.mood ? ` · ${num.format(d.mood)}/${num.format(10)}` : ''}`;
  }

  dayBtns.forEach((btn, i) => btn.addEventListener('click', () => { current = i; draw(); }));
  scoreBtns.forEach((btn, i) => btn.addEventListener('click', () => {
    state[current]!.mood = i + 1;
    state[current]!.source = 'checkin';
    draw();
  }));
  action.addEventListener('click', () => { current = (current + 1) % state.length; draw(); });
  draw();
}
