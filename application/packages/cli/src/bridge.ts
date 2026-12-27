/**
 * Desktop bridge client: no request leaves before the app proves it holds the per-start key.
 * `bridge.json` sits beside `pn.mjs` (never from an environment variable) and is re-read on
 * every call because its endpoint and key rotate on each listener start.
 */
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { closeSync, constants as fsConstants, fstatSync, lstatSync, openSync, readFileSync, readSync } from 'node:fs';
import { createConnection } from 'node:net';
import { homedir } from 'node:os';
import { basename, dirname, join, posix, win32 } from 'node:path';
import { fileURLToPath } from 'node:url';
import { CliError, EXIT } from './core';

/** Wire protocol version spoken with `src-tauri/src/bridge.rs`. */
const BRIDGE_PROTOCOL_VERSION = 1;
/** Maximum UTF-8 bytes per protocol line (16 MiB, matching `bridge.rs`). */
const BRIDGE_MAX_LINE_BYTES = 16 * 1024 * 1024;
/** Maximum local picture file size accepted for attach (10 MB). */
export const CLI_MAX_IMAGE_BYTES = 10 * 1000 * 1000;
/** Timeout for connect + hello + server proof verification (5 s). */
const BRIDGE_HELLO_TIMEOUT_MS = 5_000;
/** Timeout for line 4 reply after line 3 has been written (35 s). */
const BRIDGE_REPLY_TIMEOUT_MS = 35_000;

interface BridgePointer {
  v: 1;
  endpoint: string;
  key: string;
}

export interface BridgeCallOptions {
  /** Override pointer path (used in tests; production never reads env). */
  pointerPath?: string;
  helloTimeoutMs?: number;
  replyTimeoutMs?: number;
}

export type BridgeCaller = <T = Record<string, unknown>>(
  method: string,
  params: Record<string, unknown>,
  client: 'cli' | 'mcp',
) => Promise<T>;

const isLowerHex = (s: unknown, len: number): s is string =>
  typeof s === 'string' && s.length === len && /^[0-9a-f]+$/.test(s);

const PIPE_PREFIX = '\\\\.\\pipe\\app.privacynotes.bridge.';

export function isBridgePipe(endpoint: string): boolean {
  return endpoint.startsWith(PIPE_PREFIX) && isLowerHex(endpoint.slice(PIPE_PREFIX.length), 32);
}

/** Pointer file beside `pn.mjs` (`<app local data>/cli/bridge.json`). Never from env. */
function defaultBridgePointerPath(): string {
  return join(dirname(fileURLToPath(import.meta.url)), 'bridge.json');
}

function readBridgePointer(pointerPath = defaultBridgePointerPath()): BridgePointer | null {
  try {
    const raw = JSON.parse(readFileSync(pointerPath, 'utf8')) as Record<string, unknown>;
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
    if (raw.v !== BRIDGE_PROTOCOL_VERSION) return null;
    if (typeof raw.endpoint !== 'string' || !raw.endpoint.trim()) return null;
    if (process.platform === 'win32' && !isBridgePipe(raw.endpoint)) return null;
    if (!isLowerHex(raw.key, 64)) return null;
    return { v: 1, endpoint: raw.endpoint, key: raw.key };
  } catch {
    return null;
  }
}

export function hmacHex(keyBytes: Buffer, parts: readonly string[]): string {
  const h = createHmac('sha256', keyBytes);
  for (const p of parts) h.update(p, 'utf8');
  return h.digest('hex');
}

function bridgeUnreachable(reason?: 'version'): CliError {
  if (reason === 'version') {
    return new CliError(
      EXIT.notConnected,
      'unreachable',
      'UPDATE NEEDED',
      'This privacynotes does not match the running PrivacyNotes app.',
      'open PrivacyNotes once, which refreshes the installed copy',
    );
  }
  return new CliError(
    EXIT.notConnected,
    'unreachable',
    'NOT REACHABLE',
    'PrivacyNotes is not running, is locked, or local access is off.',
    'open and unlock PrivacyNotes, then turn on local access in Settings › CLI',
  );
}

function bridgeTimeout(): CliError {
  return new CliError(
    EXIT.network,
    'timeout',
    'TIMED OUT',
    'No answer came from PrivacyNotes after the request went out.',
    'check the note in PrivacyNotes before retrying',
  );
}

