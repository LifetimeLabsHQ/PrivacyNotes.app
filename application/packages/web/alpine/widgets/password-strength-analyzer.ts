import { escapeHtml as esc } from '../../src/escapeHtml.ts';
import { frame, icon, type Controls, type Translate } from '../widgetParts.ts';

export const symbol = icon('M4 16a8 8 0 1 1 16 0M12 16l4-5M12 16h.1');

const PRESETS = ['summer2026', 'Alpine!Trail9', 'k9#vQ2!mR8$pL4x'] as const;
const TIME_UNITS = [['year', 31536e3], ['month', 2592e3], ['day', 86400], ['hour', 3600], ['minute', 60], ['second', 1]] as const;
type Tier = 'weak' | 'fair' | 'strong' | 'veryStrong';

function evaluate(pw: string) {
  const hasLower = /[a-z]/.test(pw);
  const hasUpper = /[A-Z]/.test(pw);
  const hasDigit = /\d/.test(pw);
  const hasSymbol = /[^A-Za-z0-9]/.test(pw);
  const hasYear = /(?:19|20)\d{2}/.test(pw);
  const hasRepeat = /(.)\1{2,}/.test(pw);
  const hasSeq = /(?:012|123|234|345|456|567|678|789|abc|bcd|cde|qwe|asd|zxc)/i.test(pw);
  const words = pw.match(/[a-z]{4,}/gi) ?? [];
  const pool = (hasLower ? 26 : 0) + (hasUpper ? 26 : 0) + (hasDigit ? 10 : 0) + (hasSymbol ? 32 : 0);
  let bits = pw.length && pool ? pw.length * Math.log2(pool) : 0;
  bits = Math.max(0, Math.round(bits - words.length * 16 - (hasYear ? 14 : 0) - (hasRepeat ? 10 : 0) - (hasSeq ? 12 : 0)));
  const score = Math.min(100, Math.round((bits / 95) * 100));
  const tier: Tier = score < 40 ? 'weak' : score < 70 ? 'fair' : score < 90 ? 'strong' : 'veryStrong';
  const parts = [
    words.length && 'word', hasYear && 'year', hasRepeat && 'repeat', hasSeq && 'seq',
    !words.length && !hasYear && !hasRepeat && !hasSeq && pw.length >= 10 && 'random',
    hasUpper && 'upper', hasDigit && 'digit', hasSymbol && 'symbol',
  ].filter(Boolean) as string[];
  return { bits, score, tier, parts };
}

function crackTime(bits: number, locale: string, instant: string, centuries: string) {
  const sec = Math.pow(2, bits) / 1e8;
  if (sec < 1) return instant;
  if (sec >= 31536e5) return centuries;
  for (const [unit, size] of TIME_UNITS) {
    if (sec >= size) return new Intl.NumberFormat(locale, { style: 'unit', unit, unitDisplay: 'long' }).format(Math.round(sec / size));
  }
  return instant;
}

