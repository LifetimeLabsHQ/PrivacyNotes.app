import { Lock, ShieldSlash, Timer } from '../icons';
import { Button, ButtonRow, Callout, Modal, ModalFooter } from '../ui';
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Trans, useTranslation } from 'react-i18next';
import {
  buildPinWrap,
  hasBiometricCredential,
  hasPinWrappedPhrase,
  isBiometricKeyBound,
  onWrappedBlobChange,
  removeStoredPhrase,
  sealedLocalPinWrap,
  storeBuiltPinWrap,
} from '../biometric';
import { isNeverSyncedPausedVault, useLocalTruthOnly } from '../localOnly';
import { useSyncPaused } from '../syncPause';
import { HelpChip } from '../HelpChip';
import {
  holdPinSurface,
  cachedPinCredential,
  clearDuressPin,
  clearPinFailures,
  credentialStamp,
  duressPinIsPasscode,
  getPinLockoutState,
  hasDuressPin,
  hashPin,
  hasPin,
  markPinUnlocked,
  pinChangeNeedsWrap,
  pinCredentialStamp,
  pinIsPasscode,
  recordPinFailure,
  stagePinHash,
  verifyDuressPin,
  verifyPin,
  type PinCredential,
} from '../pin';
import { DuressPinSection } from './DuressPinSection';
import { clearPin, dropLocalPinWrapIfNotKept, keepsLocalPinWrap, restoreUnsavedClear } from '../pinRecovery';
import { inNativeShell, noDeviceKeyHere, storedPhraseUnwrapped } from '../phraseAtRest';
import { isTrustedDevice } from '../trustStorage';
import { pinChangeSession } from '../authStorage';
import { signInStamp, signedOutSince } from '../liveSignIn';
import { ForgotPinLink, PinRecoveryForm } from '../PinRecoveryForm';
import { type PinInputHandle } from '../PinInput';
import { SecretInput } from '../PasscodeInput';
import { NewPasscodeFields, PinPairFields, SecretKindTiles } from './PinSecretFields';
import {
  isValidPasscode,
  normalizeSecret,
  secretReady,
  type SecretKind,
} from '../secretKind';
import { SectionEyebrow, SETTINGS_HELP } from '../settingsUI';
import { loadLocalSettings, saveCredential, takePinChangeLost, type UserSettings } from '../userSettings';

/**
 * PIN tab: set, change or remove the account's 4-digit PIN or passcode. A
 * switch of kind is a change: the current secret first, then the new hash
 * and wrap in one write. The unlock window it times is set in the Lock tab.
 */
