import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Lock, LockKeyOpen } from '../icons';
import { clearPinFailures, getPinLockoutState, holdPinSurface, markPinUnlocked, pinCredentialStamp, pinIsPasscode, recordPinFailure, shouldPromptForPin, verifyPin, verifyWithDuress } from '../pin';
import type { PinInputHandle } from '../PinInput';
import { SecretInput } from '../PasscodeInput';
import { secretReady, type SecretKind } from '../secretKind';
import { ForgotPinLink, PinRecoveryForm } from '../PinRecoveryForm';
import type { UserSettings } from '../userSettings';
import { executeDuressWipe } from '../duressWipe';
import { Button, GateCard } from '../ui';

/** What the gate needs to offer the phrase reset for a forgotten PIN. */
export type PinGateRecovery = {
  phrase: string;
  userSettings: UserSettings;
  onSettingsChange: (next: UserSettings, base: UserSettings) => void;
};

type Props = {
  pubkey: string;
  /** Changes to the synced PIN remount the gate and discard pending checks. */
  pinCredential?: string;
  hasPin: boolean;
  pinTimeoutMinutes: number;
  onCancel: () => void;
  prompt?: string;
  recovery?: PinGateRecovery;
  children: ReactNode;
};

/** The phrase and custody pages share the same local PIN boundary. The
 * synced hasPin flag is authoritative even if the local PIN cache is late. */
export function PhrasePinGate(props: Props) {
  const owner = `${props.pubkey}:${props.pinCredential ?? ''}:${props.hasPin}:${props.pinTimeoutMinutes}`;
  // A PIN screen holding a proof of the secret: a held PIN rehash waits
  // until it closes (pin-wrap-hardening.md section 3).
  useEffect(() => holdPinSurface(), []);
  return <GateForOwner key={owner} {...props} />;
}

function GateForOwner({ hasPin, pinTimeoutMinutes, onCancel, prompt = 'phraseGate.enterToView', recovery, children }: Props) {
  const [locked, setLocked] = useState(() => hasPin && shouldPromptForPin(pinTimeoutMinutes));
  useEffect(() => {
    if (!hasPin || locked || pinTimeoutMinutes <= 0) return;
    const check = () => { if (shouldPromptForPin(pinTimeoutMinutes)) setLocked(true); };
    const timer = setInterval(check, 1000);
    window.addEventListener('focus', check);
    return () => { clearInterval(timer); window.removeEventListener('focus', check); };
  }, [hasPin, locked, pinTimeoutMinutes]);
  if (locked) return <InlinePinGate onSuccess={() => setLocked(false)} onCancel={onCancel} prompt={prompt} recovery={recovery} />;
  return <>{children}</>;
}

/** The prompt keys this gate is opened with, and their passcode forms. */
const PASSCODE_PROMPTS: Record<string, string> = {
  'phraseGate.enterToView': 'phraseGate.enterToViewPasscode',
  'phraseGate.enterToChangeCustody': 'phraseGate.enterToChangeCustodyPasscode',
};

/**
 * Chromeless PIN entry embedded in the tab body. Draws the field of the secret
 * the account holds, read from the cached hash (`pinIsPasscode`). Reuses verifyPin +
 * markPinUnlocked directly rather than wrapping the full-screen
 * PinPrompt - that would double-stack modals.
 */
