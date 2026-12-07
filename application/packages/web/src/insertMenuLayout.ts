/**
 * Pure grouping, balanced two-column layout, search filtering, and recent-item
 * resolution for the '+' insert menu (`ToolbarInsertMenu.tsx`).
 */
import type { FormatBarGroup } from './formatBar';
import { FORMAT_BAR_SEARCH_KEYWORDS } from './formatBarItems';

export const INSERT_RECENT_KEY = 'privacynotes.insert.recent';
export const INSERT_GROUP_KEY = 'privacynotes.insert.group';
export const INSERT_RECENT_MAX = 3;

const VALID_GROUPS: ReadonlySet<string> = new Set(['all', 'format', 'insert', 'blocks', 'notation']);

/** Read the last selected phone insert-menu category tab on this device. */
export function readInsertGroup(): 'all' | FormatBarGroup {
  try {
    const raw = localStorage.getItem(INSERT_GROUP_KEY);
    return raw && VALID_GROUPS.has(raw) ? (raw as 'all' | FormatBarGroup) : 'all';
  } catch {
    return 'all';
  }
}

/** Remember the selected phone insert-menu category tab on this device. */
export function writeInsertGroup(group: 'all' | FormatBarGroup): void {
  try {
    localStorage.setItem(INSERT_GROUP_KEY, group);
  } catch {
    /* private window or blocked storage */
  }
}

/** Minimum item count before desktop/tablet expands into two balanced columns. */
export const INSERT_TWO_COL_MIN_ITEMS = 9;

export type InsertMenuEntry = {
  key: string;
  group: FormatBarGroup;
  label: string;
  hint: string | null;
  disabled?: boolean;
};

export type InsertMenuSection<T extends InsertMenuEntry> = {
  group: FormatBarGroup;
  items: T[];
};

/** Group items into contiguous sections while preserving the person's saved order. */
export function groupInsertItems<T extends InsertMenuEntry>(items: readonly T[]): InsertMenuSection<T>[] {
  const sections: InsertMenuSection<T>[] = [];
  for (const item of items) {
    const prev = sections.at(-1);
    if (prev && prev.group === item.group) {
      prev.items.push(item);
    } else {
      sections.push({ group: item.group, items: [item] });
    }
  }
  return sections;
}

/**
 * Split ordered sections across two columns without breaking any group apart,
 * minimizing the height imbalance (items + 1 header row per group).
 */
export function splitInsertColumns<T extends InsertMenuEntry>(
  sections: readonly InsertMenuSection<T>[],
): { left: InsertMenuSection<T>[]; right: InsertMenuSection<T>[] } {
  if (sections.length <= 1) {
    return { left: [...sections], right: [] };
  }
  const weight = (s: InsertMenuSection<T>) => s.items.length + 1;
  const total = sections.reduce((sum, s) => sum + weight(s), 0);
  let bestSplit = 1;
  let bestDiff = Infinity;
  let leftWeight = 0;
  for (let i = 1; i < sections.length; i++) {
    leftWeight += weight(sections[i - 1]!);
    const diff = Math.abs(leftWeight - (total - leftWeight));
    if (diff < bestDiff) {
      bestDiff = diff;
      bestSplit = i;
    }
  }
  return {
    left: sections.slice(0, bestSplit),
    right: sections.slice(bestSplit),
  };
}

/** Filter insert menu items by search query (across label, hint, key, and aliases) and optional group tab. */
export function filterInsertItems<T extends InsertMenuEntry>(
  items: readonly T[],
  rawQuery: string,
  groupFilter: 'all' | FormatBarGroup = 'all',
): T[] {
  const query = rawQuery.trim().toLowerCase();
  const tokens = query ? query.split(/\s+/).filter(Boolean) : [];
  return items.filter((item) => {
    if (!query && groupFilter !== 'all' && item.group !== groupFilter) return false;
    if (tokens.length === 0) return true;
    const haystack = [
      item.label,
      item.key,
      item.hint ?? '',
      FORMAT_BAR_SEARCH_KEYWORDS[item.key] ?? '',
    ]
      .join(' ')
      .toLowerCase();
    return tokens.every((tok) => haystack.includes(tok));
  });
}

/** Resolve stored recent keys into currently available, enabled insert menu items. */
export function resolveRecentInsertItems<T extends InsertMenuEntry>(
  items: readonly T[],
  recentKeys: readonly string[],
  max = INSERT_RECENT_MAX,
): T[] {
  if (recentKeys.length === 0) return [];
  const byKey = new Map(items.map((item) => [item.key, item]));
  const result: T[] = [];
  for (const key of recentKeys) {
    const found = byKey.get(key);
    if (found && !found.disabled) {
      result.push(found);
      if (result.length >= max) break;
    }
  }
  return result;
}
