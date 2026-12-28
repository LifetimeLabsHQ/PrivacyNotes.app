/**
 * Automatic backups, where the file goes: `native` (Rust holds the folder;
 * this side sends a name and bytes, never a path), `folder` (a browser handle
 * whose permission can lapse), `download`. All but a download are read back.
 */
import { bytesToBase64 } from '@notes/shared';
import { createKeyStore } from '../keyStore';
import { detectPlatform } from '../devices';
import { sha256Hex } from '../sha256Hex';
import { readBlobBytes } from '../attachment/readBlob';
import { saveBlob } from '../saveFile';
import type { FailureCause } from './store';

export type DestinationKind = 'native' | 'folder' | 'download';

export interface DestinationStatus {
  /** The folder's name, for display. */
  label: string;
  /** Desktop only: the full path. */
  path?: string;
  reachable: boolean;
  /** `folder` only: the browser wants a click before the next write. */
  needsPermission?: boolean;
  handle?: FileSystemDirectoryHandle;
}

export interface Placed {
  ref: string;
  name: string;
  bytes: number;
  /** The destination read the file back and it matched. */
  checked: boolean;
  /** A browser reservation can be withdrawn until the runner lists it. */
  discard?: () => Promise<void>;
}

/** A run that could not place its file, with a cause the UI can word. */
export class DestinationError extends Error {
  constructor(override readonly cause: FailureCause, readonly occupied = false) {
    super(cause);
    this.name = 'DestinationError';
  }
}

export function destinationKind(): DestinationKind {
  if (detectPlatform() !== 'web') return 'native';
  return typeof window !== 'undefined' && 'showDirectoryPicker' in window ? 'folder' : 'download';
}

export function isPhone(): boolean {
  const p = detectPlatform();
  return p === 'ios' || p === 'android';
}

// ── native ──────────────────────────────────────────────────────────

const CHUNK_BYTES = 8 * 1024 * 1024;

const NATIVE_CAUSES: Record<string, FailureCause> = {
  gone: 'gone', 'no-destination': 'gone', denied: 'denied', full: 'full', mismatch: 'mismatch',
};

async function native<T>(cmd: string, args?: Record<string, unknown> | Uint8Array, headers?: Record<string, string>): Promise<T> {
  const { invoke } = await import('@tauri-apps/api/core');
  try {
    return await invoke<T>(cmd, args, headers ? { headers } : undefined);
  } catch (err) {
    if (err === 'occupied') throw new DestinationError('denied', true);
    throw new DestinationError(NATIVE_CAUSES[String(err)] ?? 'unknown');
  }
}

interface NativeStatus { label: string; path?: string | null; reachable?: boolean }

const fromNative = (s: NativeStatus | null): DestinationStatus | null =>
  s ? { label: s.label, ...(s.path ? { path: s.path } : {}), reachable: s.reachable ?? true } : null;

/** The web view's own encoder takes 3 ms for 8 MB on a Pixel 10; the shared
 *  helper, the fallback for an older web view, takes about 500 ms. */
function pieceBase64(piece: Uint8Array): string {
  const own = (piece as Uint8Array & { toBase64?: () => string }).toBase64;
  return own ? own.call(piece) : bytesToBase64(piece);
}

async function placeNative(name: string, bytes: Uint8Array, hash: string, signal?: AbortSignal): Promise<Placed> {
  const id = await native<number>('backup_dest_begin', { name });
  try {
    // Android's web view has no raw request body: Tauri would send the
    // piece as a JSON array of numbers, which is too slow for a backup.
    // Base64 text is one JSON string that Rust decodes in one pass.
    const android = detectPlatform() === 'android';
    for (let at = 0; at < bytes.length; at += CHUNK_BYTES) {
      signal?.throwIfAborted();
      const piece = bytes.subarray(at, at + CHUNK_BYTES);
      await native<void>('backup_dest_chunk', android ? { b64: pieceBase64(piece) } : piece, { 'x-backup-id': String(id) });
    }
    signal?.throwIfAborted();
    const placed = await native<{ ref: string; name: string; bytes: number }>('backup_dest_finish', { id, size: bytes.length, sha256: hash });
    return { ...placed, checked: true };
  } catch (err) {
    await native<void>('backup_dest_abort', { id }).catch(() => {});
    throw err;
  }
}

// ── browser folder ──────────────────────────────────────────────────

const DB_NAME = 'privacynotes-backup';
const DEMO_DB = 'privacynotes-backup-demo';
const STORE = 'folder';
const KEY = 'destination';

