import { COMMUNITY_THEMES } from '../../src/communityThemes.ts';
import { escapeHtml as esc } from '../../src/escapeHtml.ts';
import { TEAM_THEMES } from '../../src/teamThemes.ts';
import { parseThemeCode, resolveTheme } from '../../src/themeCode.ts';
import { bindSwitcher, frame, icon, switcher, type Controls, type Translate } from '../widgetParts.ts';

export const symbol = icon('M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z');

export function render(t: Translate, locale: string) {
  const catalog = [...COMMUNITY_THEMES, ...TEAM_THEMES];
  const themes = ['terracotta00', 'plum00000000', 'papermint000', 'carboncyan00'].map(id =>
    parseThemeCode(catalog.find(entry => entry.id === id)!.code)!);
  const filters = [t('shell:spaces.all'), t('settings:appearance.light'), t('settings:appearance.dark')];
  const upvote = esc(t('alpineMedia.upvote'));
  return frame(t, {
    symbol, title: t('alpineFeatures.name.theme-gallery'), subtitle: t('alpineExamples.gallery.votes'),
    body: `<div class="ex-tgal" lang="${esc(locale)}" data-copied="${esc(t('faq:page.copied'))}">
      ${switcher(t('alpineMedia.colorMode'), filters)}
      <div class="ex-tgal-grid">${themes.map((theme, i) => {
        const { mode, colors, paper } = resolveTheme(theme);
        const name = esc(theme.name);
        const credit = theme.author ? '@' + theme.author : t('shell:folders.seedTeam');
        return `<div data-mode="${mode}" data-slug="${name.toLowerCase().replaceAll(' ', '-')}">
          <button type="button" class="ex-note" aria-pressed="${i === 0}" data-paper="${paper}" data-side="${colors['surface-0']}" data-ink="${colors.text}" data-accent="${colors.accent}">
            <b translate="no">${name}</b><small>${esc(credit)}</small>
            <strong>${esc(t('alpineTour.board.trip'))}</strong>${esc(t('alpineTour.board.trail'))}
          </button>
          <div class="ex-chips"><button type="button" aria-pressed="false" aria-label="${upvote} · ${name}">${icon('M12 20V4m-7 7 7-7 7 7')}${upvote} <span>0</span></button></div>
        </div>`;
      }).join('')}</div></div>`,
    hint: themes[0]!.name, action: t('alpineExamples.gallery.copy'), actionIcon: icon('M9 9h11v12H9zM5 15H4V3h11v2'),
  });
}

export function mount({ root, status, action }: Controls) {
  const panel = root.querySelector<HTMLElement>('.ex-tgal')!;
  const cards = [...panel.querySelectorAll<HTMLElement>('[data-mode]')];
  const numbers = new Intl.NumberFormat(panel.lang);
  let selected = cards[0]!;
  function select(card: HTMLElement) {
    selected = card;
    for (const item of cards) item.querySelector('.ex-note')!.setAttribute('aria-pressed', String(item === card));
    status.textContent = card.querySelector('b')!.textContent;
  }
  for (const card of cards) {
    const preview = card.querySelector<HTMLButtonElement>('.ex-note')!;
    for (const key of ['paper', 'side', 'ink', 'accent']) preview.style.setProperty('--' + key, preview.dataset[key]!);
    preview.addEventListener('click', () => select(card));
    const vote = card.querySelector<HTMLButtonElement>('.ex-chips button')!;
    const count = vote.querySelector('span')!;
    count.textContent = numbers.format(0);
    vote.addEventListener('click', () => {
      const active = vote.getAttribute('aria-pressed') !== 'true';
      vote.setAttribute('aria-pressed', String(active));
      count.textContent = numbers.format(Number(active));
      select(card);
    });
  }
  bindSwitcher(panel, i => {
    for (const card of cards) card.hidden = i !== 0 && card.dataset.mode !== (i === 1 ? 'light' : 'dark');
    if (selected.hidden) select(cards.find(card => !card.hidden)!);
  });
  action.addEventListener('click', async () => {
    const card = selected;
    const url = 'https://privacynotes.app/themes#' + card.dataset.slug;
    status.textContent = url;
    try {
      await navigator.clipboard.writeText(url);
      if (card === selected) status.textContent = panel.dataset.copied!;
    } catch {
      // The visible URL remains available for manual copying.
    }
  });
}
