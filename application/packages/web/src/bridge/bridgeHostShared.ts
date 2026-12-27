import { hashHex } from '@notes/shared/extension';
import type { LocalNote } from '../db';
import { folderNamePath, type FolderDef } from '../folders';
import { updateNoteFrom } from '../notesRepo';
import { keepCurrentText } from '../replacedCopies';
import { inSection } from '../sectionLock';
import type { UserSettings } from '../userSettingsShape';
import type { BridgePendingRequest } from './bridgeNative';
import { allowedFolderIds, folderInScope, visibleNote, type BridgeSettings } from './bridgePolicy';
import { appendBridgeLog, readBridgeRevs, writeBridgeRevs } from './bridgeStore';

const utf8 = new TextEncoder();
export const utf8Bytes = (s: string): number => utf8.encode(s).length;

/** Synchronous 16-hex SHA-256 revision tag of a note body (section 3.2). */
export function bodyRev(body: string): string {
  return hashHex(utf8.encode(body)).slice(0, 16);
}

/** Structured refusal returned as `{ ok: false, error: { code, ...extra } }`. */
export class BridgeError extends Error {
  constructor(
    readonly code: string,
    readonly extra?: Record<string, unknown>,
  ) {
    super(code);
  }
}

type BridgeAppSettings = Pick<UserSettings, 'folders' | 'protectedViews'> &
  Partial<Pick<UserSettings, 'foldersDeleted' | 'itemStyles'>>;

export interface BridgeHostCallbacks {
  taskScope?: () => import('../tasks/taskCommands').TaskScope;
  account: string;
  isPro: () => boolean;
  /** True once the first local read finished and the search index is built (5.2). */
  isReady: () => boolean;
  /** The notes array the last `refresh()` loaded, used only as candidate ids (5.4). */
  candidateNotes: () => LocalNote[];
  /** Shared list search returning candidate ids; the host uses them as a set only (5.4). */
  searchCandidates: (query: string, notes: LocalNote[]) => string[];
  /** Reload notes from IndexedDB into React state and return the loaded array. */
  refresh: () => Promise<LocalNote[]>;
  scheduleSync: () => void;
  /** Ids of notes currently shown in the main pane or side pane (5.5 step 1). */
  openNoteIds: () => Set<string>;
  /** True when `editingBodyRef` holds buffered typing for `id`. */
  hasBufferedTyping: (id: string) => boolean;
  flushEditingBody: () => void;
  recordEdit: (id: string, before: LocalNote | undefined, bodyAfter?: string) => void;
  /** Read current synced settings (defaults to `loadLocalSettings()`). */
  readAppSettings?: () => BridgeAppSettings;
  /** Mutate the synced folder tree (carries space styling via `useFolderActions`). */
  mutateFolders?: (updater: (prev: UserSettings) => UserSettings) => void;
  /** Called after a folder is deleted so the UI can clear `selectedFolder` if viewing it. */
  onFolderDeleted?: (folderId: string) => void;
  /** Read decrypted bytes for a stored picture UUID. */
  readImage?: (imageId: string) => Promise<Uint8Array | null>;
  /** Process, encrypt, and upload a picture, returning its UUID, stored size, and MIME,
   *  or a structured failure (`storage` for quota exhaustion, `failed` for decode/upload error). */
  attachImage?: (
    bytes: Uint8Array,
    mimeType: string,
    filename?: string,
  ) => Promise<
    | { uuid: string; bytes: number; mimeType: string }
    | { failure: 'storage' | 'failed'; message?: string }
  >;
  now?: () => number;
  onStopped?: () => void;
  onActivity?: () => void;
}

export interface BridgeRouteHost {
  readonly cb: BridgeHostCallbacks;
  assertAlive(req: BridgePendingRequest): void;
  livePolicy(req: BridgePendingRequest): Promise<Pick<CallCtx, 'app' | 'settings'>>;
  checkWriteRate(now: number, count: number): void;
  recordCommittedWrite(ctx: CallCtx): void;
  checkTrashRate(now: number, count: number): void;
  recordTrashRate(now: number, count: number): void;
  checkFolderCreateRate(now: number, count: number): void;
  recordFolderCreateRate(now: number, count: number): void;
  checkImageRate(now: number, count: number): void;
  recordImageRate(now: number, count: number): void;
  logAction(ctx: CallCtx, method: string, ids: string[], outcome: string, count?: number): Promise<void>;
  afterWrite(): Promise<void>;
}

export interface CallCtx {
  committed?: boolean;
  host: BridgeRouteHost;
  req: BridgePendingRequest;
  app: BridgeAppSettings;
  settings: BridgeSettings;
  now: number;
}

export function asString(v: unknown): string | null {
  return typeof v === 'string' ? v : null;
}

