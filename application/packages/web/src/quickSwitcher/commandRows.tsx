import type { LocalNote } from '../db';
import type { PaletteEntry } from '../commandPalette';
import type { SwitcherMode } from '../switcherQuery';
import type { CustomSnapshot, Theme, ThemeChoice } from '../theme';
import type { CommonT, QuickSwitcherProps, Row } from './types';
import { COMMANDS_LIMIT, PREFIX_ENTRY, SETTINGS_LIMIT, THEMES_LIMIT, THEMES_MIN, THEMES_MIN_JUMP, THEME_WORD_MIN, TOP_MIN } from './types';
import { ThemeSwatch, themeWords } from './parts';
import { CALCULATE_PREFIX, FOLDER_PREFIX, HELP_PREFIX, TAG_PREFIX } from '../switcherQuery';
import { foldForMatch, textMatcher } from '../textMatch';
import { BookOpenText, Calculator, ClipboardText, Folder, Hash } from '../icons';
import type { GalleryTemplate } from '../templates/templateGallery';
import { commandScore, rankEntries } from '../commandPalette';
import { runSettingsSearch } from '../settingsSearch/SettingsSearchResults';
import { DARK_THEMES, LIGHT_THEMES, themeDisplayName, customChoice, isFreeTheme, themeSwatch } from '../theme';
import { customThemeEntries, teamThemeEntries } from '../customThemeUI';
import { FORMER_DEFAULT_NAMES } from '../builtinThemeCodes';

// Read once per open: the list is what the app could run when it opened.
// The switcher's own entry is left out, since it is already open.
// Prefix entries stay in Ninja and switch modes.
export function buildBaseEntries(
  commands: QuickSwitcherProps['commands'],
  filters: QuickSwitcherProps['filters'],
  t: CommonT,
): PaletteEntry[] {
  return [
    ...commands().filter((e) => e.id !== 'cmd:quickSwitcher'),
    { id: PREFIX_ENTRY.calculator, group: 'features', label: t('quickSwitcher.calculate'), match: t('quickSwitcher.math'), keys: CALCULATE_PREFIX, icon: Calculator, run: () => {} },
    { id: PREFIX_ENTRY.help, group: 'goTo', label: t('quickSwitcher.searchHelp'), keys: HELP_PREFIX, icon: BookOpenText, run: () => {} } satisfies PaletteEntry,
    ...(filters
      ? [
          { id: PREFIX_ENTRY.tags, group: 'goTo', label: t('quickSwitcher.goToTag'), keys: TAG_PREFIX, icon: Hash, run: () => {} } satisfies PaletteEntry,
          ...(filters.folders.length
            ? [{ id: PREFIX_ENTRY.folders, group: 'goTo', label: t('quickSwitcher.goToFolder'), keys: FOLDER_PREFIX, icon: Folder, run: () => {} } satisfies PaletteEntry]
            : []),
          ...(filters.onCreateTag
            ? [{ id: PREFIX_ENTRY.newTag, group: 'new', label: t('shell:tagsRail.createTag'), icon: Hash, run: () => {} } satisfies PaletteEntry]
            : []),
          ...(filters.onCreateFolder
            ? [{ id: PREFIX_ENTRY.newFolder, group: 'new', label: t('shell:folders.new'), icon: Folder, run: () => {} } satisfies PaletteEntry]
            : []),
        ]
      : []),
  ];
}

// Every theme, by its name, as ">" rows. "theme frost" finds Frost too.
export function buildThemeEntries(args: {
  themes: QuickSwitcherProps['themes'];
  t: CommonT;
  lightTheme: ThemeChoice;
  darkTheme: ThemeChoice;
  pickTheme: (mode: Theme, choice: ThemeChoice | CustomSnapshot) => void;
}): PaletteEntry[] {
  const { themes, t, lightTheme, darkTheme, pickTheme } = args;
  if (!themes) return [];
  // "Themes Frost Theme Frost": "themes", "theme", "themes frost" and
  // "theme frost" all find it.
  // The reader's own words, and the English ones in every language, as the
  // quick add's "add" word works: a German reader may type "Design" or "theme".
  const words = themeWords(t);
  const out: PaletteEntry[] = [];
  for (const mode of ['light', 'dark'] as const) {
    const current = mode === 'light' ? lightTheme : darkTheme;
    const add = (id: string, name: string, colors: readonly string[], choice: ThemeChoice, pick: ThemeChoice | CustomSnapshot) => {
      const kept = themes.unlocked || isFreeTheme(choice);
      out.push({
        id: `theme:${mode}:${id}`,
        group: 'themes',
        label: name,
        detail: t(`ninja.themes.${mode}`),
        // The mode after the name too: "default dark", "theme frost light".
        match: [name, ...(choice === 'default' ? ['Default', FORMER_DEFAULT_NAMES[mode]] : [])].flatMap((label) =>
          [...words.map((w) => `${w} ${label}`), `${label} ${t(`ninja.themes.${mode}`)}`],
        ).join(' '),
        glyph: <ThemeSwatch colors={colors} />,
        ...(kept ? {} : { pro: true }),
        ...(current === choice ? { checked: true } : {}),
        run: () => (kept ? pickTheme(mode as Theme, pick) : themes.onLocked()),
      });
    };
    for (const ct of mode === 'light' ? LIGHT_THEMES : DARK_THEMES) add(ct, themeDisplayName(ct, mode), themeSwatch(ct, mode === 'dark'), ct, ct);
    for (const e of [...teamThemeEntries(), ...customThemeEntries(themes.customThemes)]) {
      if (e.snapshot.mode !== mode) continue;
      const c = e.snapshot.colors;
      add(e.id, e.theme.name, [c['surface-0'], c.accent, c.text].map((x) => x ?? 'transparent'), customChoice(e.id), e.snapshot);
    }
  }
  // The themes on screen first.
  return out.sort((a, b) => Number(!!b.checked) - Number(!!a.checked));
}

