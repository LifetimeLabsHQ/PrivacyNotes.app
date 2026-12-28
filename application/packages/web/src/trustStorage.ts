/**
 * Trust-aware storage in the shape supabase-js auth.storage expects. Trusted devices
 * keep secrets in localStorage; an untrusted tab keeps them in page memory
 * (`tabSecrets`), never sessionStorage, which a browser can write to session-restore files.
 */

import { logAuthEvent } from './authDiag';
import { isDemoMode } from './demo';
import { createListeners } from './listeners';
import { assertSessionWrite, sameStoredSession } from './sessionWriteGuard';
import {
  awaitingSessionSeal,
  pendingSession,
  stageSession,
  hasSealKey,
  isSessionName,
  openSession,
  sealedName,
  sealSession,
  sealRefresh,
  sealsNow,
  setSessionStore,
} from './sessionSeal';

export const TRUST_KEY = 'privacynotes.trusted';
// This tab's own answer. The shared flag is one key for the whole browser, so a
// click in a second tab would move the first tab's PIN wrap and session to disk.
// A tab takes its answer once, at its first read or from its own sign-in, and
// keeps it in its own sessionStorage, which a reload keeps.
const TAB_TRUST_KEY = 'privacynotes.tabTrusted';
const trustListeners = createListeners();

/** Calls `cb` whenever this tab's trust mode flips via `setTabTrust` or `setTrustedDevice`. */
export const subscribeTrustChange = trustListeners.subscribe;

function writeTabTrust(trusted: boolean, emit: boolean): void {
  const next = trusted ? '1' : '0';
  let prev: string | null = null;
  try {
    prev = sessionStorage.getItem(TAB_TRUST_KEY);
    sessionStorage.setItem(TAB_TRUST_KEY, next);
  } catch {
    /* no sessionStorage */
  }
  if (emit && prev !== next) trustListeners.notify();
}

/** Defaults to untrusted when unset (safe for shared/public machines). */
export function isTrustedDevice(): boolean {
  try {
    const own = sessionStorage.getItem(TAB_TRUST_KEY);
    if (own === '1' || own === '0') return own === '1';
  } catch {
    /* no sessionStorage: the shared flag alone */
  }
  let shared = false;
  try {
    shared = localStorage.getItem(TRUST_KEY) === '1';
  } catch {
    return false;
  }
  writeTabTrust(shared, false);
  return shared;
}

/**
 * The browser's flag for a sign-in that keeps its secrets in memory, whose
 * database the next start may remove (untrustedLeftover.ts). Older versions
 * write '0' and keep secrets in sessionStorage, where the wipe cannot see
 * them, so '0' never wipes. Any value but '1' reads as untrusted.
 */
export const UNTRUSTED_IN_MEMORY = '0m';

/** The trust answer of this tab and of the browser: a sign-in this tab made. */
export function setTrustedDevice(trusted: boolean): void {
  try {
    localStorage.setItem(TRUST_KEY, trusted ? '1' : UNTRUSTED_IN_MEMORY);
  } catch {
    /* storage unavailable - nothing to persist, caller still gets in-memory session */
  }
  writeTabTrust(trusted, true);
}

/**
 * The trust answer of this tab alone. A provider sign-in sets it at the click
 * (its code verifier must outlive the redirect), and the browser's flag only
 * once its return is accepted (`hydrateFromOAuthSession`).
 */
export function setTabTrust(trusted: boolean): void {
  writeTabTrust(trusted, true);
}


// The secrets of a tab that is not trusted, in this page's memory.
const tabMemory = new Map<string, string>();

function dropOlderTabCopy(key: string): void {
  try {
    sessionStorage.removeItem(key);
  } catch {
    /* no sessionStorage */
  }
}

/**
 * This tab's own copy of a secret: the page's memory only, outside the demo. A
 * copy an older version left in sessionStorage is never read (it would sign a
 * restored tab back in) and goes at the next write, removal or start
 * (`purgeOlderTabCopies`). The demo keeps sessionStorage, with no real secret.
 */
