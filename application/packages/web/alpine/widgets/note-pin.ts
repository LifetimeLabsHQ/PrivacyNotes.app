import { escapeHtml as esc } from '../../src/escapeHtml.ts';
import { frame, icon, type Controls, type Translate } from '../widgetParts.ts';

const lockIcon = 'M5 10h14v10H5zM8 10V7a4 4 0 0 1 8 0v3M12 14v3';
export const symbol = icon(lockIcon);

export function render(t: Translate, locale: string) {
  const protect = t('shell:noteOptionsMenu.protect');
  const unlock = t('security:lockScreen.unlock');
  const lockedLabel = t('shell:tagsRail.sectionProtected');
  const unlockedLabel = t('notes:editor.unlocked');
  const notes = [
    { title: t('alpine.weekend'), body: t('alpine.sampleTrip'), locked: true },
    { title: t('alpineExamples.ninja.name'), body: t('alpineExamples.ninja.trail').replace(/<\/?mark>/g, ''), locked: false },
    { title: t('alpineTour.board.cabin'), body: t('alpineExamples.burn.note'), locked: false },
  ];
  return frame(t, {
    symbol,
    title: t('alpineFeatures.name.note-pin'),
    subtitle: protect,
    hint: `${notes[0]!.title} · ${lockedLabel}`,
    action: unlock,
    actionIcon: icon(lockIcon),
    body: `<div class="ex-notepin ex-split" lang="${esc(locale)}" data-locked="${esc(lockedLabel)}" data-open="${esc(unlockedLabel)}" data-unlock="${esc(unlock)}" data-protect="${esc(protect)}">
      <div class="ex-chips ex-seclock-list" role="group" aria-label="${esc(t('shell:tagsRail.notes'))}">
        ${notes.map((n, i) => `<button type="button" data-i="${i}" data-body="${esc(n.body)}" data-locked="${n.locked}" aria-pressed="${i === 0}">
          <span>${esc(n.title)}</span>
          <span class="ex-badge" data-tone="${n.locked ? 'warn' : 'ok'}">${esc(n.locked ? lockedLabel : unlockedLabel)}</span>
        </button>`).join('')}
      </div>
      <div class="ex-note ex-seclock-view" aria-live="polite">
        <b class="ex-seclock-name"></b>
        <p class="ex-seclock-body"></p>
      </div>
    </div>`,
  });
}

export function mount({ root, status, action }: Controls) {
  const wrap = root.querySelector<HTMLElement>('.ex-notepin')!;
  const buttons = Array.from(wrap.querySelectorAll<HTMLButtonElement>('[data-i]'));
  const nameEl = wrap.querySelector<HTMLElement>('.ex-seclock-name')!;
  const bodyEl = wrap.querySelector<HTMLElement>('.ex-seclock-body')!;
  const actionLabel = action.querySelector('span')!;
  let active = 0;

  function draw() {
    buttons.forEach((btn, i) => {
      const isLocked = btn.dataset.locked === 'true';
      btn.setAttribute('aria-pressed', String(i === active));
      const badge = btn.querySelector<HTMLElement>('.ex-badge')!;
      badge.textContent = isLocked ? wrap.dataset.locked! : wrap.dataset.open!;
      badge.dataset.tone = isLocked ? 'warn' : 'ok';
    });
    const cur = buttons[active]!;
    const isLocked = cur.dataset.locked === 'true';
    const title = cur.firstElementChild!.textContent!;
    nameEl.textContent = title;
    bodyEl.textContent = isLocked ? `● ● ● ●  ${wrap.dataset.locked!}` : cur.dataset.body!;
    status.textContent = `${title} · ${isLocked ? wrap.dataset.locked : wrap.dataset.open}`;
    actionLabel.textContent = isLocked ? wrap.dataset.unlock! : wrap.dataset.protect!;
  }

  buttons.forEach((btn, i) => btn.addEventListener('click', () => {
    active = i;
    draw();
  }));
  action.addEventListener('click', () => {
    const cur = buttons[active]!;
    cur.dataset.locked = String(cur.dataset.locked !== 'true');
    draw();
  });
  draw();
}
