/**
 * Which sign-in is live in this tab, and whether a sign-out began since work
 * started: a late write lands only if none did, here or in another tab, and
 * undoes itself if one fell between; else the phrase on disk signs in unprompted.
 */
import { credentialKey, isDemoMode } from './demo';
import { markLeftoverWiped, readWiped } from './localDataLock';
import { endDiagnostics, startDiagnostics } from './syncDiagnostics';
import { dropOAuthPending } from './oauthPending';

/** What a piece of work holds from its start: the sign-outs this tab had
 *  seen, and the last sign-out announced by any tab. */
export type SignInStamp = {
  readonly count: number;
  readonly announced: string | null;
  /** A phrase handover may only reopen its own account, never switch vaults. */
  readonly expectedOwner?: string;
  /** A confirmed adoption follows only its own write of the owner marker. */
  readonly ownerWritten?: (account: string) => void;
  readonly stillCurrent?: () => boolean;
  readonly bootSignal?: AbortSignal;
};

let signOutsBegun = 0;
let live: { phrase: string; stamp: SignInStamp; wiped: string | null; account?: string } | null = null;
let finishSettled: Promise<void> = Promise.resolve();

/** Records the in-flight database promise of `finishInterruptedSignOut`. */
export function trackSignOutFinish(work: Promise<void>): void {
  finishSettled = work;
}

/** Resolves once the database part of `finishInterruptedSignOut` ended. */
export function signOutFinishSettled(): Promise<void> {
  return finishSettled;
}
// The newest notice this tab has seen, read or delivered. A notice value
// starts with the time it was written, so the newer of two is the later.
// Remembered because the key can go: a fresh demo tab clears the demo
// bucket, and the account deletion sweeps every key. Forgetting it would
// make work that a sign-out already ended look current again.
let lastSeen: string | null = null;
let channel: BroadcastChannel | null | undefined;
// The token of the newest wipe notice this tab wrote or saw. A wipe opens
// with a notice that ends in `.wipe`, so the open tabs leave without saving
// anything, and closes with a plain notice that carries the same token, so
// the notice left in storage reads as a sign-out's, while a tab that heard
// the wipe still reads the closing notice as the wipe's (THREAT_MODEL.md,
// Duress PIN).
let wipeToken: string | null = null;

// credentialKey gives the demo its own key, so a demo tab never signs out a real account.
function announcementKey(): string {
  return credentialKey('privacynotes.signedOut');
}

/** The time a notice was written: the digits before its first dot. Never
 *  parseFloat, which reads a random tail such as '.e5l' as an exponent, and
 *  that notice would outrank every later one. */
function noticeTime(notice: string): number {
  return parseInt(notice, 10);
}

/** The newer of the notice already held and one just seen. A tie goes to
 *  the one just seen, the latest written or delivered. */
function newer(held: string | null, seen: string | null): string | null {
  if (held === null) return seen;
  if (seen === null) return held;
  return noticeTime(seen) >= noticeTime(held) ? seen : held;
}

/** The random part of a notice: between its time and an optional `.wipe`. */
function noticeToken(notice: string): string {
  return notice.split('.')[1] ?? '';
}

function noteWipe(notice: string | null): void {
  if (notice !== null && notice.endsWith('.wipe')) wipeToken = noticeToken(notice);
}

function lastAnnounced(): string | null {
  let stored: string | null = null;
  try {
    stored = localStorage.getItem(announcementKey());
  } catch {
    /* storage unavailable: what this tab has seen still counts */
  }
  lastSeen = newer(lastSeen, stored);
  noteWipe(stored);
  return lastSeen;
}

// One instance for both directions: a channel never delivers to the object
// that posted, so this tab does not hear its own notice. The storage event
// skips the writing tab the same way.
function noticeChannel(): BroadcastChannel | null {
  if (channel === undefined) {
    try {
      channel = typeof BroadcastChannel === 'undefined' ? null : new BroadcastChannel(announcementKey());
    } catch {
      channel = null;
    }
  }
  return channel;
}

export function signInStamp(): SignInStamp {
  return { count: signOutsBegun, announced: lastAnnounced() };
}

/** True when a sign-out began after `stamp` was taken, here or in another tab. */
export function signedOutSince(stamp: SignInStamp): boolean {
  if (stamp.bootSignal?.aborted || stamp.count !== signOutsBegun) return true;
  const notice = lastAnnounced();
  // Closing the same wipe must not cancel a sign-in waiting for boot cleanup (signOutFinish.test.ts).
  const closing = stamp.announced?.endsWith('.wipe') && notice && !notice.endsWith('.wipe')
    && noticeToken(notice) === noticeToken(stamp.announced);
  return (notice !== stamp.announced && !closing) || stamp.stillCurrent?.() === false;
}

/** Ends the live sign-in in this tab: the first step of a sign-out, and of
 *  anything else that takes this tab's account away. */
export function endLiveSignIn(): void {
  signOutsBegun += 1;
  live = null;
  notifySignInEnded();
}

