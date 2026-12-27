import { memo, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import type React from 'react';
import { useTranslation } from 'react-i18next';
import type { LocalNote } from './db';
import type { ContextMenuItem } from './ContextMenu';
import type { FolderGroupTree } from './folders';
import { MAX_INDENT_LEVEL } from './folderTreeState';
import { FolderGroupLabelsContext, FolderGroupTreeContext, FolderNamesContext } from './folderNames';
import { resolveGroupBy, type ListPrefs } from './listPrefs';
import type { View } from './views';
import { isDemoMode } from './demo';
import { intlLocale } from './languages';
import { capitalize, monthName, relativeDayName, toLocalIso } from './intlFormat';
import { parseDay } from './localDate';
import { deriveDisplayTitle, editedAtOf, entryDayOf } from './notesViewUtils';
import { CaretDown } from './icons';
import { SETTINGS_EYEBROW } from './ui';
import {
  OTHER_KEY,
  PINNED_KEY,
  REST_KEY,
  SITE_OTHER_KEY,
  SYMBOL_KEY,
  UNFILED_GROUP_KEY,
  VAULT_TYPE_ORDER,
  buildFolderTreeGroups,
  buildGroups,
  folderGroupKey,
  groupBasisFor,
  noteTypeGroupKey,
  orderItemsForGroup,
  pillarTypeOrder,
  siteGroupKey,
  typeGroupModeForView,
  type ListGroup,
} from './listGroups';

export { ListRowDepth } from './folderNames';

/**
 * The group headers of a notes list: the hook every pane calls, the header
 * row, and the fold state behind it. A pane hands its sorted notes in and
 * renders the entries it gets back, so no pane holds a copy of the rules.
 */

// Device-local, like the layout. The demo gets its own key, because `?demo=1`
// runs on the same origin as a real install.
function foldKey(): string {
  return isDemoMode() ? 'privacynotes.demo.listGroupsFolded' : 'privacynotes.listGroupsFolded';
}

function readFolds(): Record<string, string[]> {
  try {
    const raw = JSON.parse(localStorage.getItem(foldKey()) ?? '{}') as unknown;
    return raw && typeof raw === 'object' ? (raw as Record<string, string[]>) : {};
  } catch {
    return {};
  }
}

/** The collapsed groups of one list scope (a view), kept on this device. */
function useGroupFold(scope: string) {
  const [all, setAll] = useState(readFolds);
  const folded = new Set(Array.isArray(all[scope]) ? all[scope] : []);
  /** Takes the next set from the latest one, so two clicks in one frame both count. */
  const update = useCallback(
    (fn: (prev: Set<string>) => Set<string>) => {
      setAll((prev) => {
        const next = fn(new Set(Array.isArray(prev[scope]) ? prev[scope] : []));
        // The other scopes come from storage, not from this copy: one pane can
        // hold two stores (Tasks: its groups and its sections), and a stale
        // copy would put back a fold the other one just changed.
        const out = { ...readFolds(), [scope]: [...next] };
        if (next.size === 0) delete out[scope];
        try {
          localStorage.setItem(foldKey(), JSON.stringify(out));
        } catch {
          // Storage refused (private mode, quota): the fold lasts for this session.
        }
        return out;
      });
    },
    [scope],
  );
  return { folded, update };
}

/** `prev` with `key` flipped: a folded key opens, an open one folds. */
function toggled(prev: ReadonlySet<string>, key: string): Set<string> {
  const next = new Set(prev);
  if (next.has(key)) next.delete(key);
  else next.add(key);
  return next;
}

const TYPE_LABEL_KEYS: Record<string, string> = {
  'type:note': 'shell:tagsRail.notes',
  'type:task': 'shell:tagsRail.tasks',
  'type:drawing': 'shell:tagsRail.drawings',
  'type:vault': 'shell:tagsRail.vault',
  'type:file': 'shell:tagsRail.files',
  'type:journal': 'shell:tagsRail.journals',
  'type:event': 'shell:calendar.kinds.event',
  'type:contact': 'shell:tagsRail.contacts',
  'type:link': 'shell:tagsRail.bookmarks',
  'type:login': 'notes:vaultFilter.logins',
  'type:card': 'notes:vaultFilter.cards',
  'type:ssh-key': 'notes:vaultFilter.keys',
  'type:identity': 'notes:vaultFilter.identities',
  'type:wifi': 'notes:vaultFilter.wifi',
  'type:persona': 'notes:vaultFilter.personas',
  'type:custom': 'notes:vaultFilter.custom',
  'type:image': 'notes:settings.imagesLabel',
  'type:audio': 'shell:filesList.filterAudio',
  'type:document': 'shell:filesList.filterFiles',
  'type:other': 'notes:listGroups.other',
};

/** The words on a header. Month, year, today and yesterday come from Intl in
 *  the app language, so no catalog carries them. */
function groupLabel(
  key: string,
  t: (k: string) => string,
  folderNames: ReadonlyMap<string, string>,
  folderTree: FolderGroupTree | undefined,
  grid: boolean,
): { label: string; title?: string } {
  const loc = intlLocale();
  if (key === PINNED_KEY) return { label: t('shell:tagsRail.pinned') };
  if (key.startsWith('type:')) return { label: t(TYPE_LABEL_KEYS[key] ?? 'notes:listGroups.other') };
  if (key === UNFILED_GROUP_KEY) return { label: t('shell:folders.unfiled') };
  if (key.startsWith('f:')) {
    const id = key.slice(2);
    const node = folderTree?.nodes.get(id);
    if (node) {
      if (grid) return { label: node.pathLabel };
      return {
        label: node.name,
        title: node.pathLabel !== node.name ? node.pathLabel : undefined,
      };
    }
    return { label: folderNames.get(id) ?? t('shell:folders.unfiled') };
  }
  if (key === SITE_OTHER_KEY) return { label: t('notes:listGroups.other') };
  if (key.startsWith('site:')) return { label: key.slice(5) };
  if (key === 'today' || key === 'yesterday') return { label: capitalize(relativeDayName(key === 'today' ? 0 : -1), loc) };
  if (key === 'prev7') return { label: t('notes:listGroups.previous7Days') };
  if (key === 'prev30') return { label: t('notes:listGroups.previous30Days') };
  if (key.startsWith('m:')) {
    const [y, m] = key.slice(2).split('-').map(Number);
    return { label: capitalize(monthName(y!, m! - 1), loc) };
  }
  if (key.startsWith('y:')) return { label: key.slice(2) };
  if (key === OTHER_KEY || key === REST_KEY) return { label: t('notes:listGroups.other') };
  if (key === SYMBOL_KEY) return { label: '#' };
  return { label: key.startsWith('l:') ? key.slice(2) : key };
}

const ListGroupHeader = memo(function ListGroupHeader({
  label,
  title,
  count,
  collapsed,
  foldable,
  grid,
  first = false,
  depth = 0,
  as = 'li',
  onToggle,
  onContextMenu,
}: {
  label: string;
  /** Full folder path tooltip when an indented list header shows only the leaf name. */
  title?: string;
  /** Count shown on the end edge, or null to omit (an expanded empty parent folder). */
  count: number | null;
  collapsed: boolean;
  /** False in selection mode, where every item stays on screen. */
  foldable: boolean;
  grid: boolean;
  /** True for the first group in the list (omits the top section hairline). */
  first?: boolean;
  /** Nesting depth for hierarchical Group by Folder in list view (0 = flush). */
  depth?: number;
  /** `'div'` for panes whose list container is a `div` (Files); `'li'` for `ul` panes. */
  as?: 'li' | 'div';
  onToggle: (e: React.MouseEvent) => void;
  onContextMenu?: (e: React.MouseEvent) => void;
}) {
  const Tag = as;
  const treeDepth = !grid && depth > 0 ? Math.min(depth, MAX_INDENT_LEVEL) : 0;
  return (
    // No data-item-id: the list keys and the tab middle-click skip a header.
    <Tag
      data-tree-depth={treeDepth > 0 ? treeDepth : undefined}
      style={treeDepth > 0 ? ({ '--pn-tree-depth': treeDepth } as React.CSSProperties) : undefined}
      // The grid pads its scroll box by 16 px and a sticky item stops at that
      // padding, so in the grid the header reaches up through it (-top-4 with
      // pt-4): tiles never show above it. -mt-3 takes back the grid's gap-3
      // and no more, so the header's box never covers the tile above it.
      // In list view, non-first root groups get a hairline and top room;
      // nested folder headers omit mt-2 so vertical tree guide lines stay unbroken.
      className={`pn-list-group sticky z-10 bg-surface-1 ${
        grid
          ? 'col-span-full -top-4 -mt-3 pt-4'
          : `top-0 border-b border-divider/50${
              first
                ? ''
                : treeDepth > 0
                  ? ' border-t border-divider/35'
                  : ' mt-2 pt-1.5 border-t border-divider/60'
            }`
      }`}
      onContextMenu={foldable ? onContextMenu : undefined}
    >
      <button
        type="button"
        title={title}
        onClick={foldable ? onToggle : undefined}
        aria-expanded={foldable ? !collapsed : undefined}
        aria-disabled={foldable ? undefined : true}
        className={`w-full flex items-center gap-1.5 text-start select-none ${
          grid
            ? 'py-1.5 text-small font-semibold text-pn-muted'
            : `px-4 py-1.5 ${SETTINGS_EYEBROW} !text-pn-muted`
        } ${foldable ? 'cursor-pointer hover:!text-pn' : 'cursor-default'}`}
      >
        <CaretDown
          aria-hidden="true"
          className={`shrink-0 transition-transform ${foldable ? '' : 'opacity-40'} ${collapsed ? '-rotate-90 rtl:rotate-90' : ''}`}
        />
        <span className="min-w-0 truncate" dir="auto">{label}</span>
        {count !== null && (
          <span className="ms-auto shrink-0 font-normal normal-case tracking-normal tabular-nums">{count}</span>
        )}
      </button>
    </Tag>
  );
});

/** One line of a grouped item list: a header, or an item with its index in the source array. */
export type ItemGroupEntry<T> =
  | { kind: 'header'; group: ListGroup; collapsed: boolean }
  | { kind: 'item'; item: T; index: number; depth?: number };

/** One line of a grouped notes list: a header, a note, or a tracker gap. */
export type ListEntry =
  | { kind: 'header'; group: ListGroup; collapsed: boolean }
  | { kind: 'note'; note: LocalNote; depth?: number }
  /** The days between two entries while a tracker is in focus in Journals;
   *  `longest` marks the widest gap of the list. */
  | { kind: 'gap'; days: number; longest: boolean; key: string };

/** The collator `compareNotes` sorts titles with, so a letter group never cuts a run in two. */
const titleCollator = new Intl.Collator(undefined, { sensitivity: 'base', numeric: true });

/** Today's local date, renewed at local midnight, when the window comes
 *  back (a sleeping machine fires no timer on time), and once a minute, so a
 *  list left open overnight moves "Today" items to "Yesterday". The minute
 *  check is for Android: its WebView freezes background timers and the timer
 *  clock stops in deep sleep, so the midnight timer can fire hours late. */
export function useToday(): string {
  const [today, setToday] = useState(() => toLocalIso(new Date()));
  useEffect(() => {
    const check = () => setToday(toLocalIso(new Date()));
    const now = new Date();
    const midnight = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
    const timer = window.setTimeout(check, midnight.getTime() - now.getTime() + 1000);
    const minute = window.setInterval(check, 60_000);
    window.addEventListener('focus', check);
    document.addEventListener('visibilitychange', check);
    return () => {
      window.clearTimeout(timer);
      window.clearInterval(minute);
      window.removeEventListener('focus', check);
      document.removeEventListener('visibilitychange', check);
    };
  }, [today]);
  return today;
}

/**
 * The grouped form of any sorted item list, or null entries when it needs no
 * headers: during a search, or when `showGroups` is off / sorting by size and
 * the list does not mix pinned and unpinned items. Selection mode ignores the
 * fold, so a bulk action never reaches an item that is not on screen.
 */
export function useItemGroups<T>({
  items,
  idOf,
  dateOf,
  titleOf,
  typeOf,
  folderOf,
  siteOf,
  isPinned,
  hidesTitle,
  listPrefs,
  search,
  scope,
  view,
  selectionMode,
  selectedId,
  onContextMenu,
  as = 'li',
}: {
  items: readonly T[];
  idOf: (item: T) => string;
  dateOf: (item: T) => Date;
  titleOf: (item: T) => string;
  /** Type group key for multi-type lists; omit for single-type lists. */
  typeOf?: (item: T) => string;
  /** Folder group key (`'f:<id>'` or `'f:unfiled'`). */
  folderOf?: (item: T) => string;
  /** Website group key (`'site:<domain>'` or `'site:other'`). */
  siteOf?: (item: T) => string;
  isPinned: (item: T) => boolean;
  hidesTitle: (item: T) => boolean;
  listPrefs: ListPrefs;
  search: string;
  /** The fold scope, one per view. */
  scope: string;
  /** View key used to resolve allowed grouping options. */
  view?: View;
  selectionMode: boolean;
  selectedId: string | null;
  onContextMenu?: (e: React.MouseEvent, items: ContextMenuItem[]) => void;
  as?: 'li' | 'div';
}) {
  const { t } = useTranslation('notes');
  const folderGroupLabels = useContext(FolderGroupLabelsContext);
  const folderGroupTree = useContext(FolderGroupTreeContext);
  const fallbackFolderNames = useContext(FolderNamesContext);
  const folderNames = folderGroupLabels.size > 0 ? folderGroupLabels : fallbackFolderNames;
  const today = useToday();
  const searching = search.trim().length > 0;
  const rawBasis = !searching ? groupBasisFor(resolveGroupBy(listPrefs), view) : null;
  const basis =
    rawBasis === 'type' && !typeOf
      ? null
      : rawBasis === 'folder' && !folderOf
        ? null
        : rawBasis === 'site' && !siteOf
          ? null
          : rawBasis;
  const accessors = useRef({ idOf, dateOf, titleOf, typeOf, folderOf, siteOf, isPinned, hidesTitle });
  accessors.current = { idOf, dateOf, titleOf, typeOf, folderOf, siteOf, isPinned, hidesTitle };
  const groups = useMemo(() => {
    if (searching) return null;
    const built = buildGroups(items, {
      basis,
      now: parseDay(today),
      dateOf: (item) => accessors.current.dateOf(item),
      titleOf: (item) => accessors.current.titleOf(item),
      typeOf: typeOf ? (item) => accessors.current.typeOf!(item) : undefined,
      folderOf: folderOf ? (item) => accessors.current.folderOf!(item) : undefined,
      siteOf: siteOf ? (item) => accessors.current.siteOf!(item) : undefined,
      isPinned: (item) => accessors.current.isPinned(item),
      hidesTitle: (item) => accessors.current.hidesTitle(item),
      collator: titleCollator,
    });
    if (built.length === 0) return null;
    if (basis === 'folder' && folderGroupTree.nodes.size > 0) {
      return buildFolderTreeGroups(built, folderGroupTree);
    }
    return built;
  }, [searching, basis, Boolean(typeOf), Boolean(folderOf), Boolean(siteOf), items, listPrefs.sortField, today, folderNames, folderGroupTree]);

  const fold = useGroupFold(scope);
  const foldedKey = [...fold.folded].join('\n');
  const entries = useMemo((): ItemGroupEntry<T>[] | null => {
    if (!groups) return null;
    const byKey = new Map(groups.map((g) => [g.key, g]));
    const isHiddenByAncestor = (g: ListGroup): boolean => {
      if (selectionMode) return false;
      let parent = g.parentKey ?? null;
      while (parent) {
        if (fold.folded.has(parent)) return true;
        parent = byKey.get(parent)?.parentKey ?? null;
      }
      return false;
    };
    const out: ItemGroupEntry<T>[] = [];
    for (const group of groups) {
      if (isHiddenByAncestor(group)) continue;
      const collapsed = !selectionMode && fold.folded.has(group.key);
      out.push({ kind: 'header', group, collapsed });
      if (!collapsed && group.count > 0) {
        const depth = group.depth ?? 0;
        for (let i = group.start; i < group.start + group.count; i++) {
          out.push({ kind: 'item', item: items[i]!, index: i, depth });
        }
      }
    }
    return out;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [groups, foldedKey, selectionMode, items]);

  // Opening an item that sits in a collapsed group (or under a collapsed parent
  // folder) expands the whole ancestor path, so the open row is always on screen.
  const foldRef = useRef({ groups, fold, items });
  foldRef.current = { groups, fold, items };
  const active = groups !== null;
  useEffect(() => {
    const { groups: gs, fold: f, items: all } = foldRef.current;
    if (!selectedId || !gs) return;
    const index = all.findIndex((item) => accessors.current.idOf(item) === selectedId);
    const group = gs.find((g) => g.count > 0 && index >= g.start && index < g.start + g.count);
    if (!group) return;
    const byKey = new Map(gs.map((g) => [g.key, g]));
    const toOpen: string[] = [];
    let cur: ListGroup | undefined = group;
    while (cur) {
      if (f.folded.has(cur.key)) toOpen.push(cur.key);
      cur = cur.parentKey ? byKey.get(cur.parentKey) : undefined;
    }
    if (toOpen.length > 0) {
      f.update((prev) => {
        const next = new Set(prev);
        for (const k of toOpen) next.delete(k);
        return next;
      });
    }
  }, [selectedId, basis, active]);

  const header = (entry: { kind: 'header'; group: ListGroup; collapsed: boolean }, grid: boolean) => {
    const { group, collapsed } = entry;
    const groupKeys = groups ? groups.map((g) => g.key) : [];
    const first = !!groups && groups.length > 0 && groups[0]!.key === group.key && groups[0]!.start === group.start;
    const { label, title } = groupLabel(group.key, t, folderNames, basis === 'folder' ? folderGroupTree : undefined, grid);
    const displayCount = collapsed
      ? (group.subtreeCount ?? group.count)
      : group.count > 0
        ? group.count
        : null;
    return (
      <ListGroupHeader
        key={`h:${group.key}:${group.start}`}
        label={label}
        title={title}
        count={displayCount}
        collapsed={collapsed}
        foldable={!selectionMode}
        grid={grid}
        first={first}
        depth={group.depth ?? 0}
        as={as}
        onToggle={(e) =>
          fold.update((prev) => {
            // Alt-click works as on a macOS disclosure triangle: every group
            // takes the state the clicked one moves to.
            if (e.altKey && groupKeys.length > 1) {
              return prev.has(group.key) ? new Set() : new Set(groupKeys);
            }
            return toggled(prev, group.key);
          })
        }
        onContextMenu={
          onContextMenu && groupKeys.length > 1
            ? (e) =>
                onContextMenu(e, [
                  { label: t('listGroups.collapseAll'), onSelect: () => fold.update(() => new Set(groupKeys)) },
                  { label: t('listGroups.expandAll'), onSelect: () => fold.update(() => new Set()) },
                ])
            : undefined
        }
      />
    );
  };

  // The list draws a Pinned header, so every pinned row sits under it and a
  // pin on the row would only repeat the header (ui-patterns.md section 224).
  const pinnedGroup = groups?.some((g) => g.key === PINNED_KEY) ?? false;
  return { entries, header, pinnedGroup };
}

/**
 * The top-level sections of a list, above its groups (Tasks in list view,
 * Files in list and grid). Each heading folds like a group header, in the
 * same store under its own scope, so "Collapse all groups" never folds a section.
 */
export function useSectionFold(scope: string, disabled: boolean) {
  const fold = useGroupFold(scope);
  const isFolded = (key: string) => !disabled && fold.folded.has(key);
  const header = (key: string, label: string, count: number, first: boolean, grid = false) => (
    <ListGroupHeader
      label={label}
      count={count}
      collapsed={isFolded(key)}
      foldable={!disabled}
      grid={grid}
      first={first}
      as="div"
      onToggle={() => fold.update((prev) => toggled(prev, key))}
    />
  );
  return { isFolded, header };
}

/**
 * The grouped form of a sorted notes list (`LocalNote[]`), built over
 * `useItemGroups` so every note-based list shares one set of rules.
 */
/** The date a note reads for Date grouping (shared by ordering and header building). */
function noteDateForGroup(n: LocalNote, sortField: ListPrefs['sortField'], entryDays: boolean): Date {
  if (entryDays && n.type === 'journal') return parseDay(entryDayOf(n));
  return new Date(sortField === 'created' ? n.createdAt : editedAtOf(n));
}

/**
 * Order a sorted `LocalNote[]` list into the active `GroupBy` buckets while
 * preserving the user's chosen `Sort by` inside every bucket.
 */
export function orderNotesForGroup(
  sorted: readonly LocalNote[],
  o: {
    view: View;
    listPrefs: ListPrefs;
    now: Date;
    isGated: (n: LocalNote) => boolean;
    viewOrder?: readonly View[];
    folderNames: ReadonlyMap<string, string>;
    folderTree?: FolderGroupTree;
  },
): LocalNote[] {
  const basis = groupBasisFor(resolveGroupBy(o.listPrefs), o.view);
  const rawMode = typeGroupModeForView(o.view);
  const typeMode = rawMode === 'pillar' || rawMode === 'vault' ? rawMode : null;
  const entryDays = o.view === 'journal';
  return orderItemsForGroup(sorted, {
    basis,
    sortField: o.listPrefs.sortField,
    sortDir: o.listPrefs.sortDir,
    now: o.now,
    isPinned: (n) => n.starred === 1,
    dateOf: (n) => noteDateForGroup(n, o.listPrefs.sortField, entryDays),
    titleOf: (n) => deriveDisplayTitle(n, o.isGated(n)),
    // `deriveDisplayTitle(n, true)` never reads a gated body: it returns the
    // stored title or the generic stand-in ("Untitled"), so grouping by its
    // first letter leaks nothing and keeps "Untitled" in U instead of "#".
    hidesTitle: () => false,
    typeOf: typeMode ? (n) => noteTypeGroupKey(n.type, typeMode) : undefined,
    typeOrder:
      typeMode === 'vault'
        ? VAULT_TYPE_ORDER
        : typeMode === 'pillar'
          ? pillarTypeOrder(o.viewOrder, o.view === 'tasks' ? 'type:task' : undefined)
          : undefined,
    folderOf: (n) => folderGroupKey(n.folderId, o.folderNames),
    folderNames: o.folderNames,
    folderTree: o.folderTree,
    siteOf: o.view === 'bookmarks' ? (n) => siteGroupKey(n.body, o.isGated(n)) : undefined,
    collator: titleCollator,
  });
}

export function useListGroups({
  notes,
  listPrefs,
  search,
  scope,
  view,
  selectionMode,
  selectedId,
  isNoteLocked,
  onContextMenu,
}: {
  /** The list as ordered by `compareNotes` and `orderNotesForGroup`. */
  notes: LocalNote[];
  listPrefs: ListPrefs;
  search: string;
  /** The fold scope, one per view. */
  scope: string;
  /** Active view, used to pick the supported grouping options and date/type rules. */
  view: View;
  selectionMode: boolean;
  selectedId: string | null;
  isNoteLocked: (n: LocalNote) => boolean;
  onContextMenu?: (e: React.MouseEvent, items: ContextMenuItem[]) => void;
}) {
  const folderGroupLabels = useContext(FolderGroupLabelsContext);
  const fallbackFolderNames = useContext(FolderNamesContext);
  const folderNames = folderGroupLabels.size > 0 ? folderGroupLabels : fallbackFolderNames;
  const entryDays = view === 'journal';
  const rawMode = typeGroupModeForView(view);
  const typeMode = rawMode === 'pillar' || rawMode === 'vault' ? rawMode : null;
  const gatedRef = useRef(isNoteLocked);
  gatedRef.current = isNoteLocked;
  const grouped = useItemGroups<LocalNote>({
    items: notes,
    idOf: (n) => n.id,
    dateOf: (n) => noteDateForGroup(n, listPrefs.sortField, entryDays),
    titleOf: (n) => deriveDisplayTitle(n, gatedRef.current(n)),
    typeOf: typeMode ? (n) => noteTypeGroupKey(n.type, typeMode) : undefined,
    folderOf: (n) => folderGroupKey(n.folderId, folderNames),
    siteOf: view === 'bookmarks' ? (n) => siteGroupKey(n.body, gatedRef.current(n)) : undefined,
    isPinned: (n) => n.starred === 1,
    hidesTitle: () => false,
    listPrefs,
    search,
    scope,
    view,
    selectionMode,
    selectedId,
    onContextMenu,
    as: 'li',
  });
  const entries = useMemo((): ListEntry[] | null => {
    if (!grouped.entries) return null;
    return grouped.entries.map((e): ListEntry =>
      e.kind === 'header' ? e : { kind: 'note', note: e.item, depth: e.depth },
    );
  }, [grouped.entries]);
  return { entries, header: grouped.header, pinnedGroup: grouped.pinnedGroup };
}