export const tabSecrets: Storage = {
  get length(): number {
    if (isDemoMode()) {
      try { return sessionStorage.length; } catch { return 0; }
    }
    return tabMemory.size;
  },
  clear(): void {
    if (isDemoMode()) {
      try { sessionStorage.clear(); } catch { /* no sessionStorage */ }
      return;
    }
    tabMemory.clear();
  },
  key(index: number): string | null {
    if (isDemoMode()) {
      try { return sessionStorage.key(index); } catch { return null; }
    }
    return [...tabMemory.keys()][index] ?? null;
  },
  getItem(key: string): string | null {
    if (isDemoMode()) {
      try { return sessionStorage.getItem(key); } catch { return null; }
    }
    return tabMemory.get(key) ?? null;
  },
  setItem(key: string, value: string): void {
    if (isDemoMode()) {
      sessionStorage.setItem(key, value);
      return;
    }
    tabMemory.set(key, String(value));
    dropOlderTabCopy(key);
  },
  removeItem(key: string): void {
    if (!isDemoMode()) tabMemory.delete(key);
    dropOlderTabCopy(key);
  },
};

/**
 * At start: remove from sessionStorage the secrets an older version kept
 * there for a tab that was not trusted (the auth library's `sb-` keys and
 * the keys named), so the browser's next session-restore files no longer
 * hold them. Nothing reads them any more; this is for the disk.
 */
export function purgeOlderTabCopies(keys: readonly string[]): void {
  if (isDemoMode()) return;
  try {
    for (let i = sessionStorage.length - 1; i >= 0; i--) {
      const k = sessionStorage.key(i);
      if (k && (k.startsWith('sb-') || keys.includes(k))) sessionStorage.removeItem(k);
    }
  } catch {
    /* no sessionStorage */
  }
}

/** Test seam: empty this page's tab secrets. */
export function forgetTabSecrets(): void {
  tabMemory.clear();
}

// The auth library's own keys (the `sb-` prefix) while the demo runs.
// `?demo=1` runs on the same origin as a real install, and the demo holds
// no server session, so a client reading the shared stores would adopt the
// real account's session and refresh it over the network. In the demo those
// keys live here instead: the client starts with nothing, and the real
// session is never read, rotated or removed from a demo tab.
const demoAuthKeys = new Map<string, string>();

function isDemoAuthKey(key: string): boolean {
  return key.startsWith('sb-') && isDemoMode();
}

/** Storage-API-compatible object that supabase-js can consume directly. */
export const trustAwareStorage: Storage = {
  get length(): number {
    try {
      return tabSecrets.length + localStorage.length;
    } catch {
      return 0;
    }
  },
  clear(): void {
    if (isDemoMode()) {
      demoAuthKeys.clear();
      return;
    }
    stageSession(undefined);
    // Scoped to the auth library's own keys (sb-*) on purpose. This object is
    // handed to supabase-js as its Storage backing; a literal clear() would also
    // destroy the phrase, the wrapped-phrase blobs and the device secret.
    // Nothing calls this today (it satisfies the Storage interface), so it
    // stays defused. sessionStorage is swept too, for an older version's copy.
    for (const store of [tabSecrets, sessionStorage, localStorage]) {
      try {
        for (let i = store.length - 1; i >= 0; i--) {
          const k = store.key(i);
          if (k && k.startsWith('sb-')) store.removeItem(k);
        }
      } catch {
        /* ignore */
      }
    }
  },
  key(index: number): string | null {
    try {
      if (index < tabSecrets.length) return tabSecrets.key(index);
      return localStorage.key(index - tabSecrets.length);
    } catch {
      return null;
    }
  },
  getItem(key: string): string | null {
    if (isDemoAuthKey(key)) return demoAuthKeys.get(key) ?? null;
    if (!isSessionName(key)) return readEither(key);
    // A legacy plain session must not start the SDK refresh loop on the
    // lock screen. A provisional opener still needs it during sign-in.
    const staged = pendingSession();
    if (staged !== undefined) return staged;
    if (sealsNow()) {
      if (!isTrustedDevice()) return tabSecrets.getItem(key);
      if (!hasSealKey() && !awaitingSessionSeal()) return null;
    }
    const plain = readEither(key);
    if (plain !== null) return plain;
    // The session sealed under the app lock (sessionSeal.ts): opened with a
    // key this page holds, else nothing, and nothing is removed.
    const sealed = readSealed(key);
    return sealed === null ? null : openSession(key, sealed);
  },
  setItem(key: string, value: string): void {
    // MFA verification may finish after sign-out or an account switch. The
    // SDK saves its result before notifying the app, so reject stale writes
    // here, outside the quota-error catch and before removing either copy.
    if (key.startsWith('sb-')) {
      const current = trustAwareStorage.getItem(key);
      const opaque = current === null && isSessionName(key)
        ? readSealed(key) ?? (awaitingSessionSeal() ? null : readShared(key))
        : null;
      assertSessionWrite(key, current, value, opaque);
    }
    if (isDemoAuthKey(key)) {
      demoAuthKeys.set(key, value);
      return;
    }
    const trusted = isTrustedDevice();
    if (isSessionName(key)) {
      // A tab that is not trusted keeps its session in memory and never seals.
      const sealing = trusted && sealsNow();
      // Keep a new login in memory. A rotation of the shared session must
      // replace its stale copy even on a failed unlock.
      if (awaitingSessionSeal()) {
        const plain = readShared(key);
        const name = plain === null ? sealedName(key) : key;
        const raw = plain ?? readShared(name);
        const refreshed = raw && (plain === null
          ? sealRefresh(key, raw, value)
          : sameStoredSession(plain, value) ? value : null);
        if (refreshed && raw === readShared(name)) {
          // Only a live key can seal a legacy rotation. Otherwise keep
          // the new token pending until adoption and retire the spent one.
          if (sealing && plain !== null) {
            const sealed = sealSession(key, value);
            writeSealed(key, sealed);
            stageSession(sealed === null ? value : undefined);
            return;
          }
          tabSecrets.removeItem(key);
          if (writeOne(true, name, refreshed)) {
            stageSession(undefined);
            return;
          }
          if (raw === readShared(name)) removeEverywhere(name);
        }
        stageSession(value);
        return;
      }
      if (sealing) {
        writeSealed(key, sealSession(key, value));
        return;
      }
      removeEverywhere(sealedName(key));
    }
    // The sibling-store copy dies FIRST, in its own try: if the set threw on
    // quota, a shared try would skip the remove and leave a STALE copy in the
    // other store, which getItem (preferring the tab's copy) would keep serving
    // as an already-rotated refresh token until GoTrue's reuse detection revoked
    // the session family. A dropped write leaves NO copy (the phrase re-mints one).
    const sibling = trusted ? tabSecrets : localStorage;
    try {
      sibling.removeItem(key);
    } catch {
      /* ignore */
    }
    writeOne(trusted, key, value);
  },
  removeItem(key: string): void {
    if (isDemoAuthKey(key)) {
      demoAuthKeys.delete(key);
      return;
    }
    if (isSessionName(key) && awaitingSessionSeal()) {
      stageSession(null);
      return;
    }
    removeEverywhere(key);
    if (isSessionName(key)) removeEverywhere(sealedName(key));
  },
};

