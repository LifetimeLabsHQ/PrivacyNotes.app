import { escapeHtml as esc } from '../../src/escapeHtml.ts';
import { frame, icon, type Controls, type Translate } from '../widgetParts.ts';

export const symbol = icon('M10 13a5 5 0 0 0 7 0l3-3a5 5 0 0 0-7-7l-2 2M14 11a5 5 0 0 0-7 0l-3 3a5 5 0 0 0 7 7l2-2');

export function render(t: Translate, locale: string) {
  const notes = [
    [t('alpineTour.board.trail'), t('alpineExamples.ninja.trail').replace(/<\/?mark>/g, '')],
    [t('alpine.weekend'), t('alpine.sampleTrip')],
    [t('alpineTour.board.cabin'), t('alpineExamples.burn.note')],
  ] as const;
  return frame(t, {
    symbol, title: t('alpineExamples.local.notes'), subtitle: t('alpineFeatures.name.backlinks'),
    hint: notes[0][0], action: t('editor:toolbar.addLink'), actionIcon: icon('M5 12h14M12 5v14'),
    body: `<div class="ex-links" lang="${esc(locale)}" data-remove="${esc(t('editor:noteLink.remove'))}" data-none="${esc(t('shell:alerts.none'))}">
      ${notes.map(([title, text], i) => `<div class="ex-note"${i ? ' hidden' : ''}>
        <b tabindex="-1">${esc(title)}</b><div>${esc(text)}</div>
        ${i === 1 ? `<b tabindex="-1">${esc(t('heroApp.canvas.b3'))}</b><div>${esc(t('alpineExamples.markdown.boots'))}</div>` : ''}
        <div class="ex-chips"></div>
      </div>`).join('')}
      <div class="ex-split">
        <div><b>${esc(t('notes:connections.linksTo'))}</b><div class="ex-chips"></div></div>
        <div><b>${esc(t('notes:connections.linkedFrom'))}</b><div class="ex-chips"></div></div>
      </div>
    </div>`,
  });
}

export function mount({ root, status, action }: Controls) {
  const box = root.querySelector<HTMLElement>('.ex-links')!;
  const notes = box.querySelectorAll<HTMLElement>('.ex-note');
  const titles = Array.from(notes, note => note.querySelector('b')!.textContent);
  const packing = box.querySelector<HTMLElement>('b:nth-of-type(2)')!;
  const lists = box.querySelectorAll<HTMLElement>('.ex-split .ex-chips');
  const label = action.querySelector('span')!;
  const add = label.textContent;
  const links = [[1], [0], [1]];
  const route = `${titles[0]} → ${titles[2]}`;
  label.dir = 'ltr';
  label.textContent = route;
  action.setAttribute('aria-label', `${add} · ${route}`);
  function show(active: number, deep = false, focus = true) {
    notes.forEach((note, i) => note.hidden = i !== active);
    const note = notes[active]!;
    packing.classList.toggle('ex-badge', deep);
    const body = note.querySelector('.ex-chips')!;
    body.replaceChildren();
    lists.forEach(list => list.replaceChildren());
    function row(parent: Element, target: number, text: string, heading = false) {
      const button = document.createElement('button');
      button.type = 'button';
      button.textContent = text;
      button.onclick = () => show(target, heading);
      parent.append(button);
    }
    for (const target of links[active]!) {
      const heading = active === 0 && target === 1;
      const name = titles[target] + (heading ? '#' + packing.textContent : '');
      row(body, target, `[[${name}]]`, heading);
      row(lists[0]!, target, name, heading);
    }
    links.forEach((targets, source) => {
      if (targets.includes(active)) row(lists[1]!, source, titles[source]!);
    });
    if (!lists[1]!.childElementCount) lists[1]!.textContent = box.dataset.none!;
    status.textContent = titles[active] + (deep ? '#' + packing.textContent : '');
    if (focus) (deep ? packing : note.querySelector('b')!).focus();
  }
  action.onclick = () => {
    const remove = links[0]!.includes(2);
    links[0] = remove ? [1] : [1, 2];
    action.setAttribute('aria-label', `${remove ? add : box.dataset.remove} · ${route}`);
    action.querySelector('path')!.setAttribute('d', remove ? 'M5 12h14M12 5v14' : 'M5 12h14');
    show(2);
  };
  show(0, false, false);
}
