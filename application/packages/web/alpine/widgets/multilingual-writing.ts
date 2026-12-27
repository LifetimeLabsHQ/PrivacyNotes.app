import { escapeHtml as esc } from '../../src/escapeHtml.ts';
import { frame, icon, type Controls, type Translate } from '../widgetParts.ts';

export const symbol = icon('M4 6h10M9 4v2m-3 0c0 4 3 7 6 9m-6 0c3-2 5-5 6-9m2 13 3-9 3 9m-5-3h4');

const samples = [
  { lang: 'en', text: 'Meet at the north trailhead at 08:10.' },
  { lang: 'ar', text: 'نلتقي عند بداية المسار الشمالي الساعة 08:10.' },
  { lang: 'ja', text: '午前8時10分に北の登山口で待ち合わせ。' },
];

export function render(t: Translate, locale: string) {
  const names = new Intl.DisplayNames(locale, { type: 'language' });
  return frame(t, {
    symbol,
    title: t('alpineFeatures.name.multilingual-writing'),
    subtitle: t('notes:settings.languageLabel'),
    hint: 'LTR + RTL',
    action: names.of('ar')!,
    actionIcon: icon('M4 8h16M4 16h16M16 4l4 4-4 4M8 20l-4-4 4-4'),
    body: `<div class="ex-multi">
      <div class="ex-chips" role="group" aria-label="${esc(t('notes:settings.languageLabel'))}">
        ${samples.map((s, i) => `<button type="button" data-i="${i}" aria-pressed="${i === 0}">${esc(names.of(s.lang)!)}</button>`).join('')}
      </div>
      <div class="ex-note ex-multi-lines">
        ${samples.map(s => `<div class="ex-multi-line">
          <bdi class="ex-badge" dir="ltr">${s.lang.toUpperCase()}</bdi>
          <input type="text" dir="auto" lang="${s.lang}" value="${esc(s.text)}" aria-label="${esc(names.of(s.lang)!)}" spellcheck="false">
          <span class="ex-badge" data-dir dir="ltr"></span>
        </div>`).join('')}
      </div>
    </div>`,
  });
}

export function mount({ root, status, action }: Controls) {
  const wrap = root.querySelector<HTMLElement>('.ex-multi')!;
  const chips = Array.from(wrap.querySelectorAll<HTMLButtonElement>('.ex-chips button'));
  const inputs = Array.from(wrap.querySelectorAll<HTMLInputElement>('input'));
  const dirs = Array.from(wrap.querySelectorAll<HTMLElement>('[data-dir]'));
  const actionLabel = action.querySelector('span')!;
  const rtlRe = /[\p{Script=Arabic}\p{Script=Hebrew}]/u;
  let active = 0;

  function detectDir(text: string) {
    const firstStrong = text.match(/[\p{L}]/u);
    return firstStrong && rtlRe.test(firstStrong[0]) ? 'RTL' : 'LTR';
  }

  function update() {
    inputs.forEach((inp, i) => {
      dirs[i]!.textContent = detectDir(inp.value);
    });
    const next = (active + 1) % samples.length;
    actionLabel.textContent = chips[next]!.textContent!;
    status.textContent = `${chips[active]!.textContent} · ${dirs[active]!.textContent}`;
  }

  function focusRow(i: number) {
    active = i;
    chips.forEach((c, idx) => c.setAttribute('aria-pressed', String(idx === i)));
    inputs[i]!.focus();
    update();
  }

  chips.forEach((c, i) => c.addEventListener('click', () => focusRow(i)));
  inputs.forEach((inp, i) => {
    inp.addEventListener('input', update);
    inp.addEventListener('focus', () => {
      active = i;
      chips.forEach((c, idx) => c.setAttribute('aria-pressed', String(idx === i)));
      update();
    });
  });
  action.addEventListener('click', () => focusRow((active + 1) % samples.length));
  update();
}