type PermissionHandle = FileSystemDirectoryHandle & {
  queryPermission?: (d: { mode: 'readwrite' }) => Promise<PermissionState>;
  requestPermission?: (d: { mode: 'readwrite' }) => Promise<PermissionState>;
};

const withStore = createKeyStore(DB_NAME, DEMO_DB, STORE);

const storedHandle = () => withStore<PermissionHandle>('readonly', (s) => s.get(KEY) as IDBRequest<PermissionHandle>);

async function folderStatus(): Promise<DestinationStatus | null> {
  const handle = await storedHandle();
  if (!handle) return null;
  const permission = (await handle.queryPermission?.({ mode: 'readwrite' }).catch(() => 'denied' as const)) ?? 'granted';
  return { handle, label: handle.name, reachable: permission !== 'denied', needsPermission: permission !== 'granted' };
}

/** The browser's own name for a failed write. */
function folderCause(err: unknown): FailureCause {
  const name = (err as { name?: string } | null)?.name;
  if (name === 'NotFoundError') return 'gone';
  if (name === 'NotAllowedError' || name === 'SecurityError') return 'permission';
  if (name === 'QuotaExceededError') return 'full';
  return 'unknown';
}

async function placeInFolder(name: string, bytes: Uint8Array, hash: string, signal?: AbortSignal, folder?: FileSystemDirectoryHandle): Promise<Placed> {
  signal?.throwIfAborted();
  const handle = folder ?? await storedHandle();
  if (!handle) throw new DestinationError('gone');
  try {
    signal?.throwIfAborted();
    // create: true also opens existing files. Only a definite absence permits a write.
    try {
      await handle.getFileHandle(name);
      throw new DestinationError('denied', true);
    } catch (err) {
      if ((err as Error)?.name === 'TypeMismatchError') throw new DestinationError('denied', true);
      if ((err as Error)?.name !== 'NotFoundError') throw err;
    }
    signal?.throwIfAborted();
    const file = await handle.getFileHandle(name, { create: true });
    // Creating a handle reserves the visible name, even if opening the
    // browser's temporary writer fails. Cleanup must cover both awaits.
    let out: FileSystemWritableFileStream | undefined;
    let reservation: File | undefined;
    let closed = false;
    const discard = async () => {
      try {
        const current = await handle.getFileHandle(name);
        if (!(await file.isSameEntry(current))) return;
        const data = await current.getFile();
        if (data.size !== (closed ? bytes.length : 0)) return;
        if (!closed && reservation && data.lastModified !== reservation.lastModified) return;
        if (closed && await sha256Hex(await readBlobBytes(data)) !== hash) return;
        if (await file.isSameEntry(await handle.getFileHandle(name))) await handle.removeEntry(name);
      } catch {
        // A lost grant or a replacement leaves the entry alone.
      }
    };
    try {
      signal?.throwIfAborted();
      reservation = await file.getFile();
      if (reservation.size !== 0) throw new DestinationError('denied', true);
      signal?.throwIfAborted();
      out = await file.createWritable({ mode: 'exclusive' } as FileSystemCreateWritableOptions);
      signal?.throwIfAborted();
      const current = await file.getFile();
      if (current.size || current.lastModified !== reservation.lastModified) {
        throw new DestinationError('denied', true);
      }
      signal?.throwIfAborted();
      await out.write(bytes as BufferSource);
      signal?.throwIfAborted();
      await out.close();
      closed = true;
      signal?.throwIfAborted();
      const back = await readBlobBytes(await file.getFile(), signal);
      const matches = back.length === bytes.length && (await sha256Hex(back)) === hash;
      signal?.throwIfAborted();
      if (!matches) {
        if (await file.isSameEntry(await handle.getFileHandle(name))) await handle.removeEntry(name).catch(() => {});
        throw new DestinationError('mismatch');
      }
      return { ref: name, name, bytes: bytes.length, checked: true, discard };
    } catch (writeErr) {
      if (!closed) await out?.abort?.().catch(() => {});
      if (!(writeErr instanceof DestinationError && writeErr.occupied)) await discard();
      signal?.throwIfAborted();
      throw writeErr;
    }
  } catch (err) {
    if ((err as { name?: string } | null)?.name === 'AbortError') throw err;
    if (err instanceof DestinationError) throw err;
    throw new DestinationError(folderCause(err));
  }
}

// ── the one interface ───────────────────────────────────────────────

