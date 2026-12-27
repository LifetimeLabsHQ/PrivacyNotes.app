import { escapeHtml as esc } from '../../src/escapeHtml.ts';
import { bindSwitcher, frame, icon, switcher, swapPath, type Controls, type Translate } from '../widgetParts.ts';

export const symbol = icon('M4 6h2v4H4m0 0h2m-2 5h2l-2 3h2m4-12h10M10 12h10M10 18h10');

const initialLevels = [0, 1, 2, 2, 1, 0];

export function render(t: Translate) {
  const flat = t('settings:appearance.nestedNumbersFlat');
  const outline = t('settings:appearance.nestedNumbersOutline');
  const items = [1, 2, 3, 4, 5, 6].map(n => t(`settings:appearance.nestedNumbersExample${n}`));
  return frame(t, {
    symbol,
    title: t('settings:appearance.nestedNumbersTitle'),
    subtitle: t('alpineFeatures.name.nested-list-numbering'),
    hint: outline,
    action: flat,
    actionIcon: icon(swapPath),
    body: `${switcher(t('settings:appearance.nestedNumbersTitle'), [outline, flat])}
      <ol class="ex-nest" data-outline="${esc(outline)}" data-flat="${esc(flat)}">
        ${items.map((text, i) => `<li data-level="${initialLevels[i]}">
          <bdi class="ex-nest-num" dir="ltr"></bdi>
          <span>${esc(text)}</span>
          <div class="ex-nest-btns">
            <button type="button" data-dir="-1" aria-label="${esc(t('editor:toolbar.outdent'))}">${icon('M19 6H9m10 6H9m10 6H9M5 9l-3 3 3 3')}</button>
            <button type="button" data-dir="1" aria-label="${esc(t('editor:toolbar.indent'))}">${icon('M19 6H9m10 6H9m10 6H9M2 9l3 3-3 3')}</button>
          </div>
        </li>`).join('')}
      </ol>`,
  });
}

export function mount({ root, status, action }: Controls) {
  const list = root.querySelector<HTMLElement>('.ex-nest')!;
  const rows = Array.from(list.querySelectorAll<HTMLLIElement>('li'));
  const label = action.querySelector('span')!;
  const modes = [list.dataset.outline!, list.dataset.flat!];
  let mode = 0;

  function draw() {
    const counts = [0, 0, 0];
    rows.forEach((row, idx) => {
      const level = Number(row.dataset.level);
      const prevLevel = idx > 0 ? Number(rows[idx - 1]!.dataset.level) : -1;
      counts[level]!++;
      for (let j = level + 1; j < counts.length; j++) counts[j] = 0;
      const num = mode === 0
        ? counts.slice(0, level + 1).map(n => Math.max(1, n)).join('.') + '.'
        : `${counts[level]}.`;
      row.querySelector('.ex-nest-num')!.textContent = num;
      const [outdent, indent] = row.querySelectorAll('button');
      outdent!.disabled = level === 0;
      indent!.disabled = idx === 0 || level >= 2 || level > prevLevel;
    });
    status.textContent = modes[mode]!;
    label.textContent = modes[1 - mode]!;
  }

  const select = bindSwitcher(root, index => {
    mode = index;
    draw();
  });
  rows.forEach((row, idx) => {
    row.querySelectorAll<HTMLButtonElement>('button').forEach(btn => {
      btn.addEventListener('click', () => {
        const next = Number(row.dataset.level) + Number(btn.dataset.dir);
        const maxLevel = idx === 0 ? 0 : Math.min(2, Number(rows[idx - 1]!.dataset.level) + 1);
        row.dataset.level = String(Math.max(0, Math.min(maxLevel, next)));
        for (let i = idx + 1; i < rows.length; i++) {
          const cap = Number(rows[i - 1]!.dataset.level) + 1;
          if (Number(rows[i]!.dataset.level) > cap) rows[i]!.dataset.level = String(cap);
        }
        draw();
      });
    });
  });
  action.addEventListener('click', () => select(1 - mode));
  draw();
}