function actionLabelForMethod(method: string): string {
  switch (method) {
    case 'tasks.create':
    case 'notes.create':
      return 'Add notes';
    case 'folders.create':
    case 'folders.rename':
    case 'folders.delete':
    case 'notes.move':
    case 'notes.tag':
      return 'Organize';
    case 'tasks.complete':
    case 'notes.edit':
      return 'Edit notes';
    case 'notes.trash':
    case 'notes.restore':
      return 'Move to trash';
    case 'notes.readImage':
      return 'Pictures';
    case 'notes.attachImage':
      return 'Pictures and Edit notes';
    default:
      return 'Read';
  }
}

/** Map a structured error from the desktop bridge host to its CLI exit code and message (3.3). */
function bridgeRefusalToCliError(
  code: string,
  errorObj: Record<string, unknown>,
  method: string,
  client: 'cli' | 'mcp',
): CliError {
  const extra: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(errorObj)) {
    if (k !== 'code') extra[k] = v;
  }
  const hasExtra = Object.keys(extra).length > 0 ? extra : undefined;

  switch (code) {
    case 'not_allowed': {
      const label = actionLabelForMethod(method);
      return new CliError(
        EXIT.refused,
        'not_allowed',
        'NOT ALLOWED',
        method === 'notes.attachImage' ? `Attaching pictures requires ${label}.` : `${label} is switched off for local access on this computer.`,
        `Turn on ${label} in Settings > CLI on this computer`,
        hasExtra,
      );
    }
    case 'not_found':
      return new CliError(
        EXIT.refused,
        'not_found',
        'NOT FOUND',
        'That note or folder was not found in your local access scope.',
        undefined,
        hasExtra,
      );
    case 'read_only':
      return new CliError(
        EXIT.refused,
        'read_only',
        'READ ONLY',
        'The note is read-only and cannot be changed.',
        undefined,
        hasExtra,
      );
    case 'not_pro':
      return new CliError(
        EXIT.refused,
        'not_pro',
        'PRO REQUIRED',
        'Local access requires PrivacyNotes Pro.',
        undefined,
        hasExtra,
      );
    case 'rate_limited': {
      const wait = typeof errorObj.retryAfter === 'number' ? errorObj.retryAfter : 60;
      return new CliError(
        EXIT.refused,
        'rate_limited',
        'SLOW DOWN',
        'Too many actions in a short time.',
        `wait ${wait} seconds, then try again`,
        hasExtra,
      );
    }
    case 'bad_markdown':
      return new CliError(
        EXIT.refused,
        'bad_markdown',
        'CANNOT EDIT',
        'The edit was refused because it would drop, move or inject pictures, files, links or HTML.',
        undefined,
        hasExtra,
      );
    case 'bad_request':
      return new CliError(
        EXIT.input,
        'bad_request',
        'BAD INPUT',
        typeof errorObj.message === 'string' && errorObj.message ? errorObj.message : 'The request arguments were not valid.',
        undefined,
        hasExtra,
      );
    case 'too_large':
      return new CliError(
        EXIT.input,
        'too_large',
        'TOO LARGE',
        'The note or response is over the size limit.',
        undefined,
        hasExtra,
      );
    case 'quota_exceeded':
      return new CliError(
        EXIT.refused,
        'quota_exceeded',
        'STORAGE FULL',
        'Your PrivacyNotes storage is full.',
        'free up storage or upgrade your plan in Settings > Storage',
        hasExtra,
      );
    case 'wrong_account':
      return new CliError(
        EXIT.notConnected,
        'wrong_account',
        'OTHER ACCOUNT',
        'PrivacyNotes is signed in to a different account than this computer.',
        client === 'mcp'
          ? 'switch accounts in PrivacyNotes, or reconnect privacynotes'
          : 'switch accounts in PrivacyNotes, or run privacynotes logout',
        hasExtra,
      );
    case 'timeout':
      return bridgeTimeout();
    case 'conflict': {
      const rev = typeof errorObj.rev === 'string' ? errorObj.rev : undefined;
      return new CliError(
        EXIT.conflict,
        'conflict',
        'CONFLICT',
        rev ? `The note changed since you read it (current rev: ${rev}).` : 'The note changed since you read it.',
        client === 'mcp'
          ? 'call read_note again and retry with the new base'
          : 'read the note again and retry with the new --base',
        hasExtra,
      );
    }
    case 'in_use':
      return new CliError(
        EXIT.conflict,
        'in_use',
        'NOTE OPEN',
        'The note is open in PrivacyNotes.',
        'open another note in PrivacyNotes, or close this one',
        hasExtra,
      );
    case 'not_empty':
      return new CliError(
        EXIT.refused,
        'not_empty',
        'NOT EMPTY',
        'The folder is not empty. Move or remove its notes and subfolders first.',
        undefined,
        hasExtra,
      );
    case 'already_exists':
      return new CliError(
        EXIT.refused,
        'already_exists',
        'ALREADY EXISTS',
        'A folder with that name already exists there.',
        undefined,
        hasExtra,
      );
    default:
      return new CliError(
        EXIT.refused,
        code || 'internal',
        'REFUSED',
        `PrivacyNotes refused the request (${code || 'internal'}).`,
        undefined,
        hasExtra,
      );
  }
}

