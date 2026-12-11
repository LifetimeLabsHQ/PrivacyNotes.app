import type { LocalNote } from '../db';
import type { PaletteEntry } from '../commandPalette';
import type { SwitcherMode } from '../switcherQuery';
import type { CustomSnapshot, Theme, ThemeChoice } from '../theme';
import type { CommonT, QuickSwitcherProps, Row } from './types';
import { COMMANDS_LIMIT, PREFIX_ENTRY, SETTINGS_LIMIT, THEMES_LIMIT, THEMES_MIN, THEMES_MIN_JUMP, THEME_WORD_MIN, TOP_LIMIT, TOP_MIN } from './types';
import { ThemeSwatch, themeWords } from './parts';
import { FOLDER_PREFIX, HELP_PREFIX, TAG_PREFIX } from '../switcherQuery';
import { foldForMatch, textMatcher } from '../textMatch';
import { BookOpenText, Folder, Hash } from '../icons';
import { matchEntries } from '../commandPalette';
import { runSettingsSearch } from '../settingsSearch/SettingsSearchResults';
import { SECTIONS_IN_FEATURES } from '../ninjaFeatures';
import { DARK_THEMES, LIGHT_THEMES, THEME_DISPLAY_NAME, customChoice, isFreeTheme, themeSwatch } from '../theme';
import { customThemeEntries, teamThemeEntries } from '../customThemeUI';

// Read once per open: the list is what the app could run when it opened.
// The switcher's own entry is left out, since it is already open.
// Two of the switcher's own: they type a prefix and keep it open, so the
// command list also teaches "#" and "/".
export function buildBaseEntries(
  commands: QuickSwitcherProps['commands'],
  filters: QuickSwitcherProps['filters'],
  t: CommonT,
): PaletteEntry[] {
  return [
    ...commands().filter((e) => e.id !== 'cmd:quickSwitcher'),
    { id: PREFIX_ENTRY.help, group: 'goTo', label: t('quickSwitcher.searchHelp'), keys: HELP_PREFIX, icon: BookOpenText, run: () => {} } satisfies PaletteEntry,
    ...(filters
      ? [
          { id: PREFIX_ENTRY.tags, group: 'goTo', label: t('quickSwitcher.goToTag'), keys: TAG_PREFIX, icon: Hash, run: () => {} } satisfies PaletteEntry,
          ...(filters.folders.length
            ? [{ id: PREFIX_ENTRY.folders, group: 'goTo', label: t('quickSwitcher.goToFolder'), keys: FOLDER_PREFIX, icon: Folder, run: () => {} } satisfies PaletteEntry]
            : []),
          { id: PREFIX_ENTRY.newTag, group: 'new', label: t('shell:tagsRail.createTag'), icon: Hash, run: () => {} } satisfies PaletteEntry,
          { id: PREFIX_ENTRY.newFolder, group: 'new', label: t('shell:folders.new'), icon: Folder, run: () => {} } satisfies PaletteEntry,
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
        match: [...words.map((w) => `${w} ${name}`), `${name} ${t(`ninja.themes.${mode}`)}`].join(' '),
        glyph: <ThemeSwatch colors={colors} />,
        ...(kept ? {} : { pro: true }),
        ...(current === choice ? { checked: true } : {}),
        run: () => (kept ? pickTheme(mode as Theme, pick) : themes.onLocked()),
      });
    };
    for (const ct of mode === 'light' ? LIGHT_THEMES : DARK_THEMES) add(ct, THEME_DISPLAY_NAME[ct], themeSwatch(ct, mode === 'dark'), ct, ct);
    for (const e of [...teamThemeEntries(), ...customThemeEntries(themes.customThemes)]) {
      if (e.snapshot.mode !== mode) continue;
      const c = e.snapshot.colors;
      add(e.id, e.theme.name, [c['surface-0'], c.accent, c.text].map((x) => x ?? 'transparent'), customChoice(e.id), e.snapshot);
    }
  }
  // The themes on screen first.
  return out.sort((a, b) => Number(!!b.checked) - Number(!!a.checked));
}

