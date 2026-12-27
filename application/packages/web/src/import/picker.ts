import { textMatcher } from '../textMatch';
import { IMPORTERS, sourceLabel } from './registry';
import type { ImporterEntry, ImporterGroup, ImporterIcon, ImporterId } from './types';

export type PickerSectionKey = 'notes' | 'tasks' | 'drawings' | 'places' | 'calendar' | 'bookmarks' | 'passwords' | 'authenticators';

/** Structured picker tile identity (`aliasKey` is `null` for direct importer and Webcal cards). */
export interface PickerCardKey {
  importerId: ImporterId | 'webcal';
  aliasKey: string | null;
}

export type PickerCard =
  | {
      kind: 'importer';
      importerId: ImporterId;
      aliasKey: string | null;
      importer: ImporterEntry;
      /** Entry passed to `onPick` (carries the alias's brand `label` when `aliasKey` is set). */
      pickImporter: ImporterEntry;
      label: string;
      fileTypes: string;
      desc: string;
      icon: ImporterIcon;
      guide: string | null;
      /** Settings-search marker override for aliases with their own description (`import.alias.<key>`). */
      aliasSetting: string | null;
      sortKey: string;
      searchKeywords?: string;
    }
  | {
      kind: 'webcal';
      importerId: 'webcal';
      aliasKey: null;
      label: string;
      fileTypes: string;
      desc: string;
      sortKey: string;
    };

export interface PickerGroup {
  key: PickerSectionKey;
  title: string;
  cards: PickerCard[];
}

const SECTION_OF_GROUP: ReadonlyMap<ImporterGroup, PickerSectionKey> = new Map<ImporterGroup, PickerSectionKey>([
  ['notes', 'notes'],
  ['journal', 'notes'],
  ['files', 'notes'],
  ['tasks', 'tasks'],
  ['drawings', 'drawings'],
  ['places', 'places'],
  ['calendar', 'calendar'],
  ['contacts', 'calendar'],
  ['bookmarks', 'bookmarks'],
  ['passwords', 'passwords'],
  ['authenticators', 'authenticators'],
]);

const PICKER_SECTIONS: readonly { key: PickerSectionKey; titleKey: string }[] = [
  { key: 'notes', titleKey: 'shell:tagsRail.notes' },
  { key: 'tasks', titleKey: 'shell:tagsRail.tasks' },
  { key: 'drawings', titleKey: 'shell:tagsRail.drawings' },
  { key: 'places', titleKey: 'importPick.groupPlaces' },
  { key: 'calendar', titleKey: 'importPick.groupCalendar' },
  { key: 'bookmarks', titleKey: 'shell:tagsRail.bookmarks' },
  { key: 'passwords', titleKey: 'shell.tabVault' },
  { key: 'authenticators', titleKey: 'importPick.groupAuthenticators' },
];

const WEBCAL_TYPES = 'webcal://';

/**
 * Build the ordered picker sections and cards from `IMPORTERS` (plus the Webcal
 * card in the Calendar section). Sources are grouped by destination pillar and
 * sorted deterministically within each section; Obsidian appears under Notes
 * for full vaults and under Drawings for standalone canvases.
 */
export function buildPickerGroups(
  t: (key: string) => string,
  importers: readonly ImporterEntry[] = IMPORTERS,
): PickerGroup[] {
  const buckets = new Map<PickerSectionKey, PickerCard[]>(
    PICKER_SECTIONS.map((s) => [s.key, []]),
  );

  for (const imp of importers) {
    if (!imp.group || imp.restore) continue;
    const section = SECTION_OF_GROUP.get(imp.group);
    const bucket = section ? buckets.get(section) : undefined;
    if (!bucket) continue;

    if (imp.icon) {
      bucket.push({
        kind: 'importer',
        importerId: imp.id,
        aliasKey: null,
        importer: imp,
        pickImporter: imp,
        label: sourceLabel(imp, t),
        fileTypes: imp.fileTypes,
        desc: imp.descKey ? t(imp.descKey) : imp.description,
        icon: imp.icon,
        guide: imp.guide,
        aliasSetting: null,
        sortKey: imp.sortKey ?? imp.label.toLowerCase(),
        ...(imp.searchKeywords ? { searchKeywords: imp.searchKeywords } : {}),
      });
    }

    for (const alias of imp.aliases ?? []) {
      bucket.push({
        kind: 'importer',
        importerId: imp.id,
        aliasKey: alias.key,
        importer: imp,
        pickImporter: { ...imp, label: alias.label },
        label: alias.label,
        fileTypes: alias.fileTypes,
        desc: alias.descKey ? t(alias.descKey) : imp.descKey ? t(imp.descKey) : imp.description,
        icon: alias.icon,
        guide: alias.guide !== undefined ? alias.guide : alias.descKey ? null : imp.guide,
        aliasSetting: alias.descKey ? `import.alias.${alias.key}` : null,
        sortKey: alias.sortKey ?? alias.label.toLowerCase(),
      });
    }
  }

  buckets.get('calendar')?.push({
    kind: 'webcal',
    importerId: 'webcal',
    aliasKey: null,
    label: t('webcal.title'),
    fileTypes: WEBCAL_TYPES,
    desc: t('webcal.desc'),
    sortKey: 'webcal',
  });

  return PICKER_SECTIONS.map((s) => {
    const cards = [...(buckets.get(s.key) ?? [])].sort((a, b) =>
      a.sortKey < b.sortKey ? -1 : a.sortKey > b.sortKey ? 1 : 0,
    );
    return { key: s.key, title: t(s.titleKey), cards };
  }).filter((g) => g.cards.length > 0);
}

/**
 * Filter picker groups by a user search query against card label, file
 * extensions, or group heading (so searching `"bookmarks"` retains every
 * browser card in the Bookmarks group).
 */
export function filterPickerCards(
  groups: readonly PickerGroup[],
  query: string,
): PickerGroup[] {
  const match = query.trim() ? textMatcher(query) : null;
  if (!match) return groups.filter((g) => g.cards.length > 0);
  return groups
    .map((g) => ({
      ...g,
      cards: g.cards.filter(
        (c) =>
          Boolean(
            match(c.label) ||
              match(c.fileTypes) ||
              match(g.title) ||
              (c.kind === 'importer' && c.searchKeywords && match(c.searchKeywords)),
          ),
      ),
    }))
    .filter((g) => g.cards.length > 0);
}
