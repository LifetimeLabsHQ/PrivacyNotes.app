import { escapeHtml as esc } from '../../src/escapeHtml.ts';
import { bindSwitcher, frame, icon, swapPath, type Controls, type Translate } from '../widgetParts.ts';

export const symbol = icon('M4 7h16M4 12h16M4 17h16');

const WEIGHTS: readonly { key: string; stroke: number; pct: number }[] = [
  { key: 'settings:appearance.iconWeightThin', stroke: 1.2, pct: 25 },
  { key: 'settings:appearance.iconWeightLight', stroke: 1.55, pct: 50 },
  { key: 'settings:appearance.iconWeightRegular', stroke: 1.9, pct: 75 },
  { key: 'settings:appearance.iconWeightBold', stroke: 2.35, pct: 100 },
];

const ICONS: readonly [string, string][] = [
  ['notes:newMenu.note', 'M5 3h10l4 4v14H5zM14 3v5h5M9 12h6m-6 4h4'],
  ['looks:icons.lock', 'M5 10h14v11H5zM8 10V7a4 4 0 0 1 8 0v3m-4 4v3'],
  ['looks:icons.calendar', 'M4 5h16v16H4zM8 3v5m8-5v5M4 10h16'],
  ['common:actions.search', 'M18 10.5a7.5 7.5 0 1 1-15 0 7.5 7.5 0 1 1 15 0ZM16 16l5 5'],
  ['looks:icons.folder', 'M3 6a2 2 0 0 1 2-2h5l2 3h7a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z'],
  ['looks:icons.star', 'm12 3 2.8 5.7 6.2.9-4.5 4.4 1.1 6.2L12 17.3 6.4 20.2l1.1-6.2L3 9.6l6.2-.9z'],
];

const INITIAL = 2;

export function render(t: Translate, locale: string) {
  const num = new Intl.NumberFormat(locale, { maximumFractionDigits: 2 });
  const title = t('settings:appearance.iconWeightTitle');
  const initial = WEIGHTS[INITIAL]!;
  const initialStroke = `${num.format(initial.stroke)}px`;
  const buttons = WEIGHTS.map((w, i) =>
    `<button type="button" aria-pressed="${i === INITIAL}">${esc(t(w.key))}</button>`).join('');
  const samples = ICONS.map(([labelKey, path]) => `<div style="display:grid;justify-items:center;gap:6px;padding:10px 6px;border-radius:8px;background:var(--sheet);border:1px solid var(--rule)">
    <svg class="icon" viewBox="0 0 24 24" aria-hidden="true" data-sample stroke-width="${initial.stroke}" style="width:28px;height:28px;stroke-width:${initial.stroke};color:var(--tint-ink)"><path d="${path}"/></svg>
    <small style="color:var(--ink-2);font-size:.78em;text-align:center">${esc(t(labelKey))}</small>
  </div>`).join('');
  return frame(t, {
    symbol,
    title,
    subtitle: t('settings:appearance.iconWeightDesc'),
    hint: `${t(initial.key)} · ${initialStroke}`,
    action: t('common:actions.next'),
    actionIcon: icon(swapPath),
    body: `<div class="ex-layout" data-iweight lang="${esc(locale)}">
      <div class="ex-choices" role="group" aria-label="${esc(title)}" style="margin-bottom:0">${buttons}</div>
      <div class="ex-note" style="display:grid;gap:10px">
        <div style="display:flex;align-items:center;justify-content:space-between;gap:8px">
          <b data-wlabel>${esc(t(initial.key))}</b>
          <span class="ex-badge"><bdi dir="ltr" data-wpx>${esc(initialStroke)}</bdi></span>
        </div>
        <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,74px),1fr));gap:8px">${samples}</div>
        <div class="ex-bar"><span data-wbar style="width:${initial.pct}%"></span></div>
      </div>
    </div>`,
  });
}

export function mount({ root, status, action }: Controls) {
  const wrap = root.querySelector<HTMLElement>('[data-iweight]')!;
  const svgs = Array.from(wrap.querySelectorAll<SVGElement>('[data-sample]'));
  const wlabel = wrap.querySelector<HTMLElement>('[data-wlabel]')!;
  const wpx = wrap.querySelector<HTMLElement>('[data-wpx]')!;
  const wbar = wrap.querySelector<HTMLElement>('[data-wbar]')!;
  const choices = Array.from(wrap.querySelectorAll<HTMLButtonElement>('.ex-choices button'));
  const num = new Intl.NumberFormat(wrap.lang, { maximumFractionDigits: 2 });
  let current = INITIAL;

  const select = bindSwitcher(wrap, i => {
    current = i;
    const { stroke, pct } = WEIGHTS[i]!;
    const name = choices[i]!.textContent!;
    const px = `${num.format(stroke)}px`;
    for (const svg of svgs) {
      svg.setAttribute('stroke-width', String(stroke));
      svg.style.strokeWidth = String(stroke);
    }
    wlabel.textContent = name;
    wpx.textContent = px;
    wbar.style.width = `${pct}%`;
    status.textContent = `${name} · ${px}`;
  });
  action.addEventListener('click', () => select((current + 1) % WEIGHTS.length));
}
