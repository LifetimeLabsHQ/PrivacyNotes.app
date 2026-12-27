/**
 * The stored session, sealed under a key from the phrase while the app lock
 * is armed, so a storage copy opens it only with the phrase. Plain is read
 * first, then `<session name>-sealed`; nothing unopenable is removed.
 */
import { base64ToBytes, bytesToBase64, decryptBytesAad, deriveSessionSealKey, encryptBytesAad } from '@notes/shared';
import { sameStoredSession } from './sessionWriteGuard';
import { isDemoMode } from './demo';
import { logAuthEvent } from './authDiag';

const SESSION_SEAL_RELEASED = true;
const PREFIX = 'pnsess1:';
// A settle or a reseal rewrites a session only when its access token has
// longer than this to live: auth-js refreshes within the last 90 seconds,
// and a rewrite during another tab's refresh would make that tab discard
// its rotated token (its commit check sees the stored copy change).
const SETTLE_MARGIN_S = 300;

const utf8 = new TextEncoder();
const fromUtf8 = new TextDecoder();

let sessionName: string | null = null;
let armedNow: () => boolean = () => false;
/** The key that seals: the live sign-in's. */
let sealKey: Uint8Array | null = null;
/** Every key this page holds, the sealing one first: a key held for a sign-in
 *  that is not live yet opens only, except for a matching refresh. */
const openers: Uint8Array[] = [];
const attempts = new Set<Uint8Array>();
// The SDK can remove a prior session before it writes the arriving one.
// A parked registration keeps this overlay even after its temporary key goes.
let pending: { value?: string | null; parked: boolean } | null = null;
let unopenedLogged = false;

/** Whether writes seal at all: the release switch, or a dev build. */
export function sessionSealReleased(): boolean {
  return SESSION_SEAL_RELEASED || import.meta.env.DEV === true;
}

/** auth.tsx names the auth library's session key once, at module load. */
export function setSessionStorageName(name: string): void {
  sessionName = name;
}

/** phraseAtRest.ts says whether the app lock is armed (`appLockArmed`). */
export function setSessionSealArmed(armed: () => boolean): void {
  armedNow = armed;
}

export function isSessionName(key: string): boolean {
  return sessionName !== null && key === sessionName;
}

export function sealedName(key: string): string {
  return `${key}-sealed`;
}

function sameKey(a: Uint8Array, b: Uint8Array): boolean {
  return a.length === b.length && a.every((v, i) => v === b[i]);
}

function aad(key: string): string {
  return `privacynotes-session-v1|${key}`;
}

/** The key of a phrase, or null for a value that is not one. */
export function sessionSealKeyFor(phrase: string): Uint8Array | null {
  try {
    return deriveSessionSealKey(phrase);
  } catch {
    return null;
  }
}

/**
 * A door gave this phrase: its key now opens a sealed session in this page.
 * It seals new sessions only once its sign-in goes live (`adoptSessionSeal`), or at once
 * when this page holds no sealing key yet (the unlock, whose phrase the lock
 * screen proved belongs here).
 */
export function holdSessionSeal(phrase: string, mode?: 'open'): (park?: boolean) => void {
  const noop = () => {};
  if (isDemoMode()) return noop;
  const key = sessionSealKeyFor(phrase);
  if (!key) return noop;
  if (mode === 'open') {
    pending ??= { parked: false };
    attempts.add(key);
    return (park) => {
      if (!attempts.delete(key)) return;
      if (pending && park) pending.parked = true;
      if (!attempts.size && !pending?.parked) pending = null;
      key.fill(0);
    };
  }
  if (!openers.some((k) => sameKey(k, key))) openers.push(key);
  if (!sealKey) {
    sealKey = key;
    settleStoredSession();
  }
  return noop;
}

/**
 * The sign-in of this phrase went live: its key seals from now on, and a
 * session sealed under the key before it is sealed again under this one.
 */
export function adoptSessionSeal(phrase: string): void {
  if (isDemoMode()) return;
  const key = sessionSealKeyFor(phrase);
  if (!key) return;
  if (!openers.some((k) => sameKey(k, key))) openers.push(key);
  const staged = pending?.value;
  pending = null;
  sealKey = key;
  openers.sort((a, b) => (sameKey(a, key) ? -1 : sameKey(b, key) ? 1 : 0));
  if (sessionName && staged != null) store?.commit(sessionName, staged);
  else settleStoredSession(true);
}

/** The live sign-in ended: no key stays in this page. */
export function dropSessionSeal(): void {
  for (const k of openers) k.fill(0);
  openers.length = 0;
  for (const key of attempts) key.fill(0);
  attempts.clear();
  pending = null;
  sealKey = null;
}

/** A copy of the key that seals now, or null: a pass keeps it to find the
 *  copy it wrote, after the page's key may have changed. */
export function sealKeyCopy(): Uint8Array | null {
  return sealKey ? new Uint8Array(sealKey) : null;
}

