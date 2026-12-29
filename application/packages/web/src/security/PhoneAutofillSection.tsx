import { excludedPhoneSpaces, privateAutofillSpaces, setPhoneSpace } from './autofillSpaces';
import { loadLocalSettings } from '../userSettings';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ArrowSquareOut, Fingerprint, Key, Keyboard } from '../icons';
import { canUseBiometric } from '../biometric';
import { ConfirmModal } from '../ConfirmModal';
import { pinChangeSession } from '../authStorage';
import { isDemoMode } from '../demo';
import { SecretInput } from '../PasscodeInput';
import {
  clearPinFailures,
  getPinLockoutState,
  hasPin,
  holdPinSurface,
  pinIsPasscode,
  recordPinFailure,
  verifyPin,
} from '../pin';
import type { PinInputHandle } from '../PinInput';
import {
  clearPhoneAutofill,
  enablePhoneAutofill,
  getPhoneFillStatus,
  isPhoneAutofillShown,
  openPhoneAutofillOsSettings,
  rebindPhoneFillBiometric,
  resumePhoneAutofill,
  rewrapPhoneFillSecret,
  syncPhoneFillCopy,
  type PhoneFillStatus,
} from '../phoneFillCopy';
import { secretReady, type SecretKind } from '../secretKind';
import { ROW_TITLE, SectionEyebrow, SETTINGS_GROUP, SETTINGS_HELP } from '../settingsUI';
import { Switch } from '../Switch';
import { isTrustedDevice } from '../trustStorage';
import { Button, ButtonRow, Callout, FeedbackButton } from '../ui';

type PinAction = 'enable' | 'resume-suspended' | 'restore-secret' | 'enable-bio';

const browserSettings = new Map([
  ['com.android.chrome', { browser: 'Chrome', warning: 'phoneAutofill.chromeThirdPartyWarning' }],
  ['com.chrome.beta', { browser: 'Chrome Beta', warning: 'phoneAutofill.chromeThirdPartyWarning' }],
  ['com.brave.browser', { browser: 'Brave', warning: 'phoneAutofill.braveThirdPartyWarning' }],
  ['com.vivaldi.browser', { browser: 'Vivaldi', warning: 'phoneAutofill.vivaldiThirdPartyWarning' }],
]);

/**
 * Settings > Phone autofill pane for iOS AutoFill Credential Provider and
 * Android AutofillService / Credential Manager (shown under This device on
 * iOS and Android builds only).
 */
export function PhoneAutofillPane({
  phrase,
  pubkey,
  isPro = false,
  onOpenPin,
}: {
  phrase: string;
  pubkey: string;
  isPro?: boolean;
  onOpenPin: () => void;
}) {
  const { t } = useTranslation('security');
  const demo = isDemoMode();
  const [deviceSupported, setDeviceSupported] = useState(false);

  useEffect(() => holdPinSurface(), []);
  useEffect(() => {
    let live = true;
    void canUseBiometric().then((ok) => {
      if (live) setDeviceSupported(ok);
    });
    return () => {
      live = false;
    };
  }, []);

  const pinSet = hasPin();
  const trusted = isTrustedDevice();

  return (
    <div className="flex-1 min-h-0 overflow-y-auto">
      <div className="px-4 sm:px-6 py-4 space-y-4 text-pn">
        {!demo && !trusted && (
          <Callout tone="info">{t('biometricTab.trustFirst')}</Callout>
        )}
        {!demo && trusted && !pinSet && (
          <Callout
            tone="info"
            action={
              <Button variant="primary" icon={<Key aria-hidden="true" />} onClick={onOpenPin}>
                {t('pinTab.setPin')}
              </Button>
            }
          >
            {t('phoneAutofill.setupPinCallout')}
          </Callout>
        )}
        <PhoneAutofillSection
          phrase={phrase}
          pubkey={pubkey}
          pinSet={pinSet}
          trusted={trusted}
          deviceSupported={deviceSupported}
          isPro={isPro}
        />
      </div>
    </div>
  );
}

async function drainOutbox(account: string, phrase: string, isCurrent: () => boolean) {
  const { drainPhoneFillOutbox } = await import('../useFillOutbox');
  return drainPhoneFillOutbox({ account, phrase, isCurrent });
}

