/**
 * Automatic backups, what this device remembers. Device-local, never synced
 * (a folder belongs to one machine). Every key goes through the demo bucket:
 * `?demo=1` shares the origin, so an unbucketed key would prune real backups.
 */
import { useSyncExternalStore } from 'react';
import { credentialKey } from '../demo';
import { createListeners } from '../listeners';
import { readJson } from '../localStore';
import type { BackupKeep, BackupPeriod, BackupType, PlacedFile } from './plan';

export interface AutoBackupConfig {
  on: boolean;
  type: BackupType;
  period: BackupPeriod;
  keep: BackupKeep;
  /** Phones: skip a run on a metered connection. */
  wifiOnly: boolean;
  /** Phones: a system notification when a backup is overdue. */
  notify: boolean;
  /** The last good run, ms: a placed file or "no changes". */
  lastGood?: number;
  lastFingerprint?: string;
  lastRef?: string;
  destination?: string;
  /** A native picker can replace the folder before returning to the web view. */
  changingFolder?: boolean;
  /** The last failed run, ms, and its cause. */
  lastFailure?: number;
  /** A repeat partial can avoid another write, but must retry the missing files. */
  partialFingerprint?: string;
  partialRef?: string;
  /** A shrunk backup waits for that confirmation. */
  shrunk?: { items: number; previous: number };
  /** Tier 3 "Not today": no due message before this time, ms. */
  snoozedUntil?: number;
}

type RunResult = 'ok' | 'unchanged' | 'failed' | 'stopped';
/** Why a run failed. The pane and the messages own the wording. */
export type FailureCause =
  | 'gone' | 'denied' | 'full' | 'mismatch' | 'tooLarge' | 'seal' | 'permission' | 'offline' | 'unknown';

export interface RunLogEntry {
  at: number;
  result: RunResult;
  bytes?: number;
  /** Pictures and files the backup could not include. */
  missing?: number;
  cause?: FailureCause;
  /** The destination read the file back and it matched. */
  checked?: boolean;
}

export interface AutoBackupState {
  config: AutoBackupConfig;
  files: PlacedFile[];
  log: RunLogEntry[];
}

const LOG_MAX = 20;

export const AUTO_BACKUP_CONFIG_KEY = () => credentialKey('privacynotes.autoBackup');
const CONFIG_KEY = AUTO_BACKUP_CONFIG_KEY;
const FILES_KEY = () => credentialKey('privacynotes.autoBackup.files');
const LOG_KEY = () => credentialKey('privacynotes.autoBackup.log');

/** Phones back up weekly and keep three; a computer daily and seven. */
function defaultConfig(phone: boolean): AutoBackupConfig {
  return phone
    ? { on: false, type: 'full', period: 'week', keep: 3, wifiOnly: true, notify: true }
    : { on: false, type: 'full', period: 'day', keep: 7, wifiOnly: false, notify: true };
}

let phoneDefault = false;
let state: AutoBackupState | null = null;
let cached: string | null = null;
let cachedFiles: string | null = null;
let cachedLog: string | null = null;
type Stored = Partial<AutoBackupConfig> & Partial<Pick<AutoBackupState, 'files' | 'log'>>;
const { subscribe, notify } = createListeners();

// A split writer echoes the embedded list it read, even after saving a
// different list. After restart, require a matching split success so a
// stale mirror left by a quota error cannot undo a complete checkpoint.
function reconcile(saved: Stored, separate: string | null, history: string | null): void {
  if (!saved.files || !separate) return;
  const embedded = JSON.stringify(saved.files);
  if (separate === embedded) return;
  const files: PlacedFile[] = JSON.parse(separate);
  if (!Array.isArray(files)) return;
  const log: RunLogEntry[] = history ? JSON.parse(history) : [];
  const latest = files.at(-1);
  const completed = latest && latest.owner === undefined && latest.at === saved.lastGood
    && log[0]?.result === 'ok' && log[0].at === latest.at && history !== JSON.stringify(saved.log)
    && !saved.files.some((file) => file.ref === latest.ref && file.at === latest.at);
  const prior: Stored | null = cached && state ? JSON.parse(cached) : null;
  const echoed = prior && prior.destination === saved.destination && JSON.stringify(prior.files) === embedded;
  if (!completed && !echoed) return;
  if (!completed && state && separate === cachedFiles) {
    saved.files = state.files.slice();
    return;
  }
  if (completed && state && saved.destination && state.config.destination === saved.destination
    && !state.config.changingFolder && !saved.changingFolder) {
    // Keep placements made since the split writer read its snapshot. Entries
    // that it deliberately retired belong to the snapshot and stay retired.
    const last = saved.files.at(-1);
    const index = last ? state.files.findIndex((file) => file.ref === last.ref && file.at === last.at) : -1;
    if (!last || index >= 0) {
      const known = new Set([...saved.files, ...files].map((file) => file.ref));
      const added = state.files.slice(index + 1).filter((file) => !known.has(file.ref));
      files.splice(-1, 0, ...added);
      const entries = state.log.filter((entry) => added.some((file) => file.at === entry.at));
      log.splice(1, 0, ...entries);
    }
  }
  saved.files = files;
  if (completed) saved.log = log.slice(0, LOG_MAX);
}

