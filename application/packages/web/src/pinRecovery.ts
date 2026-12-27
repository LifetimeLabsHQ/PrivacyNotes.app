/**
 * Clearing a PIN with the PIN or the recovery phrase. The hash syncs, so with
 * no phrase route a forgotten PIN is permanent on every device. The phrase
 * costs the PIN nothing: its holder could sign in anywhere. Callers persist.
 */

import {
  hasBiometricCredential,
  hasPinWrappedPhrase,
  hasSamePinWrap,
  hasStoredPhrase,
  hydrateLocalPinWrap,
  localPinWrapOpens,
  localPinWrapSealed,
  sealLocalPinWrap,
  removePinWrappedPhrase,
  removeStoredPhrase,
} from './biometric';
import { isLivePhrase, signInStamp, signedOutSince, type SignInStamp } from './liveSignIn';
import { LEGACY_PIN_WRAP_ITERATIONS, saltIsPasscode } from './secretKind';
import { manualLockArmed } from './appReLock';
import { persistStoredPhrase, readResumablePhrase } from './phraseAtRest';
import {
  cachedPinCredential,
  clearPinFailures,
  clearPinFromSettings,
  credentialStamp,
  pinSurfaceOpen,
  recordOwnPinUpgrade,
  restoreDuressPin,
  snapshotDuressPin,
  stagePinHash,
  syncPinCache,
  takeHeldPinRehash,
  takeHeldPinWrapUpgrade,
  type DuressPinSnapshot,
} from './pin';
import { isPinWrapWithheld, loadLocalSettings, settingsKeyEpoch, updateLocalSettings, type UserSettings } from './userSettings';
import { accountKeyEpoch, epochOf } from './keyRing';

/**
 * Strip this device's PIN artifacts (not appLockEnabled: no wrap, no lock) and
 * return settings the caller saves. Where the wrap is the last door the phrase
 * goes at rest first. Null, nothing removed, if that write fails or `current()`
 * finds the secret replaced meanwhile.
 */
export async function clearPin(
  settings: UserSettings,
  phrase: string,
  current: () => boolean = () => true,
): Promise<{ settings: UserSettings; wrotePhrase: boolean; since: SignInStamp; priorDuress: DuressPinSnapshot } | null> {
  const since = signInStamp();
  // The phrase lands before the wrap goes, so a start in between still has
  // the wrap to open. The write can take a moment and can be refused.
  const lastDoor = hasPinWrappedPhrase() && !hasBiometricCredential() && !hasStoredPhrase();
  if (!current()) return null;
  if (lastDoor && !(await persistStoredPhrase(phrase))) return null;
  // Asked again after the write, with no await between this answer and the
  // removal below. On a no, the phrase this call put at rest goes again while
  // the wrap is still here and no sign-out began since: after one it belongs
  // to the newer sign-in.
  if (!current()) {
    if (lastDoor && hasPinWrappedPhrase() && !signedOutSince(since) && isLivePhrase(phrase)) removeStoredPhrase();
    return null;
  }
  const priorDuress = snapshotDuressPin();
  removePinWrappedPhrase();
  const next = clearPinFromSettings(settings);
  // Somebody who just proved the phrase has no business sitting out a
  // backoff earned by guessing at the PIN they replaced.
  clearPinFailures();
  next.pinWrapSalt = null;
  next.pinWrapIV = null;
  next.pinWrapCiphertext = null;
  next.pinWrapIterations = null;
  return { settings: next, wrotePhrase: lastDoor, since, priorDuress };
}

/**
 * Put this device's PIN back after a clear whose save failed; the settings
 * still hold hash and wrap. A phrase the clear put at rest goes again once the
 * wrap is back, so the failed removal leaves no new door, unless a sign-out
 * began since the clear started.
 */
export async function restoreUnsavedClear(
  phrase: string,
  cleared: { wrotePhrase: boolean; since: SignInStamp; priorDuress?: DuressPinSnapshot },
): Promise<void> {
  const saved = loadLocalSettings();
  syncPinCache(saved);
  if (
    cleared.priorDuress &&
    !signedOutSince(cleared.since) &&
    saved.pinSalt &&
    saved.pinHash &&
    saltIsPasscode(saved.pinSalt) === saltIsPasscode(cleared.priorDuress.salt)
  ) {
    restoreDuressPin(cleared.priorDuress);
  }
  await syncPinWrap(saved, phrase, settingsKeyEpoch());
  if (cleared.wrotePhrase && hasPinWrappedPhrase() && !signedOutSince(cleared.since) && isLivePhrase(phrase)) {
    removeStoredPhrase();
  }
}

