import { escapeHtml as esc } from '../../src/escapeHtml.ts';
import { frame, icon, type Controls, type Translate } from '../widgetParts.ts';

export const symbol = icon('M4 6h11M4 12h8M4 18h6m10-9v10m-3-3 3 3 3-3');

export function render(t: Translate, locale: string) {
  const groups = [
    { label: t('alpine.maps'), children: [t('alpineTour.board.trail'), t('alpineExamples.ninja.lake')] },
    { label: t('alpine.boots'), children: [] },
    { label: t('alpine.tickets'), children: [t('looks:icons.train'), t('alpineTour.board.cabin')] },
    { label: t('alpineExamples.ninja.picnic'), children: [t('looks:icons.bread'), t('looks:icons.cheese')] },
  ];
  const asc = t('editor:bodyMenu.sortAsc');
  const desc = t('editor:bodyMenu.sortDesc');
  return frame(t, {
    symbol,
    title: t('notes:templates.starter.packingName'),
    subtitle: t('alpineFeatures.name.sort-selected-lines'),
    hint: asc,
    action: asc,
    actionIcon: icon('M7 4v16m-3-3 3 3 3-3M17 20V4m-3 3 3-3 3 3'),
    body: `<div class="ex-sort" data-locale="${esc(locale)}" data-asc="${esc(asc)}" data-desc="${esc(desc)}">
      <ul class="ex-rows">${groups.map(({ label, children }) => `<li>
        <b>${esc(label)}</b>
        ${children.length ? `<ul>${children.map(c => `<li>${esc(c)}</li>`).join('')}</ul>` : ''}
      </li>`).join('')}</ul>
    </div>`,
  });
}

export function mount({ root, status, action }: Controls) {
  const wrap = root.querySelector<HTMLElement>('.ex-sort')!;
  const list = wrap.querySelector<HTMLUListElement>(':scope > ul')!;
  const collator = new Intl.Collator(wrap.dataset.locale, { sensitivity: 'base', numeric: true });
  const label = action.querySelector('span')!;
  const ascLabel = wrap.dataset.asc!;
  const descLabel = wrap.dataset.desc!;

  function items() {
    return Array.from(list.children) as HTMLLIElement[];
  }
  function keyOf(li: HTMLLIElement) {
    return li.querySelector('b')!.textContent!.trim();
  }
  function isSortedAsc(els: HTMLLIElement[]) {
    for (let i = 1; i < els.length; i++) {
      if (collator.compare(keyOf(els[i - 1]!), keyOf(els[i]!)) > 0) return false;
    }
    return true;
  }
  function updateButton() {
    const nextDesc = isSortedAsc(items());
    label.textContent = nextDesc ? descLabel : ascLabel;
  }

  action.addEventListener('click', () => {
    const current = items();
    const dir = isSortedAsc(current) ? -1 : 1;
    const sorted = [...current].sort((a, b) => dir * collator.compare(keyOf(a), keyOf(b)));
    list.replaceChildren(...sorted);
    status.textContent = dir === 1 ? ascLabel : descLabel;
    updateButton();
  });
  updateButton();
}
