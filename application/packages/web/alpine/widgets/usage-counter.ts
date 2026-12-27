import { escapeHtml as esc } from '../../src/escapeHtml.ts';
import { bindSwitcher, frame, icon, switcher, type Controls, type Translate } from '../widgetParts.ts';

export const symbol = icon('M5 5v14M10 5v14M15 5v14M20 5v14M2 17 22 7');

const samples = [{ count: 24, limit: 30 }, { count: 11, limit: 14 }];

export function render(t: Translate, locale: string) {
  const { count, limit } = samples[0]!;
  const number = new Intl.NumberFormat(locale);
  const left = t('trackers:medication.leftShort');
  const restart = t('common:updateToast.restart');
  return frame(t, {
    symbol, title: t('alpineFeatures.name.usage-counter'), subtitle: t('shell:dashboard.chooseCounter'),
    hint: left.replace('{{count}}', number.format(limit - count)),
    action: t('alpineExamples.usage.add'), actionIcon: symbol,
    body: `${switcher(t('shell:dashboard.chooseCounter'), [t('alpineExamples.usage.filter'), t('alpineExamples.usage.lenses')])}
      <div class="ex-note ex-stock" data-locale="${esc(locale)}" data-left="${esc(left)}" data-replace="${esc(t('alpineExamples.usage.replace'))}">
        <div class="ex-stepper">
          <button type="button" class="ex-btn-sm" dir="ltr">−1</button>
          <bdi dir="ltr">${number.format(count)} / ${number.format(limit)}</bdi>
          <button type="button" class="ex-btn-sm" dir="ltr">+1</button>
        </div>
        <div class="ex-bar"><span style="width:${100 * count / limit}%"></span></div>
        <button type="button" class="ex-btn-sm" data-restart>${esc(restart)}</button>
      </div>`,
  });
}

export function mount({ root, status, action }: Controls) {
  const panel = root.querySelector<HTMLElement>('.ex-stock')!;
  const number = new Intl.NumberFormat(panel.dataset.locale);
  const value = panel.querySelector('bdi')!;
  const bar = panel.querySelector<HTMLElement>('.ex-bar span')!;
  const minus = panel.querySelector<HTMLButtonElement>('.ex-stepper button:first-child')!;
  const plus = panel.querySelector<HTMLButtonElement>('.ex-stepper button:last-child')!;
  const restart = panel.querySelector<HTMLButtonElement>('[data-restart]')!;
  const label = action.querySelector('span')!;
  const add = label.textContent;
  const counters = samples.map(sample => ({ ...sample }));
  let current = counters[0]!;

  function update(count: number) {
    current.count = count;
    const remaining = current.limit - count;
    value.textContent = `${number.format(count)} / ${number.format(current.limit)}`;
    bar.style.width = Math.min(100, 100 * count / current.limit) + '%';
    bar.style.background = remaining <= 0 ? 'var(--cancel)' : '';
    minus.disabled = restart.disabled = count === 0;
    plus.disabled = count === 9999; // COUNTER_DAY_MAX in trackerTypes.ts
    label.textContent = remaining <= 0 ? restart.textContent : add;
    status.textContent = remaining <= 0 ? panel.dataset.replace! : panel.dataset.left!.replace('{{count}}', number.format(remaining));
  }

  bindSwitcher(root, index => {
    current = counters[index]!;
    update(current.count);
  });
  minus.onclick = () => update(current.count - 1);
  plus.onclick = () => update(current.count + 1);
  restart.onclick = () => update(0);
  action.onclick = () => update(current.count >= current.limit ? 0 : current.count + 1);
}
