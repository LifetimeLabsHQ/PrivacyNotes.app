import { escapeHtml as esc } from '../../src/escapeHtml.ts';
import { frame, icon, type Controls, type Translate } from '../widgetParts.ts';

const lock = 'M5 10h14v10H5zM8 10V7a4 4 0 0 1 8 0v3M12 14v3';
export const symbol = icon(lock);

export function render(t: Translate, locale: string) {
  const sections = [
    { key: 'vault', name: t('shell:tagsRail.vault'), sample: t('alpineTour.vault.railway'), locked: true },
    { key: 'journals', name: t('shell:tagsRail.journals'), sample: t('alpine.sampleTrip'), locked: true },
    { key: 'notes', name: t('shell:tagsRail.notes'), sample: t('alpine.weekend'), locked: false },
    { key: 'archive', name: t('shell:tagsRail.archive'), sample: t('alpineExamples.ninja.name'), locked: false },
  ];
  const protectedLabel = t('shell:tagsRail.sectionProtected');
  const unlockedLabel = t('notes:editor.unlocked');
  return frame(t, {
    symbol,
    title: t('alpineFeatures.name.section-locks'),
    subtitle: protectedLabel,
    hint: `${sections[0]!.name} · ${protectedLabel}`,
    action: t('security:lockScreen.unlock'),
    actionIcon: icon(lock),
    body: `<div class="ex-seclocks" lang="${esc(locale)}" data-locked="${esc(protectedLabel)}" data-open="${esc(unlockedLabel)}" data-unlock="${esc(t('security:lockScreen.unlock'))}" data-lock="${esc(t('notes:editor.lockNow'))}">
      <div class="ex-split">
        <div class="ex-chips ex-seclock-list" role="group" aria-label="${esc(t('alpineFeatures.name.section-locks'))}">
          ${sections.map((s, i) => `<button type="button" data-i="${i}" data-sample="${esc(s.sample)}" data-locked="${s.locked}" aria-pressed="${i === 0}">
            <span>${esc(s.name)}</span>
            <span class="ex-badge" data-tone="${s.locked ? 'warn' : 'ok'}">${esc(s.locked ? protectedLabel : unlockedLabel)}</span>
          </button>`).join('')}
        </div>
        <div class="ex-note ex-seclock-view" aria-live="polite">
          <b class="ex-seclock-name"></b>
          <p class="ex-seclock-body"></p>
        </div>
      </div>
    </div>`,
  });
}

export function mount({ root, status, action }: Controls) {
  const wrap = root.querySelector<HTMLElement>('.ex-seclocks')!;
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
    bodyEl.textContent = isLocked ? `● ● ● ●  ${wrap.dataset.locked!}` : cur.dataset.sample!;
    status.textContent = `${title} · ${isLocked ? wrap.dataset.locked : wrap.dataset.open}`;
    actionLabel.textContent = isLocked ? wrap.dataset.unlock! : wrap.dataset.lock!;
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
