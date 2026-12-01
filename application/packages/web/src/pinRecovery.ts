/**
 * Clearing a PIN, from either of the two credentials that may do it: the
 * PIN itself, or the recovery phrase.
 *
 * The phrase opens every door the PIN does, so it clears the PIN too. It
 * has to: the hash lives in the synced settings blob, so signing out and
 * back in restores it, and every screen that changes a PIN asks for the
 * old one first. Without a phrase route a forgotten PIN is permanent on
 * every device the account touches.
 *
 * This costs the PIN nothing. The PIN stops somebody who picked up an
 * unlocked device, and that person cannot produce twelve words - if they
 * could, they would sign in on their own machine and read everything. The
 * two gates stay symmetric: the phrase view sits behind the PIN, and the
 * PIN comes off behind the phrase.
 *
 * Callers own persistence. Settings hands the result to its own save; the
 * lock screen writes it to the local cache before the app mounts.
 *
 * Spec: docs/internal/specs/pin-recovery.md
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
 * Strip every PIN artifact this device holds and return the settings that
 * carry the removal to the others. Local side effects run here; the
 * returned blob still has to be saved and synced by the caller.
 *
 * `appLockEnabled` is deliberately untouched. It is a setting of each device
 * (DEVICE_SETTINGS in userSettings.ts), and nothing needs it to move: App.tsx
 * refuses to lock a device holding no wrapped blob, so this device simply
 * stops locking while every device that kept a door keeps using it.
 *
 * `phrase` goes back at rest on a device whose wrap is its last door, so the
 * next boot has a session to restore. Arming app lock strips the stored copy,
 * which makes the wrap the only one; the flag is not the test, because a
 * version before #662 synced it, and it can have come off on another device
 * while this one still holds only the wrap.
 *
 * Answers null, having changed nothing, when that phrase does not read back:
 * the wrap stays, and so does the PIN that opens it. Callers keep the PIN and
 * say so. Pinned by tests/pinRecovery.test.ts.
 *
 * `current` is a caller's answer to whether the secret it proved is still the
 * account's, asked before the phrase write and again after it, with no await
 * between that answer and the removal. A secret another tab replaced meanwhile
 * also answers null, with nothing removed and no phrase left behind: a phrase
 * this call put at rest goes again while the wrap it stood in for is still
 * here and no sign-out began since the call started. After a sign-out, even
 * one followed by a sign-in to the same account, the phrase at rest belongs
 * to that newer sign-in. `wrotePhrase` and `since` let a caller whose save
 * then fails take the phrase off again under the same rule
 * (restoreUnsavedClear).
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
 * Put this device's PIN back after a clear whose save did not land
 * (`saveCredential` answered false). clearPin already took the hash cache and
 * the wrap off, and the settings still hold both, so the PIN the account keeps
 * opens here again, as it would after the next start. A phrase the clear put
 * at rest (`wrotePhrase`) goes again once the wrap is back, with no await
 * between, so the refused removal leaves no door that was not there before;
 * only while no sign-out began since the clear started (`since`), as in
 * clearPin.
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
 * Point this device's PIN wrap at whatever the account settings now say.
 *
 * Both directions matter. Arriving, the wrap lights app lock up on a new
 * device without re-entering the PIN. Leaving, it is the only thing that
 * retires a removed PIN here: the hash cache follows the settings on its
 * own, but a wrap left in place keeps unlocking this device with a PIN the
 * account no longer holds, and keeps demanding one its owner has already
 * replaced.
 *
 * One function rather than the condition written out at both call sites, so
 * the two directions cannot drift into a one-way copy.
 *
 * `phrase` is what the removal half costs an app-lock user without it.
 * Arming the lock strips the plain copy, so the wrap is the only one on the
 * device, and the settings this reads can be an older blob than the one it
 * already had: the freshness test is a server-controlled timestamp and the
 * ciphertext binds none of its own. Left alone, the next boot would ask for
 * twelve words the person may never have written down. So a device the
 * removal would leave with no door puts the phrase back at rest first, and
 * the wrap comes off only once the phrase reads back, which is the same trade
 * clearPin makes above: the app lock switches itself off, and nothing is
 * lost. A write the store refuses keeps the wrap until a later pass lands
 * it. Making the wrap stick for good would bring back a PIN removed on one
 * device still unlocking every other one.
 *
 * The flag travels with the wrap, so the same pass is where a lock armed on
 * another device arrives here, and it strips the phrase as arming did there
 * (`stripPhraseUnderArmedLock`).
 *
 * `settingsEpoch` is the key epoch of the server row these settings were read
 * from (`settingsKeyEpoch()`). Settings of an earlier epoch hold the wrap of
 * an earlier phrase: installed, it would make the PIN open a replaced
 * phrase, and their four nulls say nothing about the PIN the account holds
 * now. So below the account's epoch this does nothing in either direction.
 * Spec: docs/internal/plans/phrase-change.md (6.5, settings epoch)
 */
