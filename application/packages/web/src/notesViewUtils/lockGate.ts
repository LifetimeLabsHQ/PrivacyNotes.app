import type { LocalNote } from '../db';
import type { PinGatePurpose } from '../ProtectedNoteGate';
import type { NoteConflict } from '../sync';
import { isWeekJournal } from './journalDates';

// ── The PIN gate outside a note's pane ────────────────────────────
// Each decision NotesView makes about a note behind a closed gate lives here,
// so it can be tested without rendering the view;
// pins that the view calls them with its own lock predicate.

type RequestPinGate = (action: () => Promise<void>, purpose: PinGatePurpose) => void;

/**
 * Run `action` at once when `gated` is false. When it is true the action is
 * refused until the PIN: `requestPinGate` asks, with `purpose` wording, and
 * runs it once the PIN is verified. Every single-note export, print, burn
 * link, history and bookmark address goes through here.
 */
export async function runBehindGate(
  gated: boolean,
  requestPinGate: RequestPinGate,
  action: () => Promise<void> | void,
  purpose: PinGatePurpose = 'unlock',
): Promise<void> {
  if (gated) requestPinGate(async () => { await action(); }, purpose);
  else await action();
}

/**
 * A Settings export that writes notes out readable, always asking for a fresh
 * PIN or biometric check when any item it carries is PIN-protected or belongs
 * to a protected section.
 */
export function gateExportAll(
  run: (ns: LocalNote[]) => Promise<void>,
  isProtected: (n: LocalNote) => boolean,
  requestPinGate: RequestPinGate,
): (ns: LocalNote[]) => Promise<void> {
  return (ns) => runBehindGate(ns.some(isProtected), requestPinGate, () => run(ns), 'export');
}

/**
 * The same gate for an export the Transfer window builds itself (Places,
 * Trackers): `run` waits for a fresh PIN when any item in `ns`, the items it
 * writes, is protected.
 */
export type GateExport = (ns: LocalNote[], run: () => Promise<void>) => Promise<void>;

/**
 * Whether a click on a row opens a bookmark's address rather than selecting
 * it: a live bookmark whose gate is open. In the Trash the row selects, so it
 * can be inspected and restored; behind the PIN it selects, so its pane asks.
 */
export function opensBookmarkOnClick(n: LocalNote, gated: boolean): boolean {
  return n.type === 'link' && n.trashed !== 1 && !gated;
}

/**
 * The week reflection the Stats card may show and write: the week journal's
 * text and its writer, or, while that journal's gate is closed, neither. The
 * text is its content, and an empty field typed into would overwrite it.
 */
export function weekReflectionFor(
  notes: LocalNote[],
  isNoteLocked: (n: LocalNote) => boolean,
  save: (text: string) => void,
): { weekReflection: string; onWeekReflectionChange?: (text: string) => void } {
  const entry = notes.find((n) => n.deleted === 0 && n.trashed === 0 && n.type === 'journal' && isWeekJournal(n));
  if (entry && isNoteLocked(entry)) return { weekReflection: '' };
  const trackers = entry?.trackers as Record<string, unknown> | undefined;
  return { weekReflection: (trackers?.weekReflection as string) ?? '', onWeekReflectionChange: save };
}

/**
 * Where Share is offered for the open note: nowhere while the PIN guards it;
 * otherwise the header button, or, in zen and a compact header where that
 * button stands down, the "..." menu's cell.
 */
export function shareSurface(gated: boolean, zenOrCompact: boolean): 'header' | 'menu' | 'none' {
  if (gated) return 'none';
  return zenOrCompact ? 'menu' : 'header';
}

/**
 * The copy of a conflict the dialog shows for a note behind a closed gate:
 * both versions keep their stored titles and lose their bodies, so the dialog
 * names each by its title or as untitled, never by its first line.
 */
export function conflictShownWhileGated(c: NoteConflict): NoteConflict {
  return { ...c, ...(c.fieldConflicts && { fieldConflicts: [] }), serverBody: '', localNote: { ...c.localNote, body: '' } };
}