// A switch keeps the arriving sign-in stamp. Other tabs must stop copying
// before the first shared row disappears (extensionCopyTabs.test.ts).
export function cancelAccountLookups(): void {
  markLeftoverWiped();
  notifySignInEnded();
}

export function notifySignInEnded(): void {
  endDiagnostics();
  if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function') {
    window.dispatchEvent(new Event('pn-sign-in-ended'));
  }
}

/** Tells every other tab of this browser that this one signed out; only a tab
 *  that owns the shared storage may say it, because the others act on it. Each
 *  sign-out writes a value of its own (storage events fire only on a change). A
 *  wipe opens with `'wipe'` and closes with `'wipeEnd'`, which reuses the
 *  token without the suffix, so the notice left in storage looks like a
 *  sign-out's. */
export function announceSignOut(kind?: 'wipe' | 'wipeEnd'): void {
  // Later than anything this tab has seen, even within one millisecond.
  const at = Math.max(Date.now(), lastSeen === null ? 0 : noticeTime(lastSeen) + 1);
  const token = kind === 'wipeEnd' && wipeToken !== null ? wipeToken : Math.random().toString(36).slice(2);
  if (kind === 'wipe') wipeToken = token;
  const notice = `${at}.${token}${kind === 'wipe' ? '.wipe' : ''}`;
  lastSeen = newer(lastSeen, notice);
  try {
    localStorage.setItem(announcementKey(), notice);
  } catch {
    /* a full store refuses it: the broadcast below still reaches the open
       tabs, and sign-out removes the credentials again at its end */
  }
  try {
    noticeChannel()?.postMessage(notice);
  } catch {
    /* no channel: the storage event carries it */
  }
}

/** Calls `onNotice` when another tab of this browser announces a sign-out,
 *  through the storage event or the broadcast that covers a full store.
 *  Both can deliver one notice, so `onNotice` must be safe to run twice.
 *  Returns the unsubscribe. */
export function watchSignOutsElsewhere(onNotice: () => void): () => void {
  const key = announcementKey();
  const fromStorage = (e: StorageEvent) => {
    if (e.key !== key || e.newValue === null) return;
    lastSeen = newer(lastSeen, e.newValue);
    noteWipe(e.newValue);
    onNotice();
  };
  const fromChannel = (e: MessageEvent) => {
    if (typeof e.data !== 'string') return;
    lastSeen = newer(lastSeen, e.data);
    noteWipe(e.data);
    onNotice();
  };
  window.addEventListener('storage', fromStorage);
  noticeChannel()?.addEventListener('message', fromChannel);
  return () => {
    window.removeEventListener('storage', fromStorage);
    noticeChannel()?.removeEventListener('message', fromChannel);
  };
}

/** Makes `phrase` the live sign-in, unless a sign-out began after `since`.
 *  An authentication calls this as its state goes live, with the stamp of
 *  its own start, and stops when it answers false. */
export function adoptLiveSignIn(phrase: string, since: SignInStamp, account?: string): boolean {
  if (signedOutSince(since)) return false;
  live = { phrase, stamp: signInStamp(), wiped: readWiped(), account };
  // A sign-in that went live owns the storage now: an earlier sign-out that
  // did not end is not finished over it (signOutFinish.ts). A provider
  // sign-in this install started and left is over too (oauthPending.ts).
  dropSignOutMark();
  startDiagnostics(account, diagnosticsCurrent);
  dropOAuthPending();
  return true;
}

// The record that a sign-out or wipe began, written with its first removal and
// removed as its last step. A start that finds it finishes the job before
// anything reads a session (signOutFinish.ts), so a page that ends in between
// leaves no session, phrase or wrap behind. Its value is the sign-out's own
// token, so it can ask whether a sign-in went live since: that sign-in removed it.
function markKey(): string {
  return credentialKey('privacynotes.signOutBegun');
}

/** Writes the mark of a sign-out that begins now and answers its token, or
 *  null when the store refused it. Never in the demo, which owns no session. */
export function beginSignOutMark(
  kind: 'signout' | 'wipe',
  opts?: { chosen?: boolean; owner?: string | null },
): string | null {
  if (isDemoMode()) return null;
  // Ordinary sign-outs embed the verified departing owner and optional `.chosen`
  // suffix so interrupted recovery never wipes a replacement account's mirror.
  const ownerPart = kind === 'signout' && opts?.owner
    ? `.o:${encodeURIComponent(opts.owner).replace(/\./g, '%2E')}`
    : '';
  const token = `${kind}.${Date.now()}.${Math.random().toString(36).slice(2)}${ownerPart}${opts?.chosen ? '.chosen' : ''}`;
  try {
    localStorage.setItem(markKey(), token);
    return token;
  } catch {
    return null;
  }
}

/** The verified departing owner embedded in a `signout.` mark, or null. */
export function signOutMarkOwner(token: string | null): string | null {
  if (!token || !token.startsWith('signout.')) return null;
  const part = token.split('.').find((segment) => segment.startsWith('o:'));
  if (!part || part.length <= 2) return null;
  try {
    return decodeURIComponent(part.slice(2));
  } catch {
    return null;
  }
}