export async function syncPinWrap(settings: UserSettings, phrase: string | undefined, settingsEpoch: number): Promise<void> {
  // Written to fail closed: an epoch that is no number does nothing too.
  if (!(epochOf(settingsEpoch) >= accountKeyEpoch())) return;
  if (settings.pinWrapSalt && settings.pinWrapIV && settings.pinWrapCiphertext) {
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
    // would undo it on every pass. Pinned by tests/pinRecovery.test.ts.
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
      // Spec: docs/internal/plans/pin-wrap-hardening.md (section 5.4, C2-1)
      hydrateLocalPinWrap(blob);
    }
    // The door is the account's wrap as it now reads back and opens, not
    // merely some wrap: an old one the write failed to replace opens only
    // with a retired PIN, and a seal no key opens is no door at all. Pinned
    // by tests/pinRecovery.test.ts.
    // A plain wrap answers at once; a sealed one is asked of the key store,
    // and the lock switch is read again after that wait, so a lock switched
    // off meanwhile keeps the phrase it just put back.
    if (!hasSamePinWrap(blob)) return;
    if (localPinWrapSealed() && !((await localPinWrapOpens()) && hasSamePinWrap(blob) && loadLocalSettings().appLockEnabled)) return;
    stripPhraseUnderArmedLock(settings, phrase);
    return;
  }
  // Four nulls can also mean the cache does not KNOW the account's wrap:
  // an untrusted device keeps it out of localStorage, and a tab that has not
  // read the server row yet holds nothing to compare. That is not a removal,
  // and acting on it would take a door the account still holds. Pinned by
  // tests/pinRecovery.test.ts.
  if (isPinWrapWithheld()) return;
  // A door is a wrap, a fingerprint, or a phrase already at rest. With
  // neither of the last two, the phrase lands before the wrap goes. With no
  // phrase to write, the wrap goes anyway: a PIN the account removed must
  // stop opening this device.
  const atRestFirst = !!phrase && !hasBiometricCredential() && !hasStoredPhrase();
  if (atRestFirst && !(await persistStoredPhrase(phrase))) return;
  removePinWrappedPhrase();
  // Another tab can remove the fingerprint between the check above and the
  // removal (#842 B removes a browser presence gate beside the PIN wrap), and
  // then no door is left: the phrase goes back at rest.
  if (!atRestFirst && phrase && !hasBiometricCredential() && !hasStoredPhrase()) await persistStoredPhrase(phrase);
}

/**
 * Whether this device keeps a copy of the account's PIN wrap outside the
 * sealed settings. Only while its own lock is on, or while no phrase is at
 * rest here: a device that holds its session in memory only, and an armed
 * device whose phrase the lock took off, have the wrap as their door. A
 * device whose lock is off and whose phrase is at rest opens with that
 * phrase, so a lock copy there gives a copy of its files a PIN to search and
 * opens nothing the person needs. Arming the lock here builds the copy again
 * from the PIN (BiometricTab.tsx).
 * Spec: docs/internal/plans/derived-keys-design.md (section 5.4, stage 2)
 */
export function keepsLocalPinWrap(lockOn = loadLocalSettings().appLockEnabled === true): boolean {
  return lockOn || !hasStoredPhrase();
}

/**
 * The lock copy goes from a device that does not keep one
 * (`keepsLocalPinWrap`), and only once the phrase at rest reads back as the
 * live sign-in's, the rule clearPin follows: a stored value that does not
 * open is no door. The lock switch is read again after that wait, so a lock
 * armed meanwhile keeps its copy. Answers whether it removed the copy; false
 * leaves syncPinWrap to keep the account's wrap here as before.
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
 * Save what an unlock upgraded in memory: the rehash a check held
 * (`holdRehash` in pin.ts) and the wrap the lock screen re-wrapped
 * (`holdPinWrapUpgrade`). Called after a settings pass that read the server
 * row (`readServer`), so nothing is written before this device knows the
 * account's PIN group, and each part lands only over the exact value it was
 * proven against: a secret another device set meanwhile is in the cache by
 * then, and that part goes. While a PIN screen holding a proof is open, both
 * wait for a later pass (`pinSurfaceOpen`). The hash cache is written first,
 * with its put-back, so the stamp moves here without ending this tab's PIN
 * windows (`syncPinCache`); the settings change is the commit, one write for
 * both, read back. Answers the settings it saved, or null.
 * Spec: docs/internal/plans/pin-wrap-hardening.md (section 3)
 */
export function saveHeldPinRehash(since: SignInStamp): UserSettings | null {
  if (pinSurfaceOpen()) return null;
  const held = takeHeldPinRehash();
  const wrap = takeHeldPinWrapUpgrade();
  if ((!held && !wrap) || signedOutSince(since)) return null;
  const proven = held ? credentialStamp(held.from) : null;
  const hashOk = !!held && credentialStamp(cachedPinCredential()) === proven;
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
 * Arming the app lock strips the phrase at rest on the device where the
 * switch is pressed, so the lock screen guards the only copy. The switch is a
 * setting of each device (#662), but a device that signs in takes the
 * account's value with its first pull, and its sign-in wrote the phrase
 * before that pull and the wrap arrived. The pass that brings the flag and
 * the wrap strips it here too. The same holds for a device on a version
 * before #662, where the flag still syncs.
 *
 * Only behind the account's own wrap, read back on this device: an untrusted
 * device or a signed-out pass refuses to write it. Not behind a fingerprint:
 * its record outlives a native key the OS destroyed, and the lock screen's
 * way back from that ("gone") needs the phrase still at rest. And only for
 * the live sign-in's phrase, so a pass that outlived its session cannot take
 * another account's phrase off.
 *
 * Spec: docs/contrib/biometric-unlock.md (section 5, the lock armed on another device)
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
 * Does this typed phrase belong to the signed-in account? Answered against
 * the phrase the app already holds, so no network call and no sign-in
 * round trip. Only the screens inside an unlocked app can ask - the lock
 * screen has no phrase to compare against, and there the sign-in is the
 * check.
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
