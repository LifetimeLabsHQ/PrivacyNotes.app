import { escapeHtml as esc } from '../../src/escapeHtml.ts';
import { frame, icon, type Controls, type Translate } from '../widgetParts.ts';

export const symbol = icon('M4 4h16v16H4zM9 9h.1M15 9h.1M12 12h.1M9 15h.1M15 15h.1');

export function render(t: Translate, locale: string) {
  const items = [
    { kind: t('shell:tagsRail.notes'), title: t('alpine.weekend'), body: t('alpine.sampleTrip') },
    { kind: t('shell:tagsRail.journals'), title: t('alpineExamples.ninja.name'), body: t('alpineExamples.ninja.trail').replace(/<\/?mark>/g, '') },
    { kind: t('shell:tagsRail.tasks'), title: t('alpineExamples.kanban.title'), body: `${t('alpine.tickets')} · ${t('alpine.boots')} · ${t('alpine.maps')}` },
    { kind: t('shell:tagsRail.bookmarks'), title: t('alpineExamples.smart.title'), body: t('alpineExamples.smart.receipt').replace(/<\/?mark>/g, '') },
    { kind: t('shell:tagsRail.notes'), title: t('alpineTour.board.cabin'), body: t('alpineExamples.burn.note') },
  ];
  return frame(t, {
    symbol,
    title: t('alpineFeatures.name.random-item'),
    subtitle: t('alpineExamples.ninja.label'),
    hint: `1 / ${items.length}`,
    action: t('common:actions.next'),
    actionIcon: icon('M3 6h3c5 0 7 12 12 12h3m-3-3 3 3-3 3M3 18h3q2 0 4-3m4-6q2-3 4-3h3m-3-3 3 3-3 3'),
    body: `<div class="ex-rand" lang="${esc(locale)}">
      ${items.map((it, i) => `<div class="ex-note ex-rand-card"${i ? ' hidden' : ''}>
        <span class="ex-badge">${esc(it.kind)}</span>
        <b>${esc(it.title)}</b>
        <p>${esc(it.body)}</p>
      </div>`).join('')}
    </div>`,
  });
}

export function mount({ root, status, action }: Controls) {
  const wrap = root.querySelector<HTMLElement>('.ex-rand')!;
  const cards = Array.from(wrap.querySelectorAll<HTMLElement>('.ex-rand-card'));
  const fmt = new Intl.NumberFormat(wrap.lang);
  let index = 0;

  function show(next: number) {
    index = next;
    cards.forEach((c, i) => { c.hidden = i !== index; });
    status.textContent = `${cards[index]!.querySelector('b')!.textContent} · ${fmt.format(index + 1)} / ${fmt.format(cards.length)}`;
  }

  action.addEventListener('click', () => {
    const step = 1 + Math.floor(Math.random() * (cards.length - 1));
    show((index + step) % cards.length);
  });
  show(0);
}
