import { PALETTE } from '../../src/editorColors.ts';
import { escapeHtml as esc } from '../../src/escapeHtml.ts';
import { bindSwitcher, frame, icon, switcher, type Controls, type Translate } from '../widgetParts.ts';

export const symbol = icon('M3 17 16 4q2-2 4 0t0 4L7 21H3zM14 6l4 4M12 21q2-4 5-2t5-1');

export function render(t: Translate, _locale: string) {
  const colors = [
    ['var(--ink)', t('alpineExamples.doodle.ink')],
    [PALETTE.blue, t('editor:color.names.blue')],
    [PALETTE.green, t('editor:color.names.green')],
    [PALETTE.yellow, t('alpineExamples.badges.amber')],
  ] as const;
  const hint = t('alpineExamples.doodle.hint');
  return frame(t, {
    title: t('alpine.weekend'), subtitle: t('alpineFeatures.name.drawings-and-doodles'),
    hint, action: t('editor:doodle.clear'), actionIcon: icon('M5 5h14M9 5V3h6v2M6 5l1 16h10l1-16M10 9v8m4-8v8'),
    body: `<div class="ex-pens">
      <div role="group" aria-label="${esc(t('looks:color'))}">${colors.map(([color, name], i) =>
        `<button type="button" data-pen="${color}" aria-label="${esc(name)}" title="${esc(name)}" aria-pressed="${!i}"><svg width="18" height="18" aria-hidden="true"><circle cx="9" cy="9" r="9" fill="${color}"/></svg></button>`).join('')}</div>
      ${switcher(t('editor:doodle.stroke'), [t('alpineExamples.doodle.fine'), t('editor:toolbar.bold')])}
      <button type="button" class="ex-btn-sm">${icon('M9 5 3 11l6 6M3 11h11q7 0 7 8')}${esc(t('notes:editor.undo'))}</button>
    </div>
    <svg class="ex-doodle" viewBox="0 0 400 210" tabindex="0" role="button" aria-label="${esc(hint)}"
      data-sample="${esc(t('alpineExamples.doodle.sample'))}" fill="none" stroke-width="3" stroke-linecap="round" stroke-linejoin="round">
      <path stroke="var(--ink)" d="M26 136 92 66 116 90 172 26 238 102 278 55 365 136M116 90l-22 26M238 102l17 19M145 57l15 7 12-10 12 11 12-11M257 80l14 5 9-9 13 7"/>
      <path stroke="${PALETTE.green}" d="M16 139q54-15 107-3t96 0 164 2M50 132v-30l-12 19h24l-12-19M343 133v-34l-14 22h28l-14-22"/>
      <path stroke="${PALETTE.blue}" d="M64 151q63-4 117 1t147-2M117 166q27-3 58 0M207 167l67-2M157 183q42 4 75-1"/>
    </svg>`,
  });
}

export function mount({ root, action }: Controls) {
  const pad = root.querySelector<SVGSVGElement>('.ex-doodle')!;
  const sample = Array.from(pad.children);
  const undo = root.querySelector<HTMLButtonElement>('.ex-pens .ex-btn-sm')!;
  const pens = root.querySelectorAll<HTMLButtonElement>('[data-pen]');
  const label = action.querySelector('span')!;
  const clear = label.textContent;
  let color = pens[0]!.dataset.pen!;
  let width = 3;
  let active: SVGPathElement | undefined;
  let bird = 0;
  pens.forEach(pen => {
    pen.onclick = () => {
      pens.forEach(other => other.setAttribute('aria-pressed', String(other === pen)));
      color = pen.dataset.pen!;
    };
  });
  bindSwitcher(root, index => { width = index ? 7 : 3; });

  function update() {
    undo.disabled = !pad.childElementCount;
    label.textContent = undo.disabled ? pad.dataset.sample! : clear;
    action.querySelector('svg')!.toggleAttribute('hidden', undo.disabled);
  }
  function stroke(d: string) {
    const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    path.setAttribute('stroke', color);
    path.setAttribute('stroke-width', String(width));
    path.setAttribute('d', d);
    pad.append(path);
    update();
    return path;
  }
  function point(event: PointerEvent) {
    const { x, y } = new DOMPoint(event.clientX, event.clientY).matrixTransform(pad.getScreenCTM()!.inverse());
    return `${x.toFixed(1)} ${y.toFixed(1)}`;
  }
  pad.onpointerdown = event => {
    if (active || !event.isPrimary || event.button !== 0) return;
    pad.setPointerCapture(event.pointerId);
    active = stroke(`M${point(event)}l0 0`);
  };
  pad.onpointermove = event => {
    if (active && pad.hasPointerCapture(event.pointerId)) active.setAttribute('d', active.getAttribute('d') + 'L' + point(event));
  };
  pad.onpointerup = pad.onpointercancel = event => {
    if (!pad.hasPointerCapture(event.pointerId)) return;
    active = undefined;
    pad.releasePointerCapture(event.pointerId);
  };
  pad.onlostpointercapture = () => { active = undefined; };
  pad.onkeydown = event => {
    if (event.key !== ' ' && event.key !== 'Enter') return;
    event.preventDefault();
    if (!event.repeat) {
      stroke(`M${28 + bird % 10 * 35} ${32 + bird % 3 * 11}q8-1 13 7 5-9 13-8`);
      bird++;
    }
  };
  undo.onclick = () => {
    if (pad.lastElementChild === active) active = undefined;
    pad.lastElementChild?.remove();
    update();
  };
  action.onclick = () => {
    active = undefined;
    if (pad.childElementCount) pad.replaceChildren();
    else pad.append(...sample);
    bird = 0;
    update();
  };
}
