/**
 * The items a Smart View lists, through the list's own search over the pool
 * of the pillar it opens. Read by the sidebar rows, the Home widget and the
 * editor, which all load after boot.
 */
import type { LocalNote } from './db';
import { toLocalIso } from './intlFormat';
import { resolvePrefs, viewToPillar, type ListPrefs, type ListPrefsStore } from './listPrefs';
import { itemsDatedAs } from './notesViewUtils/calendarIndex';
import { isHealthOnlyJournal } from './notesViewUtils/journalDates';
import { compareNotes, filterNotesByListSearch } from './notesViewUtils/listSearchAndSort';
import { inSection } from './sectionLock';
import type { SmartViewDraft, SmartViewScope } from './smartViews';
import { VIEW_NOTE_TYPES, type View } from './views';

/** What a view's count reads: the store's items and the list's own rules. */
export interface SmartViewContext {
  notes: readonly LocalNote[];
  /** Sections behind a shut lock: nothing of theirs counts. */
  shutViews?: ReadonlySet<View>;
  /** The open space; every item while Spaces is off. */
  inSpace?: (n: LocalNote) => boolean;
  isGated: (n: LocalNote) => boolean;
  listPrefs: Pick<ListPrefs, 'showLocked' | 'showProtected'> & Partial<ListPrefs>;
  /** Every pillar's list settings: a view reads its own pillar's, never the open list's. */
  listPrefsStore?: ListPrefsStore;
  /** The types the All options menu leaves out of All. */
  hiddenTypesInAll?: ReadonlySet<string>;
  folderPaths?: ReadonlyMap<string, string>;
}

export type SmartViewQuery = Pick<SmartViewDraft, 'query' | 'scopeView' | 'sortField' | 'sortDir'>;

/** The list settings of the pillar a view opens. */
function prefsOf(scope: SmartViewScope, ctx: SmartViewContext): SmartViewContext['listPrefs'] {
  return ctx.listPrefsStore ? resolvePrefs(ctx.listPrefsStore, viewToPillar(scope)) : ctx.listPrefs;
}

/** The items the pillar a view opens lists while searched (useDisplayNotes reads the same). */
function poolOf(scope: SmartViewScope, ctx: SmartViewContext, listPrefs: SmartViewContext['listPrefs']): LocalNote[] {
  const types = VIEW_NOTE_TYPES[scope];
  const { shutViews, inSpace, hiddenTypesInAll } = ctx;
  return ctx.notes.filter((n) => {
    if (n.trashed === 1 || n.type === 'template') return false;
    if (shutViews?.size && inSection(n, shutViews)) return false;
    if (inSpace && !inSpace(n)) return false;
    // A search of All finds archived items; Archive lists only them.
    if (scope === 'archive' ? n.archived !== 1 : scope !== 'home' && n.archived === 1) return false;
    if (scope === 'starred' && n.starred !== 1) return false;
    if (types && !types.includes(n.type)) return false;
    if (scope === 'home' && hiddenTypesInAll?.has(n.type)) return false;
    if (n.type === 'journal' && !ctx.isGated(n) && isHealthOnlyJournal(n)) return false;
    if (!listPrefs.showLocked && n.locked === 1) return false;
    return listPrefs.showProtected || n.pinProtected !== 1;
  });
}

/** The items a view lists, in the order the list shows them (its own sort, when it has one). */
export function evaluateSmartViewNotes(sv: SmartViewQuery, ctx: SmartViewContext, unordered = false): LocalNote[] {
  const query = sv.query.trim();
  if (!query) return [];
  const scope = sv.scopeView ?? 'home';
  const own = prefsOf(scope, ctx);
  const pool = poolOf(scope, ctx, own);
  const prefs = { ...own, sortField: sv.sortField ?? own.sortField ?? 'modified', sortDir: sv.sortDir ?? own.sortDir ?? 'desc' } as ListPrefs;
  return filterNotesByListSearch(query, pool, {
    unordered,
    dated: itemsDatedAs(query, pool, ctx.isGated),
    isGated: ctx.isGated,
    compareFallback: (a, b) => compareNotes(a, b, prefs, scope === 'journal', ctx.isGated),
    allowAdvanced: true,
    folderPaths: ctx.folderPaths,
  });
}

const memo = new WeakMap<SmartViewContext, { day: string; byKey: Map<string, LocalNote[]>; counts: Map<string, number> }>();

function cacheFor(ctx: SmartViewContext) {
  const day = toLocalIso(new Date());
  let cache = memo.get(ctx);
  if (cache?.day !== day) memo.set(ctx, (cache = { day, byKey: new Map(), counts: new Map() }));
  return cache;
}

export function countSmartViewMatches(sv: SmartViewQuery, ctx: SmartViewContext): number {
  const { counts } = cacheFor(ctx);
  const key = [sv.scopeView, sv.query.trim()].join('\0');
  const cached = counts.get(key);
  if (cached !== undefined) return cached;
  const count = evaluateSmartViewNotes(sv, ctx, true).length;
  counts.set(key, count);
  return count;
}

/** A view's items, worked out once per query, pillar and sort for one context. */
export function smartViewNotes(ctx: SmartViewContext, sv: SmartViewQuery): LocalNote[] {
  const cache = cacheFor(ctx);
  const { byKey } = cache;
  const key = [sv.scopeView, sv.sortField, sv.sortDir, sv.query.trim()].join('\0');
  let hit = byKey.get(key);
  if (!hit) byKey.set(key, (hit = evaluateSmartViewNotes(sv, ctx)));
  return hit;
}
