import { useCallback, useLayoutEffect, useMemo, useRef, useState, type RefObject } from 'react';
import type { LocalNote } from '../db';
import type { EditorHandle } from '../Editor';
import type { PinGatePurpose } from '../ProtectedNoteGate';
import { hasPin, isNoteRelocked, shouldPromptForPin } from '../pin';
import { isViewShut } from '../useShutViews';
import { inSection, sectionOf } from '../sectionLock';
import { usePinExpiryPoll } from '../usePinExpiryPoll';
import { clearTextMatches } from '../textMatch';
import { gatedSearchCopy } from '../search';
import { useSearchIndexSync } from '../searchIndexSync';
import { bookmarkHttpUrl, parseLinkBody } from '../linkBody';
import { openExternal } from '../openExternal';
import { conflictShownWhileGated, gateExportAll, runBehindGate, type GateExport } from '../notesViewUtils';
import type { NoteConflict } from '../sync';
import type { DrawingExportFormat, DrawingExportOptions } from '../drawing/exportDrawing';
import type { CanvasExportFormat, CanvasExportOptions } from '../canvas/exportCanvas';
import type { DoodleExportFormat, DoodleExportOptions } from '../doodle/exportDoodle';
import type { NoteImageExportFormat } from '../exportImage';
import type { useShellState, useSettingsState } from './useShellState';

/**
 * The core PIN lock gate: per-note lock check, item protection check, expiry poll, history note lookup,
 * and the search index feed that strips gated note bodies.
 */
export function useLockGateCore(args: {
  shell: ReturnType<typeof useShellState>;
  settingsBag: ReturnType<typeof useSettingsState>;
}) {
  const { shell, settingsBag } = args;
  const { pinUnlockVersion, setPinUnlockVersion, historyForNoteId } = shell;
  const { shutViews, userSettings, protectedViews, notes } = settingsBag;
  /**
   * Whether a note is gated behind the PIN right now: marked PIN-protected, and
   * either re-locked since the last unlock or outside the unlock window.
   * A `setPinUnlockVersion` bump (the poll, the unlock handler) re-renders
   * against the sessionStorage unlock timestamp; its value is never read.
   */
  function isNoteLocked(n: LocalNote): boolean {
    // An item of a shut section, met by a whole-store path (an export, a
    // backup): behind the gate like a protected note.
    if (shutViews.size && inSection(n, shutViews)) return true;
    if (protectedViews.length) {
      const section = sectionOf(n);
      const timeout = userSettings.pinTimeoutMinutes;
      if (section && protectedViews.includes(section) && isViewShut(section, timeout)) return true;
      if (n.trashed === 1 && protectedViews.includes('trash') && isViewShut('trash', timeout)) return true;
    }
    if (n.pinProtected !== 1) return false;
    if (isNoteRelocked(n.id)) return true;
    // No PIN set yet? Still gate the note. The bootstrap branch of
    // ProtectedNoteGate walks the user through setting one.
    if (!hasPin()) return true;
    return shouldPromptForPin(userSettings.pinTimeoutMinutes);
  }
  /** Whether an item is protected by the PIN at the flag/section level, open
   *  window or not: every unencrypted Settings backup or bulk export asks
   *  fresh when any item it carries matches. Pinned in */
  function isItemProtected(n: LocalNote): boolean {
    return n.pinProtected === 1 || (protectedViews.length > 0 && inSection(n, protectedViews));
  }
  const isNoteLockedRef = useRef(isNoteLocked);
  isNoteLockedRef.current = isNoteLocked;
  const graphIsNoteLocked = useCallback((n: LocalNote): boolean => {
    void shutViews;
    void userSettings.pinTimeoutMinutes;
    void pinUnlockVersion;
    return isNoteLockedRef.current(n);
  }, [shutViews, userSettings.pinTimeoutMinutes, pinUnlockVersion]);
  usePinExpiryPoll(userSettings.pinTimeoutMinutes, () => setPinUnlockVersion((v) => v + 1));
  // The note the history window is open on. It closes (render below) when
  // the note is gone or its PIN gate shuts again, so decrypted versions of a
  // guarded item never stay on screen past the unlock window.
  const historyNote = historyForNoteId ? notes.find((n) => n.id === historyForNoteId) : undefined;

  // The full-text index follows this state (searchIndexSync.ts). A note the PIN
  // guards right now goes in as its title and tags only (gatedSearchCopy), and
  // goes back in whole once its gate opens, which changes the key below. The
  // version feeds the displayNotes memo so a search recomputes after the index catches up.
  const gatedIdsKey = notes.filter(isNoteLocked).map((n) => n.id).join(' ');
  // A shut section leaves the notes array entirely, so its IDs need not change.
  useLayoutEffect(clearTextMatches, [gatedIdsKey, shutViews]);
  const searchInput = useMemo(() => {
    const searchable = notes.filter((n) => n.type !== 'template');
    if (!gatedIdsKey) return searchable;
    const gated = new Set(gatedIdsKey.split(' '));
    return searchable.map((n) => (gated.has(n.id) ? gatedSearchCopy(n) : n));
  }, [notes, gatedIdsKey]);
  const { version: searchIndexVersion, indexedNotes: indexedInput } = useSearchIndexSync(searchInput);
  // List eligibility still reads the original rows, such as health-only journals.
  const sourceBySearchInput = useRef(new WeakMap<readonly LocalNote[], { notes: readonly LocalNote[]; gatedIdsKey: string }>());
  sourceBySearchInput.current.set(searchInput, { notes, gatedIdsKey });
  const source = sourceBySearchInput.current.get(indexedInput);
  const indexedNotes = source?.notes ?? indexedInput;
  const indexedGatedIdsKey = source?.gatedIdsKey ?? '';
  return { isNoteLocked, isItemProtected, isNoteLockedRef, graphIsNoteLocked, historyNote, gatedIdsKey, searchIndexVersion, indexedNotes, indexedGatedIdsKey };
}

