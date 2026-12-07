/**
 * Full-app lock screen.
 *
 * Shown when `appLockEnabled` is true and the session has timed out, and on
 * any start where a PIN wrap or a fingerprint is the only way back into the
 * session because no phrase is at rest, whatever the flag says (App.tsx).
 * Supports biometric unlock (WebAuthn PRF) and PIN unlock, with
 * full phrase re-entry as last resort. It also shows after the Lock app
 * button, with the app lock off too: a device with a PIN and no wrap then
 * gets a PIN door that checks the hash while the session is live
 * (`onPinVerified`, GitHub #594).
 *
 * The PIN field is the one the wrap was made with: four boxes for a PIN, one
 * field for a passcode. It reads the wrap's own salt, never the cached hash,
 * because the two can come from different writes and the wrap is what this
 * screen opens. Spec: docs/internal/plans/app-lock-passcode.md (section 4.2)
 *
 * The phrase opens two different doors, so the screen asks which one. Plain
 * re-entry unlocks and leaves the PIN alone, for somebody who simply
 * prefers typing the words. "Forgot your PIN?" unlocks and clears the PIN,
 * which is the only route out of one nobody remembers - the hash is synced,
 * so signing out and back in restores it.
 * Spec: docs/internal/specs/pin-recovery.md
 *
 * The lock screen unwraps the phrase from an encrypted blob and
 * passes it back to the parent via `onUnlock(phrase)`. No note
 * content is visible behind it.
 */

import { useEffect, useRef, useState } from 'react';
import { IS_MAC_TITLEBAR, MAC_DRAG_PROPS } from './macTitlebar';
import { Trans, useTranslation } from 'react-i18next';
import { ArrowRight, Fingerprint, Key, LockKeyOpen, Pause, Play } from './icons';
import { Button, ButtonRow, Callout, GateCard, IconButton, PhraseInput, StatusLine } from './ui';
import { TypewriterRotation } from './LoadingScreen';
import { linesStartPaused } from './typewriter';
import {
  hasBiometricCredential,
  unlockWithBiometricDetailed,
  browserPresenceGateBesidePin,
  dropPresenceGateBesidePin,
  hasPinWrappedPhrase,
  onWrappedBlobChange,
  pinWrapIsPasscode,
  pinWrapStamp,
  unwrapPhraseWithPin,
  type PinWrapBlob,
  type ReplacedPinWrap,
} from './biometric';
import type { PinInputHandle } from './PinInput';
import { SecretInput, useKeepSecretFocused } from './PasscodeInput';
import { secretReady, type SecretKind } from './secretKind';
import { inNativeShell } from './appShell';
import {
  recordPinFailure,
  clearPinFailures,
  getPinLockoutState,
  hasDuressPin,
  hasPin,
  pinHashIsLegacy,
  pinIsPasscode,
  verifyPin,
  verifyWithDuress,
} from './pin';
import { isValidPhrase } from '@notes/shared';
import { hasPendingPhraseChange } from './authStorage';
import { detectPlatform, isLinuxNative } from './devices';
import { Brand } from './Brand';
import { keyboardViewportHeightClass, useKeyboardOpen } from './useKeyboardOpen';

type Props = {
  /** Answers false when the phrase does not belong to the account behind the
   *  lock, which every view below turns into a visible line rather than a
   *  button that does nothing. `recover` asks the caller to clear the PIN
   *  once the unlock lands: this screen holds no settings, and the account
   *  check that has to precede that removal lives with the session. */
  onUnlock: (phrase: string, recover?: boolean) => Promise<boolean>;
  /**
   * The post-unlock sign-in, driven by App.tsx: 'busy' while
   * signInWithPhrase runs, 'error' when it failed on a transient
   * (offline, rate limit). The shell stays up with a status line and a
   * retry, so a failed sign-in never silently lands the user on the
   * signed-out landing page.
   */
  signInState?: 'idle' | 'busy' | 'error';
  onRetrySignIn?: () => void;
  /**
   * A legacy-iteration PIN wrap was re-wrapped after a successful unlock.
   * This screen holds no settings, so the caller carries the new blob to the
   * synced row; left local, every other device would replace it with the
   * account's old one on the next pass and the next unlock would redo it.
   */
  onWrapUpgraded?: (blob: PinWrapBlob, replaced: ReplacedPinWrap) => void;
  /**
   * Given only while the session is live. A device with a PIN or passcode but
   * no wrap (Lock app with the app lock off) then gets a PIN door that checks
   * the secret against its hash and calls this, instead of opening a wrap.
   */
  onPinVerified?: () => void;
  /**
   * A phrase change this device sent and did not finish: under an armed lock
   * the new phrase is only inside its new PIN wrap. Given the PIN that just
   * opened the old wrap, answers the new phrase once the server confirms the
   * change landed, or null (auth.tsx, finishPhraseChangeWithPin).
   * Spec: docs/internal/plans/phrase-change.md (6.6)
   */
  onPendingPhraseChange?: (pin: string) => Promise<string | null>;
  /**
   * Called silently when the device-local duress PIN or passcode is entered
   * on the lock screen. Signs out and removes local PrivacyNotes data with no
   * confirmation or notice.
   */
  onDuress?: () => Promise<boolean | void>;
};

