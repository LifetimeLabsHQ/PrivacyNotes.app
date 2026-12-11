import type { PushFailureReason } from './pushFailures';
import type { SyncFault } from './syncFaults';
import type { SyncPassEntry } from './syncLog';
import { formatBytes } from './formatBytes';

/** Compact privacy-safe storage summary included in the support report.
 *  Counts and byte totals only - never titles, filenames or paths. */
export type SupportStorageSummary = {
  serverNotesBytes: number;
  serverFilesBytes: number;
  localBytes?: number;
  pendingGc: number;
};

function compactSize(bytes: number): string {
  return formatBytes(bytes).replace(/\.0+(\s)/, '$1').replace(/\s+/g, '');
}

/**
 * People paste the support report in public threads, so it must be safe to
 * publish as it stands: the account id is shortened, note and file ids are
 * 8-character prefixes, nothing carries free text, and no request path, table
 * or function is named. It stays English on purpose: one fixed shape greps well.
 */

type Breadcrumb = { t: string; event: string } & Record<string, unknown>;

// An id inside a breadcrumb value: a run of hex and dashes long enough to
// be more than a prefix.
const ID_RUN = /[0-9a-fA-F-]{9,}/g;

/** A breadcrumb value as the report prints it. A string that is not one
 *  short token becomes "other", so a URL, an email, a path or a run of words
 *  cannot pass; an id inside one is cut to its first 8 characters. */
function cleanValue(v: unknown): unknown {
  if (v === null || typeof v === 'boolean' || typeof v === 'number') return v;
  if (typeof v !== 'string' || !/^[A-Za-z0-9_.:-]{1,40}$/.test(v)) return 'other';
  return v.replace(ID_RUN, (m) => (/\d/.test(m) ? m.slice(0, 8) : m));
}

function breadcrumbLine(b: Breadcrumb): string {
  // `message` is free text by the authDiag.ts rule: a console read shows
  // it, the report never does.
  const { t, event, message: _message, ...rest } = b;
  const clean = Object.fromEntries(Object.entries(rest).map(([k, v]) => [k, cleanValue(v)]));
  const detail = Object.keys(clean).length > 0 ? `  ${JSON.stringify(clean)}` : '';
  return `  ${t}  ${String(cleanValue(event))}${detail}`;
}

function safeIso(ms: number): string {
  return Number.isFinite(ms) ? new Date(ms).toISOString() : 'invalid';
}

function faultLine(f: SyncFault): string {
  const at = safeIso(f.at).replace(/\.\d{3}Z$/, 'Z');
  const cols = [
    f.step.padEnd(11),
    String(f.status ?? '-').padEnd(4),
    (f.code ?? '-').padEnd(10),
    f.ref ?? '-',
  ];
  return `  ${at}  ${cols.join(' ')}${(f.n ?? 1) > 1 ? `  x${f.n}` : ''}`;
}

export function buildSupportReport(input: {
  pubkey: string;
  device: string;
  version: string;
  /** Set when the vault is local-only or registered without ever syncing. */
  mode?: 'local-only' | 'never-synced';
  /** Server vs local byte totals and pending blob GC count (safe to publish). */
  storage?: SupportStorageSummary;
  /** The account's files are in its own storage: the kind, never the address. */
  ownStorage?: boolean;
  /** The notes are there too (step 3). */
  ownNotes?: boolean;
  /** Why this device cannot use that storage now (ownStorageStanding): a fixed word, never the address. */
  ownHere?: string | null;
  unsynced: number;
  pendingUploads: number;
  refusedUploads?: number;
  lastOkAt: number | null;
  /** The notes the last pass could not push. */
  failed: ReadonlyArray<{ id: string; reason: PushFailureReason; chars: number }>;
  /** Oldest first, as syncLog.ts keeps them. */
  passes: SyncPassEntry[];
  /** Oldest first, as syncFaults.ts keeps them. */
  faults: SyncFault[];
  /** Oldest first, as authDiag.ts keeps them. */
  breadcrumbs: Breadcrumb[];
}): string {
  const { pubkey, failed, passes, faults, breadcrumbs, storage } = input;
  const account = `${pubkey.slice(0, 6)}...${pubkey.slice(-4)}`;
  const storageLine = storage
    ? `Storage: server notes=${compactSize(storage.serverNotesBytes)} files=${compactSize(storage.serverFilesBytes)}${
        storage.localBytes !== undefined ? `, local=${compactSize(storage.localBytes)}` : ''
      }, pending_gc=${storage.pendingGc}`
    : null;
  return [
    'PrivacyNotes support report',
    `Account: ${account}`,
    `Device: ${input.device}`,
    `Version: ${input.version}`,
    ...(input.ownStorage ? ['Files: own storage'] : []),
    ...(input.ownNotes ? ['Notes: own storage'] : []),
    ...(input.ownHere ? [`Own storage here: ${input.ownHere}`] : []),
    ...(input.mode ? [`Mode: ${input.mode}`] : []),
    ...(storageLine ? [storageLine] : []),
    `Unsynced notes: ${input.unsynced}`,
    `Pending file uploads: ${input.pendingUploads}`,
    ...(input.refusedUploads ? [`Refused file uploads: ${input.refusedUploads}`] : []),
    `Last sync: ${input.lastOkAt !== null ? safeIso(input.lastOkAt) : 'never'}`,
    ...(failed.length > 0
      ? ['', 'Not backed up:', ...failed.map((f) => `  ${f.id.slice(0, 8)}  ${f.reason}  ${f.chars} chars`)]
      : []),
    '',
    'Recent passes (newest first):',
    ...[...passes].reverse().map((e) =>
      `  ${safeIso(e.at)}  ${e.ok ? 'ok' : 'FAILED'}  up=${e.up} down=${e.down}${e.failed ? ` failed=${e.failed}` : ''}${e.halted ? ` halted=${e.halted.reason}:${e.halted.unreached}` : ''}${(e.n ?? 1) > 1 ? ` x${e.n}` : ''}  ${e.ms}ms`,
    ),
    '',
    'Recent failures (newest first):',
    ...(faults.length > 0 ? [...faults].reverse().map(faultLine) : ['  none']),
    '',
    'Auth breadcrumbs (newest first):',
    ...[...breadcrumbs].reverse().map(breadcrumbLine),
  ].join('\n');
}
