/**
 * A person's own storage, through the app (docs/contrib/own-storage.md,
 * section 7, PR 4). In the desktop and Android apps every request to the
 * person's storage goes through the app's own commands
 * (src-tauri/src/own_storage/), which build, sign and send it to the one
 * storage the person confirmed on this device. The page never holds the
 * storage secret: the system's own prompt takes it, and no command hands it
 * back. The page names an operation on an object of the account's folder;
 * the URL, the date, the signature and every header but the conditions of a
 * put are made on the native side.
 *
 * Loaded on demand only: nothing here is on the boot path.
 */
import { bytesToBase64 } from '@notes/shared';
import { inNativeShell } from './appShell';
import { detectPlatform } from './devices';
import { forgetOwnStorageMemory } from './ownStorageUse';

/** The storage the setting asks for, as the person typed it. The secret is not part of it. */
export type StorageRequest =
  | { kind: 's3'; account: string; endpoint: string; bucket: string; region: string; style: 'path' | 'host'; keyId: string }
  | { kind: 'webdav'; account: string; address: string; user: string };

/**
 * A step 3 object (own-storage.md, 8.3): ids are lowercase uuids, nonces 48
 * lowercase hex characters. The keys are `ownStorageNames.ts`'s.
 */
export type StorageObject = { kind: 'note' | 'history'; id: string; nonce: string } | { kind: 'settings' | 'list'; nonce: string };

/** A step 3 folder: a kind's, or a shard (two lowercase hex characters) of the note or history folder. */
export type StorageFolder = { kind: 'notes' | 'history'; shard?: string } | { kind: 'settings' | 'lists' };

/**
 * One operation on the account's folder. A file is named by its lowercase
 * uuid (step 2); a step 3 object by `object`, and only ever created. A list,
 * MKCOL or PROPFIND with no `folder` is the account's own folder, as in step 2.
 */
export type StorageOp =
  | { kind: 'get'; uuid: string; versionId?: string; range?: string }
  | { kind: 'head'; uuid: string }
  | { kind: 'put'; uuid: string; cond: 'none' | 'create' | { match: string } }
  | { kind: 'delete'; uuid: string }
  | { kind: 'mpCreate'; uuid: string }
  | { kind: 'mpPart'; uuid: string; uploadId: string; partNumber: number }
  | { kind: 'mpComplete'; uuid: string; uploadId: string; parts: Array<{ partNumber: number; etag: string }> }
  | { kind: 'mpAbort'; uuid: string; uploadId: string }
  | { kind: 'list'; startAfter?: string; continuation?: string; maxKeys: number }
  | { kind: 'bucketHead' }
  | { kind: 'mkcol' }
  | { kind: 'propfind'; depth: 0 | 1 }
  | { kind: 'get'; object: StorageObject }
  | { kind: 'head'; object: StorageObject }
  | { kind: 'put'; object: StorageObject; cond: 'create' }
  | { kind: 'delete'; object: StorageObject }
  | { kind: 'list'; folder: StorageFolder; continuation?: string; maxKeys: number }
  | { kind: 'list'; everything: true; continuation?: string; maxKeys: number }
  | { kind: 'mkcol'; folder: StorageFolder }
  | { kind: 'propfind'; depth: 0 | 1; folder: StorageFolder }
  | { kind: 'deleteFolder'; folder: { kind: 'notes' | 'history' | 'settings' | 'lists' } };

/** Step 2's operations: a file by its uuid, and the account's own folder. Step 2's modules and their fakes take only these. */
export type FileOp = Exclude<StorageOp, { object: StorageObject } | { folder: unknown } | { everything: true }>;

/** Which storage a request is for: the one the setup tests, or the one in use. */
export type StorageTarget = 'pending' | 'pinned';

/** The storage's answer: its status, the few headers the app keeps, the body. */
export interface StorageAnswer {
  status: number;
  headers: Record<string, string>;
  /** S3 only: the code of a refusal (`SignatureDoesNotMatch`, `NoSuchKey`, ...). */
  s3Code: string | null;
  body: Uint8Array;
}

/** A storage as the app holds it on this device. Never its secret. */
export interface StorageView {
  kind: 's3' | 'webdav';
  account: string;
  host: string;
  port: number | null;
  bucket?: string;
  region?: string;
  style?: 'path' | 'host';
  keyId?: string;
  folder?: string;
  user?: string;
}

export interface StorageStatus {
  pinned: StorageView | null;
  /** Where this device keeps the secret of the storage in use. */
  secret: 'device' | 'memory' | 'unchecked' | 'refused' | 'none';
  pending: StorageView | null;
  /** A request with the pending storage has passed, so it can be saved. */
  tested: boolean;
}

/** What a command answered instead: a short code that names no host, bucket or folder. */
export class StorageCommandError extends Error {
  constructor(readonly code: string) {
    super(code);
    this.name = 'StorageCommandError';
  }
}

async function command<T>(cmd: string, args?: Record<string, unknown> | Uint8Array, headers?: Record<string, string>): Promise<T> {
  const { invoke } = await import('@tauri-apps/api/core');
  try {
    return await invoke<T>(cmd, args, headers ? { headers } : undefined);
  } catch (err) {
    throw new StorageCommandError(typeof err === 'string' && err.length > 0 && err.length <= 40 ? err : 'failed');
  }
}

