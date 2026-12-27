import { Info, Lock, Shield, ShieldSlash } from '../icons';
import { Badge, Button, ButtonRow, Callout, FeedbackButton } from '../ui';
import { useEffect, useRef, useState } from 'react';
import { Trans, useTranslation } from 'react-i18next';
import { hasBiometricCredential } from '../biometric';
import { isDemoMode } from '../demo';
import { isNeverSyncedPausedVault, useLocalTruthOnly } from '../localOnly';
import { useSyncPaused } from '../syncPause';
import { useRevealOnKeyboard } from '../useKeyboardOpen';
import {
  clearDuressPin,
  DURESS_HASH_KEY,
  getPinLockoutState,
  hasDuressPin,
  pinCredentialStamp,
  setDuressPin,
  verifyPin,
} from '../pin';
import { disableBiometricUnlock } from './disableBiometric';
import { isTrustedDevice } from '../trustStorage';
import { signInStamp, signedOutSince } from '../liveSignIn';
import { type PinInputHandle } from '../PinInput';
import { isValidPasscode, normalizeSecret, type SecretKind } from '../secretKind';
import { DeviceOnlyTip, SectionEyebrow, SETTINGS_HELP } from '../settingsUI';
import { type UserSettings } from '../userSettings';
import { NewPasscodeFields, PinPairFields } from './PinSecretFields';

/**
 * Device-local duress PIN / passcode setup and status, rendered inside the
 * unlocked PIN tab. Matches the account's main secret kind (PIN vs passcode)
 * so it can always be typed into the lock screen's input.
 * Spec: docs/public/THREAT_MODEL.md (Duress PIN)
 */
