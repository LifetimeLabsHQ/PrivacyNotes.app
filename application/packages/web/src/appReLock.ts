/**
 * Re-lock the app after the idle window the user picked in Security. App.tsx
 * decides `locked` once at mount and has no timer or resume handler, so without
 * this watch an app left open on a put-down phone stays open for the page's life.
 */

// The window runs from the last real input: a timer covers an idle app, a foreground
// check covers the background, where timers stall. Lock armed, no phrase at rest: the
// page reloads (lockReload.ts), keys and notes lose their references, bytes are not
// overwritten. Otherwise, and in the demo, an offline browser or while a job holds the
// reload (`lockReloadsPage`), a curtain: session and decrypted notes stay in memory, UI goes.

import { hasBiometricCredential, hasPinWrappedPhrase } from './biometric';
import { credentialKey, isDemoMode } from './demo';
import { detectPlatform } from './devices/platform';
import { LOCKED_REMINDERS_KEY, REOPEN_NOTE_KEY, REOPEN_VIEW_KEY } from './lockReloadKeys';
import { markWidgetClearPending } from './mobileWidgets/keys';
import { hasPin } from './pin';
import { loadLocalSettings } from './userSettings';

export { markWidgetClearPending, WIDGET_CLEAR_PENDING } from './mobileWidgets/keys';

/**
 * Input that counts as the user still being here, in capture phase so typing in
 * the editor counts: a user writing a note must never be locked out mid-sentence.
 * No `mousemove` or `scroll`: a trackpad nudge would keep the window open with
 * nobody there. Shared with `pinKeepAlive.ts` so both locks agree.
 */
export const ACTIVITY_EVENTS = ['pointerdown', 'keydown', 'wheel', 'touchstart'] as const;

export type ReLockState = {
  /** When the user last did something. */
  lastActivityAt: number;
  now: number;
  /** The Security setting: minutes, or -1 for "on browser restart" only. */
  timeoutMinutes: number;
  appLockEnabled: boolean;
  /**
   * Whether a wrapped phrase blob exists on this device (biometric or PIN).
   * Without one the lock screen has no door but the 12-word phrase, so
   * arming the lock would punish an idle user rather than protect them.
   * App.tsx's boot check refuses the same state, for the same reason.
   */
  hasWrappedBlob: boolean;
};

/**
 * The note open when the lock armed, handed back when the notes view remounts.
 * A reloading lock also keeps the id (no content) in sessionStorage. Armed only
 * by a re-lock, so no other remount (a sign-in as someone else) picks up a stale
 * note; sign-out removes the stored copy (`clearAccountScopedUiState`).
 */
let openNoteId: string | null = null;
let reopenNoteId: string | null = null;

/**
 * Zen mode goes the same way: armed only by a re-lock, so every other mount
 * starts without Zen (NotesView.tsx). A reload also keeps the note's scroll share
 * in `REOPEN_VIEW_KEY`: a boolean and a number, never text. A curtain needs no
 * share, the page's keep-my-place memory outlives it.
 */
let openZen = false;
let reopenZenOn = false;

/** Called by the notes view whenever the open note changes. */
export function rememberOpenNote(id: string | null): void {
  openNoteId = id;
}

/** Called by the notes view whenever Zen mode turns on or off. */
export function rememberZen(on: boolean): void {
  openZen = on;
}

type ReopenView = { zen: boolean; ratio: number | null };

function storedView(): ReopenView | null {
  try {
    const raw = sessionStorage.getItem(REOPEN_VIEW_KEY);
    if (!raw) return null;
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return null;
    const { zen, ratio } = parsed as Record<string, unknown>;
    return { zen: zen === true, ratio: typeof ratio === 'number' && ratio > 0 && ratio <= 1 ? ratio : null };
  } catch {
    return null;
  }
}

/** Whether Zen mode was on at the re-lock, read like `reopenNote`. False
 *  unless a re-lock armed it. */
export function reopenZen(): boolean {
  return reopenZenOn || (storedView()?.zen ?? false);
}

/** The scroll share of the note `reopenNote` gives, kept by a lock's reload;
 *  null on every other start. */
export function reopenScrollRatio(): number | null {
  return storedView()?.ratio ?? null;
}

/**
 * The note to reopen. A read, not a take: the first render after a reload can
 * suspend and React reruns the state initializer, so the view clears it only
 * once mounted (`clearReopenNote`). Null unless a re-lock armed it.
 */
