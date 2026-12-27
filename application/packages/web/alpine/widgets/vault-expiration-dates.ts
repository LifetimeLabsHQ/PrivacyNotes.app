import { escapeHtml as esc } from '../../src/escapeHtml.ts';
import { bindSwitcher, frame, icon, switcher, type Controls, type Translate } from '../widgetParts.ts';

export const symbol = icon('M4 5h16v16H4zM4 10h16M8 3v4m8-4v4M9 15l2 2 4-4');

const offsets = [-1, 0, 14, 28, 120];

export function render(t: Translate, locale: string) {
  const names = [t('looks:icons.credit-card'), t('alpineExamples.vexp.ssh'), t('common:customForm.presets.passport'),
    t('common:customForm.presets.softwareLicense'), t('alpineExamples.vexp.token')];
  const expired = t('shell:vaultItem.expired');
  const renew = t('alpineExamples.vexp.renew');
  const soon = t('notes:vaultFilter.expiring');
  return frame(t, {
    symbol, title: t('alpineFeatures.name.vault-expiration-dates'), subtitle: t('alpineTour.vault.sample'),
    hint: soon, action: renew, actionIcon: icon('M21 4v6h-6M21 10a9 9 0 1 0-2 8'),
    body: switcher(soon, [t('notes:vaultFilter.all'), expired, t('alpineExamples.vexp.due')]) +
      `<div class="ex-vexp ex-health ex-layout" data-locale="${esc(locale)}" data-healthy="${esc(t('alpineExamples.vexp.healthy'))}">
        <strong aria-live="polite">${esc(soon)} <span></span></strong>
        <div class="ex-rows">${names.map((name, i) => {
          const days = offsets[i]!;
          const badge = days < 0 ? expired : days === 0 ? t('trackers:medication.dueToday')
            : t('billing:upgrade.earlyPriceDaysLeft_other').replace('{{count}}', days.toLocaleString(locale));
          return `<div><bdi>${esc(name)}<br><small></small></bdi>
            <span class="ex-badge" data-tone="${days <= 0 ? 'warn' : days > 30 ? 'ok' : ''}">${esc(badge)}</span>
            <button type="button" class="ex-btn-sm" aria-label="${esc(renew)} ${esc(name)}">${esc(renew)}</button></div>`;
        }).join('')}</div>
        <div class="ex-empty" hidden>${esc(t('common:state.noResults'))}</div>
      </div>`,
  });
}

export function mount({ root, status, action }: Controls) {
  const panel = root.querySelector<HTMLElement>('.ex-vexp')!;
  const rows = Array.from(panel.querySelectorAll<HTMLElement>('.ex-rows > div'));
  const empty = panel.querySelector<HTMLElement>('.ex-empty')!;
  const label = action.querySelector('span')!;
  const renew = label.textContent;
  const all = root.querySelector('.ex-choices button')!.textContent;
  const format = new Intl.DateTimeFormat(panel.dataset.locale, { dateStyle: 'medium' });
  const today = new Date();
  const dates = offsets.map(days => new Date(today.getFullYear(), today.getMonth(), days < 0 ? 0 : today.getDate() + days));
  const buttons = rows.map(row => row.querySelector('button')!);
  let filter = 0;
  function update() {
    let count = 0;
    rows.forEach((row, i) => {
      const days = offsets[i]!;
      const soon = !buttons[i]!.disabled && days >= 0 && days <= 30;
      if (soon) count++;
      row.hidden = filter === 1 ? days >= 0 || buttons[i]!.disabled : filter === 2 && !soon;
      row.querySelector('small')!.textContent = format.format(dates[i]);
    });
    panel.querySelector('strong span')!.textContent = count.toLocaleString(panel.dataset.locale);
    empty.hidden = rows.some(row => !row.hidden);
    action.disabled = filter === 0 && buttons.every(button => button.disabled);
    label.textContent = !empty.hidden ? all : action.disabled ? panel.dataset.healthy! : renew;
  }
  const select = bindSwitcher(root, index => {
    filter = index;
    update();
    status.textContent = panel.querySelector('strong')!.textContent;
  });
  function next() {
    return buttons.find((button, i) => !rows[i]!.hidden && !button.disabled);
  }
  buttons.forEach((button, i) => button.addEventListener('click', () => {
    button.disabled = true;
    const date = dates[i]!;
    const month = date.getMonth();
    date.setFullYear(date.getFullYear() + 1);
    if (date.getMonth() !== month) date.setDate(0);
    const row = rows[i]!;
    const badge = row.querySelector<HTMLElement>('.ex-badge')!;
    badge.dataset.tone = 'ok';
    badge.textContent = panel.dataset.healthy!;
    update();
    status.textContent = `${row.querySelector('bdi')!.firstChild!.textContent} · ${badge.textContent}`;
    (next() ?? (action.disabled ? root.querySelector<HTMLButtonElement>('.ex-reset')! : action)).focus();
  }));
  action.addEventListener('click', () => {
    const button = next();
    if (button) button.click();
    else select(0);
  });
  select(0);
}
