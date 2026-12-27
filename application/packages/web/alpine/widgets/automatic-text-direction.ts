import { escapeHtml as esc } from '../../src/escapeHtml.ts';
import { frame, icon, swapPath, type Controls, type Translate } from '../widgetParts.ts';

export const symbol = icon('M5 6h14M5 12h10M5 18h14m2-12 3 3-3 3');

const SCRIPTS = [
  { lang: 'en', dir: 'ltr' as const, badge: 'LTR' },
  { lang: 'ar', dir: 'rtl' as const, badge: 'RTL' },
  { lang: 'fa', dir: 'rtl' as const, badge: 'RTL' },
];
const rowCss = 'display:grid;gap:4px;padding:8px 10px;border-radius:8px;border-inline-start:3px solid transparent;cursor:pointer;text-align:start';
const codeCss = 'padding:1px 6px;border-radius:5px;background:var(--sheet);border:1px solid var(--rule);color:var(--tint-ink);font:600 .86em ui-monospace,SFMono-Regular,Menlo,monospace';

export function render(t: Translate, locale: string) {
  const names = new Intl.DisplayNames(locale, { type: 'language' });
  const labelOf = (lang: string) => names.of(lang) ?? lang.toUpperCase();
  const blockHead = (lang: string, extra = '') =>
    `<div style="display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:6px">
      <small style="color:var(--ink-3);font-weight:600">${esc(labelOf(lang))}</small>
      <span style="display:inline-flex;flex-wrap:wrap;gap:4px">
        <bdi class="ex-badge" dir="ltr" data-dir-badge>${lang === 'en' ? 'LTR' : 'RTL'}</bdi>${extra}
      </span>
    </div>`;
  return frame(t, {
    symbol,
    title: t('alpineFeatures.name.automatic-text-direction'),
    subtitle: t('notes:settings.languageLabel'),
    hint: `${labelOf('en')} · LTR`,
    action: labelOf('ar'),
    actionIcon: icon(swapPath),
    body: `<div class="ex-layout" lang="${esc(locale)}">
      <div class="ex-chips" role="group" aria-label="${esc(t('notes:settings.languageLabel'))}">
        ${SCRIPTS.map((s, i) => `<button type="button" data-i="${i}" aria-pressed="${i === 0}">${esc(labelOf(s.lang))}<bdi class="ex-badge" dir="ltr">${s.badge}</bdi></button>`).join('')}
      </div>
      <div class="ex-note" style="display:grid;gap:8px;min-width:0">
        <div data-block="0" lang="en" dir="ltr" tabindex="0" role="button" style="${rowCss}">
          ${blockHead('en')}
          <p style="margin:0;color:var(--ink)">Run <code style="${codeCss}"><bdi dir="ltr">git status</bdi></code> before packing offline maps.</p>
        </div>
        <div data-block="1" lang="ar" dir="rtl" tabindex="0" role="button" style="${rowCss}">
          ${blockHead('ar', '<bdi class="ex-badge" dir="ltr">code: LTR</bdi>')}
          <p style="margin:0;color:var(--ink)">شغّل الأمر <code style="${codeCss}"><bdi dir="ltr">pnpm build</bdi></code> قبل حفظ الملاحظة.</p>
        </div>
        <div data-block="2" lang="fa" dir="rtl" tabindex="0" role="button" style="${rowCss}">
          ${blockHead('fa', '<bdi class="ex-badge" dir="rtl">۱ · ۲ · ۳</bdi>')}
          <ol style="list-style:none;margin:0;padding:0;display:grid;gap:2px;color:var(--ink)">
            <li><b style="color:var(--tint-ink);margin-inline-end:6px">۱.</b>مسیر دریاچه را بررسی کن</li>
            <li><b style="color:var(--tint-ink);margin-inline-end:6px">۲.</b>کلید <code style="${codeCss}"><bdi dir="ltr">ssh-keygen</bdi></code> را ذخیره کن</li>
            <li><b style="color:var(--tint-ink);margin-inline-end:6px">۳.</b>نقشه آفلاین را آماده کن</li>
          </ol>
        </div>
      </div>
    </div>`,
  });
}

export function mount({ root, status, action }: Controls) {
  const wrap = root.querySelector<HTMLElement>('.ex-layout')!;
  const chips = Array.from(wrap.querySelectorAll<HTMLButtonElement>('.ex-chips button'));
  const blocks = Array.from(wrap.querySelectorAll<HTMLElement>('[data-block]'));
  const actionLabel = action.querySelector('span')!;
  let active = 0;

  const chipName = (i: number) => chips[i]!.firstChild!.textContent!.trim();

  function select(index: number) {
    active = index;
    chips.forEach((chip, i) => chip.setAttribute('aria-pressed', String(i === active)));
    blocks.forEach((block, i) => {
      const on = i === active;
      block.style.borderInlineStartColor = on ? 'var(--tint)' : 'transparent';
      block.style.background = on ? 'var(--tint-wash)' : 'transparent';
      const badge = block.querySelector<HTMLElement>('[data-dir-badge]')!;
      if (on) badge.dataset.tone = 'ok';
      else delete badge.dataset.tone;
    });
    actionLabel.textContent = chipName((active + 1) % SCRIPTS.length);
    status.textContent = `${chipName(active)} · ${SCRIPTS[active]!.badge}`;
  }

  chips.forEach((chip, i) => chip.addEventListener('click', () => select(i)));
  blocks.forEach((block, i) => {
    block.addEventListener('click', () => select(i));
    block.addEventListener('keydown', e => {
      if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); select(i); }
    });
  });
  action.addEventListener('click', () => select((active + 1) % SCRIPTS.length));
  select(0);
}