/**
 * Execute one request against the local desktop bridge.
 * One connection per request: hello -> proof -> MAC'd request -> answer -> close (L13, 4.3).
 */
export function bridgeCall<T = Record<string, unknown>>(
  method: string,
  params: Record<string, unknown>,
  client: 'cli' | 'mcp',
  opts?: BridgeCallOptions,
): Promise<T> {
  const pointer = readBridgePointer(opts?.pointerPath);
  if (!pointer) return Promise.reject(bridgeUnreachable());

  const keyBytes = Buffer.from(pointer.key, 'hex');
  const cn = randomBytes(16).toString('hex');
  const helloTimeoutMs = opts?.helloTimeoutMs ?? BRIDGE_HELLO_TIMEOUT_MS;
  const replyTimeoutMs = opts?.replyTimeoutMs ?? BRIDGE_REPLY_TIMEOUT_MS;

  return new Promise<T>((resolve, reject) => {
    let settled = false;
    let requestSent = false;
    let timer: NodeJS.Timeout | null = null;
    const chunks: Buffer[] = [];
    let bufferedBytes = 0;

    const sock = createConnection(pointer.endpoint);

    const finishErr = (err: CliError) => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      sock.destroy();
      reject(err);
    };

    const finishOk = (value: T) => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      sock.destroy();
      resolve(value);
    };

    const armTimer = (ms: number, onExpire: () => void) => {
      if (timer) clearTimeout(timer);
      timer = setTimeout(onExpire, ms);
    };

    armTimer(helloTimeoutMs, () => finishErr(bridgeUnreachable()));

    sock.on('connect', () => {
      if (settled) return;
      sock.write(`${JSON.stringify({ v: BRIDGE_PROTOCOL_VERSION, cn })}\n`);
    });

    sock.on('error', () => {
      finishErr(requestSent ? bridgeTimeout() : bridgeUnreachable());
    });

    sock.on('close', () => {
      if (!settled) finishErr(requestSent ? bridgeTimeout() : bridgeUnreachable());
    });

    const handleLine = (line: string) => {
      if (!requestSent) {
        let hello: Record<string, unknown>;
        try {
          const parsed: unknown = JSON.parse(line);
          if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
            return finishErr(bridgeUnreachable());
          }
          hello = parsed as Record<string, unknown>;
        } catch {
          return finishErr(bridgeUnreachable());
        }
        if (hello.error === 'unsupported') {
          return finishErr(bridgeUnreachable('version'));
        }
        if (!isLowerHex(hello.sn, 32) || !isLowerHex(hello.proof, 64)) {
          return finishErr(bridgeUnreachable());
        }
        const expectedHex = hmacHex(keyBytes, ['srv', cn, hello.sn]);
        const gotBuf = Buffer.from(hello.proof, 'hex');
        const expBuf = Buffer.from(expectedHex, 'hex');
        if (gotBuf.length !== expBuf.length || !timingSafeEqual(gotBuf, expBuf)) {
          // Never send line 3 when the peer did not prove possession of key (4.2, 4.3).
          return finishErr(bridgeUnreachable());
        }

        const reqJson = JSON.stringify({ method, params, client });
        const mac = hmacHex(keyBytes, ['req', hello.sn, reqJson]);
        const line3 = `${mac} ${reqJson}\n`;
        if (Buffer.byteLength(line3, 'utf8') > BRIDGE_MAX_LINE_BYTES) {
          return finishErr(new CliError(EXIT.input, 'too_large', 'TOO LARGE', 'The request is over the 16 MB limit.'));
        }
        requestSent = true;
        armTimer(replyTimeoutMs, () => finishErr(bridgeTimeout()));
        sock.write(line3);
        return;
      }

      let reply: Record<string, unknown>;
      try {
        const parsed: unknown = JSON.parse(line);
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
          return finishErr(bridgeTimeout());
        }
        reply = parsed as Record<string, unknown>;
      } catch {
        return finishErr(bridgeTimeout());
      }
      if (reply.ok === true && reply.result !== undefined) {
        return finishOk(reply.result as T);
      }
      if (reply.ok === false && reply.error && typeof reply.error === 'object' && !Array.isArray(reply.error)) {
        const errObj = reply.error as Record<string, unknown>;
        const code = typeof errObj.code === 'string' ? errObj.code : 'internal';
        return finishErr(bridgeRefusalToCliError(code, errObj, method, client));
      }
      return finishErr(bridgeTimeout());
    };

    sock.on('data', (chunk: Buffer) => {
      if (settled) return;
      let start = 0;
      while (start < chunk.length && !settled) {
        const nl = chunk.indexOf(0x0a, start);
        if (nl === -1) {
          const slice = start === 0 ? chunk : chunk.subarray(start);
          bufferedBytes += slice.length;
          if (bufferedBytes > BRIDGE_MAX_LINE_BYTES) {
            return finishErr(
              requestSent
                ? new CliError(EXIT.input, 'too_large', 'TOO LARGE', 'The response is over the 16 MB limit.')
                : bridgeUnreachable(),
            );
          }
          chunks.push(slice);
          return;
        }
        const part = chunk.subarray(start, nl);
        const total = bufferedBytes + part.length;
        if (total > BRIDGE_MAX_LINE_BYTES) {
          return finishErr(
            requestSent
              ? new CliError(EXIT.input, 'too_large', 'TOO LARGE', 'The response is over the 16 MB limit.')
              : bridgeUnreachable(),
          );
        }
        chunks.push(part);
        const lineBuf = chunks.length === 1 ? chunks[0]! : Buffer.concat(chunks, total);
        chunks.length = 0;
        bufferedBytes = 0;
        start = nl + 1;
        const trimmed = lineBuf.length > 0 && lineBuf[lineBuf.length - 1] === 0x0d
          ? lineBuf.subarray(0, lineBuf.length - 1)
          : lineBuf;
        handleLine(trimmed.toString('utf8'));
      }
    });
  });
}