function readEither(key: string): string | null {
  try {
    const s = tabSecrets.getItem(key);
    if (s != null) return s;
  } catch {
    /* ignore */
  }
  return readShared(key);
}

export function readShared(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function removeEverywhere(key: string): void {
  try {
    localStorage.removeItem(key);
  } catch {
    /* ignore */
  }
  try {
    tabSecrets.removeItem(key);
  } catch {
    /* ignore */
  }
}

/** One write to the store this tab's trust picks; false when it is refused. */
function writeOne(trusted: boolean, key: string, value: string): boolean {
  try {
    (trusted ? localStorage : tabSecrets).setItem(key, value);
    return true;
  } catch {
    // A quota or storage refusal can leave a session or phrase missing.
    logAuthEvent('storage:setItem-dropped', { key });
    return false;
  }
}

// A later shared rotation supersedes this page's quota fallback.
function readSealed(key: string): string | null {
  const name = sealedName(key);
  const shared = readShared(name);
  if (shared !== null) tabMemory.delete(name);
  return shared ?? tabSecrets.getItem(name);
}

// A spent token cannot survive a refused rotation. Keep only the new seal
// in page memory on quota failure.
function writeSealed(key: string, sealed: string | null): void {
  const name = sealedName(key);
  removeEverywhere(key);
  removeEverywhere(name);
  if (sealed === null) {
    logAuthEvent('storage:session-seal-no-key');
  } else if (!writeOne(true, name, sealed)) {
    logAuthEvent('storage:session-seal-failed');
    tabSecrets.setItem(name, sealed);
  }
}

// The settle of sessionSeal.ts writes in the same stores, and never through
// the MFA write guard: it writes the value already stored.
setSessionStore({
  commit: (key, value) => trustAwareStorage.setItem(key, value),
  trusted: isTrustedDevice,
  readPlain: readEither,
  readSealed,
  writePlain: (key, value) => writeOne(isTrustedDevice(), key, value),
  writeSealed,
  removeSealed: (key) => removeEverywhere(sealedName(key)),
});
