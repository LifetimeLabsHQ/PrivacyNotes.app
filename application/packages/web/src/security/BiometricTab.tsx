import { useEffect, useId, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { AppWindow, FileLock, Fingerprint, LockKey, ShieldSlash, Timer } from '../icons';
import { ConfirmModal } from '../ConfirmModal';
import { Button, ButtonRow, Callout, FeedbackButton, Select, StatusLine } from '../ui';
import {
  answerBindingOffer,
  biometricKeyInSoftware,
  buildPinWrap,
  canSetUpBiometricAgain,
  canUseBiometric,
  enrollBiometric,
  hasBiometricCredential,
  hasPinWrappedPhrase,
  localPinWrapOpens,
  localPinWrapSealed,
  pinWrapIsPasscode,
  isBiometricKeyBound,
  onWrappedBlobChange,
  removeStoredPhrase,
  setUpBiometricAgain,
  noPrfHere,
  shouldOfferBinding,
  sealedLocalPinWrap,
  storeBuiltPinWrap,
} from '../biometric';
import { disableBiometricUnlock } from './disableBiometric';
import {
  holdPinSurface,
  clearPinFailures,
  DURESS_HASH_KEY,
  duressPinIsPasscode,
  getPinLockoutState,
  hasDuressPin,
  hasPin,
  markPinUnlocked,
  pinCredentialStamp,
  pinIsPasscode,
  recordPinFailure,
  verifyPin,
} from '../pin';
import { signInStamp } from '../liveSignIn';
import type { PinInputHandle } from '../PinInput';
import { SecretInput } from '../PasscodeInput';
import { secretReady } from '../secretKind';
import { ROW_TITLE, RowTitle, SectionEyebrow, SETTINGS_HELP } from '../settingsUI';
import { Switch } from '../Switch';
import { isTrustedDevice } from '../trustStorage';
import { isDemoMode } from '../demo';
import { inNativeShell, persistStoredPhrase } from '../phraseAtRest';
import { dropLocalPinWrapIfNotKept } from '../pinRecovery';
import type { UserSettings } from '../userSettings';
import { detectPlatform } from '../devices';
import { captureBlockSupported, setCaptureBlock, shouldArmPrivacyScreen, useCaptureBlock } from '../privacyScreen';
import {
  CLEAR_CLIPBOARD_CHOICES,
  clearClipboardSupported,
  setClearClipboard,
  useClearClipboard,
  type ClearClipboardSeconds,
} from '../clipboard';
import { TIMEOUT_OPTIONS } from './timeoutOptions';
import { HelpChip } from '../HelpChip';

/**
 * Lock tab - both lock windows in one box at the top (#662), the app-lock
 * toggle, then enroll/disable the WebAuthn platform authenticator
 * (Touch ID, Face ID, Windows Hello).
 */
/** Which sentence names a bound enrollment's key. A browser ties it to a
 *  passkey; the Windows app to Windows Hello, which keeps the key in the TPM
 *  only on a PC that has one, so it promises no chip, and says so where
 *  Windows did not confirm a TPM for the key (`software`); the other apps to
 *  the device's secure hardware.
 *  Spec: docs/public/THREAT_MODEL.md (Local phrase-at-rest: biometric and PIN wrapping),
 *  docs/internal/plans/hello-tpm-status.md (section 3.3) */
export function boundStatusKey(platform: string, build: string, software = false): string {
  if (platform === 'web') return 'biometricTab.boundStatus';
  if (build !== 'windows') return 'biometricTab.boundStatusNative';
  return software ? 'biometricTab.boundStatusWindowsSoftware' : 'biometricTab.boundStatusWindows';
}

/** True only where a backgrounded app leaves a picture behind. */
const COVERS_ON_SWITCH = shouldArmPrivacyScreen(true, detectPlatform());
/** True only where the operating system lets an app stay out of a capture. */
const CAPTURE_BLOCK_SUPPORTED = captureBlockSupported();
/** True only on native builds (desktop and mobile) where clipboard auto-clear works honestly. */
const CLEAR_CLIPBOARD_SUPPORTED = clearClipboardSupported();

const CLEAR_CLIPBOARD_KEYS: Record<ClearClipboardSeconds, string> = {
  0: 'twoFactor.offBadge',
  10: 'timeout.sec10',
  20: 'timeout.sec20',
  30: 'timeout.sec30',
  60: 'timeout.min1',
  120: 'timeout.min2',
  300: 'timeout.min5',
};

export function BiometricTab({
  phrase,
  pubkey,
  userSettings,
  onSettingsChange,
  timeoutMinutes,
  onTimeoutChange,
  pinTimeoutMinutes,
  onPinTimeoutChange,
  onSetUpPin,
}: {
  phrase: string;
  pubkey: string;
  userSettings: UserSettings;
  /** `base` is the copy this surface was rendered with; the parent applies
   *  only the credential keys that differ between it and `next`. */
  onSettingsChange: (next: UserSettings, base: UserSettings) => void;
  /** The app lock's own re-lock window. */
  timeoutMinutes: number;
  onTimeoutChange: (minutes: number) => void;
  /** The separate window for the phrase view and PIN-protected notes. It
   *  sits beside the app lock's so the two cannot be mistaken for each
   *  other (#662: a user set this one and expected the app lock to follow). */
  pinTimeoutMinutes: number;
  onPinTimeoutChange: (minutes: number) => void;
  /** Send the user to the PIN tab to create the credential the app lock
   *  needs. The parent brings them back here once it exists. */
  onSetUpPin: () => void;
}) {
  const { t } = useTranslation('security');
  const captureBlocked = useCaptureBlock();
  const clearClipboardSecs = useClearClipboard();
  const clearClipboardId = useId();
  const [deviceSupported, setDeviceSupported] = useState<boolean | null>(null);
  const [enrolled, setEnrolled] = useState(() => hasBiometricCredential());
  const [duressActive, setDuressActive] = useState(() => hasDuressPin());
  const [duressIsPass, setDuressIsPass] = useState(() => duressPinIsPasscode());
  useEffect(() => {
    const syncDuress = () => {
      setDuressActive(hasDuressPin());
      setDuressIsPass(duressPinIsPasscode());
    };
    const onStorage = (e: StorageEvent) => {
      if (e.key === null || e.key === DURESS_HASH_KEY) syncDuress();
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, []);
  // Bound: the passkey's PRF (in a browser) or the device's secure hardware
  // (in the apps) gives the key, and nothing beside the wrap opens it. An
  // unbound browser enrollment is offered a set-up-again; an unbound app
  // enrollment converts on its next unlock.
  // Spec: docs/internal/plans/app-lock-passcode.md (section 4.6),
  // docs/internal/plans/biometric-key-binding.md (section 8.2)
  const [bound, setBound] = useState(() => isBiometricKeyBound());
  const [canAgain, setCanAgain] = useState(() => canSetUpBiometricAgain());
  const [againBusy, setAgainBusy] = useState(false);
  // Shown for good once this browser's passkey gave no PRF, in place of a
  // Set up again that could only fail the same way.
  const [cannotBind, setCannotBind] = useState(() => noPrfHere());
  // An unbound enrollment in a browser whose passkeys have PRF is asked once,
  // with the reason, to set up again; the plain button stays after an answer.
  const [offerBind, setOfferBind] = useState(false);
  useEffect(() => {
    if (!canAgain) {
      setOfferBind(false);
      return;
    }
    let live = true;
    void shouldOfferBinding().then((offer) => { if (live) setOfferBind(offer); });
    return () => { live = false; };
  }, [canAgain]);
  function answerOffer() {
    answerBindingOffer();
    setOfferBind(false);
  }
  // Windows Hello keeps the key in software on a PC with no TPM.
  const [inSoftware, setInSoftware] = useState(false);
  useEffect(() => {
    let live = true;
    void biometricKeyInSoftware(__PN_BUILD_PLATFORM__).then((answer) => { if (live) setInSoftware(answer); });
    return () => { live = false; };
  }, [bound]);
  function readBinding() {
    setBound(isBiometricKeyBound());
    setCanAgain(canSetUpBiometricAgain());
    setCannotBind(noPrfHere());
  }
  // A PIN screen holding a proof of the secret: a held PIN rehash waits
  // until it closes (pin-wrap-hardening.md section 3).
  useEffect(() => holdPinSurface(), []);
  // Another tab can enroll, set up again or remove; this one follows.
  useEffect(() => onWrappedBlobChange(() => {
    setEnrolled(hasBiometricCredential());
    readBinding();
  }), []);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [successFlash, setSuccessFlash] = useState(false);
  // The demo never reaches the sign-in screen that owns the "Trust this
  // device" checkbox, so without this it can offer a Biometric Lock tab that
  // nothing can ever enable. What the flag guards does not apply there: the
  // phrase the demo wraps is a public constant, and every demo credential is
  // cleared on the next fresh tab session (clearFreshDemoCredentials).
  const trusted = isTrustedDevice() || isDemoMode();
  // Whether the app lock can do anything on THIS device: a wrap it could
  // open, or a credential it could build one from. Every predicate reads the
  // device rather than the account, because `verifyPin` reads the same local
  // cache `hasPin` checks and the lock screen can only open a wrap that is
  // here. A synced `pinHash` is not the question: a PIN this device has not
  // cached yet unwraps nothing.
  const lockReady = enrolled || hasPin() || hasPinWrappedPhrase();
  // The app lock window shows only while the lock is armed, the same state
  // the switch shows; the PIN window works only once this device has a PIN.
  const appLockOn = lockReady && userSettings.appLockEnabled;
  const pinSet = hasPin();
  // Turning the lock on needs the PIN too, with or without a fingerprint: the
  // PIN wrap it builds is what reaches the account's other devices, and a lock
  // armed with a fingerprint alone leaves their phrase at rest. A lock already
  // on keeps its switch, so it can always be turned off.
  const armReady = pinSet || hasPinWrappedPhrase();
  // A lock a fingerprint alone armed before this rule: the PIN adds the wrap.
  const fingerprintOnlyLock = appLockOn && enrolled && pinSet && trusted && !hasPinWrappedPhrase();
  const appTimerId = useId();
  const pinTimerId = useId();
  const isNative = detectPlatform() !== 'web';
  const timeoutOptions = TIMEOUT_OPTIONS.map((opt) => (
    <option key={opt.value} value={opt.value}>
      {t(isNative && opt.nativeLabelKey ? opt.nativeLabelKey : opt.labelKey)}
    </option>
  ));
  // The fingerprint is offered in the setup card while it is the other way
  // to unlock, so the section below does not offer it a second time.
  const offerBiometric = deviceSupported === true && trusted && !enrolled;

  useEffect(() => {
    void canUseBiometric().then(setDeviceSupported);
  }, []);

  async function handleEnroll() {
    setBusy(true);
    setError(null);

    // The label doubles as the reason line the OS prompt renders; Android also
    // draws its own cancel button, which is why that label goes too.
    const result = await enrollBiometric(
      phrase,
      t('biometricTab.enable'),
      t('common:actions.cancel'),
    );
    if (result.ok) {
      // The fingerprint is a door of this device. The lock goes on only with
      // the PIN as well: with a PIN here the confirm below builds
      // the PIN wrap, takes the phrase off and arms the lock; with none the
      // setup card asks for one, and the phrase stays at rest until then.
      setEnrolled(true);
      readBinding();
      if (!hasPinWrappedPhrase()) {
        // A PIN here: its confirm builds the wrap, also under a lock that is
        // already on with no wrap. No PIN: a flag a first pull copied stays
        // no lock until the PIN exists, so the switch says so.
        if (hasPin()) setPinConfirm(true);
        else if (userSettings.appLockEnabled) onSettingsChange({ ...userSettings, appLockEnabled: false }, userSettings);
      }
      setSuccessFlash(true);
      setTimeout(() => setSuccessFlash(false), 2000);
    } else if (result.reason === 'changed') {
      // Another tab enrolled meanwhile; this one follows it and says nothing.
      setEnrolled(hasBiometricCredential());
      readBinding();
    } else if (result.reason === 'no_prf') {
      // The passkey cannot make the key, so nothing was stored (#842).
      setError(t('biometricTab.noPrfRefused'));
    } else if (result.reason === 'unsupported') {
      // No secure hardware key here, or none just now (the shell also answers
      // this during a biometry lockout), so the button stays (#842).
      setError(t('biometricTab.notAvailable'));
    } else {
      setError(result.message);
    }
    setBusy(false);
  }

  const [showDisableConfirm, setShowDisableConfirm] = useState(false);

  async function handleSetUpAgain() {
    setAgainBusy(true);
    setError(null);
    const result = await setUpBiometricAgain(phrase);
    // A success needs no flash: the bound status line replaces the button. A
    // cancel, or a change another tab made meanwhile, says nothing. A passkey
    // without PRF answers the ask for good: asking again cannot change it.
    if (!result.ok && result.reason === 'no_prf') {
      setCannotBind(true);
      answerOffer();
    }
    if (!result.ok && result.reason === 'error') setError(result.message);
    readBinding();
    setAgainBusy(false);
  }

  async function doDisable() {
    setError(null);
    const result = await disableBiometricUnlock({
      phrase,
      userSettings,
      onSettingsChange,
      promptLabel: t('biometricTab.disable'),
      cancelLabel: t('common:actions.cancel'),
    });
    if (!result.ok) {
      setError(t(result.errorKey));
      return;
    }
    setEnrolled(false);
    setCannotBind(false);
    readBinding();
  }

  // The PIN-confirm step for turning app lock ON with an existing PIN
  // and no wrap. The lock screen can only open a WRAPPED phrase, and
  // the wrap needs the PIN VALUE - so a bare settings flip was a
  // silent no-op: appLockEnabled went true, no blob existed, and the
  // lock never engaged (found live 2026-08-25; the only wrap sites
  // were PIN create/change in PinTab). The toggle now collects the
  // PIN once, wraps, and only then commits the setting.
  const [pinConfirm, setPinConfirm] = useState(false);
  const [pinConfirmValue, setPinConfirmValue] = useState('');
  const [pinConfirmBusy, setPinConfirmBusy] = useState(false);
  const [pinConfirmError, setPinConfirmError] = useState<string | null>(null);
  const pinConfirmRef = useRef<PinInputHandle>(null);
  // Read on every render, from the cached hash `verifyPin` checks, so the
  // field follows a secret changed on another device.
  const pinConfirmKind = pinIsPasscode() ? 'passcode' : 'pin';

  async function confirmPinForAppLock(candidate: string) {
    if (!secretReady(pinConfirmKind, candidate) || pinConfirmBusy || !trusted) return;
    // The lockout counter is shared by every PIN surface, so this one reads
    // it at submit time and records its failures like the others do.
    const lockout = getPinLockoutState();
    if (lockout.locked) {
      setPinConfirmError(t('security:lockScreen.tooManyAttempts', { seconds: lockout.secondsLeft }));
      setPinConfirmValue('');
      pinConfirmRef.current?.clear();
      return;
    }
    setPinConfirmBusy(true);
    setPinConfirmError(null);
    const startedAt = signInStamp();
    const stamp = pinCredentialStamp();
    const { valid } = await verifyPin(candidate);
    // A secret changed on another device during the check or the wrap below
    // answers for nothing: no wrap under the retired secret, no strip, no flag.
    if (pinCredentialStamp() !== stamp) {
      setPinConfirmValue('');
      setPinConfirmBusy(false);
      pinConfirmRef.current?.clear();
      return;
    }
    if (!valid) {
      const state = recordPinFailure();
      setPinConfirmError(state.locked
        ? t('security:lockScreen.tooManyAttempts', { seconds: state.secondsLeft })
        : pinConfirmKind === 'passcode' ? t('pinTab.incorrectPasscode') : t('pinTab.incorrectPin'));
      setPinConfirmValue('');
      pinConfirmRef.current?.clear();
      setPinConfirmBusy(false);
      return;
    }
    clearPinFailures();
    // Built in memory and stored only once the secret is known to be still the
    // account's, with no await in between: a wrap under a secret replaced
    // meanwhile would overwrite the newer wrap another tab already stored.
    const blob = await buildPinWrap(phrase, candidate);
    // This device's copy, sealed under the device key in the apps before the
    // last check, so the wrap never lands plain (pinWrapSeal.ts).
    const local = await sealedLocalPinWrap(blob);
    if (pinCredentialStamp() !== stamp) {
      setPinConfirmValue('');
      setPinConfirmBusy(false);
      pinConfirmRef.current?.clear();
      return;
    }
    try {
      storeBuiltPinWrap(blob, startedAt, local);
    } catch {
      // A store that refused the wrap, or a sign-out meanwhile: nothing was
      // stripped or armed, and the confirm says so rather than spin.
      setPinConfirmError(t('pinTab.changeNotSaved'));
      setPinConfirmValue('');
      setPinConfirmBusy(false);
      pinConfirmRef.current?.clear();
      return;
    }
    removeStoredPhrase();
    // The user proved the PIN seconds ago - no immediate re-prompt.
    markPinUnlocked();
    setPinConfirm(false);
    setPinConfirmValue('');
    setPinConfirmBusy(false);
    // The synced blob fields ride along so every device gets the wrap.
    onSettingsChange({ ...userSettings, appLockEnabled: true, ...blob }, userSettings);
  }

  async function handleAppLockToggle() {
    const next = !userSettings.appLockEnabled;
    // Inside the handler as well as in the markup above, so a third caller
    // cannot reintroduce the write by forgetting it - which is how the wrap
    // sites came to disagree with `hydrateLocalPinWrap` in the first place.
    if (next && !trusted) return;
    // Arming a lock with no door behind it strips the phrase and leaves the
    // twelve words as the only way back in. The disabled control above says
    // so; this says it where the write happens.
    if (next && !armReady) return;
    if (!next) {
      // Arming the lock strips the phrase at rest, so a door is the only way
      // back into this device, and a door opens only through the lock
      // screen. The switch-off puts the phrase back; with it at rest and the
      // flag off, App.tsx starts straight into the session and the wrap and
      // the fingerprint that survive stay unused. The flag commits only once
      // the phrase reads back: a start in between still meets the lock
      // screen, and a write the store refused keeps the lock on and says so.
      setPinConfirm(false);
      setError(null);
      if (!(await persistStoredPhrase(phrase))) {
        setError(t('appLock.phraseNotSaved'));
        return;
      }
      onSettingsChange({ ...userSettings, appLockEnabled: false }, userSettings);
      // With the lock off and the phrase at rest this device keeps no lock
      // copy of the PIN wrap; the account keeps it in the sealed settings,
      // and arming again builds it from the PIN.
      // Spec: docs/internal/plans/derived-keys-design.md (section 5.4, stage 2)
      void dropLocalPinWrapIfNotKept(phrase);
      return;
    }
    // Asked again after the wait: a pass or the switch-off can take this
    // device's lock copy off meanwhile, and the strip below must not run
    // with no door behind it.
    if (!hasPinWrappedPhrase() || !(await localPinWrapOpens()) || !hasPinWrappedPhrase()) {
      // Existing PIN, no wrap yet, or one sealed under a device key that no
      // longer opens it: collect the PIN first (see the comment above), which
      // builds a wrap that opens. The setting commits inside the confirm. A
      // fingerprint here does not stand in for it: the wrap is what the
      // account's other devices lock with.
      setPinConfirm(true);
      return;
    }
    // A wrap is already here, so the lock has a door. The switch-off above
    // put the phrase back at rest; arming takes it off again, or the lock
    // screen would guard a device whose phrase is still on disk.
    removeStoredPhrase();
    onSettingsChange({ ...userSettings, appLockEnabled: true }, userSettings);
  }

  if (deviceSupported === null) {
    return (
      <div className="py-8 text-center text-body text-pn-muted">
        {t('biometricTab.checkingSupport')}
      </div>
    );
  }

  return (
    <div className="space-y-5">
      {/* Three sections (#662). The app lock is one row: its switch, and
          under it the window that brings the lock screen back, shown only
          while the lock is on, so no timer points at a switch elsewhere.
          Protected notes keep their own window. Every row that cannot work
          yet says what it needs in the same help line. */}
      {/* One question at the top while this device has no PIN, in place of
          a "Set a PIN" line in every row (#662). A PIN opens all three
          sections; a fingerprint or face opens only the app lock, so a
          fingerprint alone still leaves the card, asking for the PIN that
          protected notes need. */}
      {!pinSet && (
        <Callout
          title={enrolled ? t('biometricTab.setupAddPinTitle') : t('biometricTab.setupTitle')}
          action={
            <>
              <FeedbackButton icon={<LockKey aria-hidden="true" />} onClick={onSetUpPin}>
                {t('modal.tabPin')}
              </FeedbackButton>
              {offerBiometric && (
                <FeedbackButton icon={<Fingerprint aria-hidden="true" />} onClick={() => void handleEnroll()} disabled={busy}>
                  {busy ? t('biometricTab.settingUp') : t('biometricTab.setupBiometrics')}
                </FeedbackButton>
              )}
            </>
          }
        >
          {enrolled ? t('pinTab.protectReason') : (
            <>
              {t('biometricTab.setupPin')}
              {offerBiometric && <> {t(detectPlatform() === 'web' ? 'biometricTab.setupBiometricWeb' : 'biometricTab.setupBiometric')}</>}
            </>
          )}
        </Callout>
      )}

      <div className="space-y-3">
        <SectionEyebrow icon={LockKey}>{t('biometricTab.appLockHeading')}</SectionEyebrow>

        {!trusted && (
          <Callout tone="warning">
            {t('biometricTab.trustFirst')}
          </Callout>
        )}

        {/* Not offered on a device the user marked untrusted: the wrap it
            creates is a durable, offline-crackable copy of the master phrase,
            which is the opposite of what that checkbox promises. A lock that
            is already armed keeps its switch, so nobody is left without a way
            to turn one off. */}
        {(trusted || userSettings.appLockEnabled) && (
          <div>
            {/* The switch shows what this device does, not what the flag
                says. The flag is this device's own (#662), but a first pull
                copies the account's value, so it can sit true here with
                nothing to open the lock with, where the lock never engages -
                a switch reading "on" over a line explaining that it cannot
                work is the confusing half of that state. */}
            <Switch
              setting="security.appLock"
              icon={<AppWindow className="text-accent" />}
              label={t('biometricTab.lockOnOpen')}
              labelClassName={`${ROW_TITLE} ${lockReady ? 'text-pn' : 'text-pn-muted'}`}
              description={t('biometricTab.lockOnOpenHint')}
              checked={appLockOn}
              onChange={() => void handleAppLockToggle()}
              disabled={!lockReady || (!appLockOn && !armReady)}
            />
            {/* A 4-digit PIN wrap on this device: a copy of its files gives the
                PIN up to an offline search. Spec: docs/internal/plans/pin-wrap-hardening.md (section 5, C1) */}
            {/* Shown with the lock off too in the apps, where the phrase sits
                under the device key and the PIN wrap is the copy's only door;
                not beside an unbound fingerprint, which opens with no secret;
                and not where the wrap is sealed under the device key, which a
                copy cannot search (pinWrapSeal.ts). */}
            {(appLockOn || inNativeShell()) && hasPinWrappedPhrase() && !pinWrapIsPasscode() && !(enrolled && !bound) && !localPinWrapSealed() && (
              <div className="mt-3">
                <Callout>{t('biometricTab.pinWeakCopy')}</Callout>
              </div>
            )}
            {appLockOn && (
              <div data-setting="security.relockAfter" className="mt-3 space-y-1.5">
                <label htmlFor={appTimerId}>
                  <RowTitle icon={Timer}>{t('biometricTab.relockAgainAfter')}</RowTitle>
                </label>
                <Select
                  id={appTimerId}
                  size="sm"
                  className="w-full"
                  value={String(timeoutMinutes)}
                  onChange={(e) => onTimeoutChange(Number(e.target.value))}
                >
                  {timeoutOptions}
                </Select>
              </div>
            )}
          </div>
        )}

        {fingerprintOnlyLock && (
          <div className="mt-3">
            <Callout>
              <p>{pinConfirmKind === 'passcode' ? t('biometricTab.fingerprintOnlyLockPasscode') : t('biometricTab.fingerprintOnlyLock')}</p>
              {!pinConfirm && (
                <div className="mt-2">
                  <Button variant="primary" icon={<LockKey aria-hidden="true" />} onClick={() => setPinConfirm(true)}>
                    {pinConfirmKind === 'passcode' ? t('biometricTab.fingerprintOnlyLockActionPasscode') : t('biometricTab.fingerprintOnlyLockAction')}
                  </Button>
                </div>
              )}
            </Callout>
          </div>
        )}

        {pinConfirm && (
          <div className="rounded-md border border-divider bg-surface-1 p-3 space-y-3">
            {/* A lock already on (a fingerprint alone armed it) has the line above. */}
            {!appLockOn && (
              <p className={`${SETTINGS_HELP} leading-relaxed`}>
                {pinConfirmKind === 'passcode' ? t('biometricTab.confirmPasscodeForLock') : t('biometricTab.confirmPinForLock')}
              </p>
            )}
            {/* Same shape as the PIN tab's current-PIN step: eyebrow, compact
                boxes, then the buttons. The keys live under pinTab because that
                tab owns this wording; the control is the same control. */}
            <div className="space-y-1.5">
              <SectionEyebrow className="text-center">
                {pinConfirmKind === 'passcode' ? t('pinTab.currentPasscode') : t('pinTab.currentPin')}
              </SectionEyebrow>
              <SecretInput
                kind={pinConfirmKind}
                ref={pinConfirmRef}
                value={pinConfirmValue}
                onChange={(v) => {
                  setPinConfirmValue(v);
                  setPinConfirmError(null);
                }}
                onComplete={(v) => void confirmPinForAppLock(v)}
                autoFocus
                compact
                fill
                disabled={pinConfirmBusy}
              />
            </div>
            {pinConfirmError && (
              <p className="text-body text-danger text-center">
                {pinConfirmError}
              </p>
            )}
            <ButtonRow>
              <Button
                action="confirm"
                variant="primary"
                onClick={() => void confirmPinForAppLock(pinConfirmValue)}
                disabled={!secretReady(pinConfirmKind, pinConfirmValue) || pinConfirmBusy}
              >
                {pinConfirmBusy ? t('security:lockScreen.checking') : t('pinTab.verify')}
              </Button>
              <Button
                action="cancel"
                onClick={() => {
                  setPinConfirm(false);
                  setPinConfirmValue('');
                  setPinConfirmError(null);
                }}
              />
            </ButtonRow>
          </div>
        )}
      </div>

      <div data-setting="security.reaskAfter" className="pt-4 border-t border-divider space-y-1.5">
        <SectionEyebrow icon={FileLock} className="mb-2">{t('biometricTab.notesHeading')}</SectionEyebrow>
        <label htmlFor={pinTimerId}>
          <RowTitle icon={Timer}>{t('biometricTab.reaskAfter')}</RowTitle>
        </label>
        <Select
          id={pinTimerId}
          size="sm"
          className="w-full disabled:opacity-50"
          value={String(pinTimeoutMinutes)}
          onChange={(e) => onPinTimeoutChange(Number(e.target.value))}
          disabled={!pinSet}
        >
          {timeoutOptions}
        </Select>
        <p className={`${SETTINGS_HELP} leading-relaxed`}>
          {t('biometricTab.reaskHint')}
        </p>
        {/* Spec: docs/internal/specs/section-lock.md (section 10) */}
        <p className={`${SETTINGS_HELP} leading-relaxed`}>
          {t('biometricTab.sectionsHint')}
        </p>
      </div>

      {/* Between the switch and the fingerprint buttons, the two controls
          whose failures land here. */}
      {error && (
        <Callout tone="danger">{error}</Callout>
      )}
      {successFlash && (
        <StatusLine tone="success">{t('biometricTab.enabledFlash')}</StatusLine>
      )}

      {!(offerBiometric && !pinSet) && (
        <div className="pt-4 border-t border-divider space-y-2">
          {/* In a browser the unlock is a WebAuthn passkey; the apps use secure hardware (biometric.ts). */}
          <SectionEyebrow icon={Fingerprint}>{t(detectPlatform() === 'web' ? 'biometricTab.biometricHeadingWeb' : 'biometricTab.biometricHeading')}</SectionEyebrow>
          <p className={SETTINGS_HELP}>
            {t(detectPlatform() === 'web' ? 'biometricTab.descriptionWeb' : 'biometricTab.description')}
          </p>
        </div>
      )}

      {!deviceSupported && (
        <Callout tone="info">
          {t('biometricTab.notAvailable')}
        </Callout>
      )}

      {deviceSupported && trusted && !(offerBiometric && !pinSet) && (
        enrolled ? (
          <div className="space-y-4">
            <Callout tone="success">
              <span className="font-medium">{t('biometricTab.enrolledOnDevice')}</span>
            </Callout>

            {duressActive && (
              <Callout
                tone="warning"
                title={duressIsPass ? t('duressPin.biometricWarningTitlePasscode') : t('duressPin.biometricWarningTitle')}
              >
                {duressIsPass ? t('duressPin.biometricWarningPasscode') : t('duressPin.biometricWarning')}
              </Callout>
            )}

            {bound && (
              <p className={`${SETTINGS_HELP} leading-relaxed`}>
                {t(boundStatusKey(detectPlatform(), __PN_BUILD_PLATFORM__, inSoftware))}
              </p>
            )}
            {/* Unbound, the wrap key sits in storage beside the phrase it opens:
                a gate for people nearby, not a lock for a copy of the device. */}
            {/* One box for the weaker enrollment (#662 review). Where this
                browser's passkey gave no PRF, one paragraph says the cause,
                the weakness and the fix; otherwise the weakness alone, with
                the set-up-again offer below it. */}
            {cannotBind && !bound ? (
              <Callout>{t('biometricTab.cannotBind')}</Callout>
            ) : !bound && (
              <Callout>{t('biometricTab.unboundWeaker')}</Callout>
            )}
            {canAgain && (
              <div data-setting="security.biometricSetUpAgain">
                {offerBind ? (
                  <Callout>
                    <p>{t('biometricTab.bindOffer')}</p>
                    <ButtonRow className="mt-2">
                      <Button
                        variant="primary"
                        icon={<Fingerprint aria-hidden="true" />}
                        onClick={() => void handleSetUpAgain()}
                        disabled={againBusy}
                      >
                        {againBusy ? t('biometricTab.settingUp') : t('biometricTab.setUpAgain')}
                      </Button>
                      <Button
                        action="cancel"
                        onClick={answerOffer}
                        disabled={againBusy}
                      >
                        {t('biometricTab.bindOfferLater')}
                      </Button>
                    </ButtonRow>
                  </Callout>
                ) : (
                  <Button
                    icon={<Fingerprint aria-hidden="true" />}
                    onClick={() => void handleSetUpAgain()}
                    disabled={againBusy}
                    className="w-full"
                  >
                    {againBusy ? t('biometricTab.settingUp') : t('biometricTab.setUpAgain')}
                  </Button>
                )}
              </div>
            )}

            {/* The quiet look: it only opens the confirm, which carries the danger. */}
            <Button icon={<ShieldSlash aria-hidden="true" className="shrink-0" />} className="w-full justify-center" onClick={() => setShowDisableConfirm(true)}>
              {t('biometricTab.disable')}
            </Button>
          </div>
        ) : (
          <div className="space-y-2">
            <Button
              data-setting="security.enableBiometric"
              variant="primary"
              icon={<Fingerprint aria-hidden="true" />}
              onClick={() => void handleEnroll()}
              disabled={busy}
              className="w-full"
            >
              {busy ? t('biometricTab.settingUp') : t('biometricTab.enable')}
            </Button>
          </div>
        )
      )}

      {/* Independent of the app lock and of trust: it stores no secret, and it
          is offered only where the platform can honour it. One text for every
          platform, so it promises no more than the weakest of them, iOS, whose
          screenshot block rests on an undocumented layer an update can end.
          Spec: docs/internal/specs/app-switcher-privacy-screen.md (section 14) */}
      {CAPTURE_BLOCK_SUPPORTED && (
        <div className="pt-4 border-t border-divider">
          <Switch
            setting="security.blockCapture"
            label={t('biometricTab.blockCapture')}
            description={
              <>
                {t('biometricTab.blockCaptureHint')}
                {/* Phone only. Desktop apps and the browser leave no stored
                    picture of a backgrounded app, so the line stays phone-only.
                    Spec: docs/internal/specs/app-switcher-privacy-screen.md */}
                {COVERS_ON_SWITCH && (
                  <span className="block mt-0.5">{t('biometricTab.lockHidesOnSwitch')}</span>
                )}
              </>
            }
            checked={captureBlocked}
            onChange={setCaptureBlock}
          />
        </div>
      )}

      {CLEAR_CLIPBOARD_SUPPORTED && (
        <div data-setting="security.clearClipboard" className="pt-4 border-t border-divider space-y-1.5">
          <label htmlFor={clearClipboardId}>
            <RowTitle icon={Timer}>{t('biometricTab.clearClipboard')}</RowTitle>
          </label>
          <Select
            id={clearClipboardId}
            size="sm"
            className="w-full"
            value={String(clearClipboardSecs)}
            onChange={(e) => setClearClipboard(Number(e.target.value) as ClearClipboardSeconds)}
          >
            {CLEAR_CLIPBOARD_CHOICES.map((secs) => (
              <option key={secs} value={secs}>
                {t(CLEAR_CLIPBOARD_KEYS[secs])}
              </option>
            ))}
          </Select>
          <p className={`${SETTINGS_HELP} leading-relaxed`}>
            {t('biometricTab.clearClipboardHint')}
          </p>
        </div>
      )}

      <p className="text-small text-pn-soft leading-relaxed">
        {t('biometricTab.perDeviceNote')}
      </p>

      <HelpChip surface="biometric" />

      {showDisableConfirm && (
        <ConfirmModal
          title={t('biometricTab.disableConfirmTitle')}
          confirmLabel={t('biometricTab.disableConfirmLabel')}
          variant="warning"
          onConfirm={() => void doDisable()}
          onClose={() => setShowDisableConfirm(false)}
        >
          {hasPinWrappedPhrase() || !userSettings.appLockEnabled
            ? t('biometricTab.disableConfirmBody')
            : t('biometricTab.disableConfirmBodyAppLock')}
        </ConfirmModal>
      )}
    </div>
  );
}
