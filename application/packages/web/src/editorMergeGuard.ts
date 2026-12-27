/**
 * The editor side of the sync's line merge guard, with no imports so sign-out
 * and the move screens can use it without the editor. A note is held while an
 * editor of this tab has unsaved typing, and briefly after an edit in another tab.
 */

/**
 * Notes whose open editor holds typing not yet handed to `onChange`, one token
 * per editor, so the sync never merges a body under it. A token leaves only after
 * `onChange` returned: the note is never in neither this list nor the editing set.
 */
const pendingSaves = new Map<string, Set<symbol>>();

/** Whether an open editor of the note still holds unsaved typing. */
export function hasPendingEditorSave(noteId: string): boolean {
  return (pendingSaves.get(noteId)?.size ?? 0) > 0;
}

/**
 * Tabs share one database, so a landed line merge rewrites the row under another tab's editor.
 * Edits cross a memory-only BroadcastChannel (once a second per note) and hold that note's merges for
 * EDITED_ELSEWHERE_MS; a tab that only shows a note holds nothing back, so two tabs on one note
 * never wait on each other.
 */
const EDITED_ELSEWHERE_MS = 10_000;
const EDIT_SIGNAL_EVERY_MS = 1_000;
const signaledAt = new Map<string, number>();
const editedElsewhereAt = new Map<string, number>();
const mergedElsewhere = new Set<(noteId: string) => void>();
type TabMessage = { edited?: string; merged?: string };
// A restricted window can expose the constructor but refuse the channel.
// In that window the editor still has its in-memory save and copy state.
export function editorChannel(name: string): BroadcastChannel | null {
  if (typeof window === 'undefined' || typeof BroadcastChannel === 'undefined') return null;
  try {
    const channel = new BroadcastChannel(name);
    (channel as unknown as { unref?: () => void }).unref?.();
    return channel;
  } catch {
    return null;
  }
}

const tabs = (() => {
  const channel = editorChannel('privacynotes-editor-tabs');
  if (!channel) return null;
  channel.onmessage = (e: MessageEvent<TabMessage>) => {
    const m = e.data;
    if (typeof m?.edited === 'string') editedElsewhereAt.set(m.edited, Date.now());
    if (typeof m?.merged === 'string') for (const cb of mergedElsewhere) cb(m.merged);
  };
  return channel;
})();

/** An editor of this tab changed the note: other tabs hold its merge back. */
export function noteEdited(noteId: string): void {
  const now = Date.now();
  if (now - (signaledAt.get(noteId) ?? -Infinity) < EDIT_SIGNAL_EVERY_MS) return;
  signaledAt.set(noteId, now);
  tabs?.postMessage({ edited: noteId } satisfies TabMessage);
}

/** Whether another tab of this browser edited the note in the last EDITED_ELSEWHERE_MS. */
export function editedInAnotherTab(noteId: string): boolean {
  const at = editedElsewhereAt.get(noteId);
  if (at === undefined) return false;
  if (Date.now() - at < EDITED_ELSEWHERE_MS) return true;
  editedElsewhereAt.delete(noteId);
  return false;
}

/** This tab landed a line merge on the note: other tabs show it. */
export function announceBodyMerged(noteId: string): void {
  tabs?.postMessage({ merged: noteId } satisfies TabMessage);
}

/** Call `cb` when another tab lands a line merge; returns the unsubscribe. */
export function onBodyMergedElsewhere(cb: (noteId: string) => void): () => void {
  mergedElsewhere.add(cb);
  return () => {
    mergedElsewhere.delete(cb);
  };
}

/** Whether no editor, in this tab or another, may still change the note's
 *  body: the sync may then land a line merge on it (useSyncOrchestrator adds
 *  its own buffer). */
export function editorsLetMerge(noteId: string): boolean {
  return !hasPendingEditorSave(noteId) && !editedInAnotherTab(noteId);
}

/** One editor's entry in `pendingSaves`: its token and the note it is held for. */
export type PendingHold = { token: symbol; noteId: string | undefined };

export function holdPending(h: PendingHold, noteId: string | undefined): void {
  if (h.noteId !== noteId) releasePending(h);
  if (noteId === undefined) return;
  h.noteId = noteId;
  let tokens = pendingSaves.get(noteId);
  if (!tokens) pendingSaves.set(noteId, (tokens = new Set()));
  tokens.add(h.token);
}

function releasePending(h: PendingHold): void {
  if (h.noteId === undefined) return;
  const tokens = pendingSaves.get(h.noteId);
  tokens?.delete(h.token);
  if (tokens?.size === 0) pendingSaves.delete(h.noteId);
  h.noteId = undefined;
}

/** Release the hold once nothing waits any more (a debounce or a frame). */
export function settlePending(h: PendingHold, debounceRef: { current: number | null }, frameRef: { current: number | null }): void {
  if (debounceRef.current === null && frameRef.current === null) releasePending(h);
}

type VaultLeaveGuard = (proceed: () => void) => boolean;
const drafts = new Map<string, { ask: VaultLeaveGuard; discard?: () => void }>();

/** Each side can have a dirty form. Cleanup must only remove the registering mount. */
export function setVaultLeaveGuard(guard: VaultLeaveGuard | null, match?: VaultLeaveGuard, id = '', discard?: () => void): void {
  if (guard) drafts.set(id, { ask: guard, discard });
  else if (!match && !id) drafts.clear();
  else if (!match || drafts.get(id)?.ask === match) drafts.delete(id);
}

/** Wait for all affected panes before discarding either one, so Cancel keeps both. */
export function requestLeaveVaultEdit(proceed: () => void, leaves?: (id: string) => boolean): boolean {
  const leaving = [...drafts].filter(([id]) => !id || !leaves || leaves(id));
  function ask(index: number): boolean {
    const draft = leaving[index]?.[1];
    if (draft) return draft.ask(() => { if (!ask(index + 1)) proceed(); });
    for (const [id, entry] of leaving) {
      if (drafts.get(id) !== entry) continue;
      drafts.delete(id);
      entry.discard?.();
    }
    return false;
  }
  return ask(0);
}

/** Run `proceed` immediately when no form is dirty, or wait for the leave guard's confirm. */
export function runAfterDraftLeave(proceed: () => void, leaves?: (id: string) => boolean): void {
  if (!requestLeaveVaultEdit(proceed, leaves)) proceed();
}
