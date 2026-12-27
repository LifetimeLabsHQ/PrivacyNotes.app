import { escapeHtml as esc } from '../../src/escapeHtml.ts';
import { frame, icon, swapPath, type Controls, type Translate } from '../widgetParts.ts';

export const symbol = icon('M4 6h16M4 12h12M4 18h14');

export function render(t: Translate) {
  const fonts = [
    ['sans', t('editor:font.families.sans')],
    ['serif', t('editor:font.families.serif')],
    ['mono', t('editor:font.families.mono')],
  ] as const;
  const spacings = [
    ['tight', t('settings:appearance.lineSpacingTight')],
    ['compact', t('settings:appearance.lineSpacingCompact')],
    ['relaxed', t('settings:appearance.lineSpacingNormal')],
  ] as const;
  const widths = [
    ['default', t('settings:appearance.contentWidthDefault')],
    ['wide', t('settings:appearance.contentWidthWide')],
    ['full', t('settings:appearance.contentWidthFull')],
  ] as const;
  const chipRow = (name: string, label: string, items: readonly (readonly [string, string])[], active = 0) =>
    `<div class="ex-layout-row"><span>${esc(label)}</span><div class="ex-chips" role="group" data-setting="${name}" aria-label="${esc(label)}">
      ${items.map(([val, text], i) => `<button type="button" data-val="${val}" aria-pressed="${i === active}">${esc(text)}</button>`).join('')}
    </div></div>`;
  return frame(t, {
    symbol,
    title: t('alpineFeatures.name.reading-layout'),
    subtitle: t('settings:appearance.noteFontTitle'),
    hint: `${fonts[0][1]} · ${spacings[1][1]} · ${widths[0][1]}`,
    action: t('settings:appearance.contentWidthFull'),
    actionIcon: icon(swapPath),
    body: `<div class="ex-layout">
      ${chipRow('font', t('settings:appearance.noteFontTitle'), fonts, 0)}
      ${chipRow('spacing', t('settings:appearance.lineSpacingTitle'), spacings, 1)}
      ${chipRow('width', t('settings:appearance.contentWidthTitle'), widths, 0)}
      <div class="ex-note ex-layout-page" data-font="sans" data-spacing="compact" data-width="default">
        <b>${esc(t('alpine.weekend'))}</b>
        <p>${esc(t('alpine.sampleTrip'))}</p>
        <p>${esc(t('alpineExamples.ninja.trail').replace(/<\/?mark>/g, ''))}</p>
      </div>
    </div>`,
  });
}

export function mount({ root, status, action }: Controls) {
  const page = root.querySelector<HTMLElement>('.ex-layout-page')!;
  const groups = Array.from(root.querySelectorAll<HTMLElement>('[data-setting]'));
  const widthGroup = root.querySelector<HTMLElement>('[data-setting="width"]')!;
  const widthButtons = Array.from(widthGroup.querySelectorAll('button'));
  const actionLabel = action.querySelector('span')!;

  function update() {
    const labels: string[] = [];
    for (const group of groups) {
      const active = group.querySelector<HTMLButtonElement>('[aria-pressed="true"]')!;
      page.dataset[group.dataset.setting!] = active.dataset.val!;
      labels.push(active.textContent!);
    }
    status.textContent = labels.join(' · ');
    const isFull = page.dataset.width === 'full';
    actionLabel.textContent = isFull ? widthButtons[0]!.textContent! : widthButtons[2]!.textContent!;
  }

  for (const group of groups) {
    const buttons = Array.from(group.querySelectorAll('button'));
    buttons.forEach(btn => btn.addEventListener('click', () => {
      buttons.forEach(other => other.setAttribute('aria-pressed', String(other === btn)));
      update();
    }));
  }
  action.addEventListener('click', () => {
    const next = page.dataset.width === 'full' ? widthButtons[0]! : widthButtons[2]!;
    next.click();
  });
  update();
}