/**
 * Pending protected action state and the PIN gate requester shared by every gated action.
 */
export function usePinGateState(args: {
  markUnlocked: () => void;
}) {
  const { markUnlocked } = args;
  // ── PIN gate for actions on protected notes ─────────────────────
  const [pendingProtectedAction, setPendingProtectedAction] = useState<
    { run: () => Promise<void>; purpose: PinGatePurpose } | null
  >(null);
  /** Ask for the PIN, worded for `purpose`, then run `action`. Export
   *  confirmation is one-shot so locked items stay locked behind Settings;
   *  other gates refresh the shared unlock window. */
  const requestPinGate = (action: () => Promise<void>, purpose: PinGatePurpose) =>
    setPendingProtectedAction({
      purpose,
      run: async () => {
        if (purpose !== 'export') markUnlocked();
        await action();
      },
    });
  return { pendingProtectedAction, setPendingProtectedAction, requestPinGate };
}

/**
 * The PIN-gated export, share, conflict, and bookmark wrappers that flush the freshest editor body
 * before any note leaves the app.
 */
export function useLockGateWrappers(args: {
  isNoteLocked: (n: LocalNote) => boolean;
  requestPinGate: (action: () => Promise<void>, purpose: PinGatePurpose) => void;
  notes: LocalNote[];
  selectedId: string | null;
  editorRef: RefObject<EditorHandle | null>;
  drawingFlushRef: RefObject<(() => void) | null>;
  sideNoteId: string | null;
  sideEditorRef: RefObject<EditorHandle | null>;
  sideDrawingFlushRef: RefObject<(() => void) | null>;
  editingBodyRef: { readonly current: Map<string, string> };
  exportSingleMarkdown: (n: LocalNote) => Promise<void>;
  exportSingleHtml: (n: LocalNote, titleOnly?: boolean) => Promise<void>;
  exportSingleImage: (n: LocalNote, format: NoteImageExportFormat, titleOnly?: boolean) => Promise<void>;
  exportSingleDocx: (n: LocalNote, titleOnly?: boolean) => Promise<void>;
  exportSingleXlsx: (n: LocalNote) => Promise<void>;
  exportSingleCsv: (n: LocalNote) => Promise<void>;
  printNote: (n: LocalNote, titleOnly?: boolean) => Promise<void>;
  handleBurnShare: (n: LocalNote) => void;
  exportDrawing: (n: LocalNote, format: DrawingExportFormat, options?: DrawingExportOptions) => Promise<void>;
  exportCanvas: (n: LocalNote, format: CanvasExportFormat, options?: CanvasExportOptions) => Promise<void>;
  exportDoodle: (n: LocalNote, format: DoodleExportFormat, options?: DoodleExportOptions) => Promise<void>;
  exportAllMarkdownZip: (ns: LocalNote[], fileStem?: string) => Promise<void>;
  isItemProtected: (n: LocalNote) => boolean;
  exportAllHtmlZip: (ns: LocalNote[], fileStem?: string) => Promise<void>;
  exportAllDocxZip: (ns: LocalNote[], fileStem?: string) => Promise<void>;
  exportAllJson: (ns: LocalNote[]) => Promise<void>;
  exportVault: (ns: LocalNote[]) => Promise<void>;
  exportVaultZip: (ns: LocalNote[]) => Promise<void>;
  exportVaultCxf: (ns: LocalNote[]) => Promise<void>;
  exportVaultCxp: (ns: LocalNote[]) => Promise<void>;
  exportBookmarks: (ns: LocalNote[]) => Promise<void>;
  exportContacts: (ns: LocalNote[]) => Promise<void>;
  exportCalendar: (ns: LocalNote[]) => Promise<void>;
  exportDrawings: (ns: LocalNote[]) => Promise<void>;
  exportNotesMarkdownZip: (ns: LocalNote[]) => Promise<void>;
  exportEncryptedBackup: (ns: LocalNote[]) => Promise<void>;
  exportEncryptedFullBackup: (ns: LocalNote[]) => Promise<void>;
}) {
  const {
    isNoteLocked, requestPinGate, notes, selectedId, editorRef, drawingFlushRef, sideNoteId, sideEditorRef, sideDrawingFlushRef,
    editingBodyRef, exportSingleMarkdown, exportSingleHtml, exportSingleImage, exportSingleDocx, exportSingleXlsx, exportSingleCsv, printNote, handleBurnShare, exportDrawing,
    exportCanvas, exportDoodle, exportAllMarkdownZip, isItemProtected, exportAllHtmlZip, exportAllDocxZip, exportAllJson, exportVault, exportVaultZip,
    exportVaultCxf, exportVaultCxp, exportBookmarks, exportContacts, exportCalendar, exportDrawings, exportNotesMarkdownZip, exportEncryptedBackup,
    exportEncryptedFullBackup,
  } = args;
  /**
   * Run a single note's export, print, burn link or address copy at once when
   * the PIN does not guard the note, else after the PIN. Every menu reaches
   * these through here, so none hands a guarded note out past its gate.
   */
  const behindGate = (n: LocalNote, action: () => Promise<void> | void) =>
    runBehindGate(isNoteLocked(n), requestPinGate, action);
  // The notes of the latest render. A row menu keeps the closures and the row
  // of the render it opened on, and a sync that starts while it is open moves
  // the editing buffer into this array.
  const latestNotesRef = useRef(notes);
  latestNotesRef.current = notes;
  /**
   * The note with the body the editor holds, for everything that carries a
   * note's text out of the app. A keystroke reaches editingBodyRef at once but
   * the notes array only on a flush; flushPendingSave writes the editor's
   * delayed text to editingBodyRef.
   */
  const withFreshestBody = (n: LocalNote, batch?: { byId?: Map<string, LocalNote> }): LocalNote => {
    if (n.id === selectedId) {
      editorRef.current?.flushPendingSave();
      drawingFlushRef.current?.();
    } else if (n.id === sideNoteId) {
      sideEditorRef.current?.flushPendingSave();
      sideDrawingFlushRef.current?.();
    }
    const byId = batch && (batch.byId ??= new Map(latestNotesRef.current.map((row) => [row.id, row])));
    const body = editingBodyRef.current.get(n.id)
      ?? (byId ? byId.get(n.id) : latestNotesRef.current.find((x) => x.id === n.id))?.body
      ?? n.body;
    return body === n.body ? n : { ...n, body };
  };
  const gatedExports = {
    exportSingleMarkdown: (n: LocalNote) => behindGate(n, () => exportSingleMarkdown(withFreshestBody(n))),
    exportSingleHtml: (n: LocalNote, ...opts: [titleOnly?: boolean]) => behindGate(n, () => exportSingleHtml(withFreshestBody(n), ...opts)),
    exportSingleImage: (n: LocalNote, ...opts: [format: 'png' | 'jpg', titleOnly?: boolean]) => behindGate(n, () => exportSingleImage(withFreshestBody(n), ...opts)),
    exportSingleDocx: (n: LocalNote, ...opts: [titleOnly?: boolean]) => behindGate(n, () => exportSingleDocx(withFreshestBody(n), ...opts)),
    exportSingleXlsx: (n: LocalNote) => behindGate(n, () => exportSingleXlsx(withFreshestBody(n))),
    exportSingleCsv: (n: LocalNote) => behindGate(n, () => exportSingleCsv(withFreshestBody(n))),
    printNote: (n: LocalNote, ...opts: [titleOnly?: boolean]) => behindGate(n, () => printNote(withFreshestBody(n), ...opts)),
    handleBurnShare: (n: LocalNote) => behindGate(n, () => handleBurnShare(withFreshestBody(n))),
    exportDrawing: (n: LocalNote, ...opts: [format: 'excalidraw' | 'png' | 'svg', options?: { background?: boolean; darkMode?: boolean }]) => behindGate(n, () => exportDrawing(withFreshestBody(n), ...opts)),
    exportCanvas: (n: LocalNote, ...opts: [format: CanvasExportFormat, options?: CanvasExportOptions]) => behindGate(n, () => exportCanvas(withFreshestBody(n), ...opts)),
    exportDoodle: (n: LocalNote, ...opts: [format: DoodleExportFormat, options?: DoodleExportOptions]) => behindGate(n, () => exportDoodle(withFreshestBody(n), ...opts)),
  };
  // Settings exports that write notes out readable always ask for a fresh PIN
  // or biometric check when any item they carry is protected, even in an open
  // unlock window; encrypted backups pass.
  /** Every note an export carries, with the body the editor holds (the list
   *  copy of the open note lags its editor until a flush). */
  const freshAll = <R,>(run: (ns: LocalNote[]) => R) => (ns: LocalNote[]): R => {
    const batch = {};
    return run(ns.map((n) => withFreshestBody(n, batch)));
  };
  const gatedExportAll = {
    exportAllMarkdownZip: gateExportAll(freshAll(exportAllMarkdownZip), isItemProtected, requestPinGate),
    exportAllHtmlZip: gateExportAll(freshAll(exportAllHtmlZip), isItemProtected, requestPinGate),
    exportAllDocxZip: gateExportAll(freshAll(exportAllDocxZip), isItemProtected, requestPinGate),
    exportAllJson: gateExportAll(freshAll(exportAllJson), isItemProtected, requestPinGate),
    exportVault: gateExportAll(freshAll(exportVault), isItemProtected, requestPinGate),
    exportVaultZip: gateExportAll(freshAll(exportVaultZip), isItemProtected, requestPinGate),
    exportVaultCxf: gateExportAll(freshAll(exportVaultCxf), isItemProtected, requestPinGate),
    exportVaultCxp: gateExportAll(freshAll(exportVaultCxp), isItemProtected, requestPinGate),
    exportBookmarks: gateExportAll(freshAll(exportBookmarks), isItemProtected, requestPinGate),
    exportContacts: gateExportAll(freshAll(exportContacts), isItemProtected, requestPinGate),
    exportCalendar: gateExportAll(freshAll(exportCalendar), isItemProtected, requestPinGate),
    exportDrawings: gateExportAll(freshAll(exportDrawings), isItemProtected, requestPinGate),
    exportNotesMarkdownZip: gateExportAll(freshAll(exportNotesMarkdownZip), isItemProtected, requestPinGate),
  };
  const gateTransferExport: GateExport = (ns, run) => gateExportAll(() => run(), isItemProtected, requestPinGate)(ns);
  const freshEncryptedBackup = freshAll(exportEncryptedBackup);
  const freshEncryptedFullBackup = freshAll(exportEncryptedFullBackup);

  /** The conflict as its dialog may show it: for a note behind a closed gate,
   *  where either side's protection counts, both versions without bodies. */
  function conflictShownTo(c: NoteConflict): NoteConflict {
    const protectedEither = c.localNote.pinProtected === 1 || c.serverPinProtected;
    return isNoteLocked({ ...c.localNote, pinProtected: protectedEither ? 1 : 0 }) ? conflictShownWhileGated(c) : c;
  }
  // Single PIN-gated opener for bookmark rows and menus.
  const openBookmark = (n: LocalNote) =>
    behindGate(n, () => {
      const target = bookmarkHttpUrl(parseLinkBody(n.body).url);
      if (target) openExternal(target, { browser: true });
    });
  return {
    behindGate, latestNotesRef, withFreshestBody, gatedExports, gatedExportAll, gateTransferExport, freshEncryptedBackup,
    freshEncryptedFullBackup, conflictShownTo, openBookmark,
  };
}
