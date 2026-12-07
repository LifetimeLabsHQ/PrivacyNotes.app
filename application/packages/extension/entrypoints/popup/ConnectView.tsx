/**
 * Connect: paste the one-time code from the app; with logins on, choose this
 * browser's own PIN or passcode, with the line that 10 wrong tries
 * disconnect it, and fingerprint or face on top of it, set up in the same
 * step. Then the popup opens, and its footer says Connected.
 * Spec: docs/internal/plans/browser-extension-build.md (sections 3.2 and E4)
 */
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { browser } from 'wxt/browser';
import { base64ToBytes } from '@notes/shared';
import { ArrowLeft, ArrowRight, ClipboardText, Fingerprint } from '@web/icons';
import { Button, IconButton } from '@web/ui/Button';
import { Callout } from '@web/ui/feedback';
import { FIELD_CLASS, NO_TEXT_ASSIST } from '@web/formFields';
import { ROW_TITLE, SectionEyebrow, SETTINGS_HELP } from '@web/settingsUI';
import { SecretInput } from '@web/PasscodeInput';
import type { PinInputHandle } from '@web/PinInput';
import { Switch } from '@web/Switch';
import { bindingKeyText } from '@web/shortcutMatch';
import { isCommonPin, isValidPasscode } from '@web/secretKind';
import { readCode, redeem, type Connection, type RedeemResult, type SecretKind } from '../../src/connection';
import { biometricPossible, startEnrollment } from '../../src/biometric';
import { clearConnectDraft, clearPopupView, readConnectDraft, writeConnectDraft } from '../../src/draft';
import { unlock } from '../../src/logins';
import type { BackgroundMessage, ConnectMessageResult } from '../../src/messages';
import { SaveButton } from './SaveButton';
import { PasscodeRequirements, SecretKindCards } from './SecretSetup';

type Step = 'paste' | 'protect';

const REASONS = { bad: 'connect.badCode', used: 'connect.usedCode', offline: 'connect.offline', full: 'connect.usedCode', notPro: 'shell:apps.secondBrowserPro', failed: 'connect.offline' } as const;

async function connectViaBackground(code: string, secret?: { value: string; kind: SecretKind }): Promise<RedeemResult> {
  if (typeof browser.runtime?.sendMessage === 'function') {
    const msg: BackgroundMessage = { type: 'connect', code, secret };
    const answer = (await browser.runtime.sendMessage(msg).catch(() => null)) as ConnectMessageResult | null;
    if (answer) {
      if (!answer.ok) return answer;
      return { ok: true, connection: answer.connection, proof: answer.proof ? base64ToBytes(answer.proof) : null };
    }
  }
  const result = await redeem(code, secret);
  if (!result.ok) return result;
  await clearConnectDraft();
  if (result.proof) await unlock({ proof: result.proof }).catch(() => undefined);
  return result;
}