export function asStringArray(v: unknown): string[] | null {
  if (!Array.isArray(v) || !v.every((x) => typeof x === 'string')) return null;
  return v as string[];
}

export function resolveFolderParam(
  raw: string,
  settings: BridgeSettings,
  folders: readonly FolderDef[],
  allowed: ReadonlySet<string>,
): string | null {
  const trimmed = raw.trim();
  if (trimmed === '/' || trimmed === '') {
    if (!folderInScope(null, settings, folders, allowed)) throw new BridgeError('not_found');
    return null;
  }
  // Exact folder id first.
  if (folders.some((f) => f.id === trimmed)) {
    if (!allowed.has(trimmed)) throw new BridgeError('not_found');
    return trimmed;
  }
  // Match by full folder path among in-scope folders only.
  const norm = trimmed.replace(/^\/+|\/+$/g, '');
  const mutable = folders as FolderDef[];
  const inScopeFolders = folders.filter((f) => allowed.has(f.id));
  const exact = inScopeFolders.filter((f) => folderNamePath(mutable, f.id).join('/') === norm);
  if (exact.length === 1) return exact[0]!.id;
  if (exact.length > 1) {
    throw new BridgeError('bad_request', { message: 'More than one folder has that path; use the folder id.' });
  }
  const lower = norm.toLowerCase();
  const ci = inScopeFolders.filter((f) => folderNamePath(mutable, f.id).join('/').toLowerCase() === lower);
  if (ci.length === 1) return ci[0]!.id;
  if (ci.length > 1) {
    throw new BridgeError('bad_request', { message: 'More than one folder has that path; use the folder id.' });
  }
  throw new BridgeError('not_found');
}

export function wireFolder(folderId: string | null, folders: readonly FolderDef[]): { id: string | null; path: string } {
  if (!folderId) return { id: null, path: '' };
  const path = folderNamePath(folders as FolderDef[], folderId).join('/');
  if (!path) return { id: null, path: '' };
  return { id: folderId, path };
}

// C0 controls, DEL, C1 controls, line/paragraph separators, zero-width/BOM, and bidi overrides/isolates.
// eslint-disable-next-line no-control-regex -- strip C0/C1/zero-width/bidi control characters
export const CONTROL_CHARS_RE = /[\u0000-\u001f\u007f-\u009f\u061c\u200b-\u200f\u2028\u2029\u202a-\u202e\u2066-\u2069\ufeff]/g;
export const BLOB_SCHEME_RE = /pn:(?:img|file)\//gi;

// The folder tree and section locks can change outside IndexedDB during a write.
// Check again after the log so a refusal rolls back both (bridgeProtectedWrites.test.ts).
export async function finishNoteAccess(ctx: CallCtx, rows: LocalNote[], destination?: string | null): Promise<void> {
  const { method, client } = ctx.req;
  await appendBridgeLog(ctx.host.cb.account, {
    at: new Date(ctx.now).toISOString(),
    method,
    ids: rows.map((row) => row.id),
    ...(method === 'notes.readImage' ? { count: 1 } : {}),
    outcome: 'ok',
    client,
  });
  const { app, settings } = await ctx.host.livePolicy(ctx.req);
  if (method === 'notes.create' && ctx.req.params.folder == null && destination !== settings.home) {
    throw new BridgeError('not_found');
  }
  const allowed = allowedFolderIds(settings, app.folders);
  const views = app.protectedViews ?? [];
  if (destination !== undefined && !folderInScope(destination, settings, app.folders, allowed)) {
    throw new BridgeError('not_found');
  }
  for (const row of rows) {
    if (!visibleNote(row, settings, app.folders, views, allowed) ||
      (method === 'notes.trash' && inSection({ type: row.type, trashed: 1 }, views))) {
      throw new BridgeError('not_found');
    }
  }
}

export async function writeBridgeNoteBody(
  account: string,
  row: LocalNote,
  nextBody: string,
  now: number,
): Promise<string> {
  const currentRev = bodyRev(row.body);
  if (nextBody === row.body) return currentRev;
  // Step 5: keep pre-burst History copy unless the row's body is already the
  // bridge's own last write (durable in `bridgeRevs`, 5.5 step 5).
  const revs = await readBridgeRevs(account, now);
  if (revs[row.id]?.rev !== currentRev) {
    await keepCurrentText(row, now, { by: 'bridge' });
  }
  // Step 6: write via updateNoteFrom (joins this transaction; counted: false
  // so agent edits are never booked as the person's writing stats).
  const written = await updateNoteFrom(row.id, () => ({ body: nextBody }), { counted: false });
  if (!written) throw new BridgeError('read_only');
  const nextRev = bodyRev(nextBody);
  revs[row.id] = { rev: nextRev, at: now };
  await writeBridgeRevs(account, revs, now);
  return nextRev;
}