export interface LocalImageFile {
  data: string;
  bytes: number;
  mimeType: string;
  filename: string;
}

function sniffImageMimeType(buf: Buffer): string | null {
  if (
    buf.length >= 8
    && buf[0] === 0x89
    && buf[1] === 0x50
    && buf[2] === 0x4e
    && buf[3] === 0x47
    && buf[4] === 0x0d
    && buf[5] === 0x0a
    && buf[6] === 0x1a
    && buf[7] === 0x0a
  ) {
    return 'image/png';
  }
  if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
    return 'image/jpeg';
  }
  if (buf.length >= 6) {
    const head = buf.subarray(0, 6).toString('ascii');
    if (head === 'GIF87a' || head === 'GIF89a') return 'image/gif';
  }
  if (
    buf.length >= 12
    && buf.subarray(0, 4).toString('ascii') === 'RIFF'
    && buf.subarray(8, 12).toString('ascii') === 'WEBP'
  ) {
    return 'image/webp';
  }
  return null;
}

const WIN_DEVICE_NAME_RE = /^(con|prn|aux|nul|conin\$|conout\$|com\d|lpt\d) *(?:[.:]|$)/i;

/**
 * Reject Windows UNC shares (`\\host\share`, `//host/share`), device/NT paths
 * (`\\.\pipe\...`, `\\?\...`), and reserved DOS device names before opening a file
 * so a path cannot trigger SMB traffic or block on a Windows device handle.
 */
