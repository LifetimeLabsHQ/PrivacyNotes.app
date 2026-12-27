// Read-only development inspector (`window.__pnDev`), folded out of every
// shipped build by `import.meta.env.DEV` and guarded by `check-built-headers.mjs`.
// Gives `probe.mjs` and `ardia browse` one-line visibility into shell, editor
// buffer vs IndexedDB body, TipTap JSON and sync state without mutating the app.

import { db } from './db';
import { isDemoMode } from './demo';
import { isLocalOnly } from './localOnly';
import { isSyncPaused } from './syncPause';

interface DevShellSnapshot {
  view: string;
  selectedId: string | null;
  selectedFolder: string | null;
  selectedTag: string | null;
  showSettings: boolean;
  settingsCategory: string;
  search: string;
  noteCount: number;
  syncPaused: boolean;
  unsyncedLocal: boolean;
  loadError: boolean;
}

interface DevBuffersSnapshot {
  pro: boolean;
  dirtyBufferIds: string[];
  getBufferedBody: (id: string) => string | null;
}

interface DevEditorSnapshot {
  preview: boolean;
  readOnly: boolean;
  destroyed: boolean;
  editable: boolean;
  selection: { from: number; to: number; empty: boolean } | null;
  doc: unknown;
  markdown: string | null;
}

interface DevSyncSnapshot {
  quotaExceeded: boolean;
  quotaRefusedReason: string | null;
  sessionExpired: boolean;
  conflictCount: number;
  pushErrorCount: number;
  lastPushError: string | null;
  storagePastDue: boolean;
}

interface DevInspectApi {
  readonly version: 1;
  state(): Record<string, unknown>;
  editor(noteId?: string): Promise<Record<string, unknown>>;
  sync(): Promise<Record<string, unknown>>;
  hooks(): string[];
}

declare global {
  interface Window {
    __pnDev?: DevInspectApi;
  }
}

let readShell: (() => DevShellSnapshot) | null = null;
let readBuffers: (() => DevBuffersSnapshot) | null = null;
let readEditor: (() => DevEditorSnapshot | null) | null = null;
let readSync: (() => DevSyncSnapshot) | null = null;

export function registerDevShell(fn: () => DevShellSnapshot): () => void {
  if (!import.meta.env.DEV) return () => {};
  readShell = fn;
  return () => { if (readShell === fn) readShell = null; };
}

export function registerDevBuffers(fn: () => DevBuffersSnapshot): () => void {
  if (!import.meta.env.DEV) return () => {};
  readBuffers = fn;
  return () => { if (readBuffers === fn) readBuffers = null; };
}

export function registerDevEditor(fn: () => DevEditorSnapshot | null): () => void {
  if (!import.meta.env.DEV) return () => {};
  readEditor = fn;
  return () => { if (readEditor === fn) readEditor = null; };
}

export function registerDevSync(fn: () => DevSyncSnapshot): () => void {
  if (!import.meta.env.DEV) return () => {};
  readSync = fn;
  return () => { if (readSync === fn) readSync = null; };
}

function buildApi(): DevInspectApi {
  return Object.freeze({
    version: 1 as const,
    state() {
      const shell = readShell?.() ?? null;
      const buffers = readBuffers?.() ?? null;
      const root = document.documentElement;
      return {
        mounted: Boolean(shell),
        demo: isDemoMode(),
        localOnly: isLocalOnly(),
        pro: buffers?.pro ?? false,
        view: shell?.view ?? null,
        selectedId: shell?.selectedId ?? null,
        selectedFolder: shell?.selectedFolder ?? null,
        selectedTag: shell?.selectedTag ?? null,
        showSettings: shell?.showSettings ?? false,
        settingsCategory: shell?.settingsCategory ?? null,
        search: shell?.search ?? '',
        counts: {
          notes: shell?.noteCount ?? 0,
          dirtyBuffers: buffers?.dirtyBufferIds.length ?? 0,
        },
        dirtyBufferIds: buffers?.dirtyBufferIds ?? [],
        syncPaused: shell?.syncPaused ?? isSyncPaused(),
        unsyncedLocal: shell?.unsyncedLocal ?? false,
        loadError: shell?.loadError ?? false,
        theme: {
          name: root.dataset.theme ?? null,
          mode: root.dataset.mode ?? (root.classList.contains('dark') ? 'dark' : 'light'),
          dir: root.dir || 'ltr',
        },
        viewport: { width: window.innerWidth, height: window.innerHeight },
      };
    },
    async editor(noteId?: string) {
      const shell = readShell?.() ?? null;
      const buffers = readBuffers?.() ?? null;
      const ed = readEditor?.() ?? null;
      const id = noteId ?? shell?.selectedId ?? null;
      const bufferedBody = id && buffers ? buffers.getBufferedBody(id) : null;
      const row = id ? await db.notes.get(id) : undefined;
      const dbBody = row?.body ?? null;
      const liveMd = ed?.markdown ?? null;
      return {
        noteId: id,
        mounted: Boolean(ed),
        preview: ed?.preview ?? false,
        readOnly: ed?.readOnly ?? false,
        destroyed: ed?.destroyed ?? false,
        editable: ed?.editable ?? false,
        selection: ed?.selection ?? null,
        doc: ed?.doc ?? null,
        markdown: liveMd,
        bufferedBody,
        dbBody,
        diff: {
          hasBuffer: bufferedBody !== null,
          bufferMatchesDb: bufferedBody === null ? null : bufferedBody === dbBody,
          editorMatchesBuffer: liveMd === null || bufferedBody === null ? null : liveMd === bufferedBody,
          editorMatchesDb: liveMd === null || dbBody === null ? null : liveMd === dbBody,
        },
      };
    },
    async sync() {
      const snap = readSync?.() ?? null;
      const dirtyRows = await db.notes.where('dirty').equals(1).count().catch(() => -1);
      const totalRows = await db.notes.count().catch(() => -1);
      return {
        mounted: Boolean(snap),
        online: typeof navigator !== 'undefined' ? navigator.onLine : true,
        paused: isSyncPaused(),
        localOnly: isLocalOnly(),
        demo: isDemoMode(),
        dirtyRows,
        totalRows,
        quotaExceeded: snap?.quotaExceeded ?? false,
        quotaRefusedReason: snap?.quotaRefusedReason ?? null,
        sessionExpired: snap?.sessionExpired ?? false,
        conflictCount: snap?.conflictCount ?? 0,
        pushErrorCount: snap?.pushErrorCount ?? 0,
        lastPushError: snap?.lastPushError ?? null,
        storagePastDue: snap?.storagePastDue ?? false,
      };
    },
    hooks() {
      return Object.keys(window).filter((k) => k.startsWith('__pn')).sort();
    },
  });
}

if (import.meta.env.DEV && typeof window !== 'undefined') {
  window.__pnDev = buildApi();
}