export function render(t: Translate, locale: string) {
  const tiers = {
    weak: t('auth:loginForm.strengthWeak'), fair: t('auth:loginForm.strengthFair'),
    strong: t('auth:loginForm.strengthStrong'), veryStrong: t('auth:loginForm.strengthVeryStrong'),
  };
  const parts = {
    word: t('auth:loginForm.partWord'), year: t('auth:loginForm.partRecentYear'),
    repeat: t('auth:loginForm.partRepeat'), seq: t('auth:loginForm.partSequence'),
    random: t('auth:loginForm.partRandom'), upper: t('shell:vaultItem.largeTypeUpper'),
    digit: t('shell:vaultItem.largeTypeDigit'), symbol: t('shell:vaultItem.largeTypeSymbol'),
  };
  return frame(t, {
    symbol, title: t('alpineFeatures.name.password-strength-analyzer'), subtitle: t('alpine.onDevice'),
    hint: tiers.weak, action: t('alpineTour.vault.next'), actionIcon: icon('M4 12h16m-6-6 6 6-6 6'),
    body: `<div class="ex-layout" data-locale="${esc(locale)}" data-tiers="${esc(JSON.stringify(tiers))}"
      data-parts="${esc(JSON.stringify(parts))}" data-instant="${esc(t('auth:loginForm.timeInstant'))}"
      data-centuries="${esc(t('auth:loginForm.timeCenturies'))}">
      <label class="ex-text" style="margin-bottom:0">
        <input type="text" dir="ltr" value="${PRESETS[0]}" maxlength="64" autocomplete="off" spellcheck="false"
          aria-label="${esc(t('auth:loginForm.passwordLabel'))}">
      </label>
      <div class="ex-chips" role="group" aria-label="${esc(t('auth:loginForm.healthHeading'))}">
        ${[tiers.weak, tiers.fair, tiers.strong].map((name, i) =>
          `<button type="button" data-preset="${i}" aria-pressed="${i === 0}">${esc(name)}</button>`).join('')}
      </div>
      <div class="ex-note ex-layout">
        <div style="display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:8px">
          <span style="display:inline-flex;align-items:center;gap:8px">
            <span class="ex-badge" data-tier-badge></span>
            <bdi dir="ltr" data-rating style="font-weight:700;font-variant-numeric:tabular-nums;color:var(--ink)"></bdi>
          </span>
          <span style="font-size:.86em;color:var(--ink-3)">${esc(t('auth:loginForm.healthCrack'))}: <b data-crack style="color:var(--ink)"></b></span>
        </div>
        <div class="ex-bar" aria-hidden="true"><span data-fill style="width:0%;transition:width .2s"></span></div>
        <div style="display:flex;flex-wrap:wrap;align-items:center;gap:6px">
          <span style="font-size:.84em;color:var(--ink-3)">${esc(t('auth:loginForm.healthParts'))}</span>
          <span data-pills style="display:inline-flex;flex-wrap:wrap;gap:6px"></span>
        </div>
      </div>
    </div>`,
  });
}

export function mount({ root, status, action }: Controls) {
  const panel = root.querySelector<HTMLElement>('.ex-layout')!;
  const input = panel.querySelector<HTMLInputElement>('input')!;
  const chips = Array.from(panel.querySelectorAll<HTMLButtonElement>('[data-preset]'));
  const badge = panel.querySelector<HTMLElement>('[data-tier-badge]')!;
  const scoreEl = panel.querySelector<HTMLElement>('[data-rating]')!;
  const crackEl = panel.querySelector<HTMLElement>('[data-crack]')!;
  const fill = panel.querySelector<HTMLElement>('[data-fill]')!;
  const pills = panel.querySelector<HTMLElement>('[data-pills]')!;
  const tiers = JSON.parse(panel.dataset.tiers!) as Record<Tier, string>;
  const partLabels = JSON.parse(panel.dataset.parts!) as Record<string, string>;
  const locale = panel.dataset.locale!;
  const fmt = new Intl.NumberFormat(locale);

  function update() {
    const pw = input.value;
    const { bits, score, tier, parts } = evaluate(pw);
    const time = crackTime(bits, locale, panel.dataset.instant!, panel.dataset.centuries!);
    badge.textContent = tiers[tier];
    if (tier === 'weak') badge.dataset.tone = 'warn';
    else if (tier === 'fair') delete badge.dataset.tone;
    else badge.dataset.tone = 'ok';
    scoreEl.textContent = `${fmt.format(score)} / ${fmt.format(100)}`;
    crackEl.textContent = time;
    fill.style.width = `${score}%`;
    pills.replaceChildren(...parts.map(key => {
      const span = document.createElement('span');
      span.className = 'ex-badge';
      if (key === 'word' || key === 'year' || key === 'repeat' || key === 'seq') span.dataset.tone = 'warn';
      else if (key === 'random') span.dataset.tone = 'ok';
      span.textContent = partLabels[key]!;
      return span;
    }));
    chips.forEach((chip, i) => chip.setAttribute('aria-pressed', String(PRESETS[i] === pw)));
    status.textContent = `${tiers[tier]} · ${scoreEl.textContent} · ${time}`;
  }

  input.addEventListener('input', update);
  chips.forEach((chip, i) => chip.addEventListener('click', () => { input.value = PRESETS[i]!; update(); }));
  action.addEventListener('click', () => {
    const idx = PRESETS.indexOf(input.value as (typeof PRESETS)[number]);
    const next = idx >= 0 ? (idx + 1) % PRESETS.length : evaluate(input.value).score < 40 ? 1 : evaluate(input.value).score < 70 ? 2 : 0;
    input.value = PRESETS[next]!;
    update();
  });
  update();
}
