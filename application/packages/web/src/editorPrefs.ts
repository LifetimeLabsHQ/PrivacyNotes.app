import { useSyncExternalStore } from 'react';
import { isDemoMode } from './demo';
import { detectDeviceOs } from './deviceFingerprint';
import { createListeners } from './listeners';
import { hasLiveSignIn, signOutMarkLeft } from './liveSignIn';
import { readFlag, readJson, writeJson } from './localStore';
import { isTrustedDevice } from './trustStorage';

const TOOLBAR_PREF_KEY = 'privacynotes.editor.toolbarVisible';

export function readToolbarPref(): boolean {
  try {
    const v = localStorage.getItem(TOOLBAR_PREF_KEY);
    if (v === null) return true; // default: visible
    return v === '1';
  } catch {
    return true;
  }
}

export function writeToolbarPref(visible: boolean) {
  try {
    localStorage.setItem(TOOLBAR_PREF_KEY, visible ? '1' : '0');
  } catch {
    /* ignore */
  }
}

// Where the format bar sits: at the bottom (above the keyboard) by default on
// Android and iOS phones and tablets so Android's floating Cut/Copy/Paste bar
// never covers a top toolbar on line 1, and at the top on
// desktop. Per device; an explicit user pick in Settings > Toolbar always wins.
const BAR_POSITION_KEY = 'privacynotes.editor.barPosition';
export type BarPosition = 'top' | 'bottom';

const MOBILE_BAR_OS = new Set(['Android', 'iPhone', 'iPad']);

export function defaultBarPosition(): BarPosition {
  if (
    typeof __PN_BUILD_PLATFORM__ === 'string' &&
    (__PN_BUILD_PLATFORM__ === 'android' || __PN_BUILD_PLATFORM__ === 'ios')
  ) {
    return 'bottom';
  }
  if (typeof navigator !== 'undefined' && MOBILE_BAR_OS.has(detectDeviceOs())) {
    return 'bottom';
  }
  return 'top';
}

export function readBarPositionPref(): BarPosition {
  try {
    const stored = localStorage.getItem(BAR_POSITION_KEY);
    if (stored === 'top' || stored === 'bottom') return stored;
    return defaultBarPosition();
  } catch {
    return defaultBarPosition();
  }
}

export function writeBarPositionPref(position: BarPosition) {
  try {
    localStorage.setItem(BAR_POSITION_KEY, position);
  } catch {
    /* ignore */
  }
}

export function clearBarPositionPref() {
  try {
    localStorage.removeItem(BAR_POSITION_KEY);
  } catch {
    /* ignore */
  }
}

function writeFlag(key: string, on: boolean) {
  try {
    localStorage.setItem(key, on ? '1' : '0');
  } catch {
    /* the in-memory flag still holds for this session */
  }
}

function booleanPref(key: string, format: 'flag' | 'json') {
  let value = format === 'flag' ? readFlag(key) : readJson<boolean>(key, true);
  const listeners = createListeners();
  const get = () => value;
  function useValue() {
    return useSyncExternalStore(listeners.subscribe, get);
  }
  function set(on: boolean) {
    if (value === on) return;
    value = on;
    if (format === 'flag') writeFlag(key, on);
    else writeJson(key, on);
    listeners.notify();
  }
  return { get, set, useValue };
}

const OUTLINE_PREF_KEY = 'privacynotes.editor.outlineOpen';

export function readOutlinePref(): boolean {
  return readFlag(OUTLINE_PREF_KEY);
}

export function writeOutlinePref(open: boolean) {
  writeFlag(OUTLINE_PREF_KEY, open);
}

/**
 * Line numbers: the Markdown view numbers each line, the formatted view and the
 * split preview show the line each block starts on. Device-local, off by default,
 * names no note, so a sign-out keeps it. A store, so every view turns them on together.
 */
export const {
  get: getLineNumbersPref,
  set: setLineNumbersPref,
  useValue: useLineNumbersPref,
} = booleanPref('privacynotes.editor.lineNumbers', 'flag');

/**
 * How Vault item Notes render in view mode (remembered when toggled in
 * NotesField): `'formatted'` or `'markdown'`, or `null` before the toggle is
 * flipped on this device (falls back to the app's `editorMode`). Device-local;
 * names no note, so sign-out keeps it.
 */
export type VaultNotesMode = 'formatted' | 'markdown';
const VAULT_NOTES_MODE_KEY = 'privacynotes.editor.vaultNotesMode';
function readStoredVaultNotesMode(): VaultNotesMode | null {
  try {
    const v = localStorage.getItem(VAULT_NOTES_MODE_KEY);
    return v === 'markdown' || v === 'formatted' ? v : null;
  } catch {
    return null;
  }
}
let vaultNotesMode: VaultNotesMode | null = readStoredVaultNotesMode();
const vaultNotesModeListeners = createListeners();

