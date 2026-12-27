import { escapeHtml as esc } from '../../src/escapeHtml.ts';
import { TEAM_THEMES } from '../../src/teamThemes.ts';
import { parseThemeCode, resolveTheme } from '../../src/themeCode.ts';
import { bindSwitcher, frame, icon, swapPath, switcher, type Controls, type Translate } from '../widgetParts.ts';

export const symbol = icon('M12 2v20M2 12h20m-17-7 14 14m0-14L5 19');

const SEASONAL: readonly { id: string; fx: 'snow' | 'fireworks' }[] = [
  { id: 'christmaslt0', fx: 'snow' },
  { id: 'christmasdk0', fx: 'snow' },
  { id: 'newyearseve0', fx: 'fireworks' },
];

function seasonalPalette(id: string) {
  const parsed = parseThemeCode(TEAM_THEMES.find(entry => entry.id === id)!.code)!;
  const { paper, colors } = resolveTheme(parsed);
  return {
    name: parsed.name,
    paper,
    sheet: colors['surface-0'],
    ink: colors.text,
    ink2: colors['text-muted'],
    tint: colors.accent,
    rule: colors.divider,
  };
}

export function render(t: Translate) {
  const themes = SEASONAL.map(item => ({ ...item, ...seasonalPalette(item.id) }));
  const snow = t('settings:appearance.seasonalSnow');
  const fireworks = t('settings:appearance.checkboxEffects.items.fireworks');
  const on = t('settings:appearance.spellCheckOn');
  const off = t('settings:appearance.spellCheckOff');
  const first = themes[0]!;
  const previewStyle = `--paper:${first.paper};--sheet:${first.sheet};--ink:${first.ink};--ink-2:${first.ink2};--tint:${first.tint};--rule:${first.rule};position:relative;overflow:hidden;border-radius:10px;border:1px solid var(--rule);border-inline-start:12px solid var(--sheet);background:var(--paper);color:var(--ink);padding:14px 16px`;
  return frame(t, {
    symbol,
    title: t('alpineFeatures.name.seasonal-themes'),
    subtitle: t('common:palette.groups.themes'),
    hint: `${first.name} · ${snow} · ${on}`,
    action: t('settings:appearance.seasonalTry'),
    actionIcon: icon(swapPath),
    body: `<div class="ex-layout" data-seasonal
      data-themes="${esc(JSON.stringify(themes))}"
      data-snow="${esc(snow)}" data-fireworks="${esc(fireworks)}"
      data-snow-aria="${esc(t('settings:appearance.seasonalSnowToggle'))}"
      data-fireworks-aria="${esc(t('settings:appearance.seasonalFireworksToggle'))}"
      data-on="${esc(on)}" data-off="${esc(off)}">
      ${switcher(t('alpineFeatures.name.seasonal-themes'), themes.map(item => item.name))}
      <div class="ex-chips">
        <button type="button" data-fx-toggle aria-pressed="true" aria-label="${esc(t('settings:appearance.seasonalSnowToggle'))}">
          <span data-fx-name>${esc(snow)}</span>
          <span class="ex-badge" data-fx-state data-tone="ok">${esc(on)}</span>
        </button>
      </div>
      <div data-preview data-fx="on" style="${previewStyle}">
        <svg viewBox="0 0 260 110" preserveAspectRatio="none" aria-hidden="true" style="position:absolute;inset:0;width:100%;height:100%;pointer-events:none">
          <g data-snow fill="var(--tint)" opacity=".28">
            <circle cx="205" cy="18" r="3.5"/><circle cx="236" cy="30" r="2.2"/><circle cx="182" cy="36" r="2"/>
            <circle cx="246" cy="64" r="3"/><circle cx="218" cy="84" r="2.4"/><circle cx="164" cy="94" r="1.8"/>
            <circle cx="24" cy="92" r="2"/><circle cx="232" cy="14" r="1.6"/>
          </g>
          <g data-fireworks hidden stroke="var(--tint)" fill="var(--tint)" stroke-width="1.6" stroke-linecap="round" opacity=".55">
            <circle cx="216" cy="32" r="2.5"/><path d="M216 14v8m0 20v8m-18-18h8m20 0h8m-30-12 6 6m18 18 6 6m0-30-6 6m-18 18-6 6"/>
            <circle cx="184" cy="78" r="1.8"/><path d="M184 68v4m0 12v4m-10-10h4m12 0h4"/>
          </g>
        </svg>
        <div style="position:relative;display:grid;gap:6px">
          <b style="color:var(--tint);font-size:.82em" data-label translate="no">${esc(first.name)}</b>
          <strong style="font-size:1.02em">${esc(t('alpine.weekend'))}</strong>
          <p style="margin:0;color:var(--ink-2);font-size:.88em">${esc(t('alpine.sampleTrip'))}</p>
          <span style="justify-self:start;padding:2px 8px;border-radius:999px;font-size:.78em;font-weight:650;border:1px solid var(--tint);color:var(--tint)">${esc(t('alpine.swissTag'))}</span>
        </div>
      </div>
    </div>`,
  });
}

export function mount({ root, status, action }: Controls) {
  const wrap = root.querySelector<HTMLElement>('[data-seasonal]')!;
  const themes = JSON.parse(wrap.dataset.themes!) as (ReturnType<typeof seasonalPalette> & { fx: 'snow' | 'fireworks' })[];
  const preview = wrap.querySelector<HTMLElement>('[data-preview]')!;
  const label = preview.querySelector<HTMLElement>('[data-label]')!;
  const snowGroup = preview.querySelector<SVGElement>('[data-snow]')!;
  const fireGroup = preview.querySelector<SVGElement>('[data-fireworks]')!;
  const fxBtn = wrap.querySelector<HTMLButtonElement>('[data-fx-toggle]')!;
  const fxName = fxBtn.querySelector<HTMLElement>('[data-fx-name]')!;
  const fxState = fxBtn.querySelector<HTMLElement>('[data-fx-state]')!;
  let current = 0;
  let fxOn = true;

  function draw() {
    const theme = themes[current]!;
    preview.style.setProperty('--paper', theme.paper);
    preview.style.setProperty('--sheet', theme.sheet);
    preview.style.setProperty('--ink', theme.ink);
    preview.style.setProperty('--ink-2', theme.ink2);
    preview.style.setProperty('--tint', theme.tint);
    preview.style.setProperty('--rule', theme.rule);
    preview.dataset.fx = fxOn ? 'on' : 'off';
    label.textContent = theme.name;
    const isSnow = theme.fx === 'snow';
    snowGroup.toggleAttribute('hidden', !fxOn || !isSnow);
    fireGroup.toggleAttribute('hidden', !fxOn || isSnow);
    const kindLabel = isSnow ? wrap.dataset.snow! : wrap.dataset.fireworks!;
    fxBtn.setAttribute('aria-pressed', String(fxOn));
    fxBtn.setAttribute('aria-label', isSnow ? wrap.dataset.snowAria! : wrap.dataset.fireworksAria!);
    fxName.textContent = kindLabel;
    fxState.textContent = fxOn ? wrap.dataset.on! : wrap.dataset.off!;
    fxState.dataset.tone = fxOn ? 'ok' : '';
    status.textContent = `${theme.name} · ${kindLabel} · ${fxState.textContent}`;
  }

  const select = bindSwitcher(wrap, i => {
    current = i;
    draw();
  });
  fxBtn.addEventListener('click', () => {
    fxOn = !fxOn;
    draw();
  });
  action.addEventListener('click', () => select((current + 1) % themes.length));
}