export function buildGalleryEntries(
  galleryTemplates: readonly GalleryTemplate[],
  onUse: ((tpl: GalleryTemplate) => void) | undefined,
  t: CommonT,
): PaletteEntry[] {
  if (!onUse || galleryTemplates.length === 0) return [];
  return galleryTemplates.map((tpl) => {
    const label = t('notes:templates.newFrom', { name: tpl.name });
    return {
      id: `gallery:new:${tpl.id}`,
      group: 'new',
      label,
      detail: tpl.summary,
      match: `${label} ${tpl.name} ${tpl.category} ${tpl.tags.join(' ')} ${tpl.features.join(' ')}`,
      icon: ClipboardText,
      run: () => onUse(tpl),
    };
  });
}

let cachedGalleryCatalog: readonly GalleryTemplate[] = [];

export function peekGalleryCatalog(): readonly GalleryTemplate[] {
  return cachedGalleryCatalog;
}

export async function loadGalleryCatalog(): Promise<readonly GalleryTemplate[]> {
  if (cachedGalleryCatalog.length > 0) return cachedGalleryCatalog;
  try {
    cachedGalleryCatalog = (await import('../templates/templateGallery')).GALLERY_TEMPLATES;
  } catch (err) {
    console.warn('[switcher] templates gallery failed to load:', err);
  }
  return cachedGalleryCatalog;
}

export function buildCommandRows(args: {
  commandMode: boolean;
  helpMode: boolean;
  scope: 'tags' | 'folders' | null;
  q: string;
  entries: PaletteEntry[];
  themeEntries: PaletteEntry[];
  galleryEntries?: PaletteEntry[];
  hasLoremRows: boolean;
  /** How much each command was picked on this device (readPicks). */
  learned?: (id: string) => number;
}): Row[] {
  const { commandMode, helpMode, scope, q, entries, themeEntries, galleryEntries = [], hasLoremRows, learned } = args;
  if (scope || helpMode || (!commandMode && !q)) return [];
  // Theme and gallery rows join once two characters are typed, so an empty ">" stays short.
  // Without ">" themes have a group of their own (themeRows).
  const baseEntries = !commandMode && hasLoremRows
    ? entries.filter((e) => e.id !== PREFIX_ENTRY.lorem)
    : entries;
  const withGallery = q.length >= THEMES_MIN && galleryEntries.length ? [...baseEntries, ...galleryEntries] : baseEntries;
  const pool = commandMode && q.length >= THEMES_MIN ? [...withGallery, ...themeEntries] : withGallery;
  const found = rankEntries(pool, q, learned).map(({ entry, m, score }): Row => ({ kind: 'command', entry, m, score }));
  return commandMode ? found : found.slice(0, COMMANDS_LIMIT);
}

