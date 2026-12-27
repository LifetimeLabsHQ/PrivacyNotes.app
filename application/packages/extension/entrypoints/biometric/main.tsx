/**
 * Compact biometric popup window for Firefox: the toolbar action panel closes
 * when a native Touch ID / Windows Hello sheet takes focus (Bug 2026687), so
 * Firefox runs enrollment and unlock in this small floating popup window,
 * starts the biometric prompt immediately on open, and closes itself on success.
 */
import { browser } from 'wxt/browser';
import { SESSION_KEY } from '../../src/accountStore';
import { useCallback, useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { initReactI18next, useTranslation } from 'react-i18next';
import { Brand } from '@web/Brand';
import { Fingerprint, IconDefaults } from '@web/icons';
import { Button } from '@web/ui/Button';
import { Callout, StatusLine } from '@web/ui/feedback';
import { startI18n } from '../../src/i18n';
import { clearBiometricAutoSkip, clearEnrollmentProof, enroll, hasFirefoxRpPermission, markBiometricAutoSkip, requestFirefoxRpPermission, unlockWithBiometricHere } from '../../src/biometric';
import '../popup/style.css';

document.documentElement.classList.add('pn-window');

const dark = window.matchMedia('(prefers-color-scheme: dark)');
const applyScheme = () => document.documentElement.classList.toggle('dark', dark.matches);
applyScheme();
dark.addEventListener('change', applyScheme);

const setup = new URLSearchParams(location.search).get('setup');

function Page() {
  const { t } = useTranslation('extension');
  const mode = location.hash === '#enroll' ? 'enroll' : 'unlock';
  const [state, setState] = useState<'idle' | 'busy' | 'ok' | 'failed'>('idle');
  const saved = useRef(false);
  const startedRef = useRef(false);
  const unlockedRef = useRef(false);

  const run = useCallback(async () => {
    setState('busy');
    if (mode === 'enroll') {
      const ok = setup && await enroll(setup, () => { saved.current = true; });
      setState(ok ? 'ok' : 'failed');
      if (ok) setTimeout(() => window.close(), 700);
      return;
    }
    const res = await unlockWithBiometricHere();
    if (res.kind === 'ok') {
      unlockedRef.current = true;
      await clearBiometricAutoSkip();
      setState('ok');
      setTimeout(() => window.close(), 700);
    } else {
      await markBiometricAutoSkip();
      setState(res.kind === 'canceled' ? 'idle' : 'failed');
    }
  }, [mode]);

  useEffect(() => {
    if (startedRef.current) return;
    startedRef.current = true;
    // Only auto-start when the Firefox RP permission is already granted; if
    // ungranted, stay idle so the user's button click carries a user gesture
    // for `browser.permissions.request`.
    void hasFirefoxRpPermission().then((has) => {
      if (has) void run();
    });
  }, [run]);

  useEffect(() => {
    const changed = (changes: Record<string, { newValue?: unknown }>, area: string) => {
      if (area !== 'session' || saved.current) return;
      const held = changes.enrollProof?.newValue as { id?: string } | undefined;
      if ((changes[SESSION_KEY] && !changes[SESSION_KEY].newValue) || (changes.enrollProof && held?.id !== setup)) window.close();
    };
    if (setup) browser.storage.onChanged.addListener(changed);
    const onHide = () => {
      if (setup) void clearEnrollmentProof(setup);
      else if (!unlockedRef.current) void markBiometricAutoSkip();
    };
    window.addEventListener('pagehide', onHide);
    return () => {
      if (setup) browser.storage.onChanged.removeListener(changed);
      window.removeEventListener('pagehide', onHide);
    };
  }, [mode]);

  return (
    <div className="flex flex-1 flex-col">
      <header className="flex items-center gap-2 px-3 py-2 border-b border-divider bg-surface-0">
        <img src="/icon/48.png" alt="" className="w-6 h-6 rounded shrink-0" />
        <Brand />
      </header>
      <main className="p-3">
        <div className="flex flex-col gap-3 rounded-lg border border-divider bg-surface-2 p-3.5 shadow-xs">
          <h1 className="text-title font-semibold text-pn m-0">{t('settings.biometric')}</h1>
          {state === 'ok' ? (
            <Callout look="card" tone="success">{mode === 'enroll' ? t('biometric.enrolledHere') : t('biometric.unlocked')}</Callout>
          ) : state === 'busy' ? (
            <StatusLine busy>{t('vault.unlocking')}</StatusLine>
          ) : (
            <>
              {state === 'failed' && <Callout look="card" tone="warning">{t('biometric.failed')}</Callout>}
              <Button
                variant="primary"
                icon={<Fingerprint aria-hidden="true" />}
                onClick={() => {
                  // Call permissions.request synchronously inside the click handler
                  // before any await drops Firefox's user input gesture.
                  void requestFirefoxRpPermission().then((granted) => {
                    if (granted) void run();
                    else setState('failed');
                  });
                }}
                className="w-full"
              >
                {t('logins.useBiometric')}
              </Button>
            </>
          )}
        </div>
      </main>
    </div>
  );
}

void startI18n([initReactI18next]).then(() => {
  createRoot(document.getElementById('root')!).render(
    <IconDefaults>
      <Page />
    </IconDefaults>,
  );
});
