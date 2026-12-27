import { escapeHtml as esc } from '../../src/escapeHtml.ts';
import { bindSwitcher, frame, icon, switcher, type Controls, type Translate } from '../widgetParts.ts';

export const symbol = icon('M3 4h18v13H3zM12 17v4M8 21h8M10 7l-4 4 4 3M14 7l4 4-4 3');

export function render(t: Translate, locale: string) {
  const notes = [
    [t('alpine.weekend'), t('alpine.sampleTrip')],
    [t('heroCard.tripTitle'), t('alpine.boots')],
    [t('alpine.sampleLake'), t('alpineExamples.ninja.trail').replace(/<\/?mark>/g, '')],
    [t('notes:templates.starter.meetingName'), t('cli.sampleNote1')],
    [t('settings:appearance.nestedNumbersExample1'), t('shell:calendar.seedDemo.conference')],
    [t('cli.sampleNote2'), t('mdEditor.sampleTitle')],
  ] as const;
  return frame(t, {
    symbol, title: t('alpineFeatures.name.desktop-navigation'), subtitle: t('notes:editor.navigationHistory'),
    hint: notes[3][0], action: t('editor:noteLink.open'), actionIcon: icon('M12 5v14M5 12h14'),
    body: `<div class="ex-dnav" lang="${esc(locale)}" data-remove="${esc(t('notes:editor.removeVisit'))}">
      ${switcher(t('notes:editor.splitView'), [t('alpineExamples.dnav.left'), t('alpineExamples.dnav.right')])}
      <div class="ex-chips">
        <button type="button" data-back aria-label="${esc(t('common:palette.commands.historyBack'))}">${icon('M20 12H4l7-7M4 12l7 7')}</button>
        <button type="button" data-forward disabled aria-label="${esc(t('common:palette.commands.historyForward'))}">${icon('M4 12h16l-7-7M20 12l-7 7')}</button>
        <button type="button" aria-expanded="false">${icon('M3 4v6h6M3 10a9 9 0 1 1 2 8M12 7v5l3 2')}${esc(t('shell:noteOptionsMenu.noteHistory'))}</button>
      </div>
      <div class="ex-dnav-trail" hidden></div>
      ${notes.map(([name, body], i) => `<div class="ex-note"${i === 3 ? '' : ' hidden'}><b>${esc(name)}</b><br>${esc(body)}</div>`).join('')}
    </div>`,
  });
}

export function mount({ root, status, action }: Controls) {
  const box = root.querySelector<HTMLElement>('.ex-dnav')!;
  const back = box.querySelector<HTMLButtonElement>('[data-back]')!;
  const forward = box.querySelector<HTMLButtonElement>('[data-forward]')!;
  const toggle = box.querySelector<HTMLButtonElement>('[aria-expanded]')!;
  const trail = box.querySelector<HTMLElement>('.ex-dnav-trail')!;
  const notes = box.querySelectorAll<HTMLElement>('.ex-note');
  const number = new Intl.NumberFormat(box.lang);
  const panes = [{ visits: [0, 1, 2, 3], at: 3, next: 4 }, { visits: [3, 4, 5, 0], at: 3, next: 1 }];
  let pane = panes[0]!;

  function draw() {
    const { visits, at } = pane;
    back.disabled = at === 0;
    forward.disabled = at === visits.length - 1;
    notes.forEach((note, i) => { note.hidden = i !== visits[at]; });
    status.textContent = `${notes[visits[at]!]!.querySelector('b')!.textContent} · ${number.format(at + 1)} / ${number.format(visits.length)}`;
    trail.replaceChildren(...visits.map((visit, i) => {
      const row = document.createElement('div');
      row.className = 'ex-chips';
      const jump = document.createElement('button');
      const remove = document.createElement('button');
      jump.type = remove.type = 'button';
      jump.textContent = notes[visit]!.querySelector('b')!.textContent;
      jump.setAttribute('aria-current', String(i === at));
      remove.setAttribute('aria-label', `${box.dataset.remove} · ${jump.textContent}`);
      remove.innerHTML = icon('M6 6l12 12M18 6 6 18');
      remove.disabled = visits.length === 1;
      jump.addEventListener('click', () => {
        pane.at = i;
        draw();
        trail.querySelector<HTMLButtonElement>('[aria-current="true"]')!.focus();
      });
      remove.addEventListener('click', () => {
        visits.splice(i, 1);
        if (i < at || at === visits.length) pane.at--;
        draw();
        trail.children[Math.min(i, visits.length - 1)]!.querySelector('button')!.focus();
      });
      row.append(jump, remove);
      return row;
    }));
  }

  bindSwitcher(box, index => { pane = panes[index]!; draw(); });
  toggle.addEventListener('click', () => {
    trail.hidden = !trail.hidden;
    toggle.setAttribute('aria-expanded', String(!trail.hidden));
  });
  back.addEventListener('click', () => { pane.at--; draw(); });
  forward.addEventListener('click', () => { pane.at++; draw(); });
  action.addEventListener('click', () => {
    if (pane.next === pane.visits[pane.at]) pane.next = (pane.next + 1) % notes.length;
    const next = pane.next;
    pane.next = (next + 1) % notes.length;
    pane.visits.splice(pane.at + 1, Infinity, next);
    pane.at++;
    draw();
  });
  draw();
}