function PhoneAutofillSection({
  phrase,
  pubkey,
  pinSet,
  trusted,
  deviceSupported,
  isPro = false,
}: {
  phrase: string;
  pubkey: string;
  pinSet: boolean;
  trusted: boolean;
  deviceSupported: boolean;
  isPro?: boolean;
}) {
  const { t } = useTranslation('security');
  const demo = isDemoMode();
  const platform = typeof __PN_BUILD_PLATFORM__ === 'string' ? __PN_BUILD_PLATFORM__ : '';
  const [excluded, setExcluded] = useState(() => excludedPhoneSpaces());
  const isIos = platform === 'ios';
  const isAndroid = platform === 'android';

  const [status, setStatus] = useState<PhoneFillStatus | null>(null);
  const [busy, setBusy] = useState(false);
  const [pinAction, setPinAction] = useState<PinAction | null>(null);
  const [pinValue, setPinValue] = useState('');
  const [pinError, setPinError] = useState<string | null>(null);
  const [sectionError, setSectionError] = useState<string | null>(null);
  const [showDisableConfirm, setShowDisableConfirm] = useState(false);
  const pinRef = useRef<PinInputHandle>(null);
  const prevSystemEnabledRef = useRef<boolean | null>(null);
  const toggleBusyRef = useRef(false);

  const secretKind: SecretKind = pinIsPasscode() ? 'passcode' : 'pin';
  const ready = pinSet && trusted;

  const refreshStatus = useCallback(async (fallback?: PhoneFillStatus) => {
    if (demo) return;
    const { isCurrent } = pinChangeSession(phrase, pubkey);
    // Setup and resume return the copy status without Android's browser settings.
    const next = fallback && !isAndroid
      ? fallback
      : (await getPhoneFillStatus(pubkey, { includeChromeStatus: isAndroid })) ?? fallback ?? null;
    const prev = prevSystemEnabledRef.current;
    prevSystemEnabledRef.current = next?.systemEnabled ?? false;
    setStatus(next);
    if (!trusted && next?.enabled) {
      // Untrusted session must not leave an active fill copy behind.
      void clearPhoneAutofill({
        isCurrent,
        mode: 'all',
        drainFirst: () => drainOutbox(pubkey, phrase, isCurrent),
      })
        .then(() => getPhoneFillStatus(pubkey, { includeChromeStatus: isAndroid }))
        .then((after) => setStatus(after))
        .catch(() => {});
      return;
    }
    if (isIos && next?.enabled && next.systemEnabled && prev === false && phrase) {
      // QuickType couldn't receive identities until the provider was enabled.
      void syncPhoneFillCopy({
        account: pubkey,
        phrase,
        isPro,
        quickTypeEnabled: next.quickTypeEnabled,
        force: true,
      }).catch(() => {});
    }
  }, [demo, isAndroid, isIos, isPro, phrase, pubkey, trusted]);

  useEffect(() => {
    if (!isPhoneAutofillShown() || demo) return;
    void refreshStatus();
    const onVisible = () => {
      if (document.visibilityState === 'visible') void refreshStatus();
    };
    window.addEventListener('focus', onVisible);
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      window.removeEventListener('focus', onVisible);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [demo, refreshStatus]);

  if (!isPhoneAutofillShown()) return null;

  if (demo) {
    return (
      <div data-setting="security.phoneAutofill" className="space-y-3">
        <Callout tone="info">{t('phoneAutofill.demoCallout')}</Callout>
      </div>
    );
  }

  const enabled = Boolean(status?.enabled);
  const hasSecretWrap = Boolean(status?.hasSecretWrap);
  const hasBioWrap = Boolean(status?.hasBiometricWrap);
  const wipedByLockout = Boolean(status?.wipedByLockout);
  const suspended = Boolean(status?.suspendedByPhraseChange);
  const quickTypeOn = status?.quickTypeEnabled ?? true;
  const systemEnabled = Boolean(status?.systemEnabled);
  const blockedBrowsers = isAndroid && enabled && systemEnabled
    ? (status?.blockedBrowserPackages ?? []).flatMap(pkg => {
        const settings = browserSettings.get(pkg);
        return settings ? [{ pkg, ...settings }] : [];
      })
    : [];

  async function openSettings(browserPackage?: string) {
    try {
      await openPhoneAutofillOsSettings(browserPackage);
      // iOS can accept the prompt in place, without a focus or visibility event.
      if (isIos) await refreshStatus();
    } catch {
      // The manual steps stay visible if the settings shortcut isn't available.
    }
  }

  function openPinPrompt(action: PinAction) {
    setPinAction(action);
    setPinValue('');
    setPinError(null);
    setSectionError(null);
  }

  function closePinPrompt() {
    setPinAction(null);
    setPinValue('');
    setPinError(null);
  }

  async function submitPinAction(candidate: string) {
    if (!pinAction || !secretReady(secretKind, candidate) || busy) return;
    const lockout = getPinLockoutState();
    if (lockout.locked) {
      setPinError(t('lockScreen.tooManyAttempts', { seconds: lockout.secondsLeft }));
      return;
    }
    setBusy(true);
    setPinError(null);
    setSectionError(null);
    try {
      const { isCurrent } = pinChangeSession(phrase, pubkey);
      const { valid } = await verifyPin(candidate);
      if (!valid) {
        const nextLock = recordPinFailure();
        setPinError(
          nextLock.locked
            ? t('lockScreen.tooManyAttempts', { seconds: nextLock.secondsLeft })
            : secretKind === 'passcode'
              ? t('pinTab.incorrectPasscode')
              : t('pinTab.incorrectPin'),
        );
        setPinValue('');
        pinRef.current?.clear();
        return;
      }
      clearPinFailures();

      if (pinAction === 'enable') {
        const next = await enablePhoneAutofill(candidate, {
          account: pubkey,
          phrase,
          secretKind,
          useBiometric: deviceSupported,
          quickTypeEnabled: true,
          isPro,
        });
        await refreshStatus(next);
      } else if (pinAction === 'resume-suspended') {
        const next = await resumePhoneAutofill(candidate, {
          account: pubkey,
          phrase,
          secretKind,
          useBiometric: deviceSupported,
          quickTypeEnabled: status?.quickTypeEnabled ?? true,
          isPro,
          drainFirst: () => drainOutbox(pubkey, phrase, isCurrent),
        });
        await refreshStatus(next);
      } else if (pinAction === 'restore-secret') {
        await rewrapPhoneFillSecret(candidate, { account: pubkey, secretKind });
        await refreshStatus();
      } else if (pinAction === 'enable-bio') {
        await rebindPhoneFillBiometric(candidate, true, { account: pubkey });
        await refreshStatus();
      }
      closePinPrompt();
    } catch {
      setSectionError(t('phoneAutofill.enableFailed'));
    } finally {
      setBusy(false);
    }
  }

  async function handleMainToggle(nextChecked: boolean) {
    if (busy || toggleBusyRef.current) return;
    setSectionError(null);
    if (nextChecked) {
      if (!ready) return;
      openPinPrompt(suspended ? 'resume-suspended' : 'enable');
    } else if (enabled) {
      setShowDisableConfirm(true);
    }
  }

  async function handleConfirmDisable() {
    setShowDisableConfirm(false);
    setBusy(true);
    setSectionError(null);
    try {
      const { isCurrent } = pinChangeSession(phrase, pubkey);
      await clearPhoneAutofill({
        isCurrent,
        disableAccount: pubkey,
        mode: 'all',
        drainFirst: () => drainOutbox(pubkey, phrase, isCurrent),
      });
      await refreshStatus();
    } finally {
      setBusy(false);
    }
  }

  async function handleBiometricToggle(nextChecked: boolean) {
    if (!enabled || busy || toggleBusyRef.current) return;
    setSectionError(null);
    if (nextChecked) {
      // Re-binding biometrics always requires a fresh PIN/passcode proof.
      openPinPrompt('enable-bio');
      return;
    }
    toggleBusyRef.current = true;
    setStatus((prev) => (prev ? { ...prev, hasBiometricWrap: false } : prev));
    try {
      await rebindPhoneFillBiometric(null, false, { account: pubkey });
    } catch {
      setStatus((prev) => (prev ? { ...prev, hasBiometricWrap: true } : prev));
      setSectionError(t('phoneAutofill.enableFailed'));
    } finally {
      toggleBusyRef.current = false;
    }
  }

  async function handleQuickTypeToggle(nextChecked: boolean) {
    if (!enabled || busy || toggleBusyRef.current) return;
    toggleBusyRef.current = true;
    setSectionError(null);
    setStatus((prev) => (prev ? { ...prev, quickTypeEnabled: nextChecked } : prev));
    try {
      await syncPhoneFillCopy({
        account: pubkey,
        phrase,
        isPro,
        quickTypeEnabled: nextChecked,
        force: true,
      });
    } catch {
      setStatus((prev) => (prev ? { ...prev, quickTypeEnabled: !nextChecked } : prev));
      setSectionError(t('phoneAutofill.enableFailed'));
    } finally {
      toggleBusyRef.current = false;
    }
  }

  const secretLabel = secretKind === 'passcode' ? t('phoneAutofill.passcodeLabel') : t('phoneAutofill.pinLabel');
  const promptCopyKey =
    pinAction === 'restore-secret'
      ? secretKind === 'passcode'
        ? 'phoneAutofill.passcodePromptRestore'
        : 'phoneAutofill.pinPromptRestore'
      : pinAction === 'enable-bio'
        ? secretKind === 'passcode'
          ? 'phoneAutofill.passcodePromptBio'
          : 'phoneAutofill.pinPromptBio'
        : secretKind === 'passcode'
          ? 'phoneAutofill.passcodePromptEnable'
          : 'phoneAutofill.pinPromptEnable';

  return (
    <div data-setting="security.phoneAutofill" className="space-y-3">
      {wipedByLockout && !enabled && (
        <Callout
          tone="danger"
          action={
            ready ? (
              <FeedbackButton
                icon={<Key aria-hidden="true" />}
                onClick={() => openPinPrompt('enable')}
                disabled={busy}
              >
                {t('phoneAutofill.turnBackOn')}
              </FeedbackButton>
            ) : undefined
          }
        >
          {t('phoneAutofill.wipedByLockout')}
        </Callout>
      )}

      {suspended && !enabled && (
        <Callout
          tone="warning"
          action={
            ready ? (
              <FeedbackButton
                icon={<Key aria-hidden="true" />}
                onClick={() => openPinPrompt('resume-suspended')}
                disabled={busy}
              >
                {t('phoneAutofill.turnBackOn')}
              </FeedbackButton>
            ) : undefined
          }
        >
          {t('phoneAutofill.suspendedPhraseChange')}
        </Callout>
      )}

      {enabled && !hasSecretWrap && (
        <Callout
          tone="warning"
          action={
            <FeedbackButton
              icon={<Key aria-hidden="true" />}
              onClick={() => openPinPrompt('restore-secret')}
              disabled={busy}
            >
              {secretKind === 'passcode'
                ? t('phoneAutofill.restorePasscodeFallback')
                : t('phoneAutofill.restorePinFallback')}
            </FeedbackButton>
          }
        >
          {secretKind === 'passcode'
            ? t('phoneAutofill.remotePinDroppedPasscode')
            : t('phoneAutofill.remotePinDroppedPin')}
        </Callout>
      )}

      <div className={`${SETTINGS_GROUP} bg-surface-2 overflow-hidden`}>
        <div className="px-3.5 py-3">
          <Switch
            icon={<Key className="text-accent" />}
            label={t('phoneAutofill.toggleLabel')}
            labelClassName={`${ROW_TITLE} ${ready || enabled ? 'text-pn' : 'text-pn-muted'}`}
            description={ready && systemEnabled && !enabled && !wipedByLockout && !suspended
              ? t('phoneAutofill.finishSetup')
              : t('phoneAutofill.toggleHint')}
            checked={enabled}
            onChange={(checked) => void handleMainToggle(checked)}
            disabled={!enabled && !ready}
            className="gap-x-4"
          />
        </div>

        {enabled && privateAutofillSpaces(loadLocalSettings(), isPro).map(space => (
          <div className="px-3.5 py-3" key={space.id}>
            <Switch label={space.name} checked={!excluded.has(space.id)} disabled={busy}
              onChange={checked => {
                setPhoneSpace(space.id, checked);
                setExcluded(excludedPhoneSpaces());
              }}
            />
          </div>
        ))}
        {enabled && deviceSupported && (
          <div className="px-3.5 py-3 bg-track/30">
            <Switch
              icon={<Fingerprint className="text-accent" />}
              label={
                isIos
                  ? status?.biometryType === 'touchId'
                    ? t('phoneAutofill.requireTouchId')
                    : t('phoneAutofill.requireFaceId')
                  : t('phoneAutofill.requireFingerprint')
              }
              labelClassName={`${ROW_TITLE} text-pn`}
              description={
                secretKind === 'passcode'
                  ? t('phoneAutofill.requireBiometricHintPasscode')
                  : t('phoneAutofill.requireBiometricHint')
              }
              checked={hasBioWrap}
              onChange={(checked) => void handleBiometricToggle(checked)}
              className="gap-x-4"
            />
          </div>
        )}

        {enabled && isIos && (
          <div className="px-3.5 py-3 bg-track/30">
            <Switch
              icon={<Keyboard className="text-accent" />}
              label={t('phoneAutofill.quickTypeLabel')}
              labelClassName={`${ROW_TITLE} text-pn`}
              description={t('phoneAutofill.quickTypeHint')}
              checked={quickTypeOn}
              onChange={(checked) => void handleQuickTypeToggle(checked)}
              className="gap-x-4"
            />
          </div>
        )}
      </div>

      {pinAction && (
        <div className="rounded-lg border border-divider bg-surface-2 p-4 space-y-3">
          <p className={`${SETTINGS_HELP} leading-relaxed`}>{t(promptCopyKey)}</p>
          <div className="space-y-1.5">
            <SectionEyebrow className="text-center">{secretLabel}</SectionEyebrow>
            <SecretInput
              kind={secretKind}
              ariaLabel={secretLabel}
              ref={pinRef}
              value={pinValue}
              onChange={(v) => {
                setPinValue(v);
                setPinError(null);
              }}
              onComplete={(v) => void submitPinAction(v)}
              autoFocus
              compact
              fill
              disabled={busy}
            />
          </div>
          {pinError && <p className="text-body text-danger text-center">{pinError}</p>}
          <ButtonRow>
            <Button
              action="confirm"
              variant="primary"
              onClick={() => void submitPinAction(pinValue)}
              disabled={!secretReady(secretKind, pinValue) || busy}
            >
              {busy ? t('security:lockScreen.checking') : t('pinTab.verify')}
            </Button>
            <Button action="cancel" onClick={closePinPrompt} disabled={busy} />
          </ButtonRow>
        </div>
      )}

      {sectionError && <Callout tone="danger">{sectionError}</Callout>}

      {enabled && !systemEnabled && (
        <Callout
          tone="warning"
          action={
            <FeedbackButton
              icon={<ArrowSquareOut aria-hidden="true" />}
              onClick={() => void openSettings()}
            >
              {isIos ? t('phoneAutofill.openIosSettings') : t('phoneAutofill.openAndroidSettings')}
            </FeedbackButton>
          }
        >
          {isIos ? t('phoneAutofill.osSettingsIos') : t('phoneAutofill.osSettingsAndroid')}
        </Callout>
      )}

      {blockedBrowsers.map(({ pkg, browser, warning }) => (
        <Callout
          key={pkg}
          tone="warning"
          action={
            <FeedbackButton
              icon={<ArrowSquareOut aria-hidden="true" />}
              onClick={() => void openSettings(pkg)}
            >
              {t('phoneAutofill.openBrowserAutofillSettings', { browser })}
            </FeedbackButton>
          }
        >
          {t(warning, { browser })}
        </Callout>
      ))}

      {enabled && systemEnabled && (
        <Callout tone={blockedBrowsers.length ? 'info' : 'success'}>
          <span className="font-medium">
            {blockedBrowsers.length
              ? t('phoneAutofill.offlineStatus', { count: status?.itemCount ?? 0 })
              : t('phoneAutofill.activeStatus', { count: status?.itemCount ?? 0 })}
          </span>
        </Callout>
      )}

      {showDisableConfirm && (
        <ConfirmModal
          title={t('phoneAutofill.disableConfirmTitle')}
          confirmLabel={t('biometricTab.disableConfirmLabel')}
          variant="warning"
          onConfirm={() => void handleConfirmDisable()}
          onClose={() => setShowDisableConfirm(false)}
        >
          {t('phoneAutofill.disableConfirmBody')}
        </ConfirmModal>
      )}
    </div>
  );
}