export async function destinationStatus(): Promise<DestinationStatus | null> {
  const kind = destinationKind();
  if (kind === 'native') return fromNative(await native<NativeStatus | null>('backup_dest_status').catch(() => null));
  if (kind === 'folder') return folderStatus();
  return null;
}

/** Opens the folder picker. Null when the person cancels. */
export async function pickDestination(): Promise<DestinationStatus | null> {
  const kind = destinationKind();
  if (kind === 'native') return fromNative(await native<NativeStatus | null>('backup_dest_pick'));
  if (kind !== 'folder') return null;
  const picker = (window as unknown as {
    showDirectoryPicker: (o: { mode: 'readwrite'; id: string }) => Promise<FileSystemDirectoryHandle>;
  }).showDirectoryPicker;
  let handle: FileSystemDirectoryHandle;
  try {
    handle = await picker({ mode: 'readwrite', id: 'pn-backups' });
  } catch {
    return null; // dismissed
  }
  await withStore('readwrite', (s) => s.put(handle, KEY));
  return { label: handle.name, reachable: true, needsPermission: false };
}

/** `folder` only, from a click: ask the browser for the write permission again. */
export async function requestFolderPermission(): Promise<boolean> {
  const handle = await storedHandle();
  if (!handle?.requestPermission) return false;
  return (await handle.requestPermission({ mode: 'readwrite' }).catch(() => 'denied')) === 'granted';
}

export async function placeBackup(name: string, bytes: Uint8Array, signal?: AbortSignal, folder?: FileSystemDirectoryHandle): Promise<Placed> {
  const kind = destinationKind();
  const hash = await sha256Hex(bytes);
  signal?.throwIfAborted();
  if (kind === 'native') return placeNative(name, bytes, hash, signal);
  if (kind === 'folder') return placeInFolder(name, bytes, hash, signal, folder);
  const saved = await saveBlob(new Blob([bytes as BlobPart], { type: 'application/octet-stream' }), name);
  if (!saved.ok) throw new DestinationError('unknown');
  return { ref: name, name, bytes: bytes.length, checked: false };
}

/** Whether a file this device placed is still there. True when the place cannot say,
 *  so a copy is never dropped from the list on an error. */
export function backupExists(ref: string): Promise<boolean> {
  return placedAnswer(ref, () => true);
}

/** Whether the place says a file this device placed is there, for the check that
 *  skips an unchanged copy. False when the place cannot say (a provider error
 *  rejects, BackupFolderPlugin.kt), so the run writes a new copy rather than
 *  trusting one nobody could see. */
export function backupConfirmed(ref: string, onUnknown?: () => void): Promise<boolean> {
  return placedAnswer(ref, () => {
    onUnknown?.();
    return false;
  });
}

async function placedAnswer(ref: string, unsure: () => boolean): Promise<boolean> {
  const kind = destinationKind();
  if (kind === 'native') return native<boolean>('backup_dest_exists', { ref }).catch(unsure);
  if (kind === 'folder') {
    const handle = await storedHandle();
    if (!handle) return unsure();
    return handle.getFileHandle(ref).then(() => true, (err) => (err as { name?: string })?.name === 'NotFoundError' ? false : unsure());
  }
  return true;
}

/** Delete one file this device placed. Never throws: an old copy that will
 *  not go is not a failed backup. */
export async function removeBackup(ref: string, signal?: AbortSignal, folder?: FileSystemDirectoryHandle): Promise<boolean> {
  if (signal?.aborted) return false;
  const kind = destinationKind();
  try {
    if (kind === 'native') return await native<boolean>('backup_dest_delete', { ref });
    if (kind === 'folder') {
      const handle = folder ?? await storedHandle();
      if (!handle || signal?.aborted) return false;
      await handle.removeEntry(ref);
      return true;
    }
  } catch {
    /* gone already, or the folder is not reachable: leave it on the list */
  }
  return false;
}

export async function clearDestination(): Promise<void> {
  const kind = destinationKind();
  if (kind === 'native') await native<void>('backup_dest_clear').catch(() => {});
  if (kind === 'folder') await withStore('readwrite', (s) => s.delete(KEY));
}

/** Desktop: show the backup folder in the file manager. */
export async function revealDestination(): Promise<void> {
  if (detectPlatform() === 'desktop') await native<void>('backup_dest_reveal').catch(() => {});
}

/** Phones: the connection costs money or is limited. */
export async function connectionIsMetered(): Promise<boolean> {
  if (!isPhone()) return false;
  return native<boolean>('backup_dest_metered').catch(() => false);
}