export function setVaultNotesMode(mode: VaultNotesMode) {
  if (mode === vaultNotesMode) return;
  vaultNotesMode = mode;
  try {
    localStorage.setItem(VAULT_NOTES_MODE_KEY, mode);
  } catch {
    /* the in-memory flag still holds for this session */
  }
  vaultNotesModeListeners.notify();
}

export function useVaultNotesMode(): VaultNotesMode | null {
  return useSyncExternalStore(vaultNotesModeListeners.subscribe, () => vaultNotesMode);
}

/**
 * Quiet top hairline separating a note's body from its bottom counts row.
 * Device-local, off by default, kept across sign-out like line numbers. A
 * store, so the menu, side-by-side panes and folder panes stay in sync.
 */
export const {
  get: getFooterDividerPref,
  set: setFooterDividerPref,
  useValue: useFooterDividerPref,
} = booleanPref('privacynotes.editor.footerDivider', 'flag');

/**
 * Whether the note status bar (counts and mode link) stays pinned under the
 * scrolling column on screens with the desktop footer. Device-local, in a
 * store so side-by-side panes stay in sync.
 */
export const {
  set: setFooterPinnedPref,
  useValue: useFooterPinnedPref,
} = booleanPref('privacynotes.footerPinned', 'flag');

export const { useValue: useListTotalsPref, set: setListTotalsPref } = booleanPref('privacynotes.editor.listTotals', 'json');
export const { useValue: useTaskProgressPref, set: setTaskProgressPref } = booleanPref('privacynotes.editor.taskProgress', 'json');

/**
 * Whether the note status bar prints the character count inline beside the
 * word count (off by default to keep the footer calm; characters always stay
 * in the hover tip). Device-local, kept in a store so side-by-side panes and
 * Markdown folder panes stay in sync.
 */
export const {
  get: getCharCountPref,
  set: setCharCountPref,
  useValue: useCharCountPref,
} = booleanPref('privacynotes.editor.charCount', 'flag');

/**
 * The formatted preview beside the Markdown view (SourcePreviewPane.tsx), on a
 * wide pane. Device-local, and never a value of the synced `editorMode`, which an
 * older client would read as its default and sync back. Names no note.
 */
const SOURCE_PREVIEW_KEY = 'privacynotes.editor.sourcePreview';

export function readSourcePreviewPref(): boolean {
  return readFlag(SOURCE_PREVIEW_KEY);
}

export function writeSourcePreviewPref(on: boolean) {
  writeFlag(SOURCE_PREVIEW_KEY, on);
}

// Which side the preview takes: the start (the default; the left in a
// left-to-right language) or the end. Device-local like the pref above.
const SOURCE_PREVIEW_FIRST_KEY = 'privacynotes.editor.sourcePreviewFirst';

export function readSourcePreviewFirst(): boolean {
  try {
    return localStorage.getItem(SOURCE_PREVIEW_FIRST_KEY) !== '0';
  } catch {
    return true;
  }
}

export function writeSourcePreviewFirst(first: boolean) {
  try {
    localStorage.setItem(SOURCE_PREVIEW_FIRST_KEY, first ? '1' : '0');
  } catch {
    /* ignore */
  }
}

/**
 * The swatch last picked from each color popover, so the toolbar button can repeat it.
 * Stored as the NAME: the default highlight has no color value, and a name survives re-tuning.
 * Device-local, so devices do not clash: a fresh device trains itself on the first swatch its owner
 * picks.
 */
export type ColorPrefKind = 'text' | 'highlight';

const COLOR_PREF_KEYS: Record<ColorPrefKind, string> = {
  text: 'privacynotes.editor.lastTextColor',
  highlight: 'privacynotes.editor.lastHighlightColor',
};

export function readColorPref(kind: ColorPrefKind): string | null {
  try {
    return localStorage.getItem(COLOR_PREF_KEYS[kind]);
  } catch {
    return null;
  }
}

export function writeColorPref(kind: ColorPrefKind, name: string) {
  try {
    localStorage.setItem(COLOR_PREF_KEYS[kind], name);
  } catch {
    /* ignore */
  }
}

/**
 * The Kanban board a new insert starts from: the column count (3 or 4) and each
 * column's color, from the last board inserted or changed on this device. Names
 * are not remembered: a new board uses the default names in the reader's language.
 */
export interface KanbanPref {
  count: 3 | 4;
  colors: string[];
  checkboxes?: boolean;
  syncDone?: boolean;
}

const KANBAN_PREF_KEY = 'privacynotes.editor.kanban';

