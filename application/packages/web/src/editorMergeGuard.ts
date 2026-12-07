/**
 * The editor side of the sync's line merge guard, with no imports so the
 * sync's callers (sign-out, the move screens) can use it without the editor.
 * A note is held while an editor of this tab has typing not yet saved, and
 * for a while after an edit in another tab of the browser; a merge one tab
 * lands is told to the others. useDebouncedMarkdownSave keeps the holds,
 * useNoteEditing and the save hook signal edits, useSyncOrchestrator reads
 * it all through `editorsLetMerge`.
 * Spec: docs/contrib/sync-protocol.md
 */

/**
 * Notes whose open editor holds typing it has not handed to `onChange` yet
 * (the debounce, or a large note's frame), one token per editor. The sync
 * reads it (hasPendingEditorSave) so it never merges a note's body under
 * typing about to be saved. A token leaves only after `onChange` returned,
 * so the note is never in neither this list nor the caller's editing set.
 * Spec: docs/contrib/sync-protocol.md
 */
const pendingSaves = new Map<string, Set<symbol>>();

/** Whether an open editor of the note still holds unsaved typing. */
export function hasPendingEditorSave(noteId: string): boolean {
  return (pendingSaves.get(noteId)?.size ?? 0) > 0;
}

/**
 * The other tabs of this browser. They share one database, so a line merge
 * one tab lands rewrites the row under another tab's editor. Two signals
 * cross between tabs, in memory only, over a BroadcastChannel (nothing is
 * stored): an edit (noteEdited, at most once a second for a note), after
 * which no other tab merges that note for EDITED_ELSEWHERE_MS; and a landed
 * merge (announceBodyMerged), on which a tab showing that note in an idle
 * editor shows the merged text (onBodyMergedElsewhere, useSyncOrchestrator).
 * A tab that only shows a note holds nothing back, so two tabs on one note
 * never wait on each other. Spec: docs/contrib/sync-protocol.md
 */
const EDITED_ELSEWHERE_MS = 10_000;
const EDIT_SIGNAL_EVERY_MS = 1_000;
const signaledAt = new Map<string, number>();
const editedElsewhereAt = new Map<string, number>();
const mergedElsewhere = new Set<(noteId: string) => void>();
type TabMessage = { edited?: string; merged?: string };
const tabs: BroadcastChannel | null = (() => {
  if (typeof window === 'undefined' || typeof BroadcastChannel === 'undefined') return null;
  const channel = new BroadcastChannel('privacynotes-editor-tabs');
  // Node (tests) keeps a process alive for an open channel.
  (channel as unknown as { unref?: () => void }).unref?.();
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
let activeVaultLeaveGuard: VaultLeaveGuard | null = null;

/** Register or clear the open VaultItem form's unsaved-changes leave guard. */
export function setVaultLeaveGuard(guard: VaultLeaveGuard | null, match?: VaultLeaveGuard): void {
  if (guard === null && match && activeVaultLeaveGuard !== match) return;
  activeVaultLeaveGuard = guard;
}

/** Ask the open VaultItem edit form before closing the editor pane. Returns
 *  true when the form intercepted navigation with an unsaved-changes prompt. */
export function requestLeaveVaultEdit(proceed: () => void): boolean {
  return activeVaultLeaveGuard ? activeVaultLeaveGuard(proceed) : false;
}
