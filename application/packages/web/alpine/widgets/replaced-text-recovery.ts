import { escapeHtml as esc } from '../../src/escapeHtml.ts';
import { bindSwitcher, frame, icon, switcher, type Controls, type Translate } from '../widgetParts.ts';

const restorePath = 'M3 4v6h6M3 10a9 9 0 1 1 2 8M12 7v5l4 2';
export const symbol = icon(restorePath);

export function render(t: Translate, locale: string) {
  const relative = new Intl.RelativeTimeFormat(locale, { numeric: 'auto' });
  const number = new Intl.NumberFormat(locale);
  const plural = new Intl.PluralRules(locale);
  const snapshots = [relative.format(-2, 'hour'), relative.format(-1, 'day')].map((age, i) => {
    const days = 29 - i;
    const left = t('billing:upgrade.earlyPriceDaysLeft_' + plural.select(days));
    return age + ' · ' + left.replace('{{count}}', number.format(days));
  });
  const copy = (key: string) => t('alpineTour.history.' + key);
  const subtitle = t('alpineFeatures.name.replaced-text-recovery');
  const line = (key: string, slot: string, values: string[]) =>
    esc(copy(key)).replace(slot, () => `<bdi data-values="${esc(JSON.stringify(values))}"></bdi>`);
  const bakery = copy('bakery');
  return frame(t, {
    title: copy('title'), subtitle, symbol, hint: t('billing:history.selectPrompt'),
    action: t('shell:contextMenu.restore'), actionIcon: symbol,
    body: `<div class="ex-recovery" data-empty="${esc(t('billing:history.emptyBody'))}" data-undo="${esc(t('notes:editor.undo'))}" data-restored="${esc(copy('restored'))}">
      <div class="ex-note"><b>${esc(t('billing:history.currentNote'))}</b><div></div></div>
      <p>${esc(t('billing:history.replacedSubtitle').replace('{{days}}', number.format(30)))}</p>
      ${switcher(subtitle, snapshots)}
      <div class="ex-history"><small>${esc(copy('changes'))}</small>
        <div>${line('train', '{{time}}', ['8:30', '9:15', '8:10'])}</div>
        <div>${line('meet', '{{place}}', [bakery, bakery, copy('station')])}</div>
      </div>
      <button type="button" class="ex-btn-sm">${esc(t('alpineExamples.recovery.deleteEntry'))}</button>
    </div>`,
  });
}

export function mount({ root, status, action }: Controls) {
  const panel = root.querySelector<HTMLElement>('.ex-recovery')!;
  const note = panel.querySelector<HTMLElement>('.ex-note div')!;
  const choices = panel.querySelector<HTMLElement>('.ex-choices')!;
  const buttons = Array.from(choices.querySelectorAll('button'));
  const history = panel.querySelector<HTMLElement>('.ex-history')!;
  const fields = Array.from(history.querySelectorAll<HTMLElement>('[data-values]'), field =>
    ({ field, values: JSON.parse(field.dataset.values!) as string[] }));
  const remove = panel.querySelector<HTMLButtonElement>('.ex-btn-sm')!;
  const label = action.querySelector('span')!;
  const restore = label.textContent;
  const prompt = status.textContent;
  let current = 2;
  let previous = current;
  let selected = 0;

  function update() {
    const restored = current === selected;
    for (const { field, values } of fields) field.textContent = values[current]!;
    note.textContent = Array.from(history.querySelectorAll('div'), line => line.textContent).join(' ');
    for (const { field, values } of fields) {
      if (values[current] === values[selected]) continue;
      const before = document.createElement('del');
      const after = document.createElement('ins');
      before.textContent = values[current]!;
      after.textContent = values[selected]!;
      field.replaceChildren(before, ' ', after);
    }
    history.hidden = restored;
    label.textContent = restored ? panel.dataset.undo! : restore;
    status.textContent = restored ? panel.dataset.restored! : prompt;
    action.querySelector('path')!.setAttribute('d', restored ? 'M9 4 3 10l6 6M3 10h11a6 6 0 0 1 0 12' : restorePath);
  }

  const select = bindSwitcher(root, index => { selected = index; update(); });
  action.addEventListener('click', () => {
    if (current === selected) [current, previous] = [previous, current];
    else {
      previous = current;
      current = selected;
    }
    update();
  });
  remove.addEventListener('click', () => {
    buttons[selected]!.hidden = true;
    const next = buttons.findIndex(button => !button.hidden);
    if (next >= 0) {
      select(next);
      buttons[next]!.focus();
      return;
    }
    choices.hidden = history.hidden = remove.hidden = action.hidden = true;
    status.textContent = panel.dataset.empty!;
    root.querySelector<HTMLButtonElement>('.ex-reset')!.focus();
  });
  update();
}