export function reopenNote(): string | null {
  if (reopenNoteId) return reopenNoteId;
  try {
    return sessionStorage.getItem(REOPEN_NOTE_KEY);
  } catch {
    return null;
  }
}

/** Called by the notes view once it has mounted with the note. */
export function clearReopenNote(): void {
  reopenNoteId = null;
  reopenZenOn = false;
  try {
    sessionStorage.removeItem(REOPEN_NOTE_KEY);
    sessionStorage.removeItem(REOPEN_VIEW_KEY);
  } catch {
    /* nothing kept that could be read back either */
  }
}

/**
 * Whether a lock curtain has outlived its lock: this tab is signed out and
 * no wrapped door is left on disk, which is what another tab's sign-out
 * leaves. A signed-out tab WITH a door is the cold start of an armed app
 * lock, whose only way back in is the unlock, so its curtain stays.
 */
export function lockCurtainIsStale(status: string): boolean {
  return status === 'onboarding' && !hasBiometricCredential() && !hasPinWrappedPhrase();
}

/**
 * Whether Lock app has a door back in: a fingerprint, a PIN wrap, or a PIN or
 * passcode alone, which is what someone who set one expects it to ask for. That
 * needs no "Lock app on open": the lock screen checks it against its hash while
 * the session is live (`onPinVerified` in LockScreen.tsx), a UI-only gate.
 */
export function canLockNow(): boolean {
  return hasBiometricCredential() || hasPinWrappedPhrase() || hasPin();
}

// The watch fires before the lock screen unmounts the notes view. A job
// holding the reload can distinguish that unmount from closing its window.
let locks = 0;
export function reLockGeneration(): number { return locks; }

/** Set by the running watch, so the Lock app button can lock through it. */
let lockNowHandler: (() => void) | null = null;
let idleDue: (() => boolean) | null = null;
let locking = false;

// A resume listener can run before the watch, and React can unmount the
// view after a pending read resumes.
export function appLockDue(): boolean {
  return locking || manualLockArmed() || (idleDue?.() ?? false);
}

/**
 * A lock the person asked for holds across a reload: without this mark, a
 * device with the app lock off starts unlocked, and a reload would undo the
 * button. Stored on the device, bucketed like the credentials, and removed by
 * any unlock (App.tsx).
 */
const MANUAL_LOCK = credentialKey('privacynotes.manualLock');

export function manualLockArmed(): boolean {
  try {
    return localStorage.getItem(MANUAL_LOCK) !== null;
  } catch {
    return false;
  }
}

export function clearManualLock(): void {
  try {
    localStorage.removeItem(MANUAL_LOCK);
  } catch {
    /* nothing armed that could be read back either */
  }
}

/**
 * Lock the app at once, as a passed idle window would; false when there is no door
 * back in or no watch runs. Also clears the iOS share sheet's names list, which the
 * share extension, blind to the lock, would show (imported late, out of startup).
 */
export function lockAppNow(): boolean {
  if (!lockNowHandler || !canLockNow()) return false;
  try {
    localStorage.setItem(MANUAL_LOCK, '1');
  } catch {
    /* the lock still holds until a reload */
  }
  const platform = detectPlatform();
  if (!isDemoMode() && (platform === 'ios' || platform === 'android')) {
    markWidgetClearPending();
    void import('./mobileWidgets').then(m => m.publishWidgetSnapshot(null)).catch(() => {});
  }
  void import('./useShareInbox')
    .then(({ publishShareCatalog }) => publishShareCatalog(null))
    .catch(() => {
      /* the catalog stays as it was; the lock itself still holds */
    });
  lockNowHandler();
  return true;
}

/** Should the app take the UI away right now? */
export function shouldReLock(state: ReLockState): boolean {
  if (!state.appLockEnabled) return false;
  if (!state.hasWrappedBlob) return false;
  // -1 is "On browser restart": the user asked for no idle re-lock at all.
  if (state.timeoutMinutes <= 0) return false;
  return state.now < state.lastActivityAt || state.now - state.lastActivityAt >= state.timeoutMinutes * 60_000;
}

/**
 * The desktop window is in the tray (trayMode.ts). An app in the tray stays
 * unlocked so reminders keep ringing: the idle window stops while it is there
 * and starts again from the moment it comes back.
 */
