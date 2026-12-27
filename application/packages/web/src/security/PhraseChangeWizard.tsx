import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Globe, ShieldCheck, Terminal } from '../icons';
import { useAuth } from '../auth';
import { useAccountLogins } from '../accountLogins';
import { isDemoMode } from '../demo';
import { holdLockReload } from '../lockReload';
import { getPinLockoutState } from '../pin';
import { SecretInput } from '../PasscodeInput';
import type { PinInputHandle } from '../PinInput';
import { saltIsPasscode, secretReady } from '../secretKind';
import { SectionEyebrow, SETTINGS_HELP } from '../settingsUI';
import { Button, Callout, Checkbox, Modal, ModalFooter, Spinner, StatusLine } from '../ui';
import type { ChangeState, PreparedChange } from '../phraseChange';
import { PhraseView } from './PhraseView';
import { PhraseWordCheck, usePhraseCheck } from './PhraseWordCheck';
import { failureKey } from './phraseChangeFailure';

type Module = Awaited<ReturnType<ReturnType<typeof useAuth>['loadPhraseChange']>>;
type Step = 'loading' | 'blocked' | 'intro' | 'pin' | 'phrase' | 'check' | 'running' | 'failed' | 'unknown' | 'signIn' | 'done';

// What the demo shows in step 1: no server answers there.
const DEMO_STATE: ChangeState = {
  custodial: false,
  logins: [{ id: 'demo-login', provider: 'google', email: 'you@example.com' }],
  factors: [],
  connections: [
    { id: 'demo-browser', label: 'Chrome', client: 'browser' },
    { id: 'demo-cli', label: 'privacynotes', client: 'cli' },
  ],
  signInPasskeys: 0,
  settings: { nonce: null, keyEpoch: 1, plain: null, localRev: 0 },
  storage: null,
};

const PROVIDER = { google: 'Google', apple: 'Apple', github: 'GitHub' } as const;


/**
 * The phrase change in one window: the PIN typed fresh (only with a PIN wrap),
 * the new phrase shown once, a three-word check, then the change. The length is
 * fixed when the window opens. In the demo the last button stays disabled.
 */
