import { escapeHtml as esc } from '../../src/escapeHtml.ts';
import { frame, icon, task, type Controls, type Translate } from '../widgetParts.ts';

export const symbol = icon('M4 12l5 5L20 6M5 3v6M2 6h6m10 8v6m-3-3h6');

export function render(t: Translate, locale: string) {
  const effects = t('settings:appearance.taskConfettiTitle');
  const chips = ['settings:appearance.checkboxEffects.items.confetti', 'settings:appearance.checkboxEffects.items.sparkles',
    'settings:appearance.noteColorsOff'];
  return frame(t, {
    symbol, title: t('alpineFeatures.name.task-completion-effects'), subtitle: t('alpineTour.board.trip'),
    hint: t('editor:completedTasks.title'), action: t('shell:tasksList.markComplete'), actionIcon: symbol,
    body: `<div class="ex-cefx" lang="${esc(locale)}" data-undo="${esc(t('shell:tasksList.markIncomplete'))}">
      <div class="ex-chips" role="group" aria-label="${esc(effects)}">
        ${chips.map((key, i) => `<button type="button" aria-pressed="${i === 0}">${esc(t(key))}</button>`).join('')}
      </div>
      <div class="ex-note">${[1, 2, 3].map(i => task(t('heroApp.canvas.step' + i))).join('')}</div>
    </div>`,
  });
}

function burst(row: HTMLElement, sparkle: boolean) {
  for (let i = 0; i < 8; i++) {
    const bit = document.createElement('i');
    bit.toggleAttribute('data-spark', sparkle);
    row.append(bit);
    const angle = i * 45 + (sparkle ? 22 : 0);
    const path = `rotate(${angle}deg) translateY(-${sparkle ? 19 : 27}px)`;
    const motion = bit.animate([
      { transform: 'scale(.3)', opacity: 1 },
      { transform: path, opacity: 1, offset: .55 },
      { transform: `${path} rotate(90deg) scale(.2)`, opacity: 0 },
    ], { duration: sparkle ? 490 : 390, easing: 'ease-out' });
    motion.onfinish = motion.oncancel = () => bit.remove();
  }
}

export function mount({ root, status, action }: Controls) {
  const panel = root.querySelector<HTMLElement>('.ex-cefx')!;
  const boxes = Array.from(panel.querySelectorAll('input'));
  const chips = Array.from(panel.querySelectorAll('button'));
  const off = chips.pop()!;
  const active = (chip: HTMLButtonElement) => chip.getAttribute('aria-pressed') === 'true';
  const label = action.querySelector('span')!;
  const complete = label.textContent;
  const title = status.textContent;
  const number = new Intl.NumberFormat(panel.lang);
  let undo = false;

  for (const chip of [...chips, off]) {
    chip.onclick = () => {
      if (chip === off) chips.forEach(item => item.setAttribute('aria-pressed', 'false'));
      else chip.setAttribute('aria-pressed', String(!active(chip)));
      off.setAttribute('aria-pressed', String(!chips.some(active)));
    };
  }

  function refresh() {
    const count = boxes.filter(box => box.checked).length;
    if (!count || count === boxes.length) undo = count > 0;
    label.textContent = undo ? panel.dataset.undo! : complete;
    status.textContent = `${number.format(count)} / ${number.format(boxes.length)} · ${title}`;
  }
  boxes.forEach(box => {
    box.onchange = () => {
      refresh();
      if (!box.checked || active(off) || !box.animate || window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;
      chips.forEach((chip, i) => { if (active(chip)) burst(box.parentElement!, i === 1); });
    };
  });
  action.onclick = () => boxes.find(box => box.checked === undo)?.click();
  refresh();
  return () => panel.querySelectorAll('i').forEach(bit => bit.getAnimations?.().forEach(animation => animation.cancel()));
}
