import { escapeHtml as esc } from '../../src/escapeHtml.ts';
import { frame, icon, type Controls, type Translate } from '../widgetParts.ts';

export const symbol = icon('M12 2 3 6v6q0 6 9 10 9-4 9-10V6zM8 12l3 3 5-6');

export function render(t: Translate, locale: string) {
  const issues = [
    [t('alpineExamples.pdf.title'), t('auth:loginForm.strengthWeak')],
    ['trail.example', t('shell:dashboard.vaultScore.reused')],
    [t('heroApp.vault.card'), t('notes:vaultFilter.expiring')],
    ['router.example', t('notes:vaultFilter.http')],
    ['books.example', t('extension:vault.noCode')],
  ] as const;
  const all = t('notes:vaultFilter.all');
  const fix = t('settings:appearance.custom.fix');
  return frame(t, {
    symbol, title: t('alpineFeatures.name.vault-health'), subtitle: t('alpineTour.vault.sample'),
    hint: t('notes:vaultFilter.healthChecks'), action: t('alpineExamples.health.next'),
    actionIcon: icon('M5 12l4 4L19 6'),
    body: `<div class="ex-health ex-layout" data-locale="${esc(locale)}" data-done="${esc(t('alpineExamples.health.done'))}">
      <strong dir="ltr" aria-live="polite"></strong>
      <div class="ex-bar" aria-hidden="true"><span></span></div>
      <div class="ex-chips" role="group" aria-label="${esc(t('notes:vaultFilter.healthChecks'))}">
        ${[all, ...issues.map(([, label]) => label)].map(label =>
          `<button type="button">${esc(label)} <span class="ex-badge"></span></button>`).join('')}
      </div>
      <div class="ex-rows">${issues.map(([name, label]) =>
        `<div><bdi>${esc(name)}</bdi><span class="ex-badge" data-tone="warn">${esc(label)}</span>
          <button type="button" class="ex-btn-sm" aria-label="${esc(fix)} ${esc(name)}">${esc(fix)}</button></div>`).join('')}</div>
      <div class="ex-empty" hidden></div>
    </div>`,
  });
}

export function mount({ root, status, action }: Controls) {
  const panel = root.querySelector<HTMLElement>('.ex-health')!;
  const chips = panel.querySelectorAll<HTMLButtonElement>('.ex-chips button');
  const rows = Array.from(panel.querySelectorAll<HTMLElement>('.ex-rows > div'));
  const empty = panel.querySelector<HTMLElement>('.ex-empty')!;
  const number = new Intl.NumberFormat(panel.dataset.locale);
  const label = action.querySelector('span')!;
  const next = label.textContent;
  const all = chips[0]!.firstChild!.textContent!.trim();
  const checks = status.textContent;
  const done = panel.dataset.done!;
  const fixed = new Set<number>();
  let filter = 0;

  function update() {
    const remaining = rows.length - fixed.size;
    const score = 100 - remaining * 10;
    panel.querySelector('strong')!.textContent = `${number.format(score)} / ${number.format(100)}`;
    panel.querySelector<HTMLElement>('.ex-bar span')!.style.width = `${score}%`;
    chips.forEach((chip, i) => {
      const count = i === 0 ? remaining : Number(!fixed.has(i - 1));
      chip.hidden = !count && filter !== i && i !== 0;
      chip.setAttribute('aria-pressed', String(filter === i));
      chip.querySelector('span')!.textContent = number.format(count);
    });
    rows.forEach((row, i) => { row.hidden = fixed.has(i) || (filter !== 0 && filter !== i + 1); });
    empty.hidden = rows.some(row => !row.hidden);
    empty.textContent = done;
    label.textContent = !remaining ? done : empty.hidden ? next : all;
    action.disabled = !remaining;
    status.textContent = remaining ? chips[filter]!.textContent : checks;
  }

  chips.forEach((chip, i) => chip.addEventListener('click', () => {
    filter = i;
    update();
  }));
  rows.forEach((row, i) => row.querySelector('button')!.addEventListener('click', () => {
    fixed.add(i);
    update();
    (rows.find(item => !item.hidden)?.querySelector('button') ?? chips[filter])!.focus();
  }));
  action.addEventListener('click', () => {
    const index = rows.findIndex(row => !row.hidden);
    if (index === -1) filter = 0;
    else fixed.add(index);
    update();
    if (action.disabled) chips[filter]!.focus();
  });
  update();
}