/** The native side's frame: four bytes of header length, a JSON header, the body. */
export function unframe(framed: ArrayBuffer): StorageAnswer {
  const length = new DataView(framed).getUint32(0);
  const header = JSON.parse(new TextDecoder().decode(new Uint8Array(framed, 4, length))) as {
    status: number;
    headers: [string, string][];
    s3Code: string | null;
  };
  return { status: header.status, headers: Object.fromEntries(header.headers), s3Code: header.s3Code ?? null, body: new Uint8Array(framed, 4 + length) };
}

/**
 * One request to a storage of this device, for `account`. A put sends its
 * bytes as the raw body; Android's web view has no raw body, so there it is
 * one base64 string.
 */
export async function storageRequest(target: StorageTarget, account: string, op: StorageOp, bytes?: Uint8Array): Promise<StorageAnswer> {
  const call = { which: target, account, op };
  if (op.kind !== 'put' && op.kind !== 'mpPart') return unframe(await command<ArrayBuffer>('own_storage_request', { call }));
  if (!bytes) throw new StorageCommandError('bad-request');
  const framed =
    detectPlatform() === 'android'
      ? await command<ArrayBuffer>('own_storage_request', { call, b64: bytesToBase64(bytes) })
      : await command<ArrayBuffer>('own_storage_request', bytes, { 'x-own-storage': JSON.stringify(call) });
  return unframe(framed);
}

/** The system prompt for a storage the setup is about to test; resolves once the person said OK. */
export function beginStorage(request: StorageRequest): Promise<void> {
  return command('own_storage_begin', { request });
}

/** Saves the pending storage and its secret, once a request with them passed. */
export function commitStorage(): Promise<'device' | 'memory'> {
  return command('own_storage_commit');
}

export function cancelStorage(): Promise<void> {
  return command('own_storage_cancel');
}

/** Another device: the prompt for the storage of the key record, then the app's own check. */
export function adoptStorage(request: StorageRequest): Promise<'device' | 'memory' | 'unchecked'> {
  return command('own_storage_adopt', { request });
}

/** The notice's button: the prompt for the secret alone, then the app's own check. */
export function askStorageSecret(): Promise<'device' | 'memory' | 'unchecked'> {
  return command('own_storage_ask_secret');
}

export function storageStatus(): Promise<StorageStatus> {
  return command('own_storage_status');
}

/** At sign-out, an account switch, and once the move back has removed the storage's copies. */
export function removeStorage(): Promise<void> {
  return command('own_storage_remove');
}

/** The storage a restore reads (own-storage.md, S6): the setup's fields without an account. The secret is not part of it. */
export type RestoreStorageRequest =
  | { kind: 's3'; endpoint: string; bucket: string; region: string; style: 'path' | 'host'; keyId: string }
  | { kind: 'webdav'; address: string; user: string };

/** A step 3 object a restore reads. History stays in the storage, unread (S6). */
type RestoreObject = { kind: 'note'; id: string; nonce: string } | { kind: 'settings' | 'list'; nonce: string };

/**
 * One read of a restore (8.10), and nothing else: the storage's top level
 * (the account folders), one account's lists, a GET of one account's list,
 * note version, settings or file. There is no shape for a write.
 */
export type RestoreOp =
  | { kind: 'top'; continuation?: string }
  | { kind: 'lists'; account: string; continuation?: string }
  | { kind: 'get'; account: string; uuid: string }
  | { kind: 'get'; account: string; object: RestoreObject };

/**
 * The app's own window for a storage to restore from: it names the storage,
 * with no account, and takes its secret. Answers the token of the restore's
 * session, which every read hands back. A developer build only (decision 8).
 */
export async function restoreBegin(request: RestoreStorageRequest): Promise<string> {
  return command<string>('own_storage_restore_begin', { request });
  throw new StorageCommandError('unsupported');
}

/** One read of the storage a restore's window confirmed. A restore sends no bytes. */
export async function restoreRequest(session: string, op: RestoreOp): Promise<StorageAnswer> {
  return unframe(await command<ArrayBuffer>('own_storage_restore_request', { call: { session, op } }));
  throw new StorageCommandError('unsupported');
}

/**
 * Near the end of a restore's two hours the app asks, in its own window,
 * whether to go on with the same storage (flow.rs, `restore_watch`). That
 * window stands over this page, which the person cannot use meanwhile while
 * the restore reads on behind it, so the app says so with an event:
 * `onChange(true)` as the window opens, `(false)` as it is answered. Answers
 * the call that ends the listening.
 */
export async function watchRestoreAsk(onChange: (asking: boolean) => void): Promise<() => void> {
  const { listen } = await import('@tauri-apps/api/event');
  return listen<boolean>('pn-restore-asking', (event) => onChange(event.payload === true));
  return () => {};
}

/** The restore ended, or the start screen opened: the app drops the storage and its secret. */
export async function restoreEnd(): Promise<void> {
  await command<void>('own_storage_restore_end');
}

/**
 * The storage and its secret go with the account (rule 10): at sign-out, at
 * an account switch, and when a start finishes a sign-out that did not end.
 * Nothing outside the apps. It never throws: a request names its account, so
 * what a failed removal leaves is no use to the next one.
 */
export async function forgetStorage(askedAt?: number): Promise<void> {
  // Nor anything of it in this page: the web dev build's secret, the store each account's files use (PR 2b).
  // `askedAt` (performance.now() when the sign-out asked) keeps a view of the arriving account that came since.
  forgetOwnStorageMemory(askedAt);
  if (!inNativeShell()) return;
  try {
    await removeStorage();
  } catch {
    /* see above */
  }
}
