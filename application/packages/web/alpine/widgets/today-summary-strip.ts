import { escapeHtml as esc } from '../../src/escapeHtml.ts';
import { frame, icon, type Controls, type Translate } from '../widgetParts.ts';

export const symbol = icon('M4 6h16M4 10h16v9H4zM8 14h5m4 0h1');

const doses = ['meds.med1', 'meds.med2', 'meds.med3'] as const;
const moods = [8, 9, 7] as const;

export function render(t: Translate, locale: string) {
  const num = new Intl.NumberFormat(locale);
  const todayText = new Intl.DateTimeFormat(locale, { weekday: 'short', month: 'short', day: 'numeric' }).format(new Date(2026, 9, 14));
  const collapse = t('shell:folders.collapse');
  const expand = t('shell:folders.expand');
  return frame(t, {
    symbol,
    title: t('alpineFeatures.name.today-summary-strip'),
    subtitle: t('heroCard.today'),
    hint: todayText,
    action: collapse,
    actionIcon: icon('M6 9l6 6 6-6'),
    body: `<div class="ex-layout" data-locale="${esc(locale)}" data-collapse="${esc(collapse)}" data-expand="${esc(expand)}"
      data-today="${esc(t('heroCard.today'))}" data-taken="${esc(t('meds.tileTaken'))}" data-due="${esc(t('meds.stateDue'))}"
      data-meds="${esc(t('trackers:labels.meds'))}" data-mood="${esc(t('trackers:labels.mood'))}" style="grid-template-columns:minmax(0,1fr)">
      <div class="ex-note ex-layout" style="gap:10px">
        <div style="display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:8px">
          <b>${esc(todayText)}</b>
          <div style="display:flex;flex-wrap:wrap;align-items:center;gap:6px">
            <button type="button" class="ex-btn-sm" data-mood-btn style="min-height:30px;padding:3px 9px;border-radius:999px">
              ${esc(t('trackers:labels.mood'))} <bdi dir="ltr">${esc(num.format(8))}/${esc(num.format(10))}</bdi>
            </button>
            <button type="button" class="ex-btn-sm" data-dose-btn style="min-height:30px;padding:3px 9px;border-radius:999px">
              ${esc(t('trackers:labels.meds'))} <bdi dir="ltr">${esc(num.format(1))} / ${esc(num.format(3))}</bdi>
            </button>
          </div>
        </div>
        <div data-drawer class="ex-layout" style="gap:8px;padding-top:8px;border-top:1px solid var(--rule)">
          <div class="ex-bar" aria-hidden="true"><span data-bar style="width:33%"></span></div>
          <div class="ex-rows">
            ${doses.map((key, i) => `<div data-dose-row="${i}" style="display:flex;align-items:center;justify-content:space-between;gap:8px;padding-block:5px;font-size:.88em">
              <span>${esc(t(key))}</span>
              <span class="ex-badge" data-state></span>
            </div>`).join('')}
          </div>
        </div>
      </div>
      <div class="ex-rows" style="font-size:.88em;color:var(--ink-3);padding-inline:4px">
        <div style="padding-block:6px">${esc(t('heroCard.tripTitle'))}</div>
        <div style="padding-block:6px">${esc(t('alpine.weekend'))}</div>
      </div>
    </div>`,
  });
}

export function mount({ root, status, action }: Controls) {
  const wrap = root.querySelector<HTMLElement>('.ex-layout')!;
  const num = new Intl.NumberFormat(wrap.dataset.locale);
  const drawer = wrap.querySelector<HTMLElement>('[data-drawer]')!;
  const moodBtn = wrap.querySelector<HTMLButtonElement>('[data-mood-btn]')!;
  const doseBtn = wrap.querySelector<HTMLButtonElement>('[data-dose-btn]')!;
  const bar = wrap.querySelector<HTMLElement>('[data-bar]')!;
  const rows = Array.from(wrap.querySelectorAll<HTMLElement>('[data-dose-row]'));
  const actionLabel = action.querySelector('span')!;
  let taken = 1;
  let moodIdx = 0;
  let collapsed = false;

  function draw() {
    const mood = moods[moodIdx]!;
    drawer.hidden = collapsed;
    action.setAttribute('aria-expanded', String(!collapsed));
    actionLabel.textContent = collapsed ? wrap.dataset.expand! : wrap.dataset.collapse!;
    moodBtn.querySelector('bdi')!.textContent = `${num.format(mood)}/${num.format(10)}`;
    doseBtn.querySelector('bdi')!.textContent = `${num.format(taken)} / ${num.format(doses.length)}`;
    doseBtn.style.borderColor = taken === doses.length ? 'var(--tint)' : '';
    doseBtn.style.background = taken === doses.length ? 'var(--tint-wash)' : '';
    doseBtn.style.color = taken === doses.length ? 'var(--tint-ink)' : '';
    bar.style.width = `${Math.round(taken / doses.length * 100)}%`;
    rows.forEach((row, i) => {
      const done = i < taken;
      const badge = row.querySelector<HTMLElement>('[data-state]')!;
      badge.textContent = done ? wrap.dataset.taken! : wrap.dataset.due!;
      badge.dataset.tone = done ? 'ok' : '';
    });
    const stateLabel = collapsed ? wrap.dataset.today! : `${wrap.dataset.mood} ${num.format(mood)}/${num.format(10)}`;
    status.textContent = `${stateLabel} · ${wrap.dataset.meds} ${num.format(taken)}/${num.format(doses.length)}`;
  }

  doseBtn.addEventListener('click', () => {
    taken = taken < doses.length ? taken + 1 : 1;
    draw();
  });
  moodBtn.addEventListener('click', () => {
    moodIdx = (moodIdx + 1) % moods.length;
    draw();
  });
  action.addEventListener('click', () => {
    collapsed = !collapsed;
    draw();
  });
  draw();
}
