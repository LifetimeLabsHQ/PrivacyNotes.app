import { useState, useEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { isValidPhrase } from '@notes/shared';
import { Eye, EyeSlash, Fingerprint, Key, Lock, Scan, Upload } from '../icons';
import { extractPhraseFromScan } from '../qrSignIn';
import {
  clearPendingPasswordSignIn,
  PASSKEY_PASSWORD_MAX_LENGTH,
  passkeySignInAvailable,
  SIGNIN_PASSKEY_NAME,
  signInPasskeyPhrase,
  unlockPasswordSignInSlot,
} from '../passkeySignIn';
import type { PendingPasswordSignIn, SignInPasskeyResult } from '../passkeySignIn';
import { NO_TEXT_ASSIST } from '../formFields';
import { useAuth } from '../auth';
import { QrScannerModal } from '../QrScannerModal';
import { useSecretOnScreen } from '../privacyScreen';
import { Button, ButtonRow, IconButton, IconTile, TextField } from '../ui';
import { PHRASE_INPUT_IDLE_CLEAR_SECONDS, PhraseInput } from '../PhraseInput';
import { TrustDeviceCheckbox } from './shared';

/** The line under the passkey button for each failure. A cancelled prompt
 *  shows nothing. */
const PASSKEY_FAILURE = {
  no_prf: 'passkeySignIn.noPrf',
  not_found: 'passkeySignIn.notFound',
  retired: 'passkeySignIn.retired',
  rate_limited: 'passkeySignIn.rateLimited',
  unsupported_slot: 'passkeySignIn.unsupportedSlot',
  network: 'passkeySignIn.failed',
} as const;

export function ImportPhrase({
  initialPhrase,
  onReady,
  onBack,
  trustDevice,
  onTrustDeviceChange,
}: {
  initialPhrase?: string;
  onReady: (phrase: string) => void;
  onBack: () => void;
  trustDevice: boolean;
  onTrustDeviceChange: (v: boolean) => void;
}) {
  const { t } = useTranslation('auth');
  const { supabase } = useAuth();
  const [input, setInput] = useState(() => initialPhrase ?? '');
  const [error, setError] = useState<string | null>(null);
  const [qrError, setQrError] = useState<string | null>(null);
  const [showScanner, setShowScanner] = useState(false);
  const [scanning, setScanning] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  // Passkey sign-in: the passkey opens the phrase, and the phrase goes on
  // through the same onReady as a typed one (sign-in step, captcha, "Trust
  // this device", 2FA).
  const [passkeyOffered] = useState(() => passkeySignInAvailable());
  const [passkeyBusy, setPasskeyBusy] = useState(false);
  const [passkeyError, setPasskeyError] = useState<string | null>(null);
  const [pendingPasskey, setPendingPasskey] = useState<PendingPasswordSignIn | null>(null);
  const [passkeyPassword, setPasskeyPassword] = useState('');
  const [showPasskeyPassword, setShowPasskeyPassword] = useState(false);
  const [passkeyUnlocking, setPasskeyUnlocking] = useState(false);
  const [passkeyPasswordError, setPasskeyPasswordError] = useState<string | null>(null);
  const pendingPasskeyRef = useRef<PendingPasswordSignIn | null>(null);
  const unlockingRef = useRef(false);
  const lastActivityRef = useRef(0);
  const aliveRef = useRef(true);

  useSecretOnScreen(showPasskeyPassword && passkeyPassword.length > 0);

  useEffect(() => {
    aliveRef.current = true;
    return () => {
      aliveRef.current = false;
      clearPendingPasswordSignIn(pendingPasskeyRef.current);
      pendingPasskeyRef.current = null;
    };
  }, []);

  // Clear an idle Step-2 password session after PHRASE_INPUT_IDLE_CLEAR_SECONDS
  // (checked on interval, visibilitychange, and focus so a backgrounded tab
  // clears on return, matching PhraseInput).
  useEffect(() => {
    if (!pendingPasskey) return;
    lastActivityRef.current = Date.now();
    const checkIdle = () => {
      if (unlockingRef.current) return;
      if (Date.now() - lastActivityRef.current < PHRASE_INPUT_IDLE_CLEAR_SECONDS * 1000) return;
      clearPendingPasswordSignIn(pendingPasskeyRef.current);
      pendingPasskeyRef.current = null;
      setPendingPasskey(null);
      setInput('');
      setPasskeyPassword('');
      setShowPasskeyPassword(false);
      setPasskeyPasswordError(null);
      setPasskeyError(t('passkeySignIn.passwordClearedIdle'));
    };
    const id = setInterval(checkIdle, 5000);
    const onVisible = () => { if (document.visibilityState === 'visible') checkIdle(); };
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('focus', checkIdle);
    return () => {
      clearInterval(id);
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('focus', checkIdle);
    };
  }, [pendingPasskey, t]);

  function dismissPendingPasskey() {
    clearPendingPasswordSignIn(pendingPasskeyRef.current);
    pendingPasskeyRef.current = null;
    setPendingPasskey(null);
    setInput('');
    setPasskeyPassword('');
    setShowPasskeyPassword(false);
    setPasskeyPasswordError(null);
  }

  async function handlePasskey() {
    setPasskeyError(null);
    setPasskeyBusy(true);
    let result: SignInPasskeyResult;
    try {
      result = await signInPasskeyPhrase(supabase);
    } catch {
      result = { ok: false, reason: 'network' };
    }
    if (!aliveRef.current) {
      if (!result.ok && result.reason === 'needs_password') clearPendingPasswordSignIn(result.pending);
      return;
    }
    setPasskeyBusy(false);
    if (result.ok) {
      onReady(result.phrase);
      return;
    }
    if (result.reason === 'needs_password') {
      clearPendingPasswordSignIn(pendingPasskeyRef.current);
      pendingPasskeyRef.current = result.pending;
      lastActivityRef.current = Date.now();
      setInput('');
      setPendingPasskey(result.pending);
      setPasskeyPassword('');
      setShowPasskeyPassword(false);
      setPasskeyPasswordError(null);
      return;
    }
    if (result.reason === 'cancelled' || result.reason === 'unavailable') return;
    setPasskeyError(t(PASSKEY_FAILURE[result.reason]));
  }

  async function handlePasskeyPasswordSubmit() {
    const current = pendingPasskeyRef.current;
    if (!current || !passkeyPassword || unlockingRef.current) return;
    unlockingRef.current = true;
    lastActivityRef.current = Date.now();
    setPasskeyUnlocking(true);
    setPasskeyPasswordError(null);
    try {
      const unlocked = await unlockPasswordSignInSlot(current, passkeyPassword);
      if (!aliveRef.current) return;
      if (unlocked.ok) {
        pendingPasskeyRef.current = null;
        setPendingPasskey(null);
        setPasskeyPassword('');
        setShowPasskeyPassword(false);
        onReady(unlocked.phrase);
        return;
      }
      lastActivityRef.current = Date.now();
      setPasskeyPasswordError(t(unlocked.reason === 'wrong_password' ? 'passkeySignIn.passwordWrong' : 'passkeySignIn.failed'));
    } catch {
      if (aliveRef.current) setPasskeyPasswordError(t('passkeySignIn.failed'));
    } finally {
      unlockingRef.current = false;
      if (aliveRef.current) setPasskeyUnlocking(false);
    }
  }

  if (pendingPasskey) {
    return (
      <form
        className="space-y-4"
        onSubmit={(e) => { e.preventDefault(); void handlePasskeyPasswordSubmit(); }}
      >
        <div className="flex items-start gap-3">
          <span className="mt-0.5 shrink-0">
            <IconTile tone="info" size="sm">
              <Lock aria-hidden="true" />
            </IconTile>
          </span>
          <div className="min-w-0">
            <h3 className="text-title font-semibold text-[var(--wl-ink)]">
              {t('passkeySignIn.passwordTitle')}
            </h3>
            <p className="text-small text-[var(--wl-sub)] mt-0.5">
              {t('passkeySignIn.passwordBody')}
            </p>
          </div>
        </div>
        {/* Matches the passkey's user.name so password managers autofill the
            passkey password saved alongside it. Visually hidden, never display:none. */}
        <input
          type="text"
          name="username"
          autoComplete="username"
          readOnly
          tabIndex={-1}
          aria-hidden="true"
          value={SIGNIN_PASSKEY_NAME}
          className="sr-only"
        />
        <div className="flex items-center gap-1.5">
          <TextField
            type={showPasskeyPassword ? 'text' : 'password'}
            value={passkeyPassword}
            maxLength={PASSKEY_PASSWORD_MAX_LENGTH}
            placeholder={t('passkeySignIn.passwordPlaceholder')}
            aria-label={t('passkeySignIn.passwordPlaceholder')}
            autoComplete="current-password"
            {...NO_TEXT_ASSIST}
            disabled={passkeyUnlocking}
            autoFocus
            onChange={(e) => {
              lastActivityRef.current = Date.now();
              setPasskeyPassword(e.target.value);
              setPasskeyPasswordError(null);
            }}
            className="flex-1 !bg-[var(--wl-bg)] !text-[var(--wl-ink)] !border-[var(--wl-line)] placeholder:text-[var(--wl-muted)]"
          />
          <IconButton
            label={showPasskeyPassword ? t('loginForm.hidePassword') : t('loginForm.showPassword')}
            onClick={() => {
              lastActivityRef.current = Date.now();
              setShowPasskeyPassword((s) => !s);
            }}
            disabled={passkeyUnlocking}
            className="text-[var(--wl-sub)] hover:text-[var(--wl-ink)]"
          >
            {showPasskeyPassword ? <EyeSlash aria-hidden="true" /> : <Eye aria-hidden="true" />}
          </IconButton>
        </div>
        {passkeyPasswordError && <p role="alert" className="text-body text-danger">{passkeyPasswordError}</p>}
        <p className="text-small text-[var(--wl-muted)]">{t('importPhrase.clearsIdle')}</p>
        <TrustDeviceCheckbox
          trustDevice={trustDevice}
          onTrustDeviceChange={onTrustDeviceChange}
        />
        <ButtonRow className="pt-1">
          <Button action="back" disabled={passkeyUnlocking} onClick={dismissPendingPasskey} />
          <Button
            action="next"
            variant="primary"
            type="submit"
            disabled={passkeyUnlocking || !passkeyPassword}
          >
            {passkeyUnlocking ? t('passkeySignIn.passwordUnlocking') : t('passkeySignIn.passwordUnlock')}
          </Button>
        </ButtonRow>
      </form>
    );
  }

  function handleSubmit() {
    const trimmed = input.trim().toLowerCase();
    if (!isValidPhrase(trimmed)) {
      setError(t('importPhrase.invalidPhrase'));
      return;
    }
    onReady(trimmed);
  }

  // Scanner success path: fill the textarea instead of auto-advancing,
  // so the user can eyeball the phrase before committing. A surprise
  // auto-sign-in would make scan-a-wrong-QR mistakes invisible.
  function handleScanned(phrase: string) {
    setInput(phrase);
    setError(null);
    setQrError(null);
    setShowScanner(false);
  }

  // Upload path: decode a QR out of a chosen image file and fill the
  // textarea (same review-before-commit rationale as handleScanned). No
  // camera needed, so it also covers a computer without one. Reuses the
  // same qr-scanner scanImage decode the modal uses.
  async function handleUploadFile(file: File) {
    setScanning(true);
    setError(null);
    setQrError(null);
    try {
      const mod = await import('qr-scanner');
      const QrScanner: any = (mod as any).default ?? mod;
      const decoded: string = await QrScanner.scanImage(file);
      const phrase = extractPhraseFromScan(decoded);
      if (!phrase) {
        setQrError(t('qrScanner.imageNotSignInCode'));
        return;
      }
      setInput(phrase);
    } catch {
      setQrError(t('qrScanner.imageUnreadable'));
    } finally {
      setScanning(false);
      // Reset so picking the same file again still fires onChange.
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  }

  return (
    <div className="space-y-3 sm:space-y-4">
      <div className="flex items-start gap-3">
        <span className="mt-0.5 shrink-0">
          <IconTile tone="info" size="sm">
            <Key aria-hidden="true" />
          </IconTile>
        </span>
        <div className="min-w-0">
          <h3 className="text-title font-semibold text-[var(--wl-ink)]">
            {t('chooseMode.signInExisting')}
          </h3>
          <p className="text-small text-[var(--wl-sub)] mt-0.5">
            {t('importPhrase.instructions')}
          </p>
        </div>
      </div>
      <PhraseInput
        tone="washi"
        value={input}
        onChange={(next) => {
          setInput(next);
          setError(null);
        }}
        placeholder={t('importPhrase.placeholder')}
        autoFocus
      />
      {error && <p role="alert" className="text-body text-danger">{error}</p>}
      <TrustDeviceCheckbox
        trustDevice={trustDevice}
        onTrustDeviceChange={onTrustDeviceChange}
      />
      <ButtonRow className="pt-1">
        <Button action="back" onClick={onBack} />
        <Button
          action="next"
          variant="primary"
          onClick={handleSubmit}
          disabled={!input.trim()}
        >
          {t('continue')}
        </Button>
      </ButtonRow>
      <div className="flex items-center gap-3 pt-1">
        <span className="h-px flex-1 bg-[var(--wl-line)]" />
        <span className="text-small text-[var(--wl-muted)]">{t('importPhrase.orOtherWays')}</span>
        <span className="h-px flex-1 bg-[var(--wl-line)]" />
      </div>
      {passkeyOffered && (
        <div className="space-y-1.5">
          <Button
            variant="primary"
            icon={<Fingerprint aria-hidden="true" />}
            onClick={() => void handlePasskey()}
            disabled={passkeyBusy}
            className="w-full"
          >
            {passkeyBusy ? t('passkeySignIn.working') : t('passkeySignIn.button')}
          </Button>
          {passkeyError && <p role="alert" className="text-body text-danger">{passkeyError}</p>}
        </div>
      )}
      <ButtonRow>
        <Button
          icon={<Upload aria-hidden="true" className="text-accent" />}
          onClick={() => fileInputRef.current?.click()}
          disabled={scanning}
        >
          {scanning ? t('qrScanner.readingImage') : t('importPhrase.uploadQr')}
        </Button>
        <Button
          icon={<Scan aria-hidden="true" className="text-accent" />}
          onClick={() => setShowScanner(true)}
        >
          {t('importPhrase.scanQr')}
        </Button>
      </ButtonRow>
      {qrError && <p role="alert" className="text-body text-danger">{qrError}</p>}
      <input
        ref={fileInputRef}
        type="file"
        accept="image/*"
        className="hidden"
        onChange={(e) => {
          const file = e.target.files?.[0];
          if (file) void handleUploadFile(file);
        }}
      />

      {showScanner && (
        <QrScannerModal
          onScanned={handleScanned}
          onClose={() => setShowScanner(false)}
        />
      )}
    </div>
  );
}
