import { inSpace, type SpaceId } from '../spaces';

/**
 * Closing the last tab empties the editor pane. The list would otherwise put
 * its first item back at once, so the pane stays empty until a new view,
 * folder, tag, space or search lets the list pick again.
 */
export function listScopeKey(
  view: string,
  folder: string | null,
  tag: string | null,
  space: string | null,
  search: string,
): string {
  return JSON.stringify([view, folder, tag, space, search]);
}

/** True while the pane stays empty after a close in this scope. */
export function keepsEmptyPane(closedScope: string | null, scope: string, selectedId: string | null): boolean {
  return selectedId === null && closedScope !== null && closedScope === scope;
}

/** Views that fill the editor pane with their own surface, so a switch to one
 *  closes the open item: the month, the widgets, the task board, the files,
 *  the Markdown folder. */
const OWN_PANE = new Set(['tasks', 'files', 'calendar', 'dashboard', 'markdown']);

/**
 * A click on a folder, tag or view keeps the open item open on a wide screen:
 * it changes the list and nothing else. A phone shows the list instead,
 * and a view with a pane of its own takes the pane.
 */
export function keepsOpenItem(nextView: string): boolean {
  if (OWN_PANE.has(nextView)) return false;
  // Trash lists only trashed items, and its pane offers Restore and Delete
  // forever: a live item kept open there would wear those controls.
  if (nextView === 'trash') return false;
  return typeof window !== 'undefined' && window.matchMedia('(min-width: 768px)').matches;
}

/**
 * A switch of space closes the open item when the new space does not hold it:
 * a space keeps its items apart. A switch to All spaces closes nothing, and an
 * item opened from another space switches to its own space, so it stays.
 */
export function closesOnSpaceSwitch(
  open: { folderId: string | null; type: string } | undefined,
  from: SpaceId | null,
  to: SpaceId | null,
  spaces: ReadonlyMap<string, SpaceId>,
): boolean {
  if (open === undefined || to === null || from === to) return false;
  if (open.type === 'template') return false;
  return !inSpace(open, to, spaces);
}
