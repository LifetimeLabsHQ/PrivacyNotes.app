import { escapeHtml as esc } from '../../src/escapeHtml.ts';
import { frame, icon, type Controls, type Translate } from '../widgetParts.ts';

export const symbol = icon('M12 21 4 13C-3 6 6-1 12 6c6-7 15 0 8 7zM6 12h3l2-3 2 6 2-3h3');

const metrics = [
  { key: 'mood', sample: 4, max: 5, step: 1, unit: '' },
  { key: 'energy', sample: 3, max: 5, step: 1, unit: '' },
  { key: 'water', sample: 6, max: 12, step: 1, unit: 'water.glasses' },
  { key: 'caffeine', sample: 2, max: 8, step: 1, unit: 'caffeine.cups' },
  { key: 'activity', sample: 45, max: 120, step: 5, unit: 'min' },
];

export function render(t: Translate, locale: string) {
  const number = new Intl.NumberFormat(locale);
  const logged = t('stats:wellness.explore.cells.value');
  return frame(t, {
    symbol, title: t('alpineFeatures.name.wellness-trackers'), subtitle: t('heroCard.today'),
    hint: logged, action: t('editor:vim.settings.useExample'), actionIcon: icon('M4 12l5 5L20 6'),
    body: `<div class="ex-well-log" data-locale="${esc(locale)}" data-clear="${esc(t('shell:checkIn.startOver'))}">
      <div class="ex-badge"><bdi dir="ltr"></bdi> ${esc(logged)}</div>
      ${metrics.map(({ key, unit, max }) => {
        const name = esc(t('trackers:labels.' + key));
        return `<div class="ex-match" role="group" aria-label="${name}">
          <b>${name}${unit ? ` <small>(${esc(t('trackers:units.' + unit))})</small>` : ''}</b>
          ${unit ? `<button type="button" class="ex-btn-sm">−</button><bdi></bdi><button type="button" class="ex-btn-sm">+</button>
            <div class="ex-bar"><span></span></div>`
          : `<div class="ex-chips">${Array.from({ length: max }, (_, i) => `<button type="button">${number.format(i + 1)}</button>`).join('')}</div>`}
        </div>`;
      }).join('')}
    </div>`,
  });
}

export function mount({ root, status, action }: Controls) {
  const panel = root.querySelector<HTMLElement>('.ex-well-log')!;
  const number = new Intl.NumberFormat(panel.dataset.locale);
  const rows = panel.querySelectorAll<HTMLElement>('.ex-match');
  const badge = panel.querySelector<HTMLElement>('.ex-badge')!;
  const caption = action.querySelector('span')!;
  const example = caption.textContent;
  const values = [3, 0, 2, 0, 0];

  function refresh(changed = 0) {
    rows.forEach((row, i) => {
      const { unit, max } = metrics[i]!;
      const value = values[i]!;
      const buttons = row.querySelectorAll('button');
      if (unit) {
        buttons[0]!.disabled = value === 0;
        buttons[1]!.disabled = value === max;
        row.querySelector('bdi')!.textContent = number.format(value);
        row.querySelector<HTMLElement>('.ex-bar span')!.style.width = value / max * 100 + '%';
      } else {
        buttons.forEach((button, j) => button.setAttribute('aria-pressed', String(value === j + 1)));
      }
    });
    const count = values.filter(Boolean).length;
    badge.querySelector('bdi')!.textContent = number.format(count) + ' / ' + number.format(metrics.length);
    caption.textContent = count === metrics.length ? panel.dataset.clear! : example;
    const row = rows[changed]!;
    const value = values[changed]!;
    const { max, unit } = metrics[changed]!;
    status.textContent = value ? row.querySelector('b')!.textContent + ' · ' + number.format(value)
      + (unit ? '' : '/' + number.format(max)) : badge.textContent;
  }

  rows.forEach((row, i) => {
    const { unit, step } = metrics[i]!;
    row.querySelectorAll('button').forEach((button, j) => {
      button.onclick = () => {
        const value = values[i]!;
        values[i] = unit ? value + (j ? step : -step) : value === j + 1 ? 0 : j + 1;
        refresh(i);
      };
    });
  });
  action.onclick = () => {
    const clear = values.every(Boolean);
    metrics.forEach(({ sample }, i) => { values[i] = clear ? 0 : sample; });
    refresh();
  };
  refresh();
}
