import { PALETTE } from '../../src/editorColors.ts';
import { escapeHtml as esc } from '../../src/escapeHtml.ts';
import { bindSwitcher, frame, icon, swapPath, type Controls, type Translate } from '../widgetParts.ts';

export const symbol = icon('M4 5h4v4H4zM10 5h4v4h-4zM16 5h4v4h-4zM4 11h4v4H4zM10 11h4v4h-4zM16 11h4v4h-4zM4 17h4v4H4zM10 17h4v4h-4z');

const moodColors = [PALETTE.red, PALETTE.orange, PALETTE.yellow, PALETTE.green, PALETTE.blue] as const;
const opacities = [0, 0.2, 0.48, 0.78, 1] as const;

// Deterministic 13-week sample (91 days) of [writingLevel 0-4, moodBand 0-4 or -1].
const cells = Array.from({ length: 91 }, (_, i) => {
  const w = Math.floor(i / 7), d = i % 7;
  const recent = i >= 79;
  const write = recent ? ((i % 3) + 2) : (Math.sin(w * 2.1 + d * 1.3) > -0.25 ? ((w * 3 + d * 5) % 4) + 1 : 0);
  const hasMood = i >= 82 || Math.cos(w * 1.7 + d * 2.4) > -0.35;
  const mood = hasMood ? Math.max(0, Math.min(4, Math.round(2.3 + Math.sin(w * 0.9 + d * 0.6) * 1.6))) : -1;
  return { w, d, write, mood };
});

export function render(t: Translate, locale: string) {
  const num = new Intl.NumberFormat(locale);
  const weeksTitle = t('stats:overview.rhythm').replace('{{weeks}}', num.format(13));
  const legends = [t('stats:overview.rhythmLegend'), t('stats:overview.writingLegend'), t('stats:wellness.pixels.hint')];
  const writingDays = t('stats:wellness.units.days_other').replace('{{count}}', num.format(12));
  const checkInDays = t('stats:wellness.units.days_other').replace('{{count}}', num.format(9));
  return frame(t, {
    symbol,
    title: t('alpineFeatures.name.writing-and-mood-rhythm'),
    subtitle: weeksTitle,
    hint: legends[0]!,
    action: t('common:actions.next'),
    actionIcon: icon(swapPath),
    body: `<div class="ex-layout" data-legends="${esc(JSON.stringify(legends))}" style="grid-template-columns:minmax(0,1fr)">
      <div class="ex-choices" role="group" aria-label="${esc(t('alpineFeatures.name.writing-and-mood-rhythm'))}" style="margin-bottom:0">
        <button type="button" aria-pressed="true">${esc(t('stats:overview.layerBoth'))}</button>
        <button type="button" aria-pressed="false">${esc(t('stats:tabs.writing'))}</button>
        <button type="button" aria-pressed="false">${esc(t('trackers:labels.mood'))}</button>
      </div>
      <div class="ex-chips">
        <span class="ex-badge" data-streak="writing" data-tone="ok">${esc(t('stats:overview.streak'))} · <bdi dir="ltr">${esc(writingDays)}</bdi></span>
        <span class="ex-badge" data-streak="mood">${esc(t('stats:overview.checkInStreak'))} · <bdi dir="ltr">${esc(checkInDays)}</bdi></span>
      </div>
      <div class="ex-note" style="padding:10px 12px">
        <svg viewBox="0 0 260 68" role="img" aria-label="${esc(weeksTitle)}" style="display:block;width:100%;height:auto">
          ${cells.map(({ w, d, write, mood }) => {
            const x = w * 20 + 2;
            const y = d * 9.3 + 2;
            const fill = write ? 'var(--tint)' : 'var(--rule)';
            const op = write ? opacities[write] : 0.45;
            const dot = mood >= 0
              ? `<circle data-dot cx="${x + 8}" cy="${(y + 3.65).toFixed(2)}" r="2.5" fill="${moodColors[mood]}" stroke="var(--sheet)" stroke-width="0.9"/>`
              : '';
            return `<g data-w="${w}"><rect data-cell x="${x}" y="${y.toFixed(2)}" width="16" height="7.3" rx="2" fill="${fill}" fill-opacity="${op}" data-base="${op}"/>${dot}</g>`;
          }).join('')}
        </svg>
        <small data-legend style="display:block;margin-top:8px;color:var(--ink-3);font-size:.82em">${esc(legends[0]!)}</small>
      </div>
    </div>`,
  });
}

export function mount({ root, status, action }: Controls) {
  const wrap = root.querySelector<HTMLElement>('.ex-layout')!;
  const layers = Array.from(wrap.querySelectorAll<HTMLButtonElement>('.ex-choices button'));
  const legends = JSON.parse(wrap.dataset.legends!) as string[];
  const legend = wrap.querySelector<HTMLElement>('[data-legend]')!;
  const writeBadge = wrap.querySelector<HTMLElement>('[data-streak="writing"]')!;
  const moodBadge = wrap.querySelector<HTMLElement>('[data-streak="mood"]')!;
  const rects = Array.from(wrap.querySelectorAll<SVGRectElement>('[data-cell]'));
  const dots = Array.from(wrap.querySelectorAll<SVGCircleElement>('[data-dot]'));
  let mode = 0;

  if (wrap.matches(':dir(rtl)')) {
    wrap.querySelectorAll<SVGGElement>('g[data-w]').forEach(g => {
      const x = (12 - Number(g.dataset.w)) * 20 + 2;
      g.querySelector('rect')!.setAttribute('x', String(x));
      g.querySelector('circle')?.setAttribute('cx', String(x + 8));
    });
  }

  function draw() {
    const showWrite = mode !== 2;
    const showMood = mode !== 1;
    rects.forEach(rect => {
      rect.setAttribute('fill-opacity', showWrite ? rect.dataset.base! : '0.18');
      if (!showWrite) rect.setAttribute('fill', 'var(--rule)');
      else rect.setAttribute('fill', rect.dataset.base === '0.45' ? 'var(--rule)' : 'var(--tint)');
    });
    dots.forEach(dot => {
      dot.style.display = showMood ? '' : 'none';
      dot.setAttribute('r', mode === 2 ? '3.1' : '2.5');
    });
    writeBadge.style.opacity = showWrite ? '1' : '0.45';
    moodBadge.style.opacity = showMood ? '1' : '0.45';
    legend.textContent = legends[mode]!;
    status.textContent = `${layers[mode]!.textContent} · ${legends[mode]}`;
  }

  const select = bindSwitcher(wrap, index => { mode = index; draw(); });
  action.addEventListener('click', () => select((mode + 1) % layers.length));
  draw();
}