export function isUnsafeWindowsPath(filePath: string, platform: string = process.platform): boolean {
  if (platform !== 'win32') return false;
  if (/^[\\/]{2}/.test(filePath)) return true;
  const seg = filePath.split(/[\\/]/).pop() ?? '';
  return WIN_DEVICE_NAME_RE.test(seg.replace(/^[a-z]:/i, ''));
}

/** True when `filePath` is an absolute local path (no Windows UNC/device or drive-relative paths). */
export function isAbsoluteLocalPath(filePath: string, platform: string = process.platform): boolean {
  if (isUnsafeWindowsPath(filePath, platform)) return false;
  if (platform === 'win32') return /^[A-Za-z]:[\\/]/.test(filePath);
  return filePath.startsWith('/');
}

/**
 * Read and validate a local PNG, JPEG, GIF or WebP file before sending over
 * the desktop bridge. Opens the file once with O_NONBLOCK when supported,
 * checks file type and size via `fstatSync` on that descriptor, reads at most
 * `CLI_MAX_IMAGE_BYTES + 1` bytes from the same handle, and verifies magic bytes.
 */
export function readLocalImageFile(filePath: string, client: 'cli' | 'mcp' = 'cli'): LocalImageFile {
  let path = filePath.trim();
  if (!path) {
    throw new CliError(EXIT.input, 'cannot_read', 'CANNOT READ', 'Name a picture file path.', 'check the path');
  }
  if (isUnsafeWindowsPath(path)) {
    throw new CliError(EXIT.input, 'cannot_read', 'CANNOT READ', 'Network and device paths are not supported.', 'pass a local PNG, JPEG, GIF or WebP file');
  }
  let openFlags = fsConstants.O_RDONLY | (fsConstants.O_NONBLOCK ?? 0);
  if (client === 'mcp') {
    const windows = process.platform === 'win32';
    const paths = windows ? win32 : posix;
    const pictures = paths.join(homedir(), 'Pictures');
    const root = paths.join(pictures, 'PrivacyNotes');
    const name = paths.basename(path);
    const folder = paths.dirname(windows ? win32.normalize(path) : path);
    const inside = windows ? folder.toLowerCase() === root.toLowerCase() : path === posix.join(root, name);
    if (!inside || !name || name === '.' || name === '..' || !isAbsoluteLocalPath(root)
      || (windows && (name.includes(':') || path.split(/[\\/]/).includes('..')))) throw new Error('picture refused');
    path = paths.join(root, name);
    if (isUnsafeWindowsPath(path)
      || lstatSync(pictures).isSymbolicLink() || lstatSync(root).isSymbolicLink() || lstatSync(path).isSymbolicLink()) {
      throw new Error('picture refused');
    }
    openFlags |= fsConstants.O_NOFOLLOW ?? 0;
  }
  let fd: number;
  try {
    fd = openSync(path, openFlags);
  } catch {
    throw new CliError(EXIT.input, 'cannot_read', 'CANNOT READ', `privacynotes cannot read ${path}.`, 'check the path');
  }
  let buf: Buffer;
  try {
    const st = fstatSync(fd);
    if (!st.isFile()) {
      throw new CliError(EXIT.input, 'cannot_read', 'CANNOT READ', `${path} is not a regular file.`, 'pass a PNG, JPEG, GIF or WebP file');
    }
    if (st.size === 0) {
      throw new CliError(EXIT.input, 'empty', 'EMPTY PICTURE', `${path} is empty.`, 'check the file');
    }
    if (st.size > CLI_MAX_IMAGE_BYTES) {
      throw new CliError(EXIT.input, 'too_large', 'TOO LARGE', 'Pictures must be 10 MB or smaller.');
    }
    const maxRead = CLI_MAX_IMAGE_BYTES + 1;
    let target = Buffer.allocUnsafe(Math.min(st.size + 1, maxRead));
    let offset = 0;
    while (offset < maxRead) {
      if (offset === target.length) {
        const grown = Buffer.allocUnsafe(Math.min(target.length * 2, maxRead));
        target.copy(grown, 0, 0, offset);
        target = grown;
      }
      const n = readSync(fd, target, offset, target.length - offset, null);
      if (n === 0) break;
      offset += n;
    }
    buf = target.subarray(0, offset);
  } catch (err) {
    if (err instanceof CliError) throw err;
    throw new CliError(EXIT.input, 'cannot_read', 'CANNOT READ', `privacynotes cannot read ${path}.`, 'check the path');
  } finally {
    try {
      closeSync(fd);
    } catch {
      /* ignore close errors */
    }
  }
  if (buf.length === 0) {
    throw new CliError(EXIT.input, 'empty', 'EMPTY PICTURE', `${path} is empty.`, 'check the file');
  }
  if (buf.length > CLI_MAX_IMAGE_BYTES) {
    throw new CliError(EXIT.input, 'too_large', 'TOO LARGE', 'Pictures must be 10 MB or smaller.');
  }
  const mimeType = sniffImageMimeType(buf);
  if (!mimeType) {
    throw new CliError(EXIT.input, 'bad_image', 'UNSUPPORTED PICTURE', 'Only PNG, JPEG, GIF and WebP pictures are supported.');
  }
  return {
    data: buf.toString('base64'),
    bytes: buf.length,
    mimeType,
    filename: basename(path),
  };
}

