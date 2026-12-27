import { escapeHtml as esc } from '../../src/escapeHtml.ts';
import { frame, icon, type Controls, type Translate } from '../widgetParts.ts';

export const symbol = icon('M11 19a8 8 0 1 0 0-16 8 8 0 0 0 0 16m10 2-4.3-4.3');
const MAX_CHARS = 300;

export function render(t: Translate, locale: string) {
  const searchWeb = t('editor:bodyMenu.searchWeb');
  const phrases = [t('alpineExamples.ninja.name'), t('alpine.tickets'), t('alpine.maps')];
  const btnCss = (on: boolean) =>
    `display:inline;padding:2px 7px;border:1px solid ${on ? 'var(--tint)' : 'var(--rule)'};border-radius:6px;background:${on ? 'var(--tint-wash)' : 'var(--sheet)'};color:${on ? 'var(--tint-ink)' : 'var(--ink)'};font:600 inherit`;
  return frame(t, {
    symbol,
    title: t('alpineFeatures.name.web-search-from-notes'),
    subtitle: searchWeb,
    hint: `${searchWeb} · ${phrases[0]}`,
    action: t('common:actions.next'),
    actionIcon: icon('M5 12h14m-6-6 6 6-6 6'),
    body: `<div class="ex-layout" lang="${esc(locale)}" data-search="${esc(searchWeb)}" data-local="${esc(t('alpine.onDeviceSearch'))}" data-locale="${esc(locale)}">
      <div class="ex-note" style="display:grid;gap:8px;min-width:0">
        <p style="margin:0;line-height:1.8;color:var(--ink-2)">
          ${phrases.map((p, i) => `<button type="button" data-phrase="${i}" aria-pressed="${i === 0}" style="${btnCss(i === 0)}">${esc(p)}</button>`).join(' · ')}
        </p>
        <div class="ex-text" style="margin:0">
          ${symbol}
          <input type="text" dir="auto" maxlength="340" value="${esc(phrases[0]!)}" aria-label="${esc(searchWeb)}" spellcheck="false">
        </div>
      </div>
      <div class="ex-note" style="display:grid;gap:8px;min-width:0;background:var(--sheet)">
        <div style="display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:6px">
          <button type="button" class="ex-btn-sm" data-open>
            ${symbol}<span>${esc(searchWeb)} · <bdi dir="ltr">DuckDuckGo</bdi></span>
          </button>
          <span style="display:inline-flex;flex-wrap:wrap;gap:5px">
            <bdi class="ex-badge" dir="ltr" data-count></bdi>
            <span class="ex-badge" data-tone="ok" data-enter hidden><bdi dir="ltr">Enter</bdi> · 0</span>
          </span>
        </div>
        <code style="font:.8em/1.45 ui-monospace,SFMono-Regular,Menlo,monospace;color:var(--ink-3);overflow-wrap:anywhere"><bdi dir="ltr" data-url></bdi></code>
      </div>
    </div>`,
  });
}

export function mount({ root, status, action }: Controls) {
  const wrap = root.querySelector<HTMLElement>('.ex-layout')!;
  const phrases = Array.from(wrap.querySelectorAll<HTMLButtonElement>('[data-phrase]'));
  const input = wrap.querySelector<HTMLInputElement>('input')!;
  const openBtn = wrap.querySelector<HTMLButtonElement>('[data-open]')!;
  const countBadge = wrap.querySelector<HTMLElement>('[data-count]')!;
  const enterBadge = wrap.querySelector<HTMLElement>('[data-enter]')!;
  const urlPreview = wrap.querySelector<HTMLElement>('[data-url]')!;
  const number = new Intl.NumberFormat(wrap.dataset.locale);
  const { search, local } = wrap.dataset;
  let active = 0;

  function renderPreview(note?: string) {
    const raw = input.value.trim();
    const trimmed = raw.slice(0, MAX_CHARS);
    urlPreview.textContent = `https://duckduckgo.com/?q=${encodeURIComponent(trimmed)}`;
    countBadge.textContent = `${number.format(trimmed.length)} / ${number.format(MAX_CHARS)}`;
    if (raw.length > MAX_CHARS) countBadge.dataset.tone = 'warn';
    else delete countBadge.dataset.tone;
    openBtn.disabled = !trimmed;
    status.textContent = note ?? `${search} · ${trimmed || 'DuckDuckGo'}`;
  }

  function pick(index: number) {
    active = index;
    phrases.forEach((btn, i) => {
      const on = i === active;
      btn.setAttribute('aria-pressed', String(on));
      btn.style.background = on ? 'var(--tint-wash)' : 'var(--sheet)';
      btn.style.borderColor = on ? 'var(--tint)' : 'var(--rule)';
      btn.style.color = on ? 'var(--tint-ink)' : 'var(--ink)';
    });
    input.value = phrases[active]!.textContent!;
    enterBadge.hidden = true;
    renderPreview();
  }

  phrases.forEach((btn, i) => btn.addEventListener('click', () => pick(i)));
  input.addEventListener('input', () => { enterBadge.hidden = true; renderPreview(); });
  input.addEventListener('keydown', e => {
    if (e.key === 'Enter') {
      e.preventDefault();
      enterBadge.hidden = false;
      renderPreview(`${local} (Enter)`);
    }
  });
  openBtn.addEventListener('click', () => {
    enterBadge.hidden = true;
    renderPreview(`DuckDuckGo · ${input.value.trim().slice(0, MAX_CHARS)}`);
  });
  action.addEventListener('click', () => pick((active + 1) % phrases.length));
  pick(0);
}