/**
 * Point this device's PIN wrap at the account settings, both ways: a stale
 * wrap opens with a removed PIN. The settings can be an older blob, so a
 * removal leaving no door puts the phrase at rest first, or keeps the wrap.
 */
export async function syncPinWrap(settings: UserSettings, phrase: string | undefined, settingsEpoch: number): Promise<void> {
  // Below the account's key epoch, nothing: an old wrap opens a replaced
  // phrase. Fails closed: an epoch that is no number does nothing too.
  if (!(epochOf(settingsEpoch) >= accountKeyEpoch())) return;
  if (settings.pinHash && settings.pinSalt && settings.pinWrapSalt && settings.pinWrapIV && settings.pinWrapCiphertext) {
    const blob = {
      pinWrapSalt: settings.pinWrapSalt,
      pinWrapIV: settings.pinWrapIV,
      pinWrapCiphertext: settings.pinWrapCiphertext,
      // A blob written before the count was recorded is a legacy one.
      pinWrapIterations: settings.pinWrapIterations ?? LEGACY_PIN_WRAP_ITERATIONS,
    };
    // A device whose own lock is off and whose phrase is at rest keeps no
    // lock copy: the sealed settings hold the account's wrap. Asked with no
    // await first, so a device that keeps one takes the wrap at once.
    if (!keepsLocalPinWrap(settings.appLockEnabled === true) && !keepsLocalPinWrap()) {
      if (!hasPinWrappedPhrase() || (await dropLocalPinWrap(phrase))) return;
    }
    // The account's wrap is the one this device must hold, not merely some
    // wrap: a PIN changed elsewhere re-wraps under the new PIN, and a device
    // that kept its old blob would keep opening with the retired PIN while
    // its notes asked for the new one. The legacy-iteration upgrade after an
    // unlock reports its blob to the account for the same reason, or this
    // would undo it on every pass.
    if (!hasPinWrappedPhrase() || !hasSamePinWrap(blob)) {
      hydrateLocalPinWrap(blob);
    } else if (!localPinWrapSealed()) {
      // The same wrap, still plain (a seal that failed or a put-back): sealed
      // again in the background where this device seals.
      void sealLocalPinWrap();
    } else if (!(await localPinWrapOpens()) && hasSamePinWrap(blob)) {
      // The account's wrap, sealed under a device key that no longer opens
      // it (a restore on another device, a key the OS reset): the same wrap
      // by identity, so the branch above would never replace it. It goes
      // back from the account's copy and is sealed again under a fresh key.
      // Safe for a busy store too: it is the same wrap.
      hydrateLocalPinWrap(blob);
    }
    // The door is the account's wrap as it reads back and opens: an old one
    // opens only with a retired PIN, and a seal no key opens is no door.
    // The lock switch is read again after
    // the key store answers, so a lock switched off meanwhile keeps the phrase.
    if (!hasSamePinWrap(blob)) return;
    if (localPinWrapSealed() && !((await localPinWrapOpens()) && hasSamePinWrap(blob) && loadLocalSettings().appLockEnabled)) return;
    stripPhraseUnderArmedLock(settings, phrase);
    return;
  }
  // Four nulls can also mean the cache does not KNOW the account's wrap:
  // an untrusted device keeps it out of localStorage, and a tab that has not
  // read the server row yet holds nothing to compare. That is not a removal,
  // and acting on it would take a door the account still holds. Pinned by
  if (isPinWrapWithheld()) return;
  // A door is a wrap, a fingerprint, or a phrase already at rest. With
  // neither of the last two, the phrase lands before the wrap goes. With no
  // phrase to write, the wrap goes anyway: a PIN the account removed must
  // stop opening this device.
  const atRestFirst = !!phrase && !hasBiometricCredential() && !hasStoredPhrase();
  if (atRestFirst && !(await persistStoredPhrase(phrase))) return;
  removePinWrappedPhrase();
  // Another tab can remove the fingerprint between the check above and the
  // removal, and then no door is left: the phrase goes back at rest.
  if (!atRestFirst && phrase && !hasBiometricCredential() && !hasStoredPhrase()) await persistStoredPhrase(phrase);
}

/**
 * Whether this device keeps a lock copy of the account's PIN wrap: only with
 * its lock on or no phrase at rest. Otherwise the copy gives a copy of its
 * files a PIN to search and opens nothing the person needs.
 */