export function DuressPinSection({
  kind,
  pinExists,
  localOnly,
  proofCurrent,
  onChanged,
  confirmation,
  clearedNotice,
  onClearNotice,
  phrase,
  userSettings,
  onSettingsChange,
  onOpenLockTab,
  onBioChanged,
}: {
  kind: SecretKind;
  pinExists: boolean;
  localOnly: boolean;
  proofCurrent: () => boolean;
  onChanged?: () => void;
  confirmation: (confirm: () => void, close: () => void) => React.ReactNode;
  clearedNotice: SecretKind | null;
  onClearNotice: () => void;
  phrase: string;
  userSettings: UserSettings;
  onSettingsChange: (next: UserSettings, base: UserSettings) => void;
  onOpenLockTab: () => void;
  onBioChanged: () => void;
}) {
  const { t } = useTranslation('security');
  const isPass = kind === 'passcode';
  const localTruthOnly = useLocalTruthOnly();
  const syncPaused = useSyncPaused();
  const neverSyncedPaused = isNeverSyncedPausedVault();
  const trusted = isTrustedDevice() || isDemoMode();
  const [active, setActive] = useState(() => hasDuressPin());
  const unsyncedBlocked = localOnly || localTruthOnly || neverSyncedPaused || (!active && syncPaused);
  const [pending, setPending] = useState<'remove' | 'save' | null>(null);
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState('');
  const [confirm, setConfirm] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [bioBusy, setBioBusy] = useState(false);
  const [bioError, setBioError] = useState<string | null>(null);
  const bioOn = hasBiometricCredential();
  const confirmRef = useRef<PinInputHandle>(null);
  const formRef = useRef<HTMLDivElement>(null);
  useRevealOnKeyboard(editing, formRef);

  // Keep badge/warning state current if another tab sets or clears the duress secret.
  useEffect(() => {
    const onStorage = (e: StorageEvent) => {
      if (e.key === null || e.key === DURESS_HASH_KEY) {
        setPending(null);
        setActive(hasDuressPin());
      }
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, []);

  function resetForm() { setValue(''); setConfirm(''); setError(null); }

  async function saveDuress(val: string, confirmVal: string, confirmed = false) {
    if (busy || !proofCurrent()) return;
    setError(null);
    setStatus(null);
    onClearNotice();
    const problem = isPass
      ? !isValidPasscode(val) ? ''
        : normalizeSecret(val) !== normalizeSecret(confirmVal) ? t('pinTab.passcodesDoNotMatch') : null
      : val.length !== 4 ? t('pinTab.pinFourDigits')
        : val !== confirmVal ? t('pinTab.pinsDoNotMatch') : null;
    if (problem !== null) {
      if (problem) setError(problem);
      return;
    }
    const lockout = getPinLockoutState();
    if (lockout.locked) {
      setError(t('security:lockScreen.tooManyAttempts', { seconds: lockout.secondsLeft }));
      return;
    }
    const replacing = hasDuressPin();
    if (replacing && !confirmed) {
      setPending('save');
      return;
    }
    const startedAt = signInStamp();
    const stamp = pinCredentialStamp();
    const stillValid = () => proofCurrent() && !signedOutSince(startedAt) && pinCredentialStamp() === stamp;
    setBusy(true);
    try {
      const { valid: sameAsMain } = await verifyPin(val);
      if (!stillValid()) return;
      if (sameAsMain) {
        setError(isPass ? t('duressPin.sameAsMainPasscode') : t('duressPin.sameAsMainPin'));
        return;
      }
      const saved = await setDuressPin(val, () => stillValid() && (confirmed || !hasDuressPin()));
      if (!stillValid()) return;
      if (!saved) {
        setError(t('pinTab.changeNotSaved'));
        return;
      }
      // Preload Onboarding so an offline web duress wipe lands cleanly on the
      // signed-out view instead of hitting a missing chunk.
      void import('../Onboarding').catch(() => {});
      setActive(true);
      setEditing(false);
      resetForm();
      setStatus(isPass ? t('duressPin.savedPasscode') : t('duressPin.saved'));
      onChanged?.();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  function handleRemove() {
    if (!proofCurrent()) return;
    clearDuressPin();
    onClearNotice();
    setActive(false);
    setEditing(false);
    resetForm();
    setStatus(isPass ? t('duressPin.removedPasscode') : t('duressPin.removed'));
    onChanged?.();
  }

  async function handleDisableBio() {
    setBioBusy(true);
    setBioError(null);
    try {
      const result = await disableBiometricUnlock({
        phrase,
        userSettings,
        onSettingsChange,
        promptLabel: t('biometricTab.disable'),
        cancelLabel: t('common:actions.cancel'),
      });
      if (!result.ok) {
        setBioError(t(result.errorKey));
        return;
      }
      onBioChanged();
    } finally {
      setBioBusy(false);
    }
  }

  const heading = isPass ? t('duressPin.headingPasscode') : t('duressPin.heading');
  const description = isPass ? t('duressPin.descriptionPasscode') : t('duressPin.description');

  return (
    <div data-setting="security.duressPin" className="pt-4 border-t border-divider space-y-3">
      <div className="flex items-center justify-between gap-2">
        <SectionEyebrow icon={Shield} className="flex items-center gap-1.5">
          {heading}
          <DeviceOnlyTip />
        </SectionEyebrow>
        {active && <Badge tone="success">{t('duressPin.badgeActive')}</Badge>}
      </div>

      <p className={`${SETTINGS_HELP} leading-relaxed`}>{description}</p>

      {clearedNotice && (
        <Callout tone="info">
          {clearedNotice === 'passcode' ? t('duressPin.clearedOnKindSwitchPasscode') : t('duressPin.clearedOnKindSwitch')}
        </Callout>
      )}

      {unsyncedBlocked ? (
        <Callout tone="info">
          {isPass ? t('duressPin.localOnlyBlockedPasscode') : t('duressPin.localOnlyBlocked')}
        </Callout>
      ) : !trusted ? (
        <Callout tone="info">
          {isPass ? t('duressPin.untrustedBlockedPasscode') : t('duressPin.untrustedBlocked')}
        </Callout>
      ) : !pinExists ? (
        <p className={`${SETTINGS_HELP} leading-relaxed`}>{t('duressPin.needsMainSecret')}</p>
      ) : (
        <>
          {pending && confirmation(() => {
            setPending(null);
            if (pending === 'remove') handleRemove();
            else void saveDuress(value, confirm, true);
          }, () => setPending(null))}
          {active && syncPaused && (
            <Callout tone="warning">
              {t('duressPin.syncPausedWarning')}
            </Callout>
          )}
          {(active || editing) && bioOn && (
            <Callout
              tone="warning"
              title={isPass ? t('duressPin.biometricWarningTitlePasscode') : t('duressPin.biometricWarningTitle')}
              action={
                <FeedbackButton icon={<ShieldSlash aria-hidden="true" />} onClick={() => void handleDisableBio()} disabled={bioBusy}>
                  {t('duressPin.disableBiometrics')}
                </FeedbackButton>
              }
            >
              {isPass ? t('duressPin.biometricWarningPasscode') : t('duressPin.biometricWarning')}
            </Callout>
          )}

          {bioError && <Callout tone="danger">{bioError}</Callout>}

          {editing ? (
            <div ref={formRef} data-pn-keep-keyboard className="space-y-3">
              {isPass ? (
                <NewPasscodeFields
                  value={value}
                  confirm={confirm}
                  busy={busy}
                  onChange={(v) => { setValue(v); setError(null); }}
                  onConfirmChange={(v) => { setConfirm(v); setError(null); }}
                  onSubmit={() => void saveDuress(value, confirm)}
                  autoFocus
                  firstLabel={t('duressPin.headingPasscode')}
                  confirmLabel={t('duressPin.confirmPasscode')}
                />
              ) : (
                <PinPairFields
                  confirmRef={confirmRef}
                  firstLabel={t('duressPin.heading')}
                  confirmLabel={t('duressPin.confirmPin')}
                  firstAriaLabel={t('duressPin.heading')}
                  confirmAriaLabel={t('duressPin.confirmPin')}
                  value={value}
                  confirm={confirm}
                  busy={busy}
                  autoFocus
                  onChange={(v) => { setValue(v); setError(null); }}
                  onConfirmChange={(v) => { setConfirm(v); setError(null); }}
                  onComplete={(v) => void saveDuress(value, v)}
                />
              )}

              {error && <p className="text-body text-danger text-center">{error}</p>}

              <ButtonRow>
                <Button
                  action="cancel"
                  onClick={() => { setEditing(false); resetForm(); }}
                  disabled={busy}
                />
                <Button
                  action="save"
                  variant="primary"
                  onClick={() => void saveDuress(value, confirm)}
                  disabled={busy || (isPass
                    ? !isValidPasscode(value) || normalizeSecret(value) !== normalizeSecret(confirm)
                    : value.length !== 4 || confirm.length !== 4)}
                >
                  {busy
                    ? t('common:state.saving')
                    : isPass ? t('duressPin.setButtonPasscode') : t('duressPin.setButton')}
                </Button>
              </ButtonRow>
            </div>
          ) : active ? (
            <ButtonRow>
              <Button
                icon={<Lock aria-hidden="true" className="shrink-0" />}
                onClick={() => { setStatus(null); setEditing(true); }}
              >
                {isPass ? t('duressPin.changeButtonPasscode') : t('duressPin.changeButton')}
              </Button>
              <Button
                icon={<ShieldSlash aria-hidden="true" className="shrink-0" />}
                onClick={() => setPending('remove')}
              >
                {t('common:actions.remove')}
              </Button>
            </ButtonRow>
          ) : (
            <Button
              variant="primary"
              icon={<Shield aria-hidden="true" className="shrink-0" />}
              onClick={() => { setStatus(null); setEditing(true); }}
              className="w-full"
            >
              {isPass ? t('duressPin.setupButtonPasscode') : t('duressPin.setupButton')}
            </Button>
          )}

          {active && !userSettings.appLockEnabled && (
            <p className={`${SETTINGS_HELP} leading-relaxed flex items-start gap-1.5`}>
              <Info className="text-accent shrink-0 mt-0.5" aria-hidden="true" />
              <span>
                <Trans
                  t={t}
                  i18nKey="duressPin.appLockOff"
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
          )}

          {status && <p className="text-body text-accent text-center">{status}</p>}
        </>
      )}
    </div>
  );
}