type View = 'main' | 'phrase' | 'recover';

/** The field the PIN door shows. Never throws: a malformed salt reads as a
 *  PIN, so the recovery links always render. Without a wrap it is the kind of
 *  the cached hash. */
function kindNow(): SecretKind {
  return (hasPinWrappedPhrase() ? pinWrapIsPasscode() : pinIsPasscode()) ? 'passcode' : 'pin';
}

// After this many cumulative failures, drop the user into phrase
// recovery. The exponential backoff in pin.ts kicks in earlier (5
// failures → 30s, 60s, 120s, ...), but eventually we should just hand
// them the phrase escape hatch instead of making them wait minutes. It is
// the recovery door rather than the plain one: ten wrong guesses means the
// PIN is forgotten, not mistyped.
const HARD_EXHAUSTION_THRESHOLD = 10;

/**
 * Synchronous foreground check for automatic biometric unlock (GitHub #1186).
 * Mobile WebViews transition to `visibilityState === 'hidden'` in the
 * background and may report `document.hasFocus() === false` briefly on a
 * foreground cold start, so visibility alone decides there. Desktop windows
 * and browser tabs can remain `visibilityState === 'visible'` behind another
 * window, so they also require `document.hasFocus()`.
 */
function isAutoBiometricDomForeground(): boolean {
  if (typeof document === 'undefined') return false;
  if (document.visibilityState !== 'visible') return false;
  const platform = detectPlatform();
  if (platform === 'ios' || platform === 'android') return true;
  return typeof document.hasFocus === 'function' ? document.hasFocus() : true;
}

/**
 * On desktop Tauri (measured on Windows 11 WebView2), a minimized window or a
 * window hidden to the tray can keep `document.visibilityState === 'visible'`
 * and `document.hasFocus() === true` until another app takes foreground. Query
 * the native window state before firing an automatic OS biometric prompt.
 */
async function isNativeDesktopWindowForeground(): Promise<boolean> {
  if (!inNativeShell() || detectPlatform() !== 'desktop') return true;
  try {
    const { getCurrentWindow } = await import('@tauri-apps/api/window');
    const win = getCurrentWindow();
    const [focused, visible, minimized] = await Promise.all([
      typeof win.isFocused === 'function' ? win.isFocused().catch(() => true) : Promise.resolve(true),
      typeof win.isVisible === 'function' ? win.isVisible().catch(() => true) : Promise.resolve(true),
      typeof win.isMinimized === 'function' ? win.isMinimized().catch(() => false) : Promise.resolve(false),
    ]);
    return focused && visible && !minimized;
  } catch {
    return true;
  }
}