export function keepsLocalPinWrap(lockOn = loadLocalSettings().appLockEnabled === true): boolean {
  return lockOn || !hasStoredPhrase();
}

/**
 * Drop the lock copy on a device that does not keep one, only once the phrase
 * at rest reads back as the live sign-in's: a stored value that does not open
 * is no door. The lock is read again after that wait. False keeps the wrap.
 */
async function dropLocalPinWrap(phrase: string | undefined): Promise<boolean> {
  // Never under the Lock app screen: it chose the wrap as its door when it
  // opened, and a pass keeps running after the notes view unmounts.
  if (!phrase || !isLivePhrase(phrase) || keepsLocalPinWrap() || manualLockArmed()) return false;
  if ((await readResumablePhrase()) !== phrase) return false;
  if (keepsLocalPinWrap() || !isLivePhrase(phrase) || manualLockArmed()) return false;
  removePinWrappedPhrase();
  return true;
}

/** The same, for a screen that just changed the PIN or switched the lock off
 *  here: the lock copy goes now rather than at the next settings pass. */
export function dropLocalPinWrapIfNotKept(phrase: string): Promise<boolean> {
  return hasPinWrappedPhrase() ? dropLocalPinWrap(phrase) : Promise.resolve(false);
}

/**
 * Save the rehash and re-wrap an unlock held in memory, after a pass that read
 * the server row. Each part lands only over the exact value it was proven
 * against, and both wait while a PIN screen is open. Answers saved settings or null.
 */
export function saveHeldPinRehash(since: SignInStamp): UserSettings | null {
  if (pinSurfaceOpen()) return null;
  const held = takeHeldPinRehash();
  const wrap = takeHeldPinWrapUpgrade();
  if ((!held && !wrap) || signedOutSince(since)) return null;
  const proven = held ? credentialStamp(held.from) : null;
  const hashOk = !!held && credentialStamp(cachedPinCredential()) === proven;
  // The hash cache goes first, with its put-back, so the stamp moves without
  // ending this tab's PIN windows (`syncPinCache`); the settings write below
  // is the commit, read back.
  const putBack = hashOk ? stagePinHash(held.to) : null;
  const withHash = hashOk && !!putBack;
  const next = updateLocalSettings((prev) => {
    let out = prev;
    if (withHash && credentialStamp(prev) === proven) out = { ...out, ...held!.to };
    if (wrap && prev.pinWrapSalt === wrap.replaced.pinWrapSalt && prev.pinWrapCiphertext === wrap.replaced.pinWrapCiphertext) {
      out = { ...out, ...wrap.blob };
    }
    return out;
  }, since);
  const saved = loadLocalSettings();
  const hashSaved = withHash && next.pinHash === held!.to.pinHash && saved.pinHash === held!.to.pinHash && saved.pinSalt === held!.to.pinSalt;
  const wrapSaved = !!wrap && saved.pinWrapCiphertext === wrap.blob.pinWrapCiphertext && saved.pinWrapSalt === wrap.blob.pinWrapSalt;
  if (withHash && !hashSaved) putBack!();
  if (hashSaved) recordOwnPinUpgrade(held!.to.pinHash);
  if (wrapSaved) recordOwnPinUpgrade(wrap!.blob.pinWrapCiphertext);
  return hashSaved || wrapSaved ? saved : null;
}

/**
 * Arming the app lock strips the phrase at rest; a device that gets the flag
 * by sync strips it here, behind the account's wrap read back (never behind a
 * fingerprint, whose "gone" path needs the phrase), for the live sign-in only.
 */
function stripPhraseUnderArmedLock(settings: UserSettings, phrase?: string): void {
  if (settings.appLockEnabled !== true || !phrase || !isLivePhrase(phrase)) return;
  if (hasStoredPhrase()) removeStoredPhrase();
}

/** Lowercase, and one space between words, so a pasted phrase with line
 *  breaks or a trailing newline still matches. */
function normalize(phrase: string): string {
  return phrase.trim().toLowerCase().split(/\s+/).join(' ');
}

/**
 * Does this typed phrase belong to the signed-in account? Compared with the
 * phrase the app holds, so only screens inside an unlocked app can ask; on
 * the lock screen the sign-in is the check.
 */
export function phraseMatches(typed: string, actual: string): boolean {
  const a = new TextEncoder().encode(normalize(typed));
  const b = new TextEncoder().encode(normalize(actual));
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a[i]! ^ b[i]!;
  }
  return diff === 0;
}