/** Codes for which `save` may fall back from the local bridge to the cloud inbox (3.5). */
const SAVE_FALLBACK_CODES = new Set(['unreachable', 'wrong_account', 'not_pro', 'not_allowed']);

export interface SaveRouteResult {
  id: string;
  title: string;
  tags: string[];
  bytes: number;
  folder?: { id: string | null; path: string };
  via: 'app' | 'cloud';
}

/**
 * Unified save path for `privacynotes save` and MCP `save_note` (section 3.5).
 * Tries the local desktop bridge first, then falls back to the cloud inbox
 * only when every rule of section 3.5 holds.
 */
export async function saveWithBridgeFallback(input: {
  markdown: string;
  title?: string;
  tags: string[];
  folder?: string;
  hasAttachments?: boolean;
  client: 'cli' | 'mcp';
  connection: { account: string } | null;
  callBridge: BridgeCaller;
  saveCloud: () => Promise<{ id: string; title: string; tags: string[]; bytes: number }>;
}): Promise<SaveRouteResult> {
  const bytes = Buffer.byteLength(input.markdown, 'utf8');
  const params: Record<string, unknown> = {
    markdown: input.markdown,
    tags: input.tags,
    ...(input.title !== undefined ? { title: input.title } : {}),
    ...(input.folder !== undefined ? { folder: input.folder } : {}),
    ...(input.connection ? { account: input.connection.account } : {}),
  };

  try {
    const res = await input.callBridge<{
      noteId: string;
      title: string;
      tags: string[];
      folder?: { id: string | null; path: string };
      bytes?: number;
      via?: 'app';
    }>('notes.create', params, input.client);
    return {
      id: res.noteId,
      title: res.title,
      tags: res.tags ?? input.tags,
      bytes: res.bytes ?? bytes,
      ...(res.folder ? { folder: res.folder } : {}),
      via: 'app',
    };
  } catch (err) {
    if (!(err instanceof CliError)) throw err;
    // Rule 5: never fall back after timeout (the note may already exist).
    if (err.id === 'timeout') throw err;
    const eligible = SAVE_FALLBACK_CODES.has(err.id) && input.connection !== null;
    if (!eligible) throw err;
    // Rule 4: with --folder or --attach, where rule 3 would have gone to the cloud, exit 3 instead.
    if (input.folder !== undefined || input.hasAttachments) {
      const reason = input.hasAttachments
        ? 'Saving a note with pictures needs the desktop app.'
        : 'Saving to a specific folder needs the desktop app.';
      throw new CliError(
        EXIT.notConnected,
        err.id,
        err.title,
        `${err.detail} ${reason}`,
        err.fix,
        err.extra,
      );
    }
    // Rule 3: fall back to the cloud inbox.
    const cloud = await input.saveCloud();
    return { ...cloud, via: 'cloud' };
  }
}