/** Whether a write of the session should be sealed now. */
export function sealsNow(): boolean {
  return sessionSealReleased() && !isDemoMode() && armedNow();
}

export function awaitingSessionSeal(): boolean {
  return pending !== null;
}

export function pendingSession(): string | null | undefined {
  return pending?.value;
}

export function stageSession(value: string | null | undefined): void {
  if (pending) pending.value = value;
}

export function hasSealKey(): boolean {
  return sealKey !== null;
}

/** `pnsess1:<nonce>:<ciphertext>` under the sealing key, or null without one. */
export function sealSession(key: string, value: string): string | null {
  if (!sealKey) return null;
  return sealWith(key, value, sealKey);
}

function sealWith(key: string, value: string, withKey: Uint8Array): string {
  const { ciphertext, nonce } = encryptBytesAad(utf8.encode(value), withKey, aad(key));
  return `${PREFIX}${bytesToBase64(nonce)}:${bytesToBase64(ciphertext)}`;
}

// A refresh invalidates the previous copy even when registration later fails.
// Only the original opener may replace it, and only for the same user and session.
export function sealRefresh(key: string, raw: string, value: string): string | null {
  for (const opener of [...openers, ...attempts]) {
    const previous = openSessionWith(key, raw, opener);
    if (previous && sameStoredSession(previous, value)) return sealWith(key, value, opener);
  }
  return null;
}

/** A sealed copy opened with one key, or null. */
export function openSessionWith(key: string, raw: string, with_: Uint8Array): string | null {
  if (!raw.startsWith(PREFIX)) return null;
  const parts = raw.slice(PREFIX.length).split(':');
  if (parts.length !== 2) return null;
  try {
    return fromUtf8.decode(decryptBytesAad(base64ToBytes(parts[1]!), base64ToBytes(parts[0]!), with_, aad(key)));
  } catch {
    return null;
  }
}

/** A sealed copy opened with a key this page holds, or null. */
export function openSession(key: string, raw: string): string | null {
  for (const k of [...openers, ...attempts]) {
    const opened = openSessionWith(key, raw, k);
    if (opened !== null) return opened;
  }
  if (openers.length > 0 && !unopenedLogged) {
    unopenedLogged = true;
    logAuthEvent('storage:session-unseal-failed');
  }
  return null;
}

function farFromExpiry(json: string): boolean {
  try {
    const at = (JSON.parse(json) as { expires_at?: unknown }).expires_at;
    return typeof at === 'number' && at - Date.now() / 1000 > SETTLE_MARGIN_S;
  } catch {
    return false;
  }
}

/** The raw reads and writes the settle needs, set by trustStorage.ts. */
type SessionStore = {
  commit(key: string, value: string): void;
  /** This tab is trusted: only then does the settle touch the shared copy. */
  trusted(): boolean;
  readPlain(key: string): string | null;
  readSealed(key: string): string | null;
  writePlain(key: string, value: string): boolean;
  writeSealed(key: string, value: string): boolean;
  removePlain(key: string): void;
  removeSealed(key: string): void;
};
let store: SessionStore | null = null;

export function setSessionStore(s: SessionStore): void {
  store = s;
}

/**
 * Rewrite the stored session as the lock rule calls for: sealed when armed
 * with a key held, else plain; only when the form differs (or `reseal`) and
 * far from a refresh. `pageEnds` (lock reload) waives the margin on a
 * reseal: the key goes with the page and a tab without it cannot refresh.
 */
export function settleStoredSession(reseal = false, pageEnds = false): void {
  if (!store || !sessionName || !sessionSealReleased() || isDemoMode()) return;
  // A tab that is not trusted keeps its own session in memory; the shared
  // copy is a trusted tab's, and its lock rule reads as off here.
  if (!store.trusted() || awaitingSessionSeal()) return;
  const name = sessionName;
  const plain = store.readPlain(name);
  const sealedRaw = store.readSealed(name);
  if (sealsNow()) {
    if (!sealKey) return;
    if (plain !== null) {
      // The margin holds at the page's end too: a tab without the key that
      // read this plain copy may be refreshing it in the last 90 seconds.
      if (!farFromExpiry(plain)) return;
      const sealed = sealSession(name, plain);
      if (sealed && store.writeSealed(name, sealed)) store.removePlain(name);
      return;
    }
    if (reseal && sealedRaw !== null) {
      const opened = openSession(name, sealedRaw);
      if (opened === null || (!pageEnds && !farFromExpiry(opened))) return;
      const sealed = sealSession(name, opened);
      if (sealed && openSessionWith(name, sealedRaw, sealKey) === null) store.writeSealed(name, sealed);
    }
    return;
  }
  if (plain === null && sealedRaw !== null) {
    const opened = openSession(name, sealedRaw);
    if (opened === null || !farFromExpiry(opened)) return;
    if (store.writePlain(name, opened)) store.removeSealed(name);
  }
}