/** Whether a sign-out's mark is one the person chose (not a forced sign-out's). */
export function signOutMarkChosen(token: string | null): boolean {
  return token !== null && token.endsWith('.chosen');
}

/** Whether the mark `token` wrote is still there: no sign-in went live and
 *  no other sign-out began since. A sign-out whose mark the store refused
 *  answers true, as it did before the mark existed. */
export function holdsSignOutMark(token: string | null): boolean {
  if (token === null) return true;
  try {
    return localStorage.getItem(markKey()) === token;
  } catch {
    return true;
  }
}

/** Removes the mark, only while it is still `token`'s. */
export function endSignOutMark(token: string | null): void {
  if (token === null) return;
  try {
    if (localStorage.getItem(markKey()) === token) localStorage.removeItem(markKey());
  } catch {
    /* storage unavailable: nothing to remove */
  }
}

/** The token of a sign-out or a wipe that began here and did not end, or null. */
export function signOutMarkLeft(): string | null {
  try {
    return localStorage.getItem(markKey());
  } catch {
    return null;
  }
}

/** Removes the mark, whoever wrote it. */
export function dropSignOutMark(): void {
  try {
    localStorage.removeItem(markKey());
  } catch {
    /* storage unavailable: nothing to remove */
  }
}

export function shareInboxPendingKey(): string {
  return credentialKey('privacynotes.shareInboxClearPending');
}

/** Records that the phone share inbox must be cleared before any vault drains
 *  it. Kept across `adoptLiveSignIn` and `device_limit_reached` until the
 *  native inbox clear succeeds. */
export function markShareInboxClearPending(): void {
  if (isDemoMode()) return;
  try {
    localStorage.setItem(shareInboxPendingKey(), '1');
  } catch {
    /* storage unavailable */
  }
}

/** Clears the pending phone share inbox wipe mark once the native inbox clear succeeded. */
export function clearShareInboxPendingMark(): void {
  try {
    localStorage.removeItem(shareInboxPendingKey());
  } catch {
    /* storage unavailable */
  }
}

/** True when a prior sign-out, switch, or wipe has not yet confirmed the native inbox clear. */
export function hasShareInboxClearPending(): boolean {
  if (isDemoMode()) return false;
  try {
    return localStorage.getItem(shareInboxPendingKey()) === '1';
  } catch {
    return false;
  }
}

/** Whether a sign-in is live in this tab and no sign-out began since. */
export function hasLiveSignIn(): boolean {
  return live !== null && !signedOutSince(live.stamp);
}

// A boot rewrap can adopt a phrase before the account check. Only the
// authenticated paths pass their verified account (healthSyncBoot.test.ts).
export function liveAccount(): string | null {
  return hasLiveSignIn() ? live?.account ?? null : null;
}

function diagnosticsCurrent(): boolean {
  return hasLiveSignIn() && liveDataIntact();
}

// A parked sign-in is live before its pending switch can run. Only the
// arriving vault accepts the wipe on successful retry (authHandlers.test.ts).
export function acceptSwitchWipe(account: string): void {
  if (live && live.account === account && !signedOutSince(live.stamp)) {
    live.wiped = readWiped();
    startDiagnostics(account, diagnosticsCurrent);
  }
}

// A switch does not announce a sign-out. The old owner marker stays until
// the wipe finishes, so compare the live vault's start too (extensionCopyTabs.test.ts).
export function liveDataIntact(): boolean {
  return live !== null && live.wiped === readWiped() && signOutMarkLeft() === null;
}

/** Whether `phrase` belongs to the sign-in that is live right now. */
export function isLivePhrase(phrase: string): boolean {
  return live !== null && !signedOutSince(live.stamp) && live.phrase === phrase;
}

// The stamp of this tab's load. Work that carries no stamp of its own is
// measured from it, which is what lets a cold start write before its boot
// goes live and refuses the same write once a sign-out has begun.
const loadStamp: SignInStamp = signInStamp();

/** Whether a write that carries no stamp of its own may land: a sign-in is
 *  live, or this tab has seen no sign-out since it loaded. */
export function mayWriteUnstamped(): boolean {
  return hasLiveSignIn() || !signedOutSince(loadStamp);
}

/** True when a destructive wipe (`wipe.*` mark, `.wipe` sign-out notice, or
 *  the closing notice of a wipe this tab heard) is active with no newer
 *  sign-in live in this tab. Forced sign-outs that keep unsynced notes use
 *  `'signout'` without `.wipe`, so they stay unaffected. */
export function isWipeSignOutActive(): boolean {
  if (hasLiveSignIn()) return false;
  const mark = signOutMarkLeft();
  if (mark !== null && mark.startsWith('wipe.')) return true;
  if (!signedOutSince(loadStamp)) return false;
  const notice = lastAnnounced();
  if (notice === null) return false;
  return notice.endsWith('.wipe') || (wipeToken !== null && noticeToken(notice) === wipeToken);
}