function InlinePinGate({
  onSuccess,
  onCancel,
  prompt,
  recovery,
}: {
  onSuccess: () => void;
  onCancel: () => void;
  prompt: string;
  recovery?: PinGateRecovery;
}) {
  const { t } = useTranslation('security');
  const [kind] = useState<SecretKind>(() => (pinIsPasscode() ? 'passcode' : 'pin'));
  const [recovering, setRecovering] = useState(false);
  const [value, setValue] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [lockout, setLockout] = useState(() => getPinLockoutState());
  const inputRef = useRef<PinInputHandle>(null);
  const alive = useRef(false);
  const working = useRef(false);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);

  useEffect(() => {
    if (!lockout.locked) return;
    const id = setInterval(() => {
      const state = getPinLockoutState();
      setLockout(state);
      if (!state.locked) setErr(null);
    }, 1000);
    return () => clearInterval(id);
  }, [lockout.locked]);

  async function submit(candidate: string) {
    if (!secretReady(kind, candidate) || working.current) return;
    // The counter is shared by every PIN surface, so it is read at submit and
    // not only from the state this gate mounted with.
    const current = getPinLockoutState();
    if (current.locked) {
      setLockout(current);
      setErr(t('security:lockScreen.tooManyAttempts', { seconds: current.secondsLeft }));
      return;
    }
    working.current = true;
    setBusy(true);
    setErr(null);
    try {
      const stamp = pinCredentialStamp();
      const checked = await verifyWithDuress(candidate, () => verifyPin(candidate));
      if (checked.duress) {
        if (await executeDuressWipe()) {
          clearPinFailures();
          return;
        }
      } else {
        // The secret changed on another device during the check: the answer is
        // about a secret the account no longer holds, so it opens nothing.
        if (pinCredentialStamp() !== stamp) {
          if (alive.current) {
            setValue('');
            inputRef.current?.clear();
          }
          return;
        }
        if (checked.main.valid) {
          if (!alive.current) return;
          clearPinFailures();
          markPinUnlocked();
          onSuccess();
          return;
        }
      }
      // Record wrong guesses before checking alive.current so closing the view
      // mid-derivation cannot bypass the shared lockout counter.
      const state = recordPinFailure();
      if (!alive.current) return;
      setLockout(state);
      setErr(state.locked
        ? t('security:lockScreen.tooManyAttempts', { seconds: state.secondsLeft })
        : kind === 'passcode' ? t('security:lockScreen.incorrectPasscodeRetry') : t('security:lockScreen.incorrectPinRetry'));
      setValue('');
      inputRef.current?.clear();
    } catch {
      if (alive.current) setErr(kind === 'passcode' ? t('phraseGate.checkFailedPasscode') : t('phraseGate.checkFailed'));
    } finally {
      if (alive.current) { working.current = false; setBusy(false); }
    }
  }

  const disabled = busy || lockout.locked;

  // The gate guards the phrase, so typing the phrase is proof enough to
  // clear a forgotten PIN. The cleared PIN opens the page behind it.
  if (recovering && recovery) {
    return <PinRecoveryForm {...recovery} kind={kind} onCleared={onSuccess} onCancel={() => setRecovering(false)} />;
  }

  return (
    <GateCard
      maxWidth="max-w-sm"
      icon={<Lock aria-hidden="true" />}
      title={kind === 'passcode' ? t('protectedGate.passcodeRequired') : t('protectedGate.pinRequired')}
      subtitle={t(kind === 'passcode' ? PASSCODE_PROMPTS[prompt] ?? prompt : prompt)}
      footer={recovery ? <ForgotPinLink kind={kind} onClick={() => setRecovering(true)} /> : undefined}
    >
      <SecretInput
        kind={kind}
        ref={inputRef}
        value={value}
        onChange={(v) => {
          setValue(v);
          setErr(null);
        }}
        onComplete={(v) => void submit(v)}
        autoFocus
        compact
        fill
        disabled={disabled}
      />
      {err && (
        <p className="text-body text-danger text-center">
          {err}
        </p>
      )}
      {lockout.locked && (
        <p className="text-small text-pn-soft text-center">
          {t('security:protectedGate.lockedFor', { seconds: lockout.secondsLeft })}
        </p>
      )}
      <div className="flex gap-2">
        <Button action="cancel" onClick={onCancel} className="flex-1" />
        <Button
          variant="primary"
          icon={<LockKeyOpen aria-hidden="true" />}
          onClick={() => void submit(value)}
          disabled={!secretReady(kind, value) || disabled}
          className="flex-1"
        >
          {busy ? t('security:lockScreen.checking') : t('security:lockScreen.unlock')}
        </Button>
      </div>
    </GateCard>
  );
}
