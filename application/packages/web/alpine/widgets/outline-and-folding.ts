import { escapeHtml as esc } from '../../src/escapeHtml.ts';
import { frame, icon, type Controls, type Translate } from '../widgetParts.ts';

export const symbol = icon('M4 5h16M8 12h12M12 19h8');
const collapse = 'M6 3l6 6 6-6M6 21l6-6 6 6';
const expand = 'M6 9l6-6 6 6M6 15l6 6 6-6';

export function render(t: Translate, locale: string) {
  const outline = t('editor:outline.title');
  const headings = [t('alpine.weekend'), t('alpine.sampleLake'), t('alpineTour.board.trail'), t('alpineExamples.kanban.title')];
  const levels = [1, 2, 3, 2];
  const section = (index: number, body: string, children = '') =>
    `<section>
      <div role="heading" aria-level="${levels[index]}">
        <button type="button" aria-expanded="true">${icon('M6 9l6 6 6-6')}${esc(headings[index]!)}<span class="ex-badge" hidden>…</span></button>
      </div>
      <div><p>${esc(body)}</p>${children}</div>
    </section>`;
  const trail = section(2, t('alpineExamples.ninja.trail').replace(/<\/?mark>/g, ''));
  const lake = section(1, t('alpine.sampleTrip'), trail);
  const packing = section(3, t('alpine.boots') + ' · ' + t('alpineTour.live.water'));
  return frame(t, {
    title: outline, subtitle: t('alpineFeatures.name.outline-and-folding'), symbol,
    body: `<div class="ex-split ex-outline" lang="${esc(locale)}" data-expand="${esc(t('shell:folders.expandAll'))}">
      <div role="group" aria-label="${esc(outline)}">${headings.map((heading, i) =>
        `<button type="button" data-level="${levels[i]}">${esc(heading)}</button>`).join('')}</div>
      <div class="ex-note">${section(0, t('alpine.trip'), lake + packing)}</div>
    </div>`,
    hint: t('shell:spaces.trackersVisible'), action: t('shell:folders.collapseAll'), actionIcon: icon(collapse),
  });
}

export function mount({ root, status, action }: Controls) {
  const box = root.querySelector<HTMLElement>('.ex-outline')!;
  const links = box.querySelectorAll<HTMLButtonElement>('[data-level]');
  const buttons = box.querySelectorAll<HTMLButtonElement>('[aria-expanded]');
  const label = action.querySelector('span')!;
  const collapseAll = label.textContent, visible = status.textContent;
  const number = new Intl.NumberFormat(box.lang);
  let folded = false;

  function fold(button: HTMLButtonElement, hide: boolean) {
    button.setAttribute('aria-expanded', String(!hide));
    button.querySelector<HTMLElement>('.ex-badge')!.hidden = !hide;
    (button.parentElement!.nextElementSibling as HTMLElement).hidden = hide;
  }

  function update(selected?: HTMLButtonElement) {
    let count = 0;
    folded = false;
    buttons.forEach((button, i) => {
      const hidden = button.closest('[hidden]');
      if ((!hidden || !box.contains(hidden)) && button.getAttribute('aria-expanded') === 'true') count++;
      if (button.getAttribute('aria-expanded') === 'false') folded = true;
      if (selected) {
        button.toggleAttribute('data-active', button === selected);
        if (button === selected) links[i]!.setAttribute('aria-current', 'location');
        else links[i]!.removeAttribute('aria-current');
      }
    });
    status.textContent = `${visible} · ${number.format(count)} / ${number.format(buttons.length)}`;
    label.textContent = folded ? box.dataset.expand! : collapseAll;
    action.querySelector('path')!.setAttribute('d', folded ? expand : collapse);
  }

  buttons.forEach((button, i) => {
    button.addEventListener('click', () => {
      fold(button, button.getAttribute('aria-expanded') === 'true');
      update(button);
    });
    links[i]!.addEventListener('click', () => {
      for (const parent of buttons) {
        if (parent.closest('section')!.contains(button)) fold(parent, false);
      }
      update(button);
      button.focus();
    });
  });
  action.addEventListener('click', () => {
    buttons.forEach(button => fold(button, !folded));
    update();
  });
  update(buttons[0]);
}
