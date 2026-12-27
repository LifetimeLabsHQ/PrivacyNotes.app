import { escapeHtml as esc } from '../../src/escapeHtml.ts';
import { bindSwitcher, frame, icon, swapPath, type Controls, type Translate } from '../widgetParts.ts';

export const symbol = icon('M4 19h16M7 16V9m5 7V5m5 11v-6');

type Pair = readonly [number, number];
// [sameDay, nextDay] -> [mood, focus, energy] -> [withTracker, withoutTracker]
const matrix: readonly (readonly [readonly [Pair, Pair, Pair], readonly [Pair, Pair, Pair]])[] = [
  [[[8.2, 6.1], [7.9, 5.8], [8.4, 5.5]], [[7.6, 6.6], [7.4, 6.2], [7.7, 6.1]]],
  [[[8.1, 6.4], [7.6, 6.5], [8.0, 6.2]], [[7.8, 6.5], [7.9, 6.3], [7.5, 6.4]]],
  [[[6.8, 7.1], [7.8, 6.6], [7.9, 6.3]], [[6.2, 7.4], [6.1, 7.2], [5.8, 7.3]]],
];

const trackers = ['sleep', 'activity', 'caffeine'] as const;
const outcomes = ['mood', 'focus', 'energy'] as const;

export function render(t: Translate, locale: string) {
  const sameDay = t('stats:wellness.effects.sameDay');
  const nextDay = t('stats:wellness.effects.nextDay');
  const withLabel = t('stats:wellness.effects.withLabel');
  const withoutLabel = t('stats:wellness.effects.withoutLabel');
  return frame(t, {
    symbol,
    title: t('alpineFeatures.name.cross-tracker-exploration'),
    subtitle: t('stats:wellness.effects.compareWith'),
    hint: t('stats:wellness.effects.footnote'),
    action: t('common:actions.next'),
    actionIcon: icon(swapPath),
    body: `<div class="ex-layout" data-locale="${esc(locale)}" style="grid-template-columns:minmax(0,1fr)">
      <div class="ex-choices" role="group" aria-label="${esc(t('stats:wellness.effects.compareWith'))}" style="margin-bottom:0">
        <button type="button" aria-pressed="true">${esc(sameDay)}</button>
        <button type="button" aria-pressed="false">${esc(nextDay)}</button>
      </div>
      <div class="ex-chips" role="group" aria-label="${esc(t('stats:home.trackers'))}">
        ${trackers.map((key, i) => `<button type="button" data-kind="${key}" aria-pressed="${i === 0}">${esc(t('trackers:labels.' + key))}</button>`).join('')}
      </div>
      <div class="ex-note ex-rows">
        ${outcomes.map((key, i) => `<div data-outcome="${i}" style="display:grid;gap:5px;padding-block:${i ? '9px 0' : '0 9px'};${i === 1 ? 'padding-block:9px' : ''}">
          <div style="display:flex;align-items:center;justify-content:space-between;gap:8px">
            <b>${esc(t('trackers:labels.' + key))}</b>
            <span class="ex-badge" data-delta><bdi dir="ltr"></bdi></span>
          </div>
          <div style="display:grid;grid-template-columns:minmax(3.5rem,auto) minmax(0,1fr) auto;align-items:center;gap:6px;font-size:.82em;color:var(--ink-2)">
            <span>${esc(withLabel)}</span>
            <div class="ex-bar" aria-hidden="true"><span data-with></span></div>
            <bdi dir="ltr" data-with-val style="font-variant-numeric:tabular-nums"></bdi>
            <span>${esc(withoutLabel)}</span>
            <div class="ex-bar" aria-hidden="true"><span data-without style="background:var(--ink-3)"></span></div>
            <bdi dir="ltr" data-without-val style="font-variant-numeric:tabular-nums"></bdi>
          </div>
        </div>`).join('')}
      </div>
    </div>`,
  });
}

export function mount({ root, status, action }: Controls) {
  const wrap = root.querySelector<HTMLElement>('.ex-layout')!;
  const num = new Intl.NumberFormat(wrap.dataset.locale, { minimumFractionDigits: 1, maximumFractionDigits: 1 });
  const timingBtns = Array.from(wrap.querySelectorAll<HTMLButtonElement>('.ex-choices button'));
  const trackerBtns = Array.from(wrap.querySelectorAll<HTMLButtonElement>('[data-kind]'));
  const rows = Array.from(wrap.querySelectorAll<HTMLElement>('[data-outcome]'));
  let timing = 0;
  let tracker = 0;

  function draw() {
    trackerBtns.forEach((b, i) => b.setAttribute('aria-pressed', String(i === tracker)));
    const pairs = matrix[tracker]![timing]!;
    let leadDelta = '';
    rows.forEach((row, i) => {
      const [a, b] = pairs[i]!;
      const diff = a - b;
      const sign = diff >= 0 ? '+' : '-';
      const formatted = `${sign}${num.format(Math.abs(diff))}`;
      if (i === 0) leadDelta = formatted;
      const badge = row.querySelector<HTMLElement>('[data-delta]')!;
      badge.dataset.tone = diff >= 0 ? 'ok' : 'warn';
      badge.querySelector('bdi')!.textContent = formatted;
      row.querySelector<HTMLElement>('[data-with]')!.style.width = `${Math.round(a * 10)}%`;
      row.querySelector<HTMLElement>('[data-without]')!.style.width = `${Math.round(b * 10)}%`;
      row.querySelector<HTMLElement>('[data-with-val]')!.textContent = num.format(a);
      row.querySelector<HTMLElement>('[data-without-val]')!.textContent = num.format(b);
    });
    const moodName = rows[0]!.querySelector('b')!.textContent;
    status.textContent = `${trackerBtns[tracker]!.textContent} · ${timingBtns[timing]!.textContent} · ${moodName} ${leadDelta}`;
  }

  bindSwitcher(wrap, index => { timing = index; draw(); });
  trackerBtns.forEach((btn, i) => btn.addEventListener('click', () => { tracker = i; draw(); }));
  action.addEventListener('click', () => {
    tracker = (tracker + 1) % trackers.length;
    draw();
  });
  draw();
}
