import { escapeHtml as esc } from '../../src/escapeHtml.ts';
import { bindSwitcher, frame, icon, switcher, swapPath, type Controls, type Translate } from '../widgetParts.ts';

export const symbol = icon('M3 4h18v16H3zM3 11h18M7 7.5h1m3 0h1m3 0h1');

const typing = [
  ['editor:toolbar.bold', 'M7 12h7a4 4 0 0 0 0-8H7v16h8a4 4 0 0 0 0-8z'],
  ['notes:canvas.tools.checklist', 'M2 6l2 2 4-5M2 16l2 2 4-5M11 6h10M11 16h10'],
  ['editor:toolbar.table', 'M3 4h18v16H3zM3 10h18M10 10v10'],
  ['looks:icons.code', 'M8 6l-6 6 6 6M16 6l6 6-6 6'],
  ['editor:formatBar.items.link', 'M10 14l4-4M8 10l-3 3a4 4 0 0 0 6 6l3-3M16 14l3-3a4 4 0 0 0-6-6l-3 3'],
  ['editor:toolbar.highlight', 'M4 15l6 5 11-12-6-5zM8 11l6 5M3 21h5'],
] as const;
const drawing = [
  ['notes:drawing.tools.pen', 'M4 16L16 4l4 4L8 20l-5 1zM13 7l4 4'],
  ['notes:drawing.tools.rectangle', 'M3 5h18v14H3z'],
  ['notes:drawing.tools.arrow', 'M4 20L20 4M9 4h11v11'],
  ['notes:drawing.tools.ellipse', 'M2 12a10 8 0 1 0 20 0 10 8 0 1 0-20 0'],
  ['notes:drawing.tools.text', 'M5 7V4h14v3M12 4v16M8 20h8'],
  ['notes:drawing.tools.eraser', 'M3 14L14 3l7 7-10 10H9zM8 9l7 7M9 20h12'],
] as const;

export function render(t: Translate, locale: string) {
  const modes = [t('settings:appearance.toolbarTabTyping'), t('notes:newMenu.drawing')];
  const positions = [t('editor:formatBar.positionTop'), t('editor:formatBar.positionBottom')];
  return frame(t, {
    symbol, title: t('alpineFeatures.name.toolbar-layout'), subtitle: t('editor:formatBar.tryIt'),
    hint: t('editor:formatBar.onBar'), action: positions[1]!, actionIcon: icon(swapPath),
    body: `<div class="ex-tbar" lang="${esc(locale)}" data-last="${esc(t('editor:formatBar.refuse.lastOnBar'))}">
      <div class="ex-split">
        <div>${switcher(t('settings:appearance.modeTitle'), modes)}</div>
        <div>${switcher(t('editor:formatBar.positionTitle'), positions)}</div>
      </div>
      ${[typing, drawing].map((tools, mode) => `<div class="ex-chips" role="group" aria-label="${esc(modes[mode]!)}"${mode ? ' hidden' : ''}>
        ${tools.map(([key, path], i) => `<button type="button" aria-pressed="${i < 4}">${icon(path)}${esc(t(key))}</button>`).join('')}
      </div>`).join('')}
      <div class="ex-note">
        <div class="ex-tbar-strip" role="group" aria-label="${esc(t('notes:settings.formatBarLabel'))}"></div>
        <label class="ex-text"><textarea rows="3" dir="auto" aria-label="${esc(t('alpine.sampleText'))}">${esc(t('alpine.sampleTrip'))}</textarea></label>
        <svg hidden viewBox="0 0 280 78" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round" aria-label="${esc(modes[1]!)}" role="img">
          <circle cx="184" cy="20" r="12" stroke="var(--kraft-ink)"/>
          <path d="M10 68L77 12l35 34 22-18 46 40M55 31l19 5 6-9 15 3M170 60l47-37 53 45M10 68h260" stroke="var(--tint-ink)"/>
        </svg>
      </div>
    </div>`,
  });
}

export function mount({ root, status, action }: Controls) {
  const panel = root.querySelector<HTMLElement>('.ex-tbar')!;
  const [mode, position] = panel.querySelectorAll<HTMLElement>('.ex-split > div');
  const groups = panel.querySelectorAll<HTMLElement>('.ex-chips');
  const note = panel.querySelector<HTMLElement>('.ex-note')!;
  const strip = note.querySelector<HTMLElement>('.ex-tbar-strip')!;
  const fmt = new Intl.NumberFormat(panel.lang);
  const hint = status.textContent;
  function draw() {
    const buttons = panel.querySelectorAll<HTMLButtonElement>('.ex-chips:not([hidden]) button[aria-pressed="true"]');
    strip.replaceChildren();
    for (const button of buttons) {
      const item = document.createElement('span');
      item.title = button.textContent!;
      item.setAttribute('role', 'img');
      item.setAttribute('aria-label', item.title);
      item.append(button.querySelector('svg')!.cloneNode(true));
      strip.append(item);
    }
    status.textContent = `${hint} · ${fmt.format(buttons.length)}`;
  }
  groups.forEach(group => {
    for (const button of group.querySelectorAll('button')) {
      button.onclick = () => {
        const active = button.getAttribute('aria-pressed') === 'true';
        if (active && strip.childElementCount === 1) {
          status.textContent = panel.dataset.last!;
          return;
        }
        button.setAttribute('aria-pressed', String(!active));
        draw();
      };
    }
  });
  bindSwitcher(mode!, index => {
    groups.forEach((group, i) => { group.hidden = i !== index; });
    note.querySelector('label')!.hidden = index !== 0;
    note.querySelector(':scope > svg')!.toggleAttribute('hidden', index === 0);
    draw();
  });
  let bottom = false;
  const move = bindSwitcher(position!, index => {
    bottom = index === 1;
    if (bottom) note.append(strip);
    else note.prepend(strip);
    action.querySelector('span')!.textContent = position!.querySelectorAll('button')[1 - index]!.textContent;
  });
  action.onclick = () => move(bottom ? 0 : 1);
  draw();
}
