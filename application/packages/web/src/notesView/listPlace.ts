/**
 * Where the person was, so a switch of view or space and back lands on the
 * same place: each list's selected item and scroll offset, and the reading
 * line of each note.
 *
 * Module state and never storage: it lives as long as the page, and an
 * anchor holds words of the note's text, which must not reach the disk in
 * the clear. What outlives the page is the id of the note last open and the
 * view and folder of the list last open, which a cold start opens again.
 */
import { useCallback, useSyncExternalStore } from 'react';
import { isDemoMode } from '../demo';
import { createListeners } from '../listeners';
import type { ViewAnchor } from '../viewSwitchAnchor';

type ListPlace = { top: number; revealed: number };
type ViewFilter = { folder: string | null; tag: string | null };

const lists = new Map<string, ListPlace>();
const selections = new Map<string, string | null>();
const spaceSelections = new Map<string, string | null>();
const viewFilters = new Map<string, ViewFilter>();
const anchors = new Map<string, ViewAnchor>();
type ItemSize = { width: number; height: number };
const itemSizes = new Map<string, Map<string, ItemSize>>();

/** Geometry follows an item id across refreshed database objects. */
export function windowItemSizes(id: string): Map<string, ItemSize> {
  let sizes = itemSizes.get(id);
  if (!sizes) itemSizes.set(id, sizes = new Map());
  return sizes;
}
/** The oldest anchor is dropped past this many notes. */
const ANCHOR_CAP = 50;

/** A list's offset and how many of its rows were drawn. */
export function rememberListTop(key: string, top: number, revealed: number): void {
  // The initial slice can restore the top; old off-screen rows need not remount.
  lists.set(key, { top, revealed: top === 0 ? 0 : revealed });
}

export function listTop(key: string): ListPlace | null {
  return lists.get(key) ?? null;
}

/** The item open in a list scope; null when the person closed the editor. */
export function rememberSelection(scope: string, id: string | null): void {
  selections.set(scope, id);
}

/** Undefined when this scope was never visited. */
export function rememberedSelection(scope: string): string | null | undefined {
  return selections.get(scope);
}

/** The active item last open in a space; null when the person closed the editor there. */
export function rememberSpaceSelection(space: string, id: string | null): void {
  spaceSelections.set(space, id);
}

/** Undefined when this space has no remembered active item yet. */
export function rememberedSpaceSelection(space: string): string | null | undefined {
  return spaceSelections.get(space);
}

export function rememberViewFilter(space: string | null, view: string, filter: ViewFilter): void {
  viewFilters.set(`${space ?? ''}:${view}`, filter);
}

export function rememberedViewFilter(space: string | null, view: string): ViewFilter | undefined {
  return viewFilters.get(`${space ?? ''}:${view}`);
}

export function clearViewFiltersForFolder(folderIds: ReadonlySet<string>): void {
  for (const [key, { folder, tag }] of viewFilters) {
    if (folder !== null && folderIds.has(folder)) viewFilters.set(key, { folder: null, tag });
  }
}

/** Null forgets the note's line: it was read from its top. */
export function rememberNoteAnchor(id: string, anchor: ViewAnchor | null): void {
  anchors.delete(id);
  if (!anchor) return;
  anchors.set(id, anchor);
  if (anchors.size > ANCHOR_CAP) anchors.delete(anchors.keys().next().value!);
}

export function noteAnchor(id: string): ViewAnchor | null {
  return anchors.get(id) ?? null;
}

/** Sign-out: the next account starts with no place. */
export function clearPlaces(): void {
  lists.clear();
  selections.clear();
  spaceSelections.clear();
  viewFilters.clear();
  anchors.clear();
  itemSizes.clear();
}

const LAST_OPEN_KEY = 'privacynotes.lastOpen';

/** The demo shares its origin with a real install, so it keeps its own copy
 *  in sessionStorage, as the open tabs do. */
function store(): Storage {
  return isDemoMode() ? sessionStorage : localStorage;
}

/**
 * Settings > Lists > General, "Reopen where I left off": on by default, per
 * device like the ids it gates. Off, a cold start shows the start view with
 * nothing open (#761); on, the list and item left at quit (#828). Only an
 * explicit '0' is off.
 */
const REOPEN_KEY = 'privacynotes.reopenLastOpen';
const reopenListeners = createListeners();

export function readReopenLastOpen(): boolean {
  try { return store().getItem(REOPEN_KEY) !== '0'; } catch { return true; }
}

export function setReopenLastOpen(next: boolean): void {
  try { store().setItem(REOPEN_KEY, next ? '1' : '0'); } catch { /* storage unavailable */ }
  reopenListeners.notify();
}

export function useReopenLastOpen(): [boolean, (on: boolean) => void] {
  const on = useSyncExternalStore(reopenListeners.subscribe, readReopenLastOpen, () => true);
  const set = useCallback((next: boolean) => setReopenLastOpen(next), []);
  return [on, set];
}

/** The note open at the last quit, or null; null too when the setting is off. */
export function readLastOpen(): string | null {
  if (!readReopenLastOpen()) return null;
  try {
    const id = store().getItem(LAST_OPEN_KEY);
    return id && id.length <= 64 ? id : null;
  } catch {
    return null;
  }
}

/** A switch to a view with nothing open keeps the id: the note a cold start
 *  brings back is the one still open when the app went away. */
export function writeLastOpen(id: string): void {
  try { store().setItem(LAST_OPEN_KEY, id); } catch { /* storage unavailable */ }
}

/** A close the person made forgets the note, so a cold start after it shows
 *  the list (#770). */
export function clearLastOpen(): void {
  try { store().removeItem(LAST_OPEN_KEY); } catch { /* storage unavailable */ }
}

/**
 * The list open at the last quit (#828): its view and folder, ids only. A tag
 * is a word the person wrote, which must not sit on the disk in the clear, so
 * a tag is not kept. Read only while "Reopen where I left off" is on.
 */
const LAST_LIST_KEY = 'privacynotes.lastList';

export type LastList = { view: string; folder: string | null };

export function writeLastList(list: LastList): void {
  try { store().setItem(LAST_LIST_KEY, JSON.stringify([list.view, list.folder])); } catch { /* storage unavailable */ }
}

export function readLastList(): LastList | null {
  if (!readReopenLastOpen()) return null;
  try {
    const raw: unknown = JSON.parse(store().getItem(LAST_LIST_KEY) ?? 'null');
    if (!Array.isArray(raw) || raw.length !== 2) return null;
    const [view, folder] = raw as unknown[];
    if (typeof view !== 'string' || view.length > 32) return null;
    if (folder !== null && (typeof folder !== 'string' || folder.length > 64)) return null;
    return { view, folder };
  } catch {
    return null;
  }
}