export function LockScreen({ onUnlock, signInState = 'idle', onRetrySignIn, onWrapUpgraded, onPinVerified, onPendingPhraseChange, onDuress }: Props) {
  const { t } = useTranslation('security');
  const [view, setView] = useState<View>('main');
  const viewRef = useRef(view);
  viewRef.current = view;
  const [biometricAvailable, setBiometricAvailable] = useState(() => hasBiometricCredential());
  const biometricAvailableRef = useRef(biometricAvailable);
  biometricAvailableRef.current = biometricAvailable;
  const duressActive = hasDuressPin();
  const [pinWrapped] = useState(() => hasPinWrappedPhrase());
  // No wrap, but a PIN this device knows: checked by its hash, and only while
  // the caller offers that door (a live session).
  const byHash = !pinWrapped && onPinVerified !== undefined && hasPin();
  const pinAvailable = pinWrapped || byHash;
  const duressWithPin = duressActive && pinAvailable;
  const [kind, setKind] = useState<SecretKind>(kindNow);
  // Another tab can replace the wrap (a PIN changed to a passcode there), and
  // the field must follow the wrap this screen will open.
  useEffect(() => onWrappedBlobChange(() => setKind(kindNow())), []);
  const willAutoBiometric = biometricAvailable && !browserPresenceGateBesidePin() && !duressWithPin;
  const [biometricBusy, setBiometricBusy] = useState(() => willAutoBiometric && isAutoBiometricDomForeground());
  const [biometricError, setBiometricError] = useState<string | null>(null);
  const autoTriggered = useRef(false);
  // The automatic first try below is the mount render's handleBiometric, and
  // the prompt can outlast the boot. Its answer goes to the newest onUnlock,
  // which knows the session the boot made since: the mount render's copy
  // still saw 'loading' and refused a right phrase.
  const onUnlockRef = useRef(onUnlock);
  onUnlockRef.current = onUnlock;

  function openView(next: View) {
    if (next !== 'main') autoTriggered.current = true;
    setView(next);
  }

  // Auto-trigger biometric only when the app is genuinely in the foreground
  // (visible, focused, not minimized/hidden). When an idle re-lock mounts the
  // lock screen while PrivacyNotes sits behind another app, stay silently
  // locked and wait until the user returns to the window to prompt once
  // (GitHub #1186). If it fails silently (e.g. browser requires a user
  // gesture), swallow the error - the user can tap the button manually.
  // Not where a browser presence gate sits beside the PIN wrap: the PIN typed
  // once proves its wrap opens, and the gate then goes (#842 B). The
  // fingerprint button stays for anyone who does not know the PIN.
  // Spec: docs/internal/plans/phrase-lock-hardening.md (section 2.2 B)
  // Also skip auto-triggering when a duress PIN is configured on this device,
  // so simply opening the app and pointing the phone at the user's face does
  // not unlock before they can enter their duress PIN.
  useEffect(() => {
    if (!willAutoBiometric || autoTriggered.current) return;
    let cancelled = false;
    let checking = false;
    let queuedSource: 'dom' | 'native' | null = null;
    let stopListeners: (() => void) | null = null;

    const detach = () => {
      stopListeners?.();
      stopListeners = null;
    };

    const canAutoPrompt = () =>
      !cancelled && !autoTriggered.current && viewRef.current === 'main' && biometricAvailableRef.current;

    const trigger = () => {
      if (!canAutoPrompt()) return;
      autoTriggered.current = true;
      detach();
      void handleBiometric(true);
    };

    const tryTrigger = (source: 'mount' | 'dom' | 'native') => {
      if (!canAutoPrompt()) return;
      if (checking) {
        if (source !== 'mount') {
          queuedSource = source === 'native' || queuedSource === 'native' ? 'native' : 'dom';
        }
        return;
      }
      const domReady = source === 'native'
        ? typeof document !== 'undefined' && document.visibilityState === 'visible'
        : isAutoBiometricDomForeground();
      if (!domReady) {
        if (source === 'mount') setBiometricBusy(false);
        return;
      }
      if (!inNativeShell() || detectPlatform() !== 'desktop') {
        trigger();
        return;
      }
      checking = true;
      void isNativeDesktopWindowForeground().then((foreground) => {
        checking = false;
        const pending = queuedSource;
        queuedSource = null;
        if (!canAutoPrompt()) return;
        if (foreground) {
          trigger();
          return;
        }
        if (source === 'mount') setBiometricBusy(false);
        if (pending) tryTrigger(pending);
      });
    };

    const onDomForeground = () => tryTrigger('dom');
    const onNativeForeground = () => tryTrigger('native');
    const unsubNative = subscribeNativeWindowFocus(onNativeForeground);
    window.addEventListener('focus', onDomForeground);
    window.addEventListener('pageshow', onDomForeground);
    document.addEventListener('visibilitychange', onDomForeground);
    stopListeners = () => {
      window.removeEventListener('focus', onDomForeground);
      window.removeEventListener('pageshow', onDomForeground);
      document.removeEventListener('visibilitychange', onDomForeground);
      unsubNative?.();
    };

    tryTrigger('mount');
    return () => {
      cancelled = true;
      detach();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function handleBiometric(silent = false) {
    autoTriggered.current = true;
    setBiometricBusy(true);
    setBiometricError(null);
    // The button label doubles as the reason line the OS prompt renders; Android
    // also draws its own cancel button, which is why that label goes too.
    const { phrase, failure } = await unlockWithBiometricDetailed(
      t('lockScreen.unlockWithBiometrics'),
      t('common:actions.cancel'),
    );
    if (phrase) {
      // A wrap belongs to whichever account enrolled it, and a sign-out
      // removes it, so a refusal here means this blob outlived its account.
      if (!(await onUnlockRef.current(phrase))) {
        setBiometricError(t('pinRecovery.wrongPhrase'));
        setBiometricBusy(false);
      }
    } else {
      // A passed prompt whose key opened nothing is said even on the automatic
      // first try: the PIN, the passcode or the phrase is the way in, and
      // pressing the button again cannot help. A cancel says nothing then.
      // A hardware key the OS destroyed never comes back: the button goes, and
      // the line says biometric unlock must be set up again. The doors below
      // stay. Spec: docs/internal/plans/biometric-key-binding.md (D6)
      if (failure === 'gone') {
        setBiometricAvailable(false);
        setBiometricError(t('lockScreen.biometricGone'));
      } else if (failure === 'unopened') {
        setBiometricError(t('lockScreen.biometricUnopened'));
      } else if (!silent) {
        setBiometricError(t('lockScreen.biometricFailed'));
      }
      setBiometricBusy(false);
    }
  }

  // The local unlock already succeeded; the account sign-in is in
  // flight or failed. Replaces every view - there is nothing else to
  // do here until the sign-in lands or the user retries.
  if (signInState !== 'idle') {
    return (
      <LockShell scrollResetKey={`signin:${signInState}`}>
        <div className="space-y-4 text-center">
          {signInState === 'busy' ? (
            <div className="flex justify-center">
              <StatusLine busy>{t('lockScreen.signingIn')}</StatusLine>
            </div>
          ) : (
            <>
              <Callout tone="danger" className="text-start">
                {t('lockScreen.signInFailed')}
              </Callout>
              <Button action="retry" variant="primary" onClick={onRetrySignIn} className="w-full">
                {t('lockScreen.retrySignIn')}
              </Button>
            </>
          )}
        </div>
      </LockShell>
    );
  }

  if (view === 'phrase' || view === 'recover') {
    return (
      <LockShell scrollResetKey={view}>
        <PhraseUnlock
          kind={kind}
          recover={view === 'recover'}
          onUnlock={onUnlock}
          onBack={() => setView('main')}
        />
      </LockShell>
    );
  }

  return (
    <LockShell scrollResetKey="main">
      <div className="space-y-6 text-center">
        <LockLines />

        <div>
          <h1 className="text-heading font-semibold text-pn">
            <Trans
              i18nKey="security:lockScreen.unlockApp"
              components={{ brand: <Brand /> }}
            />
          </h1>
          <p className="text-body text-pn-muted mt-1">
            {kind === 'passcode'
              ? biometricAvailable ? t('lockScreen.subtitleWithBioPasscode') : t('lockScreen.subtitleNoBioPasscode')
              : biometricAvailable ? t('lockScreen.subtitleWithBio') : t('lockScreen.subtitleNoBio')}
          </p>
        </div>

        {biometricError && (
          <p className="text-body text-danger">{biometricError}</p>
        )}

        <div className="space-y-3">
          <div className="space-y-3">
          {biometricAvailable && (
            // When biometrics is the only door, focus it so Enter starts it
            // without a mouse (GitHub #395 thread). When a PIN or passcode
            // field is also shown, the secret field stays active so users can
            // start typing right away once no biometric prompt is running
            // (GitHub #1064).
            <Button
              autoFocus={!pinAvailable}
              variant="primary"
              icon={<Fingerprint aria-hidden="true" className="shrink-0" />}
              onClick={() => void handleBiometric(false)}
              disabled={biometricBusy}
              className="w-full"
            >
              {biometricBusy ? t('lockScreen.verifying') : t('lockScreen.unlockWithBiometrics')}
            </Button>
          )}

          {/* The secret's own field, straight on the screen: four boxes for
              a PIN, one field for a passcode (GitHub #594 thread). */}
          {pinAvailable && (
            <PinUnlock
              key={kind}
              kind={kind}
              active={!biometricBusy}
              quiet={biometricAvailable}
              onUnlock={onUnlock}
              onVerified={byHash ? onPinVerified : undefined}
              onSecretInput={() => { autoTriggered.current = true; }}
              onExhausted={() => openView('recover')}
              onForgotPin={() => openView('recover')}
              onWrapUpgraded={onWrapUpgraded}
              onPendingPhraseChange={onPendingPhraseChange}
              onDuress={onDuress}
            />
          )}
          </div>

          <button
            type="button"
            onClick={() => openView('phrase')}
            className="w-full inline-flex items-center justify-center gap-1 text-body text-pn-muted hover:text-pn hover:underline py-2 transition"
          >
            {t('lockScreen.signInWithPhrase')}
            <ArrowRight aria-hidden="true" className="shrink-0" />
          </button>

        </div>
      </div>
    </LockShell>
  );
}

// ── The typewriter lines ────────────────────────────────────────

/** This device's choice, read once per lock screen. Not synced: a person may
 *  want the lines on a laptop and still on a phone. */
const LINES_PAUSED_KEY = 'privacynotes.lockLinesPaused';

/**
 * The loading screen's typewriter lines as the screen's opener, above the title,
 * so the lock screen is not a bare form (owner, 2026-10-22, variant C1 of the
 * mockups). The line is centered; the pause button sits in the middle of a
 * short divider under it, so it never moves while the line types. A pause
 * shows the whole line and stops.
 */
function LockLines() {
  const { t } = useTranslation('common');
  const [paused, setPaused] = useState(() => linesStartPaused(LINES_PAUSED_KEY));
  function toggle() {
    const next = !paused;
    setPaused(next);
    try {
      localStorage.setItem(LINES_PAUSED_KEY, next ? '1' : '0');
    } catch {
      /* the choice holds for this screen only */
    }
  }
  return (
    <div className="space-y-3">
      {/* Wider than the column (up to the screen, centered), so a long line
          fits on one row on a desktop; and two rows tall with the line at the
          bottom, so a line that still wraps (a phone, a long language) grows
          upward and nothing below it moves. */}
      <div className="relative left-1/2 flex min-h-10 w-[calc(100vw-3rem)] max-w-xl -translate-x-1/2 items-end justify-center">
        {/* A person typing, not the loading screen's machine: calmer, and it
            does not pull the eye from the PIN. Every line once, then the
            last one stays: a lock screen up all night must not animate all
            night (issue #643). */}
        <TypewriterRotation paused={paused} human once />
      </div>
      <div className="mx-auto flex w-32 items-center gap-2">
        <span className="h-px flex-1 bg-divider" />
        <IconButton
          label={paused ? t('loading.play') : t('loading.pause')}
          aria-pressed={paused}
          onMouseDown={(e) => e.preventDefault()}
          onClick={toggle}
          className="!h-7 !w-7 !rounded-full border border-divider bg-surface-1"
        >
          {paused ? <Play aria-hidden="true" /> : <Pause aria-hidden="true" />}
        </IconButton>
        <span className="h-px flex-1 bg-divider" />
      </div>
    </div>
  );
}

// ── Lock screen shell ───────────────────────────────────────────

function LockShell({
  scrollResetKey,
  children,
}: {
  scrollResetKey?: string;
  children: React.ReactNode;
}) {
  useKeyboardOpen();
  const scrollRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (scrollRef.current) scrollRef.current.scrollTop = 0;
  }, [scrollResetKey]);
  const heightClass = keyboardViewportHeightClass();
  return (
    <div className="fixed inset-0 z-[90] bg-surface-2">
      {IS_MAC_TITLEBAR && <div {...MAC_DRAG_PROPS} className="fixed top-0 inset-x-0 h-14 z-10" />}
      <div
        ref={scrollRef}
        className={`${heightClass} overflow-y-auto overflow-x-hidden flex flex-col pt-[calc(var(--pn-safe-top)+1.5rem)] pb-[calc(var(--pn-safe-bottom)+1.5rem)] pl-[calc(var(--pn-safe-left,0px)+1.5rem)] pr-[calc(var(--pn-safe-right,0px)+1.5rem)]`} /* rtl-ok: physical hardware safe-area insets */
      >
        <div className="m-auto shrink-0 w-full max-w-sm">{children}</div>
      </div>
    </div>
  );
}

// ── PIN unlock sub-view ─────────────────────────────────────────

/**
 * Subscribe to native desktop/mobile window activation in Tauri so clicking
 * the taskbar/Dock/tray icon or restoring from hidden always refocuses the PIN
 * field even when a webview skips a redundant DOM `focus` event (GitHub #1064).
 */
function subscribeNativeWindowFocus(focus: () => void): (() => void) | undefined {
  if (!inNativeShell()) return undefined;
  let cancelled = false;
  const cleanups: Array<() => void> = [];
  const register = (promise: Promise<() => void>) => {
    void promise
      .then((unlisten) => {
        if (cancelled) unlisten();
        else cleanups.push(unlisten);
      })
      .catch(() => {});
  };
  register(
    import('@tauri-apps/api/window').then(({ getCurrentWindow }) =>
      getCurrentWindow().onFocusChanged(({ payload }) => {
        if (payload) focus();
      }),
    ),
  );
  register(
    import('@tauri-apps/api/event').then(({ listen }) =>
      listen<boolean>('pn-tray', (e) => {
        if (!e.payload) focus();
      }),
    ),
  );
  return () => {
    cancelled = true;
    for (const unlisten of cleanups.splice(0)) unlisten();
  };
}

function PinUnlock({
  kind,
  active,
  quiet,
  onUnlock,
  onVerified,
  onSecretInput,
  onExhausted,
  onForgotPin,
  onWrapUpgraded,
  onPendingPhraseChange,
  onDuress,
}: {
  kind: SecretKind;
  /** True while no biometric prompt is running, so the secret field stays active. */
  active: boolean;
  /** The fingerprint button above is the filled one; Unlock is outlined. */
  quiet: boolean;
  onUnlock: (phrase: string) => Promise<boolean>;
  /** Set when there is no wrap: the secret is checked against its hash. */
  onVerified?: () => void;
  /** Called once the user starts entering a PIN/passcode, canceling deferred auto-biometric. */
  onSecretInput?: () => void;
  onExhausted: () => void;
  onForgotPin: () => void;
  onWrapUpgraded?: (blob: PinWrapBlob, replaced: ReplacedPinWrap) => void;
  onPendingPhraseChange?: (pin: string) => Promise<string | null>;
  onDuress?: () => Promise<boolean | void>;
}) {
  const { t } = useTranslation('security');
  // The key store did not open this device's sealed wrap (pinWrapSeal.ts).
  const [keyUnavailable, setKeyUnavailable] = useState(false);
  const [value, setValue] = useState('');
  const valueRef = useRef(value);
  valueRef.current = value;
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // Lockout state is owned by pin.ts (localStorage-backed, shared with
  // ProtectedNoteGate's PIN paths). We just mirror it for rendering.
  const [lockout, setLockout] = useState(() => getPinLockoutState());
  const inputRef = useRef<PinInputHandle>(null);
  const alive = useRef(false);
  useEffect(() => {
    alive.current = true;
    return () => { alive.current = false; };
  }, []);

  const nativeKeyboardActive = useKeepSecretFocused({
    enabled: active && !busy && !lockout.locked,
    nativeKeyboard: active && !lockout.locked,
    kind,
    inputRef,
    valueRef,
    onChange: (v) => {
      if (v.length > 0) onSecretInput?.();
      setValue(v);
      setError(null);
    },
    onComplete: (v) => void submit(v),
    onExternalActivate: subscribeNativeWindowFocus,
  });

  // Countdown timer while locked.
  useEffect(() => {
    if (!lockout.locked) return;
    const id = setInterval(() => {
      const state = getPinLockoutState();
      setLockout(state);
      if (!state.locked) setError(null);
    }, 1000);
    return () => clearInterval(id);
  }, [lockout.locked]);

  async function submit(pin: string) {
    if (!secretReady(kind, pin) || busy) return;
    // The counter is shared by every PIN surface, so it is read at submit and
    // not only from the state this view mounted with.
    const current = getPinLockoutState();
    if (current.locked) {
      setLockout(current);
      setError(t('lockScreen.tooManyAttempts', { seconds: current.secondsLeft }));
      return;
    }

    setBusy(true);
    setError(null);

    if (onVerified) {
      const checked = onDuress
        ? await verifyWithDuress(pin, () => verifyPin(pin))
        : { duress: false as const, main: await verifyPin(pin) };
      if (checked.duress) {
        if ((await onDuress!()) !== false) {
          clearPinFailures();
          return;
        }
      } else if (checked.main.valid) {
        if (!alive.current) return;
        clearPinFailures();
        void import('./phoneFillCopy').then((m) => m.stageUnlockedPinForFill(pin)).catch(() => {});
        onVerified();
        return;
      }
      failed();
      if (alive.current) setBusy(false);
      return;
    }

    const stamp = pinWrapStamp();
    const checked = onDuress
      ? await verifyWithDuress(pin, () => unwrapPhraseWithPin(pin, onWrapUpgraded), { sequential: isLinuxNative() })
      : { duress: false as const, main: await unwrapPhraseWithPin(pin, onWrapUpgraded) };
    if (checked.duress) {
      if ((await onDuress!()) !== false) {
        clearPinFailures();
        return;
      }
      failed();
      if (alive.current) setBusy(false);
      return;
    }
    let phrase = checked.main;
    // The wrap was replaced during the derivation (another tab changed the
    // secret): the answer opens nothing and counts for nothing.
    if (pinWrapStamp() !== stamp) {
      if (alive.current) {
        setBusy(false);
        setValue('');
        inputRef.current?.clear();
      }
      return;
    }
    // The wrap is sealed under the device key and the key store did not open
    // it: no wrong PIN, so nothing counts and no lockout starts. The phrase
    // button below is the way in, never the reset, which clears the PIN on
    // every device. A dismissed keyring dialog can be tried again.
    // Spec: docs/internal/plans/pin-wrap-hardening.md (section 5.4, C2-1)
    if (phrase === 'keyring-cancelled' || phrase === 'device-key-unavailable') {
      if (!alive.current) return;
      setKeyUnavailable(phrase === 'device-key-unavailable');
      setError(t(phrase === 'keyring-cancelled' ? 'lockScreen.keyringCancelled' : 'lockScreen.deviceKeyUnavailable'));
      setValue('');
      inputRef.current?.clear();
      setBusy(false);
      return;
    }
    // Count a wrong PIN even if the view unmounted mid-derivation so closing
    // the screen cannot sidestep the shared lockout counter.
    if (!phrase) {
      failed();
      if (alive.current) setBusy(false);
      return;
    }
    if (!alive.current) return;
    // A phrase change this device sent and did not finish: once the server
    // confirms it landed, the new phrase is the one to sign in with.
    if (onPendingPhraseChange && hasPendingPhraseChange()) {
      const changed = await onPendingPhraseChange(pin).catch(() => null);
      if (changed) phrase = changed;
    }
    if (!alive.current) return;
    // The PIN was right for the blob, whatever the blob turns out to hold,
    // so the backoff it earned is spent either way.
    clearPinFailures();
    if (!(await onUnlock(phrase))) {
      setError(t('pinRecovery.wrongPhrase'));
      setValue('');
      inputRef.current?.clear();
    } else {
      // The PIN just opened its wrap for this account: a browser presence
      // gate beside it goes, with a banner (#842 B).
      dropPresenceGateBesidePin();
      void import('./phoneFillCopy').then((m) => m.stageUnlockedPinForFill(pin)).catch(() => {});
      // The wrap and the cached hash can come from different writes, so a
      // legacy hash is checked against this PIN before a rehash is held.
      // Spec: docs/internal/plans/pin-wrap-hardening.md (section 3)
      if (pinHashIsLegacy()) void verifyPin(pin).catch(() => { /* the next check tries again */ });
    }
    if (alive.current) setBusy(false);
  }

  /** A wrong secret, by either check: one count on the shared lockout. */
  function failed() {
    const state = recordPinFailure();
    if (!alive.current) return;
    setLockout(state);
    if (state.attempts >= HARD_EXHAUSTION_THRESHOLD) {
      // Don't make the user wait through 240s+ backoff - drop them
      // into phrase entry directly.
      onExhausted();
      return;
    }
    setError(state.locked
      ? t('lockScreen.tooManyAttempts', { seconds: state.secondsLeft })
      : kind === 'passcode' ? t('lockScreen.incorrectPasscodeRetry') : t('lockScreen.incorrectPinRetry'));
    setValue('');
    inputRef.current?.clear();
  }

  return (
    <div className="space-y-3">
      <div className="space-y-3">
      <SecretInput
        kind={kind}
        ref={inputRef}
        value={value}
        onChange={(v) => {
          if (v.length > 0) onSecretInput?.();
          setValue(v);
          setError(null);
        }}
        onComplete={(v) => void submit(v)}
        autoFocus={active}
        nativeFocused={nativeKeyboardActive}
        fill
        disabled={busy || lockout.locked}
      />

      {error && (
        <p className="text-body text-danger text-center">{error}</p>
      )}

        <Button
          variant={quiet ? 'secondary' : 'primary'}
          icon={<LockKeyOpen aria-hidden="true" className="shrink-0" />}
          onClick={() => void submit(value)}
          disabled={!secretReady(kind, value) || busy || lockout.locked}
          className="w-full"
        >
          {busy ? t('lockScreen.checking') : t(kind === 'pin' ? 'lockScreen.unlockWithPin' : 'lockScreen.unlockWithPasscode')}
        </Button>
      </div>

      {/* A link with a trailing arrow (owner's pick of four, 2026-10-22): it
          names where it goes, the reset view, by that view's own title. Not
          while the device cannot open its lock: the secret is right there,
          and the reset would clear it on every device. */}
      {!keyUnavailable && <button
        type="button"
        onClick={onForgotPin}
        className="w-full inline-flex items-center justify-center gap-1 text-body text-accent hover:underline py-1 transition"
      >
        {kind === 'passcode' ? t('pinRecovery.titlePasscode') : t('pinRecovery.title')}
        <ArrowRight aria-hidden="true" className="shrink-0" />
      </button>}
    </div>
  );
}

// ── Phrase re-entry sub-view ────────────────────────────────────

function PhraseUnlock({
  kind,
  onUnlock,
  onBack,
  recover = false,
}: {
  kind: SecretKind;
  onUnlock: (phrase: string, recover?: boolean) => Promise<boolean>;
  onBack: () => void;
  /** Came from "Forgot your PIN?", so the unlock also clears the PIN. */
  recover?: boolean;
}) {
  const { t } = useTranslation('security');
  const [input, setInput] = useState('');
  const [error, setError] = useState<string | null>(null);

  async function handleSubmit() {
    const trimmed = input.trim().toLowerCase();
    if (!isValidPhrase(trimmed)) {
      setError(t('auth:importPhrase.invalidPhrase'));
      return;
    }
    // Two different refusals, and they must not share a line. The checksum
    // above is about the words; this one is about whose they are, and the
    // words can be flawless and still belong elsewhere.
    if (!(await onUnlock(trimmed, recover))) {
      setError(t('pinRecovery.wrongPhrase'));
    }
  }

  return (
    <GateCard
      maxWidth="max-w-sm"
      icon={<Key aria-hidden="true" />}
      title={
        !recover
          ? t('lockScreen.recoveryPhrase')
          : kind === 'passcode' ? t('pinRecovery.titlePasscode') : t('pinRecovery.title')
      }
      subtitle={
        !recover
          ? t('lockScreen.recoveryPhraseSubtitle')
          : kind === 'passcode' ? t('pinRecovery.lockIntroPasscode') : t('pinRecovery.lockIntro')
      }
    >
      <PhraseInput
        value={input}
        onChange={(next) => {
          setInput(next);
          setError(null);
        }}
        placeholder={t('auth:importPhrase.placeholder')}
        autoFocus
      />

      {error && (
        <p className="text-body text-danger">{error}</p>
      )}

      <ButtonRow>
        <Button action="cancel" onClick={onBack} className="w-full" />
        <Button
          variant="primary"
          icon={<LockKeyOpen aria-hidden="true" className="shrink-0" />}
          onClick={() => void handleSubmit()}
          disabled={!input.trim()}
          className="w-full"
        >
          {/* "Unlock" in both views: the title and the line above already
              say that a reset also clears the PIN. */}
          {t('lockScreen.unlock')}
        </Button>
      </ButtonRow>
    </GateCard>
  );
}