export function PhraseChangeWizard({ words, reason, onClose, onOpenTwoFactor }: {
  words: 12 | 24;
  /** `leak`: the "Change phrase" row, which adds the 2FA line. */
  reason: 'length' | 'leak';
  onClose: () => void;
  onOpenTwoFactor?: () => void;
}) {
  const { t } = useTranslation('security');
  const auth = useAuth();
  const accountLogins = useAccountLogins();
  const demo = isDemoMode();

  const [step, setStep] = useState<Step>('loading');
  const [blocked, setBlocked] = useState<string | null>(null);
  const [state, setState] = useState<ChangeState | null>(null);
  const [keepLogins, setKeepLogins] = useState<Set<string>>(new Set());
  const [keepFactors, setKeepFactors] = useState<Set<string>>(new Set());
  const [newPhrase, setNewPhrase] = useState('');
  const [pin, setPin] = useState('');
  const [pinError, setPinError] = useState<string | null>(null);
  const [pinBusy, setPinBusy] = useState(false);
  const checkingPin = useRef(false);
  const pinInput = useRef<PinInputHandle>(null);
  const [reviewChanges, setReviewChanges] = useState<{ custody: boolean; logins: boolean; factors: boolean } | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const [stage, setStage] = useState<'prepare' | 'send'>('prepare');
  const mod = useRef<Module | null>(null);
  // The change this window prepared, and whether it may have gone out: a
  // change that went out (or landed) is never discarded here, because its
  // doors are or may become this device's.
  const prepared = useRef<PreparedChange | null>(null);
  const sent = useRef(false);
  const attempted = useRef(false);
  // The last refusal was "the settings moved": the person's retry then
  // replaces them (signed in the change). Never set otherwise.
  const settingsMoved = useRef(false);
  const alive = useRef(true);
  const check = usePhraseCheck(newPhrase);

  const salt = state?.settings.plain?.pinWrapSalt;
  const kind = typeof salt === 'string' && saltIsPasscode(salt) ? 'passcode' : 'pin';
  const needsPin = !demo && state !== null && mod.current !== null && mod.current.changeNeedsPin(state);
  const steps: Step[] = needsPin ? ['intro', 'pin', 'phrase', 'check'] : ['intro', 'phrase', 'check'];
  const stepNumber = steps.indexOf(step) + 1;

  async function load() {
    setStep('loading');
    setBlocked(null);
    try {
      const m = mod.current ?? await auth.loadPhraseChange();
      mod.current = m;
      if (!newPhrase) setNewPhrase(m.newChangePhrase(words));
      if (demo) {
        accept(DEMO_STATE);
        return;
      }
      if (!navigator.onLine) throw new Error('offline');
      const read = async () => {
        const actor = await auth.phraseChangeActor();
        if (!actor) throw new m.PhraseChangeError('account_auth_required');
        return m.readChangeState(actor);
      };
      let next: ChangeState;
      try {
        next = await read();
      } catch (err) {
        // An account that is not managed yet runs the activation first (4.5).
        if (!(err instanceof m.PhraseChangeError) || err.code !== 'account_management_required') throw err;
        await accountLogins.activate();
        next = await read();
      }
      if (alive.current) accept(next);
    } catch (err) {
      if (!alive.current) return;
      const code = err instanceof Error ? err.message : '';
      setBlocked(code === 'offline' ? t('phraseChange.offline')
        : code === 'settings_unsynced' ? t('phraseChange.failedUnsynced')
        : t('phraseChange.readFailed'));
      setStep('blocked');
    }
  }

  function accept(next: ChangeState) {
    setState(next);
    // Keep earlier choices for rows still present. Only new rows take the default.
    const selected = (rows: { id: string }[], previous: { id: string }[] | undefined, kept: Set<string>) =>
      new Set(rows.map(row => row.id).filter(id => kept.has(id) || !previous?.some(old => old.id === id)));
    setKeepLogins(selected(next.logins, state?.logins, keepLogins));
    setKeepFactors(selected(next.factors, state?.factors, keepFactors));
    setStep('intro');
  }

  useEffect(() => {
    alive.current = true;
    void load();
    return () => {
      alive.current = false;
      discardUnsent();
      // A change left waiting (an idle re-lock unmounts the wizard too) must
      // not keep this tab held and its sync stopped.
      auth.leavePhraseChange();
    };
    // Once per window: the new phrase and the account state belong to it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /** A change prepared and never sent leaves no hardware key behind. */
  function discardUnsent() {
    // The pending call owns cleanup until it knows whether the request went out.
    if (sent.current) return;
    if (prepared.current && mod.current) mod.current.discardPreparedChange(prepared.current);
    prepared.current = null;
  }

  async function run() {
    const m = mod.current;
    if (demo || !m || !state) return;
    discardUnsent();
    setFailure(null);
    setStage('prepare');
    setStep('running');
    const releaseLockReload = holdLockReload();
    try {
      const actor = await auth.phraseChangeActor();
      if (!actor) throw new m.PhraseChangeError('account_auth_required');
      // A retry reads the account again: the settings row it builds on may
      // have moved, and a refused change discarded what it had prepared.
      const fresh = attempted.current ? await m.readChangeState(actor) : state;
      if (!alive.current) return;
      attempted.current = true;
      setState(fresh);
      const freshPin = m.changeNeedsPin(fresh);
      const changes = {
        custody: fresh.custodial !== state.custodial,
        logins: fresh.logins.some(l => !state.logins.some(old => old.id === l.id)),
        factors: fresh.factors.some(f => !state.factors.some(old => old.id === f.id)),
      };
      if (changes.custody || changes.logins || changes.factors) {
        setReviewChanges(changes);
        settingsMoved.current = false;
        setPin('');
        setPinError(null);
        accept(fresh);
        return;
      }
      if (freshPin && (!needsPin || salt !== fresh.settings.plain?.pinWrapSalt)) {
        setPin('');
        setPinError(null);
        setStep('pin');
        return;
      }
      const keep = {
        logins: fresh.logins.map((l) => l.id).filter((id) => keepLogins.has(id)),
        factors: fresh.factors.map((f) => f.id).filter((id) => keepFactors.has(id)),
      };
      const made = await m.prepareChange(actor, fresh, {
        phrase: newPhrase,
        pin: freshPin ? pin : undefined,
        biometric: { reason: t('phraseChange.titleChange'), cancelLabel: t('common:actions.cancel') },
        replaceSettings: settingsMoved.current,
      });
      if (!alive.current) {
        m.discardPreparedChange(made);
        return;
      }
      prepared.current = made;
      sent.current = true;
      setStage('send');
      const outcome = await auth.changePhrase(made, keep, fresh);
      if (!outcome.ok && outcome.reason === 'refused') sent.current = false;
      if (!alive.current) { discardUnsent(); return; }
      settle(outcome);
    } catch (err) {
      if (alive.current) fail(err instanceof m.PhraseChangeError ? err.code : err instanceof Error ? err.message : '');
    } finally {
      releaseLockReload();
    }
  }

  function settle(outcome: Awaited<ReturnType<typeof auth.changePhrase>>) {
    if (outcome.ok) setStep('done');
    else if (outcome.reason === 'unknown') setStep('unknown');
    else if (outcome.reason === 'sign_in') setStep('signIn');
    else fail(outcome.code);
  }

  function fail(code: string) {
    // A refusal sends nothing more under this preparation: the retry
    // prepares again (sendChange also zeroed its new private key).
    discardUnsent();
    settingsMoved.current = code === 'phrase_change_settings_moved';
    if (pinRefused(code)) return;
    setFailure(t(failureKey(code)));
    setStep('failed');
  }

  /** A PIN refusal sends the person to the PIN step with its reason. */
  function pinRefused(code: string): boolean {
    if (code !== 'pin_wrong' && code !== 'pin_required' && code !== 'pin_locked') return false;
    setPin('');
    // The field was disabled during the check: give it the keyboard back.
    pinInput.current?.clear();
    const lockout = getPinLockoutState();
    setPinError(lockout.locked
      ? t('lockScreen.tooManyAttempts', { seconds: lockout.secondsLeft })
      : kind === 'passcode' ? t('pinTab.incorrectPasscode') : t('pinTab.incorrectPin'));
    setStep('pin');
    return true;
  }

  // The PIN is checked here, before the new phrase shows, and again when
  // the change is prepared.
  async function confirmPin(value: string) {
    const m = mod.current;
    if (!m || !state || checkingPin.current || !secretReady(kind, value)) return;
    checkingPin.current = true;
    setPinBusy(true);
    try {
      const actor = await auth.phraseChangeActor();
      if (!actor) throw new m.PhraseChangeError('account_auth_required');
      await m.checkChangePin(state, actor.phrase, value);
      if (alive.current) setStep('phrase');
    } catch (err) {
      const code = err instanceof m.PhraseChangeError ? err.code : err instanceof Error ? err.message : '';
      if (alive.current && !pinRefused(code)) fail(code);
    } finally {
      checkingPin.current = false;
      if (alive.current) setPinBusy(false);
    }
  }

  async function resume() {
    const m = mod.current;
    if (!m || !prepared.current) return;
    setStage('send');
    setStep('running');
    const releaseLockReload = holdLockReload();
    try {
      const outcome = await auth.continuePhraseChange(prepared.current);
      if (!outcome.ok && outcome.reason === 'refused') sent.current = false;
      if (!alive.current) { discardUnsent(); return; }
      settle(outcome);
    } catch {
      if (alive.current) setStep(step);
    } finally {
      releaseLockReload();
    }
  }

  // A running change, and a change whose result is not known, must be
  // answered here: the window has no X then.
  const closable = !['running', 'unknown', 'signIn'].includes(step);
  const custodial = state?.custodial === true;

  function toggle(set: Set<string>, id: string, on: boolean, update: (next: Set<string>) => void) {
    const next = new Set(set);
    if (on) next.add(id); else next.delete(id);
    update(next);
  }

  let body: ReactNode = null;
  let footer: ReactNode = null;

  if (step === 'loading') {
    body = <StatusLine busy>{t('phraseChange.loading')}</StatusLine>;
  } else if (step === 'blocked') {
    body = <Callout tone="danger" action={<Button action="retry" onClick={() => void load()}>{t('twoFactor.retry')}</Button>}>{blocked}</Callout>;
  } else if (step === 'intro' && state) {
    const lastLogin = custodial && keepLogins.size <= 1;
    const lastFactor = state.factors.length > 0 && keepFactors.size <= 1;
    body = (
      <div className="space-y-4">
        <p className="text-body text-pn leading-relaxed">{t('phraseChange.intro', { count: words })}</p>
        {reviewChanges && (
          <Callout tone="warning">
            {[
              reviewChanges.custody && t('phraseChange.reviewCustody'),
              reviewChanges.logins && t('phraseChange.reviewLogins'),
              reviewChanges.factors && t('phraseChange.reviewFactors'),
              custodial ? t('phraseChange.reviewStored') : t('phraseChange.reviewSelfCustody'),
            ].filter(Boolean).join(' ')}
          </Callout>
        )}
        {state.logins.length > 0 && (
          <div className="space-y-1.5">
            <SectionEyebrow>{t('phraseChange.loginsHeading')}</SectionEyebrow>
            {state.logins.map((login) => {
              const on = keepLogins.has(login.id);
              return (
                <Checkbox
                  key={login.id}
                  label={login.email ? `${PROVIDER[login.provider]}, ${login.email}` : PROVIDER[login.provider]}
                  checked={on}
                  disabled={on && lastLogin}
                  onChange={(e) => toggle(keepLogins, login.id, e.target.checked, setKeepLogins)}
                />
              );
            })}
            <p className={SETTINGS_HELP}>{custodial ? `${t('phraseChange.keepHelp')} ${t('phraseChange.keepLastLogin')}` : t('phraseChange.keepHelp')}</p>
          </div>
        )}
        {state.factors.length > 0 && (
          <div className="space-y-1.5">
            <SectionEyebrow>{t('twoFactor.title')}</SectionEyebrow>
            {state.factors.map((factor) => {
              const on = keepFactors.has(factor.id);
              return (
                <Checkbox
                  key={factor.id}
                  label={factor.name ?? t('twoFactor.authenticatorRow')}
                  checked={on}
                  disabled={on && lastFactor}
                  onChange={(e) => toggle(keepFactors, factor.id, e.target.checked, setKeepFactors)}
                />
              );
            })}
            <p className={SETTINGS_HELP}>{`${t('phraseChange.keepHelp')} ${t('phraseChange.keepLastFactor')}`}</p>
          </div>
        )}
        {state.connections.length > 0 && (
          <div className="space-y-1.5">
            <SectionEyebrow>{t('phraseChange.connectionsHeading')}</SectionEyebrow>
            <ul className="space-y-1">
              {state.connections.map((c) => (
                <li key={c.id} className="flex items-center gap-2 text-body text-pn">
                  {c.client === 'cli' ? <Terminal aria-hidden="true" className="shrink-0 text-accent" /> : <Globe aria-hidden="true" className="shrink-0 text-accent" />}
                  <span className="min-w-0 truncate">{c.client === 'cli' ? t('phraseChange.cliConnection') : c.label}</span>
                </li>
              ))}
            </ul>
            <p className={SETTINGS_HELP}>{t('phraseChange.connectionsHelp')}</p>
          </div>
        )}
        {state.signInPasskeys > 0 && <Callout tone="warning">{t('phraseChange.signInPasskeysReset', { count: state.signInPasskeys })}</Callout>}
        {reason === 'leak' && state.factors.length === 0 && <Callout tone="info">{t('phraseChange.leakTwoFactor')}</Callout>}
      </div>
    );
    footer = <><Button action="cancel" onClick={onClose} /><Button action="next"
      disabled={(custodial && !keepLogins.size) || (state.factors.length > 0 && !keepFactors.size)}
      onClick={() => setStep(needsPin ? 'pin' : 'phrase')} /></>;
  } else if (step === 'pin') {
    const ready = secretReady(kind, pin);
    body = (
      <div className="space-y-3">
        <p className="text-body text-pn leading-relaxed">{kind === 'passcode' ? t('phraseChange.passcodeBody') : t('phraseChange.pinBody')}</p>
        <SecretInput
          kind={kind}
          ref={pinInput}
          value={pin}
          onChange={(v) => { setPin(v); setPinError(null); }}
          onComplete={(v) => void confirmPin(v)}
          ariaLabel={kind === 'passcode' ? t('pinTab.kindPasscode') : t('pinTab.kindPin')}
          autoFocus
          fill
          disabled={pinBusy}
        />
        {pinError && <p role="alert" className="text-small text-danger text-center">{pinError}</p>}
      </div>
    );
    footer = <><Button action="back" onClick={() => setStep('intro')} /><Button action="next" disabled={!ready || pinBusy} onClick={() => void confirmPin(pin)} /></>;
  } else if (step === 'phrase') {
    body = (
      <div className="space-y-3">
        <p className="text-body text-pn leading-relaxed">{t('phraseChange.phraseBody')}</p>
        <PhraseView phrase={newPhrase} onCancel={onClose} hideDismiss />
      </div>
    );
    footer = <><Button action="back" onClick={() => setStep(needsPin ? 'pin' : 'intro')} /><Button action="done" iconEnd onClick={() => { check.reset(); setStep('check'); }} /></>;
  } else if (step === 'check') {
    body = (
      <div className="space-y-3">
        <p className="text-body text-pn leading-relaxed">{t('phraseChange.checkBody')}</p>
        <PhraseWordCheck check={check} />
        {demo && <Callout tone="info">{t('phraseChange.demoBlocked')}</Callout>}
      </div>
    );
    footer = <><Button action="back" onClick={() => setStep('phrase')} /><Button action="confirm" disabled={!check.correct || demo} onClick={() => void run()}>{t('phraseChange.changeRow')}</Button></>;
  } else if (step === 'running') {
    body = <PhraseChangeEnd end={{ kind: 'running', stage }} />;
  } else if (step === 'failed') {
    body = <PhraseChangeEnd end={{ kind: 'failed', message: failure ?? t('phraseChange.failed') }} />;
    footer = <><Button action="cancel" onClick={onClose} /><Button action="retry" variant="primary" onClick={() => void run()}>{t('twoFactor.retry')}</Button></>;
  } else if (step === 'unknown' || step === 'signIn') {
    body = <PhraseChangeEnd end={{ kind: step }} />;
    footer = <Button action="retry" variant="primary" onClick={() => void resume()}>{step === 'unknown' ? t('phraseChange.checkAgain') : t('twoFactor.retry')}</Button>;
  } else if (step === 'done') {
    const end = { kind: 'done' as const, connections: (state?.connections.length ?? 0) > 0, twoFactorOff: (state?.factors.length ?? 0) === 0 };
    body = <PhraseChangeEnd end={end} onOpenTwoFactor={onOpenTwoFactor ? () => { onClose(); onOpenTwoFactor(); } : undefined} />;
    footer = <Button action="done" onClick={onClose} />;
  }

  return (
    <Modal
      title={t('phraseChange.titleChange')}
      subtitle={stepNumber > 0 ? t('phraseChange.step', { step: stepNumber, total: steps.length }) : undefined}
      onClose={closable ? onClose : undefined}
      escape={closable}
      closeOnBackdrop={false}
      layer="z-[60]"
      className="max-w-md p-6 space-y-4 max-h-[90vh] overflow-y-auto"
    >
      {step === 'loading' && !state ? <div className="flex justify-center py-4"><Spinner size={24} label={t('phraseChange.loading')} /></div> : body}
      {footer && <ModalFooter>{footer}</ModalFooter>}
    </Modal>
  );
}

/** How the change is going, or how it ended: the wizard's last screens. */
export type ChangeEnd =
  | { kind: 'running'; stage: 'prepare' | 'send' }
  | { kind: 'failed'; message: string }
  | { kind: 'unknown' }
  | { kind: 'signIn' }
  | { kind: 'done'; connections: boolean; twoFactorOff: boolean };

/**
 * The body of the wizard's last screens. Its own part so that the UI
 * catalog shows each of them: the demo stops before the change, so it
 * never reaches them.
 */
export function PhraseChangeEnd({ end, onOpenTwoFactor }: { end: ChangeEnd; onOpenTwoFactor?: () => void }) {
  const { t } = useTranslation('security');
  if (end.kind === 'running') {
    return (
      <div className="space-y-2">
        <StatusLine busy>{end.stage === 'prepare' ? t('phraseChange.runPrepare') : t('phraseChange.runSend')}</StatusLine>
        <p className={SETTINGS_HELP}>{t('phraseChange.runHint')}</p>
      </div>
    );
  }
  if (end.kind === 'failed') return <Callout tone="danger">{end.message}</Callout>;
  if (end.kind === 'unknown' || end.kind === 'signIn') {
    return (
      <Callout tone="warning" title={end.kind === 'unknown' ? t('phraseChange.unknownTitle') : t('phraseChange.signInTitle')}>
        {end.kind === 'unknown' ? t('phraseChange.unknownBody') : t('phraseChange.signInBody')}
      </Callout>
    );
  }
  return (
    <div className="space-y-3">
      <Callout tone="success" title={t('phraseChange.doneTitle')}>
        <ul className="list-disc ps-5 space-y-1">
          <li>{t('phraseChange.doneBackground')}</li>
          {end.connections && <li>{t('phraseChange.doneConnect')}</li>}
          <li>{t('phraseChange.doneDevices')}</li>
        </ul>
      </Callout>
      {end.twoFactorOff && onOpenTwoFactor && (
        <Callout tone="info" action={<Button icon={<ShieldCheck />} onClick={onOpenTwoFactor}>{t('twoFactor.start')}</Button>}>
          {t('phraseChange.doneTwoFactor')}
        </Callout>
      )}
    </div>
  );
}