export function readKanbanPref(): KanbanPref | null {
  try {
    const raw = JSON.parse(localStorage.getItem(KANBAN_PREF_KEY) ?? 'null') as unknown;
    if (!raw || typeof raw !== 'object') return null;
    const { count, colors, checkboxes, syncDone } = raw as {
      count?: unknown;
      colors?: unknown;
      checkboxes?: unknown;
      syncDone?: unknown;
    };
    if (count !== 3 && count !== 4) return null;
    if (!Array.isArray(colors) || !colors.every((c) => typeof c === 'string')) return null;
    return {
      count,
      colors: colors.slice(0, count),
      ...(typeof checkboxes === 'boolean' ? { checkboxes } : {}),
      ...(typeof syncDone === 'boolean' ? { syncDone } : {}),
    };
  } catch {
    return null;
  }
}

export function writeKanbanPref(pref: KanbanPref) {
  try {
    localStorage.setItem(KANBAN_PREF_KEY, JSON.stringify(pref));
  } catch {
    /* ignore */
  }
}

// The Connections panel shares the outline's corner and remembers its
// open/closed choice the same way.
const CONNECTIONS_PREF_KEY = 'privacynotes.editor.connectionsOpen';

export function readConnectionsPref(): boolean {
  return readFlag(CONNECTIONS_PREF_KEY);
}

export function writeConnectionsPref(open: boolean) {
  writeFlag(CONNECTIONS_PREF_KEY, open);
}

/**
 * The sections folded in each note (editorFolds.ts), as fold keys. Device-local,
 * never synced. It names note ids, so a sign-out removes it (`clearAccountScopedUiState`
 * in authStorage.ts); only a live sign-in on a trusted device, not the demo, touches disk.
 */
const FOLDS_KEY = 'privacynotes.editor.folds';
const FOLDS_MAX_NOTES = 500;
const HASHED_FOLD_KEY = /^[0-9a-f]{8}$/;

type FoldRecord = { k: string[]; t: number };

export function canPersistNoteFolds(): boolean {
  return !isDemoMode() && hasLiveSignIn() && signOutMarkLeft() === null && isTrustedDevice();
}

function writeFoldMap(map: Record<string, FoldRecord>) {
  if (!canPersistNoteFolds()) return;
  try {
    if (Object.keys(map).length === 0) {
      localStorage.removeItem(FOLDS_KEY);
    } else {
      localStorage.setItem(FOLDS_KEY, JSON.stringify(map));
      if (!canPersistNoteFolds()) localStorage.removeItem(FOLDS_KEY);
    }
  } catch {
    /* ignore */
  }
}

function readFoldMap(): Record<string, FoldRecord> {
  if (!canPersistNoteFolds()) return {};
  try {
    const raw = JSON.parse(localStorage.getItem(FOLDS_KEY) ?? 'null') as unknown;
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
    const map = raw as Record<string, FoldRecord>;
    // Scrub legacy plaintext fold keys (heading/task words) so no note words
    // stay on disk.
    let scrubbed = false;
    for (const id of Object.keys(map)) {
      const rec = map[id];
      const rawKeys = rec && Array.isArray(rec.k) ? rec.k : [];
      const hashed = rawKeys.filter((k): k is string => typeof k === 'string' && HASHED_FOLD_KEY.test(k));
      if (hashed.length !== rawKeys.length) {
        scrubbed = true;
        if (hashed.length === 0) delete map[id];
        else map[id] = { k: hashed, t: rec?.t ?? 0 };
      }
    }
    if (scrubbed) writeFoldMap(map);
    return map;
  } catch {
    return {};
  }
}

export function readNoteFolds(noteId: string): string[] {
  if (!canPersistNoteFolds()) return [];
  const map = readFoldMap();
  const rec = Object.hasOwn(map, noteId) ? map[noteId] : undefined;
  return rec && Array.isArray(rec.k) ? rec.k.filter((k): k is string => typeof k === 'string' && HASHED_FOLD_KEY.test(k)) : [];
}

/** An empty list forgets the note. */
export function writeNoteFolds(noteId: string, keys: readonly string[]) {
  if (!canPersistNoteFolds()) return;
  const map = readFoldMap();
  const hashed = keys.filter((k) => HASHED_FOLD_KEY.test(k));
  if (hashed.length === 0) {
    if (!Object.hasOwn(map, noteId)) return;
    delete map[noteId];
  } else {
    map[noteId] = { k: hashed, t: Date.now() };
    const ids = Object.keys(map);
    if (ids.length > FOLDS_MAX_NOTES) {
      ids.sort((a, b) => (map[b]!.t || 0) - (map[a]!.t || 0));
      for (const id of ids.slice(FOLDS_MAX_NOTES)) delete map[id];
    }
  }
  writeFoldMap(map);
}
