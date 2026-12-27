/**
 * The Web Lock held while a sign-in or a vault uses local data, so the
 * start wipe of an untrusted device's leftover (untrustedLeftover.ts) never
 * runs under a sign-in in any tab. Imports only the demo check: the sign-in
 * paths (auth.tsx, authOAuth.ts) take it at their first step.
 */
import { isDemoMode } from './demo';

export const LOCAL_DATA_LOCK = 'privacynotes-local-data';
// Written by every wipe: a page the back/forward cache restores compares it
// with the value it saw when it took the lock.
const WIPED_AT = 'privacynotes.leftoverWipedAt';

export function localDataLocks(): LockManager | null {
  try {
    return typeof navigator !== 'undefined' && navigator.locks ? navigator.locks : null;
  } catch {
    return null;
  }
}

type Request = { ready: Promise<boolean>; release: () => void };
let held: Request | null = null;
let users = 0;
let retained = false;
let wipeSeen: string | null = null;

export function readWiped(): string | null {
  try {
    return localStorage.getItem(WIPED_AT);
  } catch {
    return null;
  }
}

function dropRequest(): void {
  const request = held;
  held = null;
  request?.release();
}

/** The vault, a device-limit screen, or a completed restore still needs the data. */
export function retainLocalDataLock(): void {
  void holdLocalDataLock();
  retained = held !== null;
}

export function releaseLocalDataLock(): void {
  retained = false;
  if (!users) dropRequest();
}

/** A provider exchange can overlap the handshake it starts or a manual retry. */
export function beginLocalDataUse(): () => void {
  if (isDemoMode() || !localDataLocks()) return () => {};
  users++;
  void holdLocalDataLock();
  return () => {
    users--;
    if (!users && !retained) dropRequest();
  };
}

export function holdLocalDataLock(): Promise<boolean> {
  if (held) return held.ready;
  const manager = localDataLocks();
  if (isDemoMode() || !manager) return Promise.resolve(true);
  let answer!: (ok: boolean) => void;
  let release!: () => void;
  const ready = new Promise<boolean>((resolve) => { answer = resolve; });
  const done = new Promise<void>((resolve) => { release = resolve; });
  const request = { ready, release: () => { answer(false); release(); } };
  held = request;
  const failed = () => {
    if (held === request) dropRequest();
  };
  try {
    void manager.request(LOCAL_DATA_LOCK, { mode: 'shared' }, () => {
      if (held !== request) return;
      wipeSeen = readWiped();
      answer(true);
      return done;
    }).catch(failed);
  } catch {
    failed();
  }
  return ready;
}

// A restore owns its queued writer, so it can cancel it without releasing other readers.
export function waitForLocalDataLock(ms: number, writer?: Request): Promise<boolean> {
  return new Promise<boolean>((resolve) => {
    const timer = setTimeout(() => {
      writer?.release();
      resolve(false);
    }, ms);
    void (writer?.ready ?? holdLocalDataLock()).then((ok) => {
      clearTimeout(timer);
      resolve(ok);
    });
  });
}

/** A wipe ran: pages the back/forward cache restores reload (`watchRestoredPage`). */
export function markLeftoverWiped(): void {
  try {
    const next = String(Math.max(Date.now(), (Number(readWiped()) || 0) + 1));
    localStorage.setItem(WIPED_AT, next);
    wipeSeen = next;
  } catch {
    /* a restored page then cannot tell; it holds the lock again */
  }
}

/**
 * A page the browser brings back from its back/forward cache had no lock
 * meanwhile (a browser may drop it, or keep such a page out of the cache), so
 * a start wipe may have run under it, or may still run. A page that held the
 * lock reloads when the wipe count moved, now or once its new request is
 * granted; else it holds the lock again. The phrase-replaced screen holds
 * no live sign-in and still guards this device's notes, so the test is
 * "held the lock", not "signed in".
 */
export function watchRestoredPage(pause?: () => () => void): () => void {
  if (isDemoMode() || typeof window === 'undefined' || !localDataLocks()) return () => {};
  let resume: (() => void) | undefined;
  const restore = (event: PageTransitionEvent) => {
    if (!event.persisted || !held) return;
    const before = wipeSeen;
    resume ??= pause?.();
    if (readWiped() !== before) {
      window.location.reload();
      return;
    }
    dropRequest();
    const ready = holdLocalDataLock();
    void ready.then((ok) => {
      if (held && held.ready !== ready) return;
      if ((!ok && (retained || users)) || wipeSeen !== before) {
        window.location.reload();
        return;
      }
      resume?.();
      resume = undefined;
    });
  };
  window.addEventListener('pageshow', restore);
  return () => window.removeEventListener('pageshow', restore);
}
