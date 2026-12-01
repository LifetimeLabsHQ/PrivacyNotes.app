/**
 * Local desktop bridge client for `privacynotes` and `privacynotes mcp` (GitHub #1035).
 *
 * Connects to the running, unlocked PrivacyNotes desktop app over a local Unix
 * domain socket (macOS, Linux) or named pipe (Windows), verifies the app's
 * proof of possession of the per-start key from `bridge.json` before sending
 * any request, MACs the request line, and returns the parsed answer.
 *
 * `bridge.json` is always located beside `pn.mjs` (never from an environment
 * variable) and re-read on every call because its endpoint/key rotate on each
 * listener start.
 *
 * Spec: docs/internal/plans/cli-local-access.md (sections 3.3, 4.1 to 4.3)
 */
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createConnection } from 'node:net';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { CliError, EXIT } from './core';

/** Wire protocol version spoken with `src-tauri/src/bridge.rs`. */
const BRIDGE_PROTOCOL_VERSION = 1;
/** Maximum UTF-8 bytes per protocol line (4 MiB). */
const BRIDGE_MAX_LINE_BYTES = 4 * 1024 * 1024;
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
    case 'notes.create':
      return 'Add notes';
    case 'notes.move':
    case 'notes.tag':
      return 'Move and tag';
    case 'notes.edit':
      return 'Edit notes';
    case 'notes.trash':
    case 'notes.restore':
      return 'Move to trash';
    default:
      return 'Read';
  }
}

/** Map a structured error from the desktop bridge host to its CLI exit code and message (3.3). */
function bridgeRefusalToCliError(
  code: string,
  errorObj: Record<string, unknown>,
  method: string,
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
        `${label} is switched off for local access on this computer.`,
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
    case 'wrong_account':
      return new CliError(
        EXIT.notConnected,
        'wrong_account',
        'OTHER ACCOUNT',
        'PrivacyNotes is signed in to a different account than this computer.',
        'switch accounts in PrivacyNotes, or run privacynotes logout',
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
        'read the note again and retry with the new --base',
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
          return finishErr(new CliError(EXIT.input, 'too_large', 'TOO LARGE', 'The request is over the 4 MB limit.'));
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
        return finishErr(bridgeRefusalToCliError(code, errObj, method));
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
                ? new CliError(EXIT.input, 'too_large', 'TOO LARGE', 'The response is over the 4 MB limit.')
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
              ? new CliError(EXIT.input, 'too_large', 'TOO LARGE', 'The response is over the 4 MB limit.')
              : bridgeUnreachable(),
          );
        }
        chunks.push(part);
        const lineBuf = chunks.length === 1 ? chunks[0]! : Buffer.concat(chunks, total);
        chunks.length = 0;
        bufferedBytes = 0;
        start = nl + 1;
        // Strip trailing CR if any.
        const trimmed = lineBuf.length > 0 && lineBuf[lineBuf.length - 1] === 0x0d
          ? lineBuf.subarray(0, lineBuf.length - 1)
          : lineBuf;
        handleLine(trimmed.toString('utf8'));
      }
    });
  });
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
    // Rule 4: with --folder, where rule 3 would have gone to the cloud, exit 3 instead.
    if (input.folder !== undefined) {
      throw new CliError(
        EXIT.notConnected,
        err.id,
        err.title,
        `${err.detail} Saving to a specific folder needs the desktop app.`,
        err.fix,
        err.extra,
      );
    }
    // Rule 3: fall back to the cloud inbox.
    const cloud = await input.saveCloud();
    return { ...cloud, via: 'cloud' };
  }
}