export function ConnectView({ onConnected }: { onConnected: (c: Connection, note?: string) => void }) {
  const { t } = useTranslation('extension');
  const [step, setStep] = useState<Step>('paste');
  const [code, setCode] = useState('');
  const [kind, setKind] = useState<SecretKind>('pin');
  const [first, setFirst] = useState('');
  const [second, setSecond] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [canFingerprint, setCanFingerprint] = useState(false);
  const [fingerprint, setFingerprint] = useState(false);
  const draftLoadedRef = useRef(false);
  // A full PIN hands the cursor to the repeat field; a passcode at Enter.
  const repeatRef = useRef<PinInputHandle>(null);
  useEffect(() => {
    void biometricPossible().then(setCanFingerprint);
    void readConnectDraft().then((draft) => {
      if (draft) {
        setCode(draft.code);
        setKind(draft.kind);
        setFingerprint(draft.fingerprint);
        if (draft.step === 'protect' && readCode(draft.code).kind === 'needsSecret') {
          setStep('protect');
        }
      }
      draftLoadedRef.current = true;
    });
  }, []);

  useEffect(() => {
    if (!draftLoadedRef.current) return;
    if (step === 'paste' && !code.trim()) {
      void clearConnectDraft();
      return;
    }
    void writeConnectDraft({ step, code, kind, fingerprint });
  }, [step, code, kind, fingerprint]);

  const finish = async (secret?: { value: string; kind: SecretKind }) => {
    setBusy(true);
    setError(null);
    const result = await connectViaBackground(code, secret);
    if (!result.ok) {
      setBusy(false);
      setError(t(REASONS[result.reason]));
      if (result.reason !== 'offline') setStep('paste');
      return;
    }
    // Fingerprint or face is set up in the same step: the system sheet
    // comes while the Connect click is still fresh. Firefox runs it in a
    // compact floating popup window so OS focus shift does not abort WebAuthn.
    let note: string | undefined;
    if (fingerprint && result.proof) {
      // Clear saved view BEFORE opening Firefox's floating biometric window,
      // which closes this toolbar popup as soon as it takes focus.
      if (import.meta.env.FIREFOX) await clearPopupView();
      const ok = await startEnrollment(result.proof);
      if (import.meta.env.FIREFOX) return window.close();
      note = ok ? t('biometric.enrolledHere') : t('biometric.failed');
    }
    setBusy(false);
    onConnected(result.connection, note);
  };

  const next = () => {
    const read = readCode(code);
    if (read.kind === 'bad') return setError(t('connect.badCode'));
    setError(null);
    if (read.kind === 'needsSecret') setStep('protect');
    else void finish();
  };

  const ready = kind === 'pin' ? /^\d{4}$/.test(first) : isValidPasscode(first);
  const validateProtect = (repeat: string = second): boolean => {
    if (!ready) return false;
    if (first !== repeat) {
      setError(t('protect.mismatch'));
      setSecond('');
      return false;
    }
    if (kind === 'pin' && isCommonPin(first)) {
      setError(t('protect.commonPin'));
      setFirst('');
      setSecond('');
      return false;
    }
    setError(null);
    return true;
  };
  // The repeat field hands over its value as the last digit lands, before
  // the state holds it.
  const protect = (repeat: string = second) => {
    if (!validateProtect(repeat)) return;
    void finish({ value: first, kind });
  };

  if (step === 'protect') {
    const pinComplete = kind === 'pin' && ready && /^\d{4}$/.test(second);
    const canSubmit = kind === 'pin' ? pinComplete : ready && second.length > 0;
    return (
      <div
        className="p-3"
        onKeyDown={(e) => {
          if (e.key === 'Escape' && !busy) {
            e.preventDefault();
            setStep('paste');
            setFirst('');
            setSecond('');
            setError(null);
            return;
          }
          if (e.key === 'Enter' && kind === 'pin' && pinComplete && !busy) {
            e.preventDefault();
            protect();
          }
        }}
      >
        <div className="flex flex-col gap-3 rounded-lg border border-divider bg-surface-2 p-3.5 shadow-xs">
          <div className="flex items-center gap-1.5">
            <IconButton
              label={t('common:actions.back')}
              keys={bindingKeyText({ key: 'Escape' })}
              position="below-start"
              disabled={busy}
              onClick={() => {
                setStep('paste');
                setFirst('');
                setSecond('');
                setError(null);
              }}
              className="-ms-1.5 shrink-0"
            >
              <ArrowLeft aria-hidden="true" className="rtl:-scale-x-100" />
            </IconButton>
            <h1 className="text-title font-semibold text-pn m-0">{t('protect.title')}</h1>
          </div>
          <p className={SETTINGS_HELP}>{t('protect.body')}</p>
          <SecretKindCards
            value={kind}
            disabled={busy}
            onChange={(k) => {
              setKind(k);
              setFirst('');
              setSecond('');
              setError(null);
            }}
          />
          <div className="space-y-1.5">
            {kind === 'passcode' && <SectionEyebrow>{t('security:pinTab.newPasscode')}</SectionEyebrow>}
            <SecretInput kind={kind} value={first} onChange={setFirst} onComplete={() => repeatRef.current?.focus()} autoFocus compact={kind === 'passcode'} fill />
            {kind === 'passcode' && <PasscodeRequirements value={first} />}
          </div>
          {(kind === 'passcode' || ready) && (
            <div className="space-y-1.5">
              <SectionEyebrow className={kind === 'pin' ? 'text-center' : ''}>{t(kind === 'pin' ? 'security:pinTab.confirmPin' : 'security:pinTab.confirmPasscode')}</SectionEyebrow>
              <SecretInput
                ref={repeatRef}
                kind={kind}
                value={second}
                onChange={setSecond}
                onComplete={(v) => {
                  // When biometric unlock sits below the PIN boxes, validate
                  // immediately on the 4th digit without auto-submitting so the
                  // user can still toggle biometric unlock before clicking Connect.
                  if (kind === 'pin' && canFingerprint) validateProtect(v);
                  else protect(v);
                }}
                autoFocus={kind === 'pin'}
                compact={kind === 'passcode'}
                fill
              />
            </div>
          )}
          {/* Biometric unlock, a settings row of its own below a rule. */}
          {canFingerprint && (
            <div className="border-t border-divider pt-3">
              <Switch icon={<Fingerprint className="text-accent" />} labelClassName={ROW_TITLE} label={t('protect.biometric')} description={t('protect.biometricHelp')} checked={fingerprint} onChange={setFingerprint} />
            </div>
          )}
          {error && <Callout look="card" tone="danger">{error}</Callout>}
          <SaveButton variant="primary" state={busy ? 'busy' : 'idle'} disabled={!canSubmit} icon={<ArrowRight aria-hidden="true" />} label={t('connect.connect')} busyLabel={t('connect.connect')} doneLabel={t('connect.connected')} onClick={() => protect()} className="w-full" />
        </div>
      </div>
    );
  }

  // Room between the parts: the title, the steps, the field and Connect
  // each stand apart (owner, 2026-11-11).
  return (
    <div className="flex flex-col gap-4 p-3">
      <div className="rounded-lg border border-divider bg-surface-2 p-4 shadow-xs space-y-4">
        <h1 className="text-title font-semibold text-pn m-0">{t('connect.title')}</h1>
        {/* Three numbered steps; the help is the header's question mark (owner, 2026-11-11). */}
        <ol className="m-0 p-0 list-none space-y-3">
          {(['connect.step1', 'connect.step2', 'connect.step3'] as const).map((key, i) => (
            <li key={key} className="flex items-center gap-2.5">
              <span aria-hidden="true" className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-accent/15 text-meta font-semibold text-accent-strong">{i + 1}</span>
              <span className="text-small text-pn">{t(key)}</span>
            </li>
          ))}
        </ol>
      </div>
      <div>
        <div className="flex items-stretch gap-2">
          <textarea
            id="pn-code"
            aria-label={t('connect.codeLabel')}
            value={code}
            onChange={(e) => setCode(e.target.value)}
            rows={3}
            dir="ltr"
            autoComplete="off"
            {...NO_TEXT_ASSIST}
            autoFocus
            className={`${FIELD_CLASS} !bg-surface-2 shadow-xs min-w-0 flex-1 font-mono resize-none`}
            placeholder="pnx1-..."
          />
          <Button
            icon={<ClipboardText aria-hidden="true" />}
            onClick={() => void navigator.clipboard.readText().then((text) => setCode(text.trim()), () => undefined)}
            className="shrink-0 flex-col !h-auto bg-surface-2 shadow-xs"
          >
            {t('connect.paste')}
          </Button>
        </div>
      </div>
      {error && <Callout look="card" tone="danger">{error}</Callout>}
      <SaveButton variant="primary" state={busy ? 'busy' : 'idle'} disabled={!code.trim()} icon={<ArrowRight aria-hidden="true" />} label={t('connect.connect')} busyLabel={t('connect.connect')} doneLabel={t('connect.connected')} onClick={next} className="w-full" />
    </div>
  );
}
