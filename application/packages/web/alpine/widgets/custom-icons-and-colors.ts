import { PALETTE } from '../../src/editorColors.ts';
import { escapeHtml as esc } from '../../src/escapeHtml.ts';
import { frame, icon, swapPath, trainPath, type Controls, type Translate } from '../widgetParts.ts';

export const symbol = icon('M12 3a9 9 0 1 0 0 18h1a2 2 0 0 0 0-4 2 2 0 0 1 0-4h5a3 3 0 0 0 3-3c0-4-5-7-9-7');

export function render(t: Translate) {
  const colors = [
    ['blue', PALETTE.blue, t('editor:color.names.blue')],
    ['green', PALETTE.green, t('editor:color.names.green')],
    ['yellow', PALETTE.yellow, t('editor:color.names.yellow')],
    ['red', PALETTE.red, t('editor:color.names.red')],
    ['purple', PALETTE.purple, t('editor:color.names.purple')],
  ] as const;
  const icons = [
    [t('looks:icons.train'), trainPath],
    [t('looks:icons.camera'), 'M4 7h4l2-2h4l2 2h4v12H4zM12 16a3 3 0 1 0 0-6 3 3 0 0 0 0 6'],
    [t('looks:icons.boat'), 'M3 16l9-12 9 12H3zM2 19q5 2 10 0t10 0'],
    [t('looks:icons.coffee'), 'M4 8h12v7a4 4 0 0 1-4 4H8a4 4 0 0 1-4-4zM16 9h2a2 2 0 0 1 0 4h-2'],
  ] as const;
  return frame(t, {
    symbol,
    title: t('alpineFeatures.name.custom-icons-and-colors'),
    subtitle: `${t('looks:color')} · ${t('shell:listPrefs.chipIcon')}`,
    hint: `${colors[0][2]} · ${icons[0][0]}`,
    action: t('common:actions.next'),
    actionIcon: icon(swapPath),
    body: `<div class="ex-look">
      <div class="ex-chips" role="group" data-colors aria-label="${esc(t('looks:color'))}">
        ${colors.map(([, hex, name], i) => `<button type="button" data-hex="${hex}" aria-pressed="${i === 0}"><svg width="12" height="12" aria-hidden="true"><circle cx="6" cy="6" r="6" fill="${hex}"/></svg>${esc(name)}</button>`).join('')}
      </div>
      <div class="ex-chips" role="group" data-icons aria-label="${esc(t('shell:listPrefs.chipIcon'))}">
        ${icons.map(([name, path], i) => `<button type="button" data-path="${path}" aria-pressed="${i === 0}">${icon(path)}${esc(name)}</button>`).join('')}
      </div>
      <div class="ex-note ex-look-card">
        <span class="ex-look-icon">${icon(icons[0][1])}</span>
        <div>
          <b>${esc(t('alpine.weekend'))}</b>
          <p>${esc(t('alpine.sampleTrip'))}</p>
        </div>
      </div>
    </div>`,
  });
}

export function mount({ root, status, action }: Controls) {
  const wrap = root.querySelector<HTMLElement>('.ex-look')!;
  const card = wrap.querySelector<HTMLElement>('.ex-look-card')!;
  const badgePath = card.querySelector('.ex-look-icon path')!;
  const colorBtns = Array.from(wrap.querySelectorAll<HTMLButtonElement>('[data-colors] button'));
  const iconBtns = Array.from(wrap.querySelectorAll<HTMLButtonElement>('[data-icons] button'));
  let cIdx = 0;
  let iIdx = 0;

  function draw() {
    const cBtn = colorBtns[cIdx]!;
    const iBtn = iconBtns[iIdx]!;
    colorBtns.forEach((b, i) => b.setAttribute('aria-pressed', String(i === cIdx)));
    iconBtns.forEach((b, i) => b.setAttribute('aria-pressed', String(i === iIdx)));
    card.style.setProperty('--look', cBtn.dataset.hex!);
    badgePath.setAttribute('d', iBtn.dataset.path!);
    status.textContent = `${cBtn.textContent} · ${iBtn.textContent}`;
  }

  colorBtns.forEach((b, i) => b.addEventListener('click', () => { cIdx = i; draw(); }));
  iconBtns.forEach((b, i) => b.addEventListener('click', () => { iIdx = i; draw(); }));
  action.addEventListener('click', () => {
    cIdx = (cIdx + 1) % colorBtns.length;
    iIdx = (iIdx + 1) % iconBtns.length;
    draw();
  });
  draw();
}