export function PinTab({
  phrase,
  pubkey,
  localOnly = false,
  onOpenLockTab,
  userSettings,
  pinTimeoutMinutes = userSettings.pinTimeoutMinutes,
  onSettingsChange,
  reason,
  onPinCreated,
}: {
  phrase: string;
  pubkey?: string;
  /** Local-only / never-synced vaults have no server backup to recover from. */
  localOnly?: boolean;
  /** Open the Lock tab, which holds the window this tab's PIN times. */
  onOpenLockTab: () => void;
  userSettings: UserSettings;
  pinTimeoutMinutes?: number;
  /** `base` is the copy this surface was rendered with; the parent applies
   *  only the credential keys that differ between it and `next`. */
  onSettingsChange: (next: UserSettings, base: UserSettings) => void;
  /** Why the user landed here, when it was not their own idea. Protecting
   *  a note opens this tab, and without a word of explanation the demand
   *  for a PIN reads as an arbitrary one. */
  reason?: 'protect';
  /** A PIN now exists. The parent uses it to return a user who was sent here
   *  from another tab to create one. */
  onPinCreated?: () => void;
}) {
  const { t } = useTranslation('security');
  const localTruthOnly = useLocalTruthOnly();
  const syncPaused = useSyncPaused();
  const neverSyncedPaused = syncPaused && isNeverSyncedPausedVault();
  // Read `hasPin()` once on mount and flip locally on set/remove so the
  // UI transitions without remounting.
  const [pinExists, setPinExists] = useState(() => hasPin());
  // Read once per opening of the tab, which clears it.
  const [changeLost] = useState(() => takePinChangeLost());
  // The kind the account holds, read from its hash salt, and the kind the
  // new-secret step sets.
  const [existingKind, setExistingKind] = useState<SecretKind>(() => (pinIsPasscode() ? 'passcode' : 'pin'));
  // A first secret defaults to a passcode where the OS keeps no device key
  // (the web, a shell without one): the PIN wrap is sealed under that key, and
  // without it a copy of the storage gives a 4-digit PIN up to an offline
  // search in minutes.
  const [defaultKind, setDefaultKind] = useState<SecretKind>(() => (inNativeShell() ? 'pin' : 'passcode'));
  const [newKind, setNewKind] = useState<SecretKind>(() =>
    pinIsPasscode() || (!hasPin() && !inNativeShell()) ? 'passcode' : 'pin');
  // The kind a first secret starts on, on every way back to that step.
  const firstKind = (): SecretKind => (pinIsPasscode() ? 'passcode' : hasPin() ? 'pin' : defaultKindRef.current);
  const defaultKindRef = useRef(defaultKind);
  defaultKindRef.current = defaultKind;
  const [oldPinVerified, setOldPinVerified] = useState(false);
  // The phrase route out of a forgotten PIN, and the line that says it
  // worked.
  const [recovering, setRecovering] = useState(false);
  // The kind that was cleared, for the line that says it worked.
  const [recovered, setRecovered] = useState<SecretKind | null>(null);
  const [oldPin, setOldPin] = useState('');
  const [oldPinError, setOldPinError] = useState<string | null>(null);
  const checkingOldPin = useRef(false);
  const [oldPinBusy, setOldPinBusy] = useState(false);
  const [pin, setPin] = useState('');
  const [confirm, setConfirm] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const kindFromTiles = useRef(false);
  // Anything typed in the new-secret fields: a late default never moves it.
  const typedRef = useRef('');
  typedRef.current = pin + confirm;
  // A shell learns whether it has a device key from storage, so its default
  // arrives after the first render, and only while nothing was picked or typed.
  useEffect(() => {
    if (!inNativeShell()) return;
    let live = true;
    void noDeviceKeyHere().then((none) => {
      if (!live || !none) return;
      setDefaultKind('passcode');
      defaultKindRef.current = 'passcode';
      if (!hasPin() && !kindFromTiles.current && !typedRef.current) setNewKind('passcode');
    });
    return () => { live = false; };
  }, []);
  const [showRemoveConfirm, setShowRemoveConfirm] = useState(false);
  const [editingMain, setEditingMain] = useState(false);
  const [duressVersion, setDuressVersion] = useState(0);
  const [duressClearedNotice, setDuressClearedNotice] = useState<SecretKind | null>(null);
  const [lockout, setLockout] = useState(() => getPinLockoutState());
  const oldPinRef = useRef<PinInputHandle>(null);
  const newPinRef = useRef<PinInputHandle>(null);
  const confirmRef = useRef<PinInputHandle>(null);

  // A secret changed on another device reaches this tab as new settings, after
  // the sync pass refreshed the hash cache. The tab re-reads what the account
  // holds and asks for the current secret again, so it never draws a field for
  // a secret the account no longer has. Its own writes land here too, and find
  // the state they already set.
  const credential = `${userSettings.pinHash ?? ''}:${userSettings.pinSalt ?? ''}`;
  const seenCredential = useRef(credential);
  // The cached hash the current-secret step proved, which a change must
  // still find in place when it saves.
  const proved = useRef<PinCredential | null>(null);
  const provedAt = useRef(0);
  const proofMinutes = useRef(pinTimeoutMinutes);
  const proofCurrent = useCallback(() => {
    const minutes = proofMinutes.current;
    const age = Date.now() - provedAt.current;
    return proved.current !== null && pinCredentialStamp() === credentialStamp(proved.current)
      && age >= 0 && (minutes <= 0 || age < minutes * 60_000);
  }, []);
  function followAccount() {
    const kind: SecretKind = pinIsPasscode() ? 'passcode' : 'pin';
    setPinExists(hasPin());
    setExistingKind(kind);
    setNewKind(firstKind());
    kindFromTiles.current = false;
    setOldPinVerified(false);
    setEditingMain(false);
    proved.current = null;
    setShowRemoveConfirm(false);
    setOldPin('');
    setOldPinError(null);
    setPin('');
    setConfirm('');
  }
  useEffect(() => {
    if (seenCredential.current === credential) return;
    seenCredential.current = credential;
    followAccount();
  }, [credential]);

  // The biometric line below reads storage while it renders; a change another
  // tab makes (an enrollment, a set-up-again, a removal) renders it again.
  const [, setBlobVersion] = useState(0);
  useEffect(() => onWrappedBlobChange(() => setBlobVersion((v) => v + 1)), []);
  // A PIN screen holding a proof of the secret: a held PIN rehash waits
  // until it closes (pin-wrap-hardening.md section 3).
  useEffect(() => holdPinSurface(), []);

  // A suspended tab may receive a longer timeout before its next tick.
  // Check the old deadline first.
  useLayoutEffect(() => {
    if (oldPinVerified && !proofCurrent()) followAccount();
    proofMinutes.current = pinTimeoutMinutes;
  }, [oldPinVerified, pinTimeoutMinutes, proofCurrent]);

  useEffect(() => {
    if (oldPinVerified && pinTimeoutMinutes === 0) {
      window.addEventListener('focus', followAccount);
      document.addEventListener('visibilitychange', followAccount);
      return () => {
        window.removeEventListener('focus', followAccount);
        document.removeEventListener('visibilitychange', followAccount);
      };
    }
    const expiring = oldPinVerified && pinTimeoutMinutes > 0;
    if (!expiring && !lockout.locked) return;
    const check = () => {
      if (expiring && !proofCurrent()) followAccount();
      if (lockout.locked) {
        const state = getPinLockoutState();
        setLockout(state);
        if (!state.locked) setOldPinError(null);
      }
    };
    const timer = setInterval(check, 1000);
    window.addEventListener('focus', check);
    document.addEventListener('visibilitychange', check);
    check();
    return () => {
      clearInterval(timer);
      window.removeEventListener('focus', check);
      document.removeEventListener('visibilitychange', check);
    };
  }, [oldPinVerified, pinTimeoutMinutes, lockout.locked, proofCurrent]);

  const needsOldPin = pinExists && !oldPinVerified;
  // While biometric unlock on this device is a presence gate, its wrap key
  // sits beside the wrap it opens, so it is the weaker door and a longer
  // secret here does not raise the cost of a stolen copy of the storage.
  const biometricWeaker = hasBiometricCredential() && !isBiometricKeyBound();
  // The wrap failed on this browser and the phrase sits as plain text; the
  // app lock is what takes it out of storage.
  // Spec: docs/public/THREAT_MODEL.md (The phrase itself is wrapped)
  const phraseUnwrapped = storedPhraseUnwrapped();

  async function verifyOldPin(candidate: string) {
    if (!secretReady(existingKind, candidate) || checkingOldPin.current) return;
    // The counter is shared by every PIN surface, so it is read at submit and
    // not only from the state this tab mounted with.
    const current = getPinLockoutState();
    if (current.locked) {
      setLockout(current);
      setOldPinError(t('security:lockScreen.tooManyAttempts', { seconds: current.secondsLeft }));
      return;
    }
    checkingOldPin.current = true;
    setOldPinBusy(true);
    setOldPinError(null);
    try {
      const startedAt = signInStamp();
      const credentialAtStart = seenCredential.current;
      const checked = cachedPinCredential();
      const stamp = credentialStamp(checked);
      const { valid: ok } = await verifyPin(candidate);
      // The secret changed during the check, on another device or in another
      // tab of this browser (which reaches the cache and not these props): this
      // answer is about a secret the account no longer holds, so it opens nothing.
      if (seenCredential.current !== credentialAtStart || pinCredentialStamp() !== stamp) return;
      if (ok) {
        clearPinFailures();
        // If app lock is enabled but no local PIN wrap exists, create it
        // and sync the blob so all devices get it.
        // The flag is synced and the wrap is not: a device the user marked
        // untrusted can be told the lock is on by another device, and must
        // still not write a durable copy of the phrase here.
        if (userSettings.appLockEnabled && isTrustedDevice() && !hasPinWrappedPhrase()) {
          // Built in memory and stored only while the secret is still the
          // account's, with no await in between, so a wrap under a secret
          // replaced meanwhile never overwrites the newer one.
          const blob = await buildPinWrap(phrase, candidate);
          // This device's copy, sealed under the device key in the apps before
          // the last check, so the wrap never lands plain (pinWrapSeal.ts).
          const local = await sealedLocalPinWrap(blob);
          if (pinCredentialStamp() !== stamp || seenCredential.current !== credentialAtStart) return;
          storeBuiltPinWrap(blob, startedAt, local);
          removeStoredPhrase();
          onSettingsChange({ ...userSettings, ...blob }, userSettings);
        }
        provedAt.current = Date.now();
        proved.current = checked;
        setOldPinVerified(true);
        setOldPin('');
      } else {
        const state = recordPinFailure();
        setLockout(state);
        setOldPinError(state.locked
          ? t('security:lockScreen.tooManyAttempts', { seconds: state.secondsLeft })
          : existingKind === 'passcode' ? t('pinTab.incorrectPasscode') : t('pinTab.incorrectPin'));
        setOldPin('');
        oldPinRef.current?.clear();
      }
    } catch {
      setOldPinError(existingKind === 'passcode' ? t('phraseGate.checkFailedPasscode') : t('phraseGate.checkFailed'));
    } finally {
      checkingOldPin.current = false;
      setOldPinBusy(false);
    }
  }

  function reset() {
    setPin('');
    setConfirm('');
    setError(null);
  }

  async function submit(pinVal: string, confirmVal: string) {
    setError(null);
    // A passcode that breaks a rule gets no line here: the live checks under
    // the field already say which one.
    const problem = newKind === 'passcode'
      ? !isValidPasscode(pinVal) ? ''
        : normalizeSecret(pinVal) !== normalizeSecret(confirmVal) ? t('pinTab.passcodesDoNotMatch') : null
      : pinVal.length !== 4 ? t('pinTab.pinFourDigits')
        : pinVal !== confirmVal ? t('pinTab.pinsDoNotMatch') : null;
    if (problem !== null) {
      if (problem) setError(problem);
      return;
    }
    // The secret this replaces: the one the current-secret step proved, or
    // none when the account has none yet.
    const replacing: PinCredential | null = pinExists ? proved.current : { pinSalt: null, pinHash: null };
    if (!replacing || (pinExists && !proofCurrent())) {
      followAccount();
      return;
    }
    setBusy(true);
    const startedAt = signInStamp();
    try {
      // Reject a new main secret that matches this device's active duress secret
      // instead of silently disarming duress protection.
      if (hasDuressPin() && await verifyDuressPin(pinVal)) {
        if (signedOutSince(startedAt)) return;
        setError(newKind === 'passcode' ? t('duressPin.sameAsDuressPasscode') : t('duressPin.sameAsDuressPin'));
        return;
      }
      // Built in memory, nothing written yet. The wrap follows the hash
      // (pinChangeNeedsWrap), on every device, so the account's wrap follows
      // the new PIN.
      const hashed = await hashPin(pinVal);
      const updated: UserSettings = { ...userSettings, ...hashed };
      // Asked of the cache as well, after the hash derived: it knows of a lock
      // armed in another tab before this tab's copy does, and when no wrap is
      // built nothing awaits between this answer and the commit below.
      const wrap = pinChangeNeedsWrap(updated) || pinChangeNeedsWrap(loadLocalSettings())
        ? await buildPinWrap(phrase, pinVal)
        : null;
      if (wrap) Object.assign(updated, wrap);
      // This device's copy, sealed under the device key in the apps before
      // the checks below, so the store after them stays synchronous.
      const localWrap = wrap && isTrustedDevice() ? await sealedLocalPinWrap(wrap) : null;
      // A sign-out during the PIN hash or the wrap cleared the settings this
      // would write back, the new PIN and its wrap.
      if (signedOutSince(startedAt)) return;
      // Another tab of this browser, or a sync pass, replaced the secret after
      // the step that proved it: this tab saves nothing and asks for the
      // secret the account holds now.
      if (pinCredentialStamp() !== credentialStamp(replacing) || (pinExists && !proofCurrent())) {
        followAccount();
        return;
      }
      // Whether the lock is on now, which the strip below follows.
      const now = loadLocalSettings();
      // This device's copies go in first, each read back with a put-back: the
      // hash every gate checks and, on a trusted device only, the new wrap. A
      // refused one leaves everything as it was. A device whose lock is off and
      // whose phrase is at rest keeps no lock copy (`keepsLocalPinWrap`): the
      // new wrap goes to the account only.
      const putBackHash = stagePinHash(hashed);
      if (!putBackHash) {
        setError(t('pinTab.changeNotSaved'));
        return;
      }
      let putBackWrap: (() => void) | null = null;
      if (wrap && isTrustedDevice() && keepsLocalPinWrap(now.appLockEnabled === true)) {
        try {
          putBackWrap = storeBuiltPinWrap(wrap, startedAt, localWrap);
        } catch {
          putBackHash();
          setError(t('pinTab.changeNotSaved'));
          return;
        }
      }
      // The settings save is the commit, read back whole: until it lands the
      // old secret stays in force everywhere, its hash, its wrap and the
      // phrase at rest.
      if (!saveCredential(updated, userSettings, onSettingsChange, replacing)) {
        putBackWrap?.();
        putBackHash();
        setError(t('pinTab.changeNotSaved'));
        return;
      }
      // Last, once the new wrap is this device's door: with the lock on, the
      // phrase at rest goes so the lock is the only door. Where no lock copy
      // is kept, a copy under the old secret goes too, or Lock app would ask
      // for a secret the account no longer holds.
      if (putBackWrap && now.appLockEnabled) removeStoredPhrase();
      if (!putBackWrap) void dropLocalPinWrapIfNotKept(phrase);
      if (pubkey) {
        void import('../phoneFillCopy')
          .then((m) => m.rewrapPhoneFillSecret(pinVal, { account: pubkey, secretKind: newKind }))
          .catch(() => {});
      }
      // This tab's own write: the settings that come back with it are not a
      // change made elsewhere, and must not reset the steps below.
      seenCredential.current = `${updated.pinHash ?? ''}:${updated.pinSalt ?? ''}`;
      // Clear a device-local duress secret when the main secret switches kind
      // (PIN <-> passcode) and surface an inline notice so the user knows to
      // set a new duress secret matching the new kind.
      if (hasDuressPin() && newKind !== (duressPinIsPasscode() ? 'passcode' : 'pin')) {
        clearDuressPin();
        setDuressVersion((v) => v + 1);
        setDuressClearedNotice(newKind);
      } else {
        setDuressClearedNotice(null);
      }
      // Keep setup open for the duress step unless each change needs
      // a separate approval.
      markPinUnlocked();
      provedAt.current = Date.now();
      proved.current = pinTimeoutMinutes === 0 ? null : { pinSalt: updated.pinSalt, pinHash: updated.pinHash };
      setPinExists(true);
      setExistingKind(newKind);
      setOldPinVerified(proved.current !== null);
      setEditingMain(false);
      reset();
      onPinCreated?.();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  /** `checked` is the cached hash the remove dialog proved the secret against. */
  async function doRemovePin(checked: PinCredential) {
    const stamp = credentialStamp(checked);
    // The same clear the phrase route performs, so the two cannot drift. App
    // lock is left alone: it is synced, and another device's fingerprint can
    // still open it. clearPin answers null, having removed nothing, when the
    // wrap is this device's last door and the phrase did not read back at
    // rest, or when another tab replaced the secret meanwhile.
    const { isCurrent } = pinChangeSession(phrase, pubkey);
    const cleared = await clearPin(userSettings, phrase, () => isCurrent() && pinCredentialStamp() === stamp);
    if (!isCurrent()) return;
    if (!cleared) {
      if (pinCredentialStamp() === stamp) setError(t('appLock.phraseNotSaved'));
      return;
    }
    // A save the store refused, or settings that hold a secret saved since,
    // leave the account's PIN in force, so this device gets its hash and its
    // wrap back.
    if (!saveCredential(cleared.settings, userSettings, onSettingsChange, checked)) {
      await restoreUnsavedClear(phrase, cleared);
      setDuressVersion((v) => v + 1);
      setError(t('pinTab.changeNotSaved'));
      return;
    }
    void import('../phoneFillCopy')
      .then((m) => m.clearPhoneAutofill({
        isCurrent,
        mode: 'all',
        drainFirst: pubkey
          ? async () => {
              const { drainPhoneFillOutbox } = await import('../useFillOutbox');
              return drainPhoneFillOutbox({
                account: pubkey,
                phrase,
                isCurrent,
              });
            }
          : undefined,
      }))
      .catch(() => {});
    resetClearedPin();
  }

  function resetClearedPin() {
    seenCredential.current = ':';
    if (recovering) {
      setRecovering(false);
      setRecovered(existingKind);
    }
    setPinExists(false);
    setExistingKind('pin');
    setNewKind(defaultKindRef.current);
    kindFromTiles.current = false;
    setOldPinVerified(false);
    setEditingMain(false);
    setDuressVersion((v) => v + 1);
    setDuressClearedNotice(null);
    reset();
  }

  if (recovering) {
    return (
      <div className="space-y-3">
        <PinRecoveryForm
          pubkey={pubkey}
          kind={existingKind}
          phrase={phrase}
          userSettings={userSettings}
          onSettingsChange={onSettingsChange}
          onCleared={resetClearedPin}
          onCancel={() => setRecovering(false)}
        />
        <HelpChip surface="pin" className="pt-2 border-t border-divider" />
      </div>
    );
  }

  return (
    <div className="@container space-y-3">
      {changeLost && <Callout tone="danger">{t('pinTab.changeLost')}</Callout>}
      {phraseUnwrapped && <Callout tone="danger">{t('pinTab.phraseUnwrapped')}</Callout>}
      {needsOldPin && biometricWeaker && (
        <Callout>{t('pinTab.biometricWeaker')}</Callout>
      )}
      {needsOldPin ? (
        <>
          <p className={`${SETTINGS_HELP} leading-relaxed`}>
            {existingKind === 'passcode' ? t('pinTab.enterCurrentPasscode') : t('pinTab.enterCurrent')}
          </p>
          <div className="space-y-1.5">
            <SectionEyebrow className="text-center">
              {existingKind === 'passcode' ? t('pinTab.currentPasscode') : t('pinTab.currentPin')}
            </SectionEyebrow>
            <SecretInput
              kind={existingKind}
              ref={oldPinRef}
              value={oldPin}
              onChange={(v) => {
                setOldPin(v);
                setOldPinError(null);
              }}
              onComplete={(v) => void verifyOldPin(v)}
              autoFocus
              compact
              fill
              disabled={oldPinBusy || lockout.locked}
            />
          </div>
          {oldPinError && (
            <p className="text-body text-danger text-center">
              {oldPinError}
            </p>
          )}
          <Button
            action="confirm"
            variant="primary"
            onClick={() => void verifyOldPin(oldPin)}
            disabled={!secretReady(existingKind, oldPin) || oldPinBusy}
            className="w-full"
          >
            {oldPinBusy ? t('security:lockScreen.checking') : t('pinTab.verify')}
          </Button>
          <ForgotPinLink kind={existingKind} onClick={() => setRecovering(true)} />
        </>
      ) : (
        <>
          {pinExists && !editingMain ? (
            <>
              <Callout
                tone="success"
                title={existingKind === 'passcode' ? t('pinTab.passcodeActiveTitle') : t('pinTab.pinActiveTitle')}
              >
                {localOnly || localTruthOnly || neverSyncedPaused ? t('pinTab.secretActiveBodyLocal') : t('pinTab.secretActiveBody')}
              </Callout>

              {biometricWeaker && (
                <Callout>{t('pinTab.biometricWeaker')}</Callout>
              )}

              {error && (
                <p className="text-body text-danger text-center">
                  {error}
                </p>
              )}

              <ButtonRow data-setting="security.setPin">
                <Button
                  icon={<Lock aria-hidden="true" className="shrink-0" />}
                  onClick={() => {
                    kindFromTiles.current = false;
                    setNewKind(existingKind);
                    reset();
                    setEditingMain(true);
                  }}
                  disabled={busy}
                >
                  {existingKind === 'passcode' ? t('pinTab.changePasscodeOrSwitch') : t('pinTab.changePinOrSwitch')}
                </Button>
                <Button
                  data-setting="security.removePin"
                  icon={<ShieldSlash aria-hidden="true" className="shrink-0" />}
                  onClick={() => setShowRemoveConfirm(true)}
                  disabled={busy}
                >
                  {existingKind === 'passcode' ? t('removePinDialog.removePasscode') : t('pinTab.removePin')}
                </Button>
              </ButtonRow>
            </>
          ) : (
            <>
              <div className="space-y-2">
                {reason === 'protect' && (
                  <Callout>{t('pinTab.protectReason')}</Callout>
                )}
                {recovered && (
                  <p className="text-body text-accent">
                    {recovered === 'passcode' ? t('pinRecovery.clearedPasscode') : t('pinRecovery.cleared')}
                  </p>
                )}
                <p className={`${SETTINGS_HELP} leading-relaxed`}>
                  {!pinExists
                    ? t('pinTab.chooseIntro')
                    : newKind === 'passcode'
                      ? t('pinTab.replaceWithPasscode')
                      : existingKind === 'passcode'
                        ? t('pinTab.replacePasscodeWithPin')
                        : t('pinTab.replaceExisting')}
                </p>
              </div>

              <SecretKindTiles
                value={newKind}
                defaultKind={defaultKind}
                appLock={userSettings.appLockEnabled}
                disabled={busy}
                onChange={(kind) => {
                  // Arrow keys move through the tiles, so a choice made there
                  // keeps the focus in the group instead of jumping to a field.
                  kindFromTiles.current = true;
                  setNewKind(kind);
                  reset();
                }}
              />
              {biometricWeaker && (
                <Callout>{t('pinTab.biometricWeaker')}</Callout>
              )}

              {newKind === 'passcode' ? (
                <NewPasscodeFields
                  value={pin}
                  confirm={confirm}
                  busy={busy}
                  onChange={(v) => { setPin(v); setError(null); }}
                  onConfirmChange={(v) => { setConfirm(v); setError(null); }}
                  onSubmit={() => void submit(pin, confirm)}
                  autoFocus={pinExists && !kindFromTiles.current}
                />
              ) : (
                <PinPairFields
                  firstRef={newPinRef}
                  confirmRef={confirmRef}
                  firstLabel={t('pinTab.newPin')}
                  confirmLabel={t('pinTab.confirmPin')}
                  value={pin}
                  confirm={confirm}
                  busy={busy}
                  autoFocus={pinExists && !kindFromTiles.current}
                  onChange={(v) => { setPin(v); setError(null); }}
                  onConfirmChange={(v) => { setConfirm(v); setError(null); }}
                  onComplete={(v) => void submit(pin, v)}
                />
              )}

              {error && (
                <p className="text-body text-danger text-center">
                  {error}
                </p>
              )}

              <ButtonRow data-setting="security.setPin">
                {pinExists && (
                  <Button
                    action="cancel"
                    onClick={() => { setEditingMain(false); reset(); }}
                    disabled={busy}
                  />
                )}
                <Button
                  action="save"
                  variant="primary"
                  onClick={() => void submit(pin, confirm)}
                  disabled={busy || (newKind === 'passcode'
                    ? !isValidPasscode(pin) || normalizeSecret(pin) !== normalizeSecret(confirm)
                    : pin.length !== 4 || confirm.length !== 4)}
                >
                  {busy
                    ? t('common:state.saving')
                    : newKind === 'passcode'
                      ? t('pinTab.setPasscode')
                      : pinExists ? t('pinTab.updatePin') : t('pinTab.setPin')}
                </Button>
                {pinExists && (
                  <Button
                    data-setting="security.removePin"
                    icon={<ShieldSlash aria-hidden="true" className="shrink-0" />}
                    onClick={() => setShowRemoveConfirm(true)}
                    disabled={busy}
                  >
                    {existingKind === 'passcode' ? t('removePinDialog.removePasscode') : t('pinTab.removePin')}
                  </Button>
                )}
              </ButtonRow>
            </>
          )}

          <DuressPinSection
            key={`${existingKind}:${pinExists}:${duressVersion}`}
            kind={existingKind}
            pinExists={pinExists}
            localOnly={localOnly}
            proofCurrent={proofCurrent}
            onChanged={pinTimeoutMinutes === 0 ? followAccount : undefined}
            confirmation={(onConfirm, onClose) => (
              <RemovePinDialog
                duress
                kind={existingKind}
                credential={seenCredential}
                onConfirm={onConfirm}
                onClose={onClose}
              />
            )}
            clearedNotice={duressClearedNotice}
            onClearNotice={() => setDuressClearedNotice(null)}
            phrase={phrase}
            userSettings={userSettings}
            onSettingsChange={onSettingsChange}
            onOpenLockTab={onOpenLockTab}
            onBioChanged={() => setBlobVersion((v) => v + 1)}
          />
        </>
      )}

      {/* The window itself lives in the Lock tab, beside the app lock's, so
          the two read as different things. This line points there. */}
      <p className={`${SETTINGS_HELP} pt-3 border-t border-divider leading-relaxed flex items-start gap-1.5`}>
        <Timer className="text-accent shrink-0 mt-0.5" aria-hidden="true" />
        <span>
          <Trans
            t={t}
            i18nKey="pinTab.timerMoved"
            components={{
              tab: (
                <button
                  type="button"
                  onClick={onOpenLockTab}
                  className="text-accent underline underline-offset-2 hover:no-underline"
                />
              ),
            }}
          />
        </span>
      </p>

      <HelpChip surface="pin" className="pt-3 border-t border-divider" />

      {showRemoveConfirm && (
        <RemovePinDialog
          kind={existingKind}
          credential={seenCredential}
          onConfirm={(checked) => {
            void doRemovePin(checked);
            setShowRemoveConfirm(false);
          }}
          onClose={() => setShowRemoveConfirm(false)}
        />
      )}
    </div>
  );
}

/**
 * Removal-of-PIN gate: asks for the current PIN afresh even when
 * `oldPinVerified` is still set, or a passerby who watched one PIN entry
 * could remove protection in two clicks.
 */
function RemovePinDialog({
  duress = false,
  kind,
  credential,
  onConfirm,
  onClose,
}: {
  kind: SecretKind;
  duress?: boolean;
  /** The account credential the tab last saw, so a check that outlives a
   *  change made elsewhere removes nothing. */
  credential: { readonly current: string };
  /** Receives the cached hash the secret was checked against. */
  onConfirm: (checked: PinCredential) => void;
  onClose: () => void;
}) {
  const { t } = useTranslation('security');
  const [pin, setPin] = useState('');
  const working = useRef(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [lockout, setLockout] = useState(() => getPinLockoutState());
  const inputRef = useRef<PinInputHandle>(null);
  const hasBio = hasBiometricCredential();
  const alive = useRef(false);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);

  useEffect(() => {
    if (!lockout.locked) return;
    const id = setInterval(() => {
      const state = getPinLockoutState();
      setLockout(state);
      if (!state.locked) setError(null);
    }, 1000);
    return () => clearInterval(id);
  }, [lockout.locked]);

  async function submit(candidate: string) {
    if (!secretReady(kind, candidate) || working.current) return;
    const current = getPinLockoutState();
    if (current.locked) {
      setLockout(current);
      setError(t('security:lockScreen.tooManyAttempts', { seconds: current.secondsLeft }));
      return;
    }
    working.current = true;
    setBusy(true);
    setError(null);
    try {
      const credentialAtStart = credential.current;
      const checked = cachedPinCredential();
      const { valid } = await verifyPin(candidate);
      // A secret replaced during the check, on another device or in another tab
      // of this browser, is not the one this answer is about.
      if (credential.current !== credentialAtStart || pinCredentialStamp() !== credentialStamp(checked)) {
        onClose();
        return;
      }
      if (valid) {
        clearPinFailures();
        if (alive.current) onConfirm(checked);
      } else {
        const state = recordPinFailure();
        setLockout(state);
        setError(state.locked
          ? t('security:lockScreen.tooManyAttempts', { seconds: state.secondsLeft })
          : kind === 'passcode' ? t('security:lockScreen.incorrectPasscodeRetry') : t('security:lockScreen.incorrectPinRetry'));
        setPin('');
        inputRef.current?.clear();
      }
    } catch {
      if (alive.current) setError(kind === 'passcode' ? t('phraseGate.checkFailedPasscode') : t('phraseGate.checkFailed'));
    } finally {
      working.current = false;
      if (alive.current) setBusy(false);
    }
  }

  return (
    <Modal
      onClose={onClose}
      title={duress
        ? t(kind === 'passcode' ? 'duressPin.headingPasscode' : 'duressPin.heading')
        : kind === 'passcode' ? t('security:removePinDialog.removePasscode') : t('security:pinTab.removePin')}
      icon={<ShieldSlash />}
      layer="z-[60]"
      className="max-w-sm p-5 space-y-4"
    >
      <p className="text-body text-pn-soft leading-relaxed">
        {duress ? t(kind === 'passcode' ? 'pinTab.enterCurrentPasscode' : 'pinTab.enterCurrent')
          : kind === 'passcode'
          ? (hasBio ? t('removePinDialog.introWithBioPasscode') : t('removePinDialog.introNoBioPasscode'))
          : (hasBio ? t('removePinDialog.introWithBio') : t('removePinDialog.introNoBio'))}
      </p>
      <SecretInput
        kind={kind}
        ref={inputRef}
        value={pin}
        onChange={(v) => {
          setPin(v);
          setError(null);
        }}
        onComplete={(v) => void submit(v)}
        autoFocus
        fill
        disabled={busy || lockout.locked}
      />
      {error && (
        <p className="text-body text-danger text-center">
          {error}
        </p>
      )}
      <ModalFooter>
        <Button action="cancel" onClick={onClose} />
        <Button
          action={duress ? 'confirm' : 'remove'}
          variant={duress ? 'primary' : 'danger'}
          onClick={() => void submit(pin)}
          disabled={!secretReady(kind, pin) || busy || lockout.locked}
        >
          {busy
            ? t('security:lockScreen.verifying')
            : duress ? t('pinTab.verify')
            : kind === 'passcode' ? t('removePinDialog.removePasscode') : t('security:pinTab.removePin')}
        </Button>
      </ModalFooter>
    </Modal>
  );
}