function load(): AutoBackupState {
  // A tab can acquire the run lock before its storage event is delivered.
  let saved: Stored | null = null;
  try {
    const raw = localStorage.getItem(CONFIG_KEY());
    const separate = localStorage.getItem(FILES_KEY());
    const history = localStorage.getItem(LOG_KEY());
    if (state && raw === cached && separate === cachedFiles && history === cachedLog) return state;
    if (raw) saved = JSON.parse(raw) as Stored;
    if (saved) reconcile(saved, separate, history);
    cached = raw;
    cachedFiles = separate;
    cachedLog = history;
  } catch {
    if (state) return state;
  }
  const { files = readJson<PlacedFile[]>(FILES_KEY(), []), log = readJson<RunLogEntry[]>(LOG_KEY(), []), ...stored } = saved ?? {};
  // Older lists only recorded missing files in the corresponding history row.
  for (const file of files) {
    if (file.partial === undefined && log.some((entry) => entry.at === file.at && entry.missing)) file.partial = true;
  }
  state = { config: { ...defaultConfig(phoneDefault), ...stored }, files, log };
  return state;
}

function publish(next: AutoBackupState): void {
  state = next;
  notify();
}

/** Called once at start, before the first read, so a phone gets phone defaults. */
export function setPhoneDefaults(phone: boolean): void {
  if (phoneDefault === phone) return;
  phoneDefault = phone;
  state = null;
}

export function getAutoBackup(): AutoBackupState {
  return load();
}

/** A successful write pairs the fingerprint with the exact list it describes.
 *  A failed write leaves the last durable state in memory too. */
export function patchConfig(patch: Partial<AutoBackupConfig>, files?: PlacedFile[], entry?: RunLogEntry, expectedFiles?: PlacedFile[]): boolean {
  const prev = load();
  if (expectedFiles && prev.files !== expectedFiles) return false;
  const config = { ...prev.config, ...patch };
  for (const key of Object.keys(config) as (keyof AutoBackupConfig)[]) {
    if (config[key] === undefined) delete config[key];
  }
  const next = {
    config,
    files: files ?? prev.files,
    log: entry ? [entry, ...prev.log].slice(0, LOG_MAX) : prev.log,
  };
  try {
    const raw = JSON.stringify({ ...config, files: next.files, log: next.log });
    if (localStorage.getItem(CONFIG_KEY()) !== cached || localStorage.getItem(FILES_KEY()) !== cachedFiles
      || localStorage.getItem(LOG_KEY()) !== cachedLog) return false;
    localStorage.setItem(CONFIG_KEY(), raw);
    cached = raw;
  } catch {
    return false;
  }
  // Already open older tabs still read these lists. The checkpoint above
  // stays authoritative if storage cannot also hold the compatibility copies.
  try {
    const separate = JSON.stringify(next.files);
    if (localStorage.getItem(FILES_KEY()) === cachedFiles) {
      localStorage.setItem(FILES_KEY(), separate);
      cachedFiles = separate;
      if (localStorage.getItem(LOG_KEY()) === cachedLog) {
        const history = JSON.stringify(next.log);
        localStorage.setItem(LOG_KEY(), history);
        cachedLog = history;
      }
    }
  } catch {
    /* The checkpoint includes both records. */
  }
  publish(next);
  return true;
}

export function setFiles(files: PlacedFile[], expectedFiles?: PlacedFile[]): boolean {
  return patchConfig({}, files, undefined, expectedFiles);
}

export function addLog(entry: RunLogEntry): void {
  patchConfig({}, undefined, entry);
}

/** Forget everything: a different account arrived on this device, and one
 *  account never writes into another account's folder. */
export function clearAutoBackup(): void {
  for (const key of [CONFIG_KEY(), FILES_KEY(), LOG_KEY()]) {
    try {
      localStorage.removeItem(key);
    } catch {
      /* nothing stored that could be read back either */
    }
  }
  state = null;
  publish(load());
}

// Another tab of this browser wrote the setup, the list or the history.
// Without a fresh read, this tab would run on its old copy: a backup that
// is not due, and a files list that drops the other tab's newest file.
if (typeof window !== 'undefined') {
  window.addEventListener('storage', (e) => {
    if (e.key !== null && ![CONFIG_KEY(), FILES_KEY(), LOG_KEY()].includes(e.key)) return;
    publish(load());
  });
}

export function useAutoBackupState(): AutoBackupState {
  return useSyncExternalStore(subscribe, getAutoBackup, getAutoBackup);
}