let inTray = false;
let backFromTrayAt = 0;

export function setInTray(away: boolean): void {
  if (inTray && !away) backFromTrayAt = Date.now();
  inTray = away;
}

/** Read the live setting rather than a mounted copy: the user can change the
 *  window in Security while the app runs, and the next check must honor it. */
function readState(lastActivityAt: number): ReLockState {
  const settings = loadLocalSettings();
  return {
    lastActivityAt,
    now: Date.now(),
    timeoutMinutes: settings.appLockTimeoutMinutes,
    appLockEnabled: settings.appLockEnabled,
    hasWrappedBlob: hasBiometricCredential() || hasPinWrappedPhrase(),
  };
}

/**
 * How often to ask. A poll rather than a timer for the deadline, because the user
 * can shorten the window in Security while the app runs and an armed timer would
 * ignore it. Five seconds costs a comparison and bounds how late a lock can be.
 */
const CHECK_INTERVAL_MS = 5_000;

/**
 * Watch for the idle window to pass and call `onLock` when it does; returns a
 * teardown. Run only while unlocked and signed in; `onLock` fires at most once,
 * since locking tears the watch down. `away`: the app went to the background after
 * the last input, so lockReload.ts skips the sync wait for whoever comes back.
 */
export function startReLockWatch(onLock: (away: boolean) => void): () => void {
  let lastActivityAt = Date.now();
  let leftAt = 0;

  function bump(): void {
    lastActivityAt = Date.now();
  }

  function lock(): void {
    if (locking) return;
    locking = true;
    locks++;
    reopenNoteId = openNoteId;
    reopenZenOn = openZen;
    onLock(leftAt > Math.max(lastActivityAt, backFromTrayAt));
  }

  function due(): boolean {
    return !inTray && shouldReLock(readState(Math.max(lastActivityAt, backFromTrayAt)));
  }

  function check(): void {
    if (due()) lock();
  }

  function onVisibility(): void {
    // Coming back is the case the poll cannot cover on its own: a hidden tab
    // throttles its timers and a backgrounded phone app stops running them
    // altogether, so the window can pass with nothing watching. Deliberately no
    // bump here - returning to the app is exactly when a window that passed
    // while it was away has to be honored.
    if (document.hidden) leftAt = Date.now();
    else check();
  }

  // Lock app pressed in another open tab: the mark it sets locks this one too,
  // if this tab has a door back in (the button's own rule).
  function onStorage(e: StorageEvent): void {
    if (e.key === MANUAL_LOCK && e.newValue !== null && canLockNow()) lock();
  }

  for (const type of ACTIVITY_EVENTS) {
    document.addEventListener(type, bump, true);
  }
  document.addEventListener('visibilitychange', onVisibility);
  window.addEventListener('storage', onStorage);
  window.addEventListener('focus', check);
  const timer = window.setInterval(check, CHECK_INTERVAL_MS);
  locking = false;
  idleDue = due;
  lockNowHandler = lock;

  return () => {
    if (lockNowHandler === lock) {
      lockNowHandler = null;
      idleDue = null;
    }
    window.removeEventListener('focus', check);
    window.clearInterval(timer);
    window.removeEventListener('storage', onStorage);
    for (const type of ACTIVITY_EVENTS) {
      document.removeEventListener(type, bump, true);
    }
    document.removeEventListener('visibilitychange', onVisibility);
  };
}

/** Store the open note, Zen mode and the note's scroll share (`scrollRatio`
 *  of its id) for the page a lock's reload starts (lockReload.ts). */
export function keepReopenNote(scrollRatio?: (id: string) => number | null): void {
  try {
    if (reopenNoteId) sessionStorage.setItem(REOPEN_NOTE_KEY, reopenNoteId);
    const ratio = reopenNoteId ? (scrollRatio?.(reopenNoteId) ?? null) : null;
    if (reopenZenOn || ratio !== null) sessionStorage.setItem(REOPEN_VIEW_KEY, JSON.stringify({ zen: reopenZenOn, ratio }));
  } catch {
    /* the unlock lands on the home screen */
  }
}

/** Whether a lock's reload left a reminder plan for this tab to ring. */
export function lockReloadKeptReminders(): boolean {
  try {
    return sessionStorage.getItem(LOCKED_REMINDERS_KEY) !== null;
  } catch {
    return false;
  }
}