// Without ">": the themes that match, in a group of their own, so "theme"
// lists themes and "frost" finds Frost; the header's button lists them all.
export function buildThemeRows(args: {
  mode: SwitcherMode;
  actionsFor: { n: LocalNote; query: string; row: number } | null;
  q: string;
  themeEntries: PaletteEntry[];
  t: CommonT;
}): { themeRows: Row[]; themesAsked: boolean } {
  const { mode, actionsFor, q, themeEntries, t } = args;
  if (mode !== 'jump' || actionsFor || q.length < THEMES_MIN_JUMP) return { themeRows: [], themesAsked: false };
  // The word "theme" counts only when the query starts with it: "the" is
  // the start of a title far more often than of a theme's name.
  const asked = themeWords(t).some((w) => foldForMatch(w).startsWith(foldForMatch(q)) || foldForMatch(q).startsWith(foldForMatch(w)));
  // A name and its mode ("default dark") read once the query has two
  // words; "dark" alone still finds the Mode setting before every dark theme.
  const twoWords = /\s/.test(q.trim());
  const withAliases = (asked && q.length >= THEME_WORD_MIN) || /^default(?:\s|$)/i.test(q)
    || Object.values(FORMER_DEFAULT_NAMES).some((name) => foldForMatch(name) === foldForMatch(q));
  const pool = withAliases ? themeEntries : themeEntries.map((e) => ({ ...e, match: twoWords ? `${e.label} ${e.detail ?? ''}` : undefined }));
  // The word alone ("theme", "themes") asks for the list: all of it.
  const wordOnly = asked && q.length >= THEME_WORD_MIN && !/\s/.test(q.trim());
  const found = rankEntries(pool, q);
  return {
    themeRows: (wordOnly ? found : found.slice(0, THEMES_LIMIT)).map(({ entry, m, score }): Row => ({ kind: 'command', entry, m, score })),
    themesAsked: asked && q.length >= THEME_WORD_MIN,
  };
}

// An empty ">" lists the commands run last first, those still offered.
export function buildRecentCommandRows(
  commandMode: boolean,
  q: string,
  entries: PaletteEntry[],
  themeEntries: PaletteEntry[],
  recentCommands: string[],
  galleryEntries: PaletteEntry[] = [],
): Row[] {
  if (!commandMode || q) return [];
  const byId = new Map([...entries, ...themeEntries, ...galleryEntries].map((e) => [e.id, e]));
  return recentCommands.flatMap((id): Row[] => {
    const entry = byId.get(id);
    return entry ? [{ kind: 'command', entry, m: null }] : [];
  });
}

export function buildSettingRows(
  settingsReady: boolean,
  q: string,
  commandMode: boolean,
  helpMode: boolean,
  scope: 'tags' | 'folders' | null,
  sectionLabels: Map<string, string>,
  small = false,
  trackersVisible = true,
): Row[] {
  if (!settingsReady || !q || scope || helpMode) return [];
  // Settings search groups by section. Here a better name in a later section wins.
  const hits = runSettingsSearch(q, sectionLabels, small, { trackersVisible }).sort((a, b) => settingScore(b) - settingScore(a));
  const limit = commandMode && q.length >= TOP_MIN ? hits.length : SETTINGS_LIMIT;
  return hits.slice(0, limit).map((hit): Row => ({ kind: 'setting', hit }));
}

// Without ">": a command, a theme or a setting whose name is the query
// comes first, so "lock app" runs Lock app on Enter. One whose name only
// starts with the query joins it while no item's title starts with it.
export function buildTopRows(args: {
  mode: SwitcherMode;
  actionsFor: { n: LocalNote; query: string; row: number } | null;
  q: string;
  items: Row[];
  commandRows: Row[];
  tagRows: Row[];
  folderRows: Row[];
  themeRows: Row[];
  settings: Row[];
  titleOf: QuickSwitcherProps['titleOf'];
}): Row[] {
  const { mode, actionsFor, q, items, commandRows, themeRows, settings, titleOf } = args;
  if (mode !== 'jump' || actionsFor || q.length < TOP_MIN) return [];
  const folded = foldForMatch(q);
  const match = textMatcher(q);
  let itemStarts = false;
  for (const row of items) {
    if (row.kind !== 'item' && row.kind !== 'file' && row.kind !== 'markdown') continue;
    const name = row.kind === 'item' ? titleOf(row.n) : row.kind === 'file' ? row.f.name : row.title;
    if (foldForMatch(name.trim()) === folded) return [];
    if (match(name)?.rank === 3) itemStarts = true;
  }
  if (!itemStarts) {
    const filter = [...args.tagRows, ...args.folderRows].find((r) =>
      (r.kind === 'tag' && foldForMatch(r.tag) === folded) || (r.kind === 'folder' && foldForMatch(r.name) === folded));
    if (filter) return [filter];
  }
  // Only the strongest shortcut gets ahead of personal results.
  let best: Row | undefined;
  let score = itemStarts ? 4 : 3;
  for (const row of [...commandRows, ...themeRows, ...settings]) {
    const strength = rowScore(row);
    if (strength > score) {
      best = row;
      score = strength;
    }
  }
  return best ? [best] : [];
}

export function rowScore(row: Row): number {
  if (row.kind === 'setting') return settingScore(row.hit);
  if (row.kind === 'command' || row.kind === 'action') return row.score ?? 0;
  return 0;
}

function settingScore(hit: Extract<Row, { kind: 'setting' }>['hit']): number {
  return hit.tier === 3 ? commandScore(hit, hit.exact) : 0;
}