export function buildCommandRows(args: {
  commandMode: boolean;
  helpMode: boolean;
  scope: 'tags' | 'folders' | null;
  q: string;
  entries: PaletteEntry[];
  themeEntries: PaletteEntry[];
  hasLoremRows: boolean;
  /** How much each command was picked on this device (readPicks). */
  learned?: (id: string) => number;
}): Row[] {
  const { commandMode, helpMode, scope, q, entries, themeEntries, hasLoremRows, learned } = args;
  if (scope || helpMode || (!commandMode && !q)) return [];
  const match = q ? textMatcher(q) : null;
  // Theme rows in ">" past two characters, so an empty ">" stays short.
  // Without ">" they have a group of their own (themeRows).
  const baseEntries = !commandMode && hasLoremRows
    ? entries.filter((e) => e.id !== PREFIX_ENTRY.lorem)
    : entries;
  const pool = commandMode && q.length >= THEMES_MIN ? [...baseEntries, ...themeEntries] : baseEntries;
  const found = matchEntries(pool, q, learned).map((entry): Row => ({ kind: 'command', entry, m: match?.(entry.label) }));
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
  const match = textMatcher(q);
  // The word "theme" counts only when the query starts with it: "the" is
  // the start of a title far more often than of a theme's name.
  const asked = themeWords(t).some((w) => foldForMatch(w).startsWith(foldForMatch(q)) || foldForMatch(q).startsWith(foldForMatch(w)));
  // A name and its mode ("default dark") read once the query has two
  // words; "dark" alone still finds the Mode setting before every dark theme.
  const twoWords = /\s/.test(q.trim());
  const pool = asked && q.length >= THEME_WORD_MIN ? themeEntries : themeEntries.map((e) => ({ ...e, match: twoWords ? `${e.label} ${e.detail ?? ''}` : undefined }));
  // The word alone ("theme", "themes") asks for the list: all of it.
  const wordOnly = asked && q.length >= THEME_WORD_MIN && !/\s/.test(q.trim());
  const found = matchEntries(pool, q);
  return {
    themeRows: (wordOnly ? found : found.slice(0, THEMES_LIMIT)).map((entry): Row => ({ kind: 'command', entry, m: match(entry.label) })),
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
): Row[] {
  if (!commandMode || q) return [];
  const byId = new Map([...entries, ...themeEntries].map((e) => [e.id, e]));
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
): Row[] {
  if (!settingsReady || !q || scope || helpMode) return [];
  return commandMode
    // In ">", the settings sections by name ("> stats"), each once.
    ? runSettingsSearch(q, sectionLabels)
        .filter((hit) => hit.entry.isSection && !SECTIONS_IN_FEATURES.has(hit.entry.id))
        .map((hit): Row => ({ kind: 'setting', hit }))
    : runSettingsSearch(q, sectionLabels).slice(0, SETTINGS_LIMIT).map((hit): Row => ({ kind: 'setting', hit }));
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
  themeRows: Row[];
  settings: Row[];
  titleOf: QuickSwitcherProps['titleOf'];
}): Row[] {
  const { mode, actionsFor, q, items, commandRows, themeRows, settings, titleOf } = args;
  if (mode !== 'jump' || actionsFor || q.length < TOP_MIN) return [];
  const folded = foldForMatch(q);
  const match = textMatcher(q);
  const itemStarts = items.some((r) => r.kind === 'item' && match(titleOf(r.n))?.rank === 3);
  const hits: { row: Row; exact: boolean }[] = [];
  for (const row of [...commandRows, ...themeRows]) {
    if (row.kind !== 'command' || match(row.entry.label)?.rank !== 3) continue;
    const exact = foldForMatch(row.entry.label) === folded;
    if (exact || !itemStarts) hits.push({ row, exact });
  }
  const named = new Set(hits.map((h) => (h.row.kind === 'command' ? foldForMatch(h.row.entry.label) : '')));
  for (const row of settings) {
    if (row.kind !== 'setting' || row.hit.tier !== 3 || row.hit.rank !== 3 || named.has(foldForMatch(row.hit.label))) continue;
    if (row.hit.exact || !itemStarts) hits.push({ row, exact: row.hit.exact });
  }
  return hits.sort((a, b) => Number(b.exact) - Number(a.exact)).slice(0, TOP_LIMIT).map((h) => h.row);
}
