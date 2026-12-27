import { escapeHtml as esc } from '../../src/escapeHtml.ts';
import { frame, icon, type Controls, type Translate } from '../widgetParts.ts';

export const symbol = icon('M12 2 3 6v6q0 6 9 10 9-4 9-10V6zM8 12l3 3 5-6');

const INITIAL_COUNTS = [2, 2, 1, 1] as const;
const STEP_POINTS = 8;

export function render(t: Translate, locale: string) {
  const categories = [
    t('notes:vaultFilter.weak'),
    t('notes:vaultFilter.reused'),
    t('notes:vaultFilter.expiring'),
    t('notes:vaultFilter.http'),
  ];
  const fix = t('settings:appearance.custom.fix');
  return frame(t, {
    symbol, title: t('alpineFeatures.name.vault-score-widget'), subtitle: t('alpineTour.vault.sample'),
    hint: t('notes:vaultFilter.healthChecks'), action: t('alpineExamples.health.next'),
    actionIcon: icon('M5 12l4 4L19 6'),
    body: `<div class="ex-health ex-layout" data-locale="${esc(locale)}" data-done="${esc(t('alpineExamples.health.done'))}"
      data-weak="${esc(t('auth:loginForm.strengthWeak'))}" data-fair="${esc(t('auth:loginForm.strengthFair'))}"
      data-strong="${esc(t('auth:loginForm.strengthStrong'))}" data-perfect="${esc(t('auth:loginForm.strengthVeryStrong'))}">
      <div class="ex-note ex-layout">
        <div style="display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:8px">
          <bdi dir="ltr" data-rating style="font-size:1.35em;font-weight:700;font-variant-numeric:tabular-nums;color:var(--tint-ink)"></bdi>
          <span class="ex-badge" data-tier></span>
        </div>
        <div class="ex-bar" aria-hidden="true"><span data-bar style="width:52%;transition:width .25s"></span></div>
      </div>
      <div class="ex-rows">${categories.map((label, i) =>
        `<div data-row="${i}" style="cursor:pointer">
          <span style="flex:1;min-width:0;font-weight:600;color:var(--ink)">${esc(label)}</span>
          <bdi dir="ltr" class="ex-badge" data-count data-tone="warn">${INITIAL_COUNTS[i]}</bdi>
          <button type="button" class="ex-btn-sm" aria-label="${esc(fix)} ${esc(label)}">${esc(fix)}</button>
        </div>`).join('')}</div>
    </div>`,
  });
}

export function mount({ root, status, action }: Controls) {
  const panel = root.querySelector<HTMLElement>('.ex-health')!;
  const scoreEl = panel.querySelector<HTMLElement>('[data-rating]')!;
  const tierEl = panel.querySelector<HTMLElement>('[data-tier]')!;
  const bar = panel.querySelector<HTMLElement>('[data-bar]')!;
  const rows = Array.from(panel.querySelectorAll<HTMLElement>('[data-row]'));
  const actionText = action.querySelector('span')!;
  const nextLabel = actionText.textContent!;
  const fmt = new Intl.NumberFormat(panel.dataset.locale);
  const counts: number[] = [...INITIAL_COUNTS];

  function update(fixedLabel?: string) {
    const remaining = counts.reduce((sum, n) => sum + n, 0);
    const score = 100 - remaining * STEP_POINTS;
    const ratio = `${fmt.format(score)} / ${fmt.format(100)}`;
    scoreEl.textContent = ratio;
    bar.style.width = `${score}%`;
    if (score >= 100) {
      tierEl.textContent = panel.dataset.perfect!;
      tierEl.dataset.tone = 'ok';
    } else if (score >= 76) {
      tierEl.textContent = panel.dataset.strong!;
      tierEl.dataset.tone = 'ok';
    } else if (score >= 56) {
      tierEl.textContent = panel.dataset.fair!;
      delete tierEl.dataset.tone;
    } else {
      tierEl.textContent = panel.dataset.weak!;
      tierEl.dataset.tone = 'warn';
    }
    rows.forEach((row, i) => {
      const count = counts[i]!;
      const badge = row.querySelector<HTMLElement>('[data-count]')!;
      const btn = row.querySelector<HTMLButtonElement>('button')!;
      badge.textContent = fmt.format(count);
      badge.dataset.tone = count > 0 ? 'warn' : 'ok';
      btn.disabled = count === 0;
      row.style.cursor = count > 0 ? 'pointer' : 'default';
    });
    action.disabled = remaining === 0;
    actionText.textContent = remaining === 0 ? panel.dataset.done! : nextLabel;
    status.textContent = remaining === 0
      ? `${ratio} · ${panel.dataset.done}`
      : fixedLabel ? `${ratio} · ${fixedLabel}` : `${ratio} · ${tierEl.textContent}`;
  }

  function fixRow(index: number) {
    if (counts[index]! <= 0) return;
    counts[index]!--;
    update(rows[index]!.querySelector('span')!.textContent!);
  }

  rows.forEach((row, i) => row.addEventListener('click', () => fixRow(i)));
  action.addEventListener('click', () => {
    const idx = counts.findIndex(n => n > 0);
    if (idx >= 0) fixRow(idx);
  });
  update();
}
