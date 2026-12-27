import { escapeHtml as esc } from '../../src/escapeHtml.ts';
import {
  checkTheme, contrastSummary, fixAll, resolveTheme, serializeThemeCode, suggestFromAccent,
  type CustomTheme, type ThemeMode,
} from '../../src/themeCode.ts';
import { bindSwitcher, frame, icon, switcher, type Controls, type Translate } from '../widgetParts.ts';

export const symbol = icon('M12 3a9 9 0 1 0 0 18h1a2 2 0 0 0 0-4 2 2 0 0 1 0-4h5a3 3 0 0 0 3-3c0-4-5-7-9-7M7 12h.1M10 8h.1M15 8h.1');

const presets = [
  ['Alpine Blue', '#2064CB'], ['Forest', '#148357'], ['Amber', '#D88713'], ['Plum', '#9149B2'],
] as const;
const fields = ['background', 'sidebar', 'text', 'accent'] as const;

function palette(index: number, mode: ThemeMode) {
  const [name, accent] = presets[index]!;
  return suggestFromAccent({
    name, overrides: {},
    seeds: { accent, background: '#FFFFFF', sidebar: '#F4F4F4', text: '#161616', muted: '#555555', border: '#DDDDDD' },
  }, mode);
}

export function render(t: Translate, locale: string) {
  const custom = (key: string) => t('settings:appearance.custom.' + key);
  const theme = palette(0, 'light');
  return frame(t, {
    symbol, title: t('alpineFeatures.name.theme-builder'), subtitle: custom('suggestTitle'),
    body: `<div class="ex-palette" lang="${esc(locale)}" data-fix="${esc(t('alpineExamples.theme.fix'))}"
        data-pass="${esc(custom('contrastPass'))}" data-warn="${esc(custom('moreKey.warning'))}">
      ${switcher(custom('check.sides'), [custom('suggestLight'), custom('suggestDark')])}
      <div class="ex-chips">${presets.map(([name, accent], i) =>
        `<button type="button" aria-pressed="${i === 0}" translate="no"><svg width="12" height="12" aria-hidden="true"><circle cx="6" cy="6" r="6" fill="${accent}"/></svg>${esc(name)}</button>`).join('')}</div>
      <div class="ex-swatches">${fields.map(key =>
        `<label><input type="color" value="${theme.seeds[key]}">${esc(custom('seed.' + key))}</label>`).join('')}</div>
      <div class="ex-note"><b>${esc(t('alpineTour.board.trip'))}</b><strong>${esc(t('alpineExamples.ninja.name'))}</strong>${esc(t('alpineTour.board.trail'))}</div>
      <span class="ex-badge" dir="ltr" aria-live="polite"></span>
      <code dir="ltr" translate="no">${esc(serializeThemeCode(theme))}</code>
    </div>`,
    hint: custom('contrastPass'), action: t('alpineExamples.theme.next'), actionIcon: icon('M4 17 17 4l3 3L7 20zM13 8l3 3M5 3v6M2 6h6'),
  });
}

export function mount({ root, status, action }: Controls) {
  const panel = root.querySelector<HTMLElement>('.ex-palette')!;
  const preview = panel.querySelector<HTMLElement>('.ex-note')!;
  const chips = panel.querySelectorAll<HTMLButtonElement>('.ex-chips button');
  const inputs = panel.querySelectorAll('input');
  const badge = panel.querySelector<HTMLElement>('.ex-badge')!;
  const label = action.querySelector('span')!;
  const next = label.textContent;
  const ratio = new Intl.NumberFormat(panel.lang, { maximumFractionDigits: 2 });
  let index = 0;
  let mode: ThemeMode = 'light';
  let theme: CustomTheme = palette(index, mode);
  let state: ReturnType<typeof contrastSummary>['state'] = 'pass';

  function update() {
    const { colors, paper } = resolveTheme(theme);
    preview.style.setProperty('--paper', paper);
    preview.style.setProperty('--side', colors['surface-0']);
    preview.style.setProperty('--ink', colors.text);
    preview.style.setProperty('--accent', colors.accent);
    inputs.forEach((input, i) => { input.value = theme.seeds[fields[i]!]; });
    panel.querySelector('code')!.textContent = serializeThemeCode(theme);
    const checks = checkTheme(theme);
    state = contrastSummary(checks).state;
    const passes = state === 'pass';
    const minimum = Math.min(...checks.map(check => check.ratio ?? Infinity));
    badge.textContent = `${ratio.format(minimum)}:1 ${passes ? 'AA' : '!'}`;
    badge.dataset.tone = passes ? 'ok' : 'warn';
    status.textContent = passes ? `${theme.name} · ${panel.dataset.pass!}` : panel.dataset.warn!;
    label.textContent = passes ? next : panel.dataset.fix!;
  }

  function preset(i: number) {
    index = i;
    theme = palette(index, mode);
    chips.forEach((chip, j) => chip.setAttribute('aria-pressed', String(i === j)));
    update();
  }
  chips.forEach((chip, i) => chip.addEventListener('click', () => preset(i)));
  bindSwitcher(panel, i => {
    mode = i ? 'dark' : 'light';
    theme = suggestFromAccent(theme, mode);
    update();
  });
  inputs.forEach((input, i) => input.addEventListener('input', () => {
    theme.seeds[fields[i]!] = input.value.toUpperCase();
    chips.forEach(chip => chip.setAttribute('aria-pressed', 'false'));
    update();
  }));
  action.addEventListener('click', () => {
    if (state === 'pass') return preset((index + 1) % presets.length);
    const fixed = state === 'background' ? suggestFromAccent(theme, mode) : fixAll(theme);
    theme = contrastSummary(checkTheme(fixed)).state === 'pass' ? fixed : suggestFromAccent(theme, mode);
    update();
  });
  update();
}
