import { lazy, Suspense, useEffect, useRef, useState, type ReactNode } from 'react';
import { flushSync } from 'react-dom';
import { useAuth } from './auth';
import { dropPhraseFragment } from './qrSignIn';
import { QrLinkNotice } from './QrLinkNotice';
import { LoadingScreen } from './LoadingScreen';
import { LockScreen } from './LockScreen';
import { OAuthRetryScreen } from './OAuthRetryScreen';
import { VersionUpdateToast } from './VersionUpdateToast';
import { DesktopUpdater, releaseDownloadedUpdate } from './DesktopUpdater';
import { AndroidUpdateToast } from './AndroidUpdateToast';
import { StoreUpdateToast } from './StoreUpdateToast';
import {
  hasBiometricCredential,
  hasPinWrappedPhrase,
  hasStoredPhrase,
  onWrappedBlobChange,
  sealLocalPinWrap,
  type PinWrapBlob,
  type ReplacedPinWrap,
} from './biometric';
import { shouldPromptForAppLock, markAppUnlocked, clearPinUnlock, hasDuressPin, hasPin, holdPinWrapUpgrade } from './pin';
import { executeDuressWipe, setLiveDuressHandle } from './duressWipe';
import { clearPin, phraseMatches } from './pinRecovery';
import { signedOutSince, type SignInStamp } from './liveSignIn';
import { currentOwner, phraseOwnsThisDevice, readOwnerMirror } from './authStorage';
import { phraseSignsFor } from './identity';
import { clearManualLock, lockCurtainIsStale, lockReloadKeptReminders, manualLockArmed, startReLockWatch } from './appReLock';
import { dropPendingTotpAsync as dropPendingTotp, lockReloadHeld, lockReloadsPage, reloadForLock } from './lockReload';
import { exitWritesRun, flushEditorsForExit, tabEditWaits } from './flushStash';
import { keepSentForReload, syncPassRunning } from './sync';
import { startAppIcon } from './appIcon';
import { startTrayMode } from './trayMode';
import { ninjaKeySupported, startNinjaShortcut } from './ninjaShortcut';
import { startNinjaHost } from './ninjaHost';
import { finishLoginStart } from './openAtLogin';
import { applyPrivacyScreen } from './privacyScreen';
import { removedWhileLocked, wipeRemovedWhileLocked } from './lockRemovalCheck';
import { loadLocalSettings, saveLocalSettings } from './userSettings';
import { isTrustedDevice } from './trustStorage';
import { isDemoMode } from './demo';
import { hasLocalOnlyVault, hasUnsyncedLocalVault, isLocalOnly, isUnsyncedLocalVault } from './localOnly';
import { reopenDb } from './db';
import { detectPlatform, isOpenLinkModifier } from './devices';
import { appRootPath, isApexHost, isBetaHost, usesOfficialServer } from './hosts';
import { isTouchPointer } from './useIsMobile';
import { readLinkModifier } from './theme';
import { isComputerBrowser, peekPendingShortcut } from './noteShortcut';
import { peekPendingCollabLink } from './collab/joinLink';
import { handleNativeAnchorClick } from './openExternal';
import { installSoftKeyboardDismiss } from './softKeyboard';
import { localeFromPath } from './localeRoutes';
import { setLanguage } from './languages';
import { applyMarketingSeo } from './seo';
import i18n from './i18n';
import { stopAllJobs } from './plugins/jobs';
import { closePluginSheet } from './plugins/pluginDoors';
import { runLockWipes } from './lockWipe';
import { createBootRoute, prefetchChunk } from './chunkLoad';
import { installVimWipeTriggers } from './vim/vimWipe';

/** Native (Tauri) apps never show the marketing page; see LandingPage. */
const IS_DESKTOP = detectPlatform() !== 'web';

// On the web apex a signed-in straggler gets the MoveScreen instead of
// NotesView; the only way back into NotesView there is the MoveScreen's
// stuck-state escape hatch, so the retirement metric (NotesView-chunk
// fetches on the apex) counts only sessions that cannot move yet.
// Demo (?demo=1) keeps its own behavior.
const APEX_APP_RETIRED =
  isApexHost() && !isDemoMode() && detectPlatform() === 'web';

// True when this page load is an OAuth redirect return: the URL still carries
// a PKCE `?code=` in the query. Every flow is PKCE (auth.tsx), so no token
// arrives in the hash. Captured at module eval, before the callback handler
// strips it. Used to hold the loading screen through callback processing
// instead of flashing the landing page.

const OAUTH_CALLBACK_AT_BOOT =
  typeof window !== 'undefined' &&
  new URLSearchParams(window.location.search).has('code');

// Code-split the two big halves of the app: visitors never parse the
// notes app (TipTap, sync, modals) and returning users never parse the
// marketing page + onboarding flow. Uses createBootRoute instead of React.lazy
// so React 19's 300ms Suspense fallback throttle never stalls a fast local or
// preloaded chunk. vite:preloadError in main.tsx covers stale chunks.
const OnboardingRoute = createBootRoute<{ onAuthedEnterApp?: () => void }>(() =>
  import('./Onboarding').then((m) => m.Onboarding),
);
const NotesViewRoute = createBootRoute(() =>
  import('./NotesView').then((m) => m.NotesView),
);
const Onboarding = OnboardingRoute.View;
const NotesView = NotesViewRoute.View;
// Lazy despite being a small component: it pulls PhraseView -> qrcode.react
// and billing.ts -> paddle.ts into whatever chunk holds it, and the free-tier
// device cap is a state almost no session ever reaches. Rendered inside the
// same <Suspense> as the other two.
const DeviceLimitModal = lazy(() =>
  import('./DeviceLimitModal').then((m) => ({ default: m.DeviceLimitModal })),
);
// The account changed its recovery phrase elsewhere (phrase change, 2.4).
const PhraseReplacedScreen = lazy(() =>
  import('./PhraseReplacedScreen').then((m) => ({ default: m.PhraseReplacedScreen })),
);
const MoveScreen = lazy(() =>
  import('./MoveScreen').then((m) => ({ default: m.MoveScreen })),
);

// Start downloading the chunk this user will need immediately at
// module-eval time, so on a cold cache the fetch overlaps key derivation
// and auth instead of waiting for the first render. The module cache
// dedups this against the lazy() load above. On the retired apex a
// session leads to the MoveScreen, never NotesView - preloading the
// NotesView chunk there would also poison the retirement metric.
if (hasStoredPhrase() || isDemoMode()) {
  if (APEX_APP_RETIRED && !isDemoMode()) {
    void import('./MoveScreen');
  } else {
    void NotesViewRoute.preload();
  }
  // Preload Onboarding when a duress PIN is active so an offline/airplane-mode
  // duress wipe on web lands cleanly on the signed-out screen instead of a
  // missing chunk or browser offline error page.
  if (hasStoredPhrase() && hasDuressPin()) prefetchChunk(() => import('./Onboarding'));
} else {
  void OnboardingRoute.preload();
}

// Loaded only when a shortcut waits for sign-in in a computer browser.
const ShortcutSignInCard = lazy(() => import('./ShortcutOffer').then((m) => ({ default: m.ShortcutSignInCard })));
const CollabInviteSignInCard = lazy(() => import('./ShortcutOffer').then((m) => ({ default: m.CollabInviteSignInCard })));
const CxpSignInNotice = lazy(() => import('./CxpSignInNotice').then((m) => ({ default: m.CxpSignInNotice })));

export default function App() {
  const { auth, supabase, forceSignOut, clearAuthMemoryForDuress, signInWithPhrase, unlockLocally, finishPhraseChangeWithPin } = useAuth();

  useEffect(() => {
    const authed =
      auth.status === 'authenticated'
        ? auth
        : auth.status === 'device_limit_reached'
          ? { pubkey: auth.pubkey, encryptionKey: auth.encryptionKey, signingPrivateKey: auth.signingPrivateKey, fpPepper: auth.fpPepper }
          : auth.status === 'phrase_replaced'
            ? { pubkey: auth.pubkey, encryptionKey: auth.encryptionKey }
            : null;
    setLiveDuressHandle({
      authed,
      owner: authed?.pubkey ?? currentOwner(),
      supabase,
      onWiped: () => {
        unlockPhraseRef.current = null;
        flushSync(() => {
          clearAuthMemoryForDuress();
          setLocked(false);
          setMarketingSlug(null);
          setQrLinkOpened(false);
          setShortcutCardOpen(false);
        });
      },
    });
    return () => {
      setLiveDuressHandle({ authed: null, supabase: null });
    };
  }, [auth, supabase, clearAuthMemoryForDuress]);

  // Explicit per-language marketing URL (/de, /en, ...). Locale slugs are the
  // public marketing site and stay browsable at that URL for everyone -
  // signed-out visitors, crawlers, and signed-in users who open one (e.g. via
  // an in-app "Website" link). Held in state so entering the app can strip the
  // slug without a full reload (which would drop an in-memory, untrusted-device
  // session).
  const [marketingSlug, setMarketingSlug] = useState<string | null>(() =>
    localeFromPath()
  );

  // A fresh sign-in (or vault creation) on a locale-slug page lands in the app
  // at the clean apex URL, carrying the slug's language forward so it survives
  // the dropped slug. Guarded to a genuine sign-in here (no stored session at
  // mount): a returning session that just opens /en stays on the browsable
  // marketing page - that visitor is moved on by the landing CTAs instead (the
  // handler passed to Onboarding below).
  const hadSessionAtMount = useRef(hasStoredPhrase());
  useEffect(() => {
    if (
      marketingSlug &&
      !hadSessionAtMount.current &&
      (auth.status === 'authenticated' ||
        auth.status === 'device_limit_reached')
    ) {
      setLanguage(marketingSlug);
      window.history.replaceState(null, '', appRootPath());
      setMarketingSlug(null);
    }
  }, [marketingSlug, auth.status]);

  useEffect(() => {
    if (
      (auth.status === 'authenticated' || auth.status === 'device_limit_reached') &&
      import.meta.env.DEV &&
      !isBetaHost() &&
      window.location.pathname.replace(/\/+$/, '') === '/app'
    ) {
      window.history.replaceState(null, '', '/');
    }
  }, [auth.status]);

  // Marketing pages own their localized SEO (title, description, canonical,
  // hreflang, html lang); the authenticated app just uses the short brand title.
  useEffect(() => {
    const marketing =
      marketingSlug !== null ||
      (auth.status !== 'authenticated' && auth.status !== 'device_limit_reached');
    if (!marketing) {
      document.title = 'PrivacyNotes';
      return;
    }
    applyMarketingSeo();
    const onChange = () => applyMarketingSeo();
    i18n.on('languageChanged', onChange);
    return () => {
      i18n.off('languageChanged', onChange);
    };
  }, [auth.status, marketingSlug]);

  // External links are dead in the native (Tauri) webview: WKWebView swallows
  // an <a target="_blank"> click, and a same-tab href would replace the app.
  // So native builds intercept them in the capture phase for openExternal.
  useEffect(() => {
    if (!IS_DESKTOP) return;
    const onClick = (e: MouseEvent) => {
      handleNativeAnchorClick(e, {
        isTouch: isTouchPointer(),
        linkModifier: readLinkModifier(),
        isModifier: isOpenLinkModifier(e),
      });
    };
    document.addEventListener('click', onClick, true);
    return () => document.removeEventListener('click', onClick, true);
  }, []);

  // App-wide touch keyboard dismissal: tapping non-interactive whitespace or
  // drag-scrolling outside a focused single-line input folds the soft keyboard
  // consistently across iOS app, iOS Safari, Android app, and Android Chrome.
  useEffect(() => installSoftKeyboardDismiss(), []);

  // Show the loading screen only when there's a stored phrase (a session to
  // restore). The trust flag survives sign-out, so gating on isTrustedDevice()
  // would show it to signed-out users on a previously-trusted device. No
  // artificial minimum display time: the goal is to get off this screen fast.
  const hasSession = hasStoredPhrase();
  // Native apps hold it through the whole auth-resolve window so an incoming
  // OAuth session restore doesn't flash the onboarding auth card. On web an
  // OAuth redirect return (`?code=`) holds it too: otherwise the landing page
  // shows while hydrateFromOAuthSession runs, reads as a failed sign-in, and
  // invites a manual phrase entry that races the pending hydration. A failed
  // code exchange moves past 'loading' (`exchangeAndHydrate` in authOAuth.ts).
  const showLoading =
    auth.status === 'loading' &&
    (hasSession || IS_DESKTOP || OAUTH_CALLBACK_AT_BOOT);

  // ── Lock screen state ─────────────────────────────────────────
  // The lock screen gates the entire app when a wrapped phrase blob exists
  // (biometric or PIN) and either appLockEnabled is true or no phrase is at
  // rest. While the lock is armed the post-unlock sign-in skips the storage
  // persist (signInWithPhrase), so the unlock never writes the phrase to disk.
  const [locked, setLocked] = useState<boolean>(() => {
    const hasWrapped = hasBiometricCredential() || hasPinWrappedPhrase();
    // Locked with the Lock app button and not unlocked since: a reload keeps
    // the lock, also with the app lock off, as long as a door is left (a PIN
    // alone is checked against its hash once the session is up).
    if (manualLockArmed() && (hasWrapped || hasPin())) return true;
    if (!hasWrapped) return false;
    // Wrapped-only state: enabling app lock strips the stored phrase, so after
    // a reload the only path back runs through an unlock, whatever the flag or
    // the re-lock window say. Unlocked, boot finds nothing to restore and lands
    // a healthy account on the signed-out page with no way back in. The flag
    // and the window apply only while a stored phrase exists.
    if (!hasStoredPhrase()) return true;
    const settings = loadLocalSettings();
    if (!settings.appLockEnabled) return false;
    return shouldPromptForAppLock(settings.appLockTimeoutMinutes);
  });

  useEffect(() => {
    const end = () => void dropPendingTotp('signedOut');
    window.addEventListener('pn-sign-in-ended', end);
    return () => window.removeEventListener('pn-sign-in-ended', end);
  }, []);
  useEffect(() => {
    if (!locked && auth.status !== 'loading' && auth.status !== 'authenticated') void dropPendingTotp('signedOut');
  }, [auth.status, locked]);

  useEffect(() => {
    const platform = detectPlatform();
    if ((platform !== 'ios' && platform !== 'android') || isDemoMode()) return;
    let live = true;
    let stopCatalog: (() => void) | undefined;
    let stopWidgets: (() => void) | undefined;
    // Blocked auth states hide vault surfaces even when App Lock is off; exclude
    // 'loading' so a normal cold boot does not wipe valid widgets or catalog.
    const blockedAuth = auth.status === 'phrase_replaced' || auth.status === 'device_limit_reached';
    const hidden = () => locked || blockedAuth || manualLockArmed() || loadLocalSettings().appLockEnabled;
    if (platform === 'ios') void import('./useShareInbox').then(m => {
      if (live) stopCatalog = m.watchShareCatalogClear(hidden);
    }).catch(() => {});
    void import('./mobileWidgets').then(m => {
      if (live) stopWidgets = m.watchWidgetClear(hidden, () => m.isBlockedWidgetAuth(auth.status));
    }).catch(() => {});
    return () => {
      live = false;
      stopCatalog?.();
      stopWidgets?.();
    };
  }, [locked, auth.status]);

  // Push the device-local capture block (and phone app-switcher cover) at boot
  // so native state matches this device's stored switch, off included.
  useEffect(() => {
    applyPrivacyScreen();
  }, []);

  // In the apps a PIN wrap written before the device-key seal moves under it
  // once (pinWrapSeal.ts); every later write seals on its own.
  useEffect(() => {
    void sealLocalPinWrap();
  }, []);

  // Keep running in the tray: push the stored switch to the desktop shell.
  // Ninja from any app: push the key, and answer the box. A start at
  // sign-in shows as Start minimized says (Settings > System).
  useEffect(() => {
    startAppIcon();
    startTrayMode();
    if (ninjaKeySupported()) {
      startNinjaShortcut();
      startNinjaHost();
      finishLoginStart();
    }
  }, []);

  // Re-lock after the idle window the user picked, only while signed in:
  // locking a half-booted session would fight the boot check above.
  // With the app lock armed and no phrase at rest the lock reloads the page
  // (lockReload.ts) after the editors write their last typing while mounted.
  const [lockReloading, setLockReloading] = useState(false);
  const lockReloadSeq = useRef(0);
  // Read during the wait: the unlock's render clears it before the effect
  // below bumps the sequence, so a hold that ends in between reloads nothing.
  const lockedNow = useRef(locked);
  lockedNow.current = locked;
  useEffect(() => {
    if (locked || (auth.status !== 'authenticated' && auth.status !== 'phrase_replaced' && auth.status !== 'device_limit_reached')) return;
    return startReLockWatch((away) => {
      void dropPendingTotp('lock');
      if (!lockReloadsPage()) {
        lockedNow.current = true;
        setLocked(true);
        return;
      }
      flushEditorsForExit();
      const seq = ++lockReloadSeq.current;
      if (!lockReloadHeld()) setLockReloading(true);
      lockedNow.current = true;
      setLocked(true);
      const cancelled = () => lockReloadSeq.current !== seq || !lockedNow.current;
      void reloadForLock({
        saveWaits: () => tabEditWaits() || exitWritesRun(),
        syncRuns: syncPassRunning,
        away,
        cancelled,
        onQuiet: () => setLockReloading(true),
        keep: async () => {
          await releaseDownloadedUpdate();
          await import('./notesView/useReminders').then((m) => m.keepLockedPlan());
          // Last, so a push sent during the steps above is kept too.
          keepSentForReload();
        },
        reload: () => window.location.reload(),
      }).then((reloaded) => {
        // Offline by now, or out of the lock: the lock screen, as a curtain.
        if (!reloaded && !cancelled()) setLockReloading(false);
      });
    });
  }, [locked, auth.status]);
  // Out of the lock (an unlock, a curtain gone stale): a reload the lock had
  // planned is no longer due.
  useEffect(() => {
    if (locked) return;
    lockReloadSeq.current++;
    setLockReloading(false);
  }, [locked]);

  // A plugin's work and its results end when the app locks, and the request
  // of an open sheet goes with them, so no sheet opens again after the unlock.
  useEffect(() => {
    if (locked) {
      stopAllJobs();
      closePluginSheet();
    }
  }, [locked]);

  // Search-by-meaning passages and other session-only caches clear at a lock.
  useEffect(() => {
    if (locked) {
      runLockWipes();
    }
  }, [locked]);

  // The lock screen replaces the notes view and its reminder timer: ring the
  // view's last plan from here while the lock is up. A dynamic
  // import keeps it off the boot path; a plan exists only after the notes
  // view ran, and that view loaded the module already.
  // After a lock's reload the page holds no session and no notes view; the
  // plan that reload kept for this tab rings instead (lockReloadKeptReminders).
  useEffect(() => {
    if (!locked || (auth.status !== 'authenticated' && !lockReloadKeptReminders())) return;
    let stop: (() => void) | null = null;
    let gone = false;
    void import('./notesView/useReminders').then((m) => { if (!gone) stop = m.ringWhileLocked(); });
    return () => { gone = true; stop?.(); };
  }, [locked, auth.status]);

  // A locked app shuts the PIN gate behind it, so the person who unlocks the
  // app next meets the gate again at the first protected note. The manual-lock
  // mark is one key for the whole browser: only a tab that was locked clears
  // it, or a reload of the locked tab opens with no PIN.
  const lockedBefore = useRef(locked);
  // The lock's clearPinUnlock wipes vim's memory too (spec 6.5, "Wiping").
  useEffect(installVimWipeTriggers, []);
  useEffect(() => {
    const leftTheLock = lockedBefore.current && !locked;
    lockedBefore.current = locked;
    if (locked) clearPinUnlock();
    else if (leftTheLock) clearManualLock();
  }, [locked]);

  // A sign-out in another tab signs this one out and removes the wrapped
  // doors. The curtain then has nothing behind it to guard, and its doors no
  // longer open, so it drops to the signed-out screen. That tab announces
  // before it removes the doors, so this asks on the status change and
  // again on the wrap change below.
  const authStatusRef = useRef(auth.status);
  authStatusRef.current = auth.status;
  const forceSignOutRef = useRef(forceSignOut);
  forceSignOutRef.current = forceSignOut;
  useEffect(() => {
    if (locked && lockCurtainIsStale(auth.status)) setLocked(false);
  }, [locked, auth.status]);

  // A device its owner removed wipes while it is locked, when it is online:
  // the notes view and its heartbeat do not run behind the lock, so the lock
  // screen asks once when it comes up and again when the device comes online
  // or back to the screen. The check
  // reads and writes nothing, so it is no activity for the dead man's switch.
  useEffect(() => {
    if (!locked) return;
    let gone = false;
    let wiping = false;
    const check = async () => {
      if (wiping || !(await removedWhileLocked(supabase)) || gone || wiping) return;
      wiping = true;
      const live = authStatusRef.current === 'authenticated';
      await wipeRemovedWhileLocked(live ? () => forceSignOutRef.current('device revoked') : null);
      // The doors are gone with the wipe; a start from nothing shows the
      // signed-out screen.
      if (!live) window.location.reload();
    };
    void check();
    const again = () => { if (document.visibilityState === 'visible') void check(); };
    window.addEventListener('online', again);
    document.addEventListener('visibilitychange', again);
    return () => {
      gone = true;
      window.removeEventListener('online', again);
      document.removeEventListener('visibilitychange', again);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [locked]);

  // Listen for cross-tab changes to wrapped blobs (e.g. biometric
  // disabled in another tab).
  useEffect(() => {
    return onWrappedBlobChange(() => {
      if (lockCurtainIsStale(authStatusRef.current)) {
        setLocked(false);
        return;
      }
      // A sign-out in another tab removes these same wrapped blobs and clears
      // the settings blob, so both unlock branches below would drop a locked,
      // unattended tab into the notes. Only while a stored phrase says this
      // browser is signed in is a blob change a real app-lock config change.
      if (!hasStoredPhrase()) return;
      // A lock the Lock app button armed is not the app lock setting: a
      // change to the wraps does not lift it. Only an unlock does.
      if (manualLockArmed()) return;
      const settings = loadLocalSettings();
      if (!settings.appLockEnabled) {
        setLocked(false);
        return;
      }
      const hasWrapped = hasBiometricCredential() || hasPinWrappedPhrase();
      if (!hasWrapped) setLocked(false);
    });
  }, []);

  // The post-unlock sign-in state, rendered by LockScreen. The lock holds
  // until the sign-in resolves, with a retry: a fire-and-forget sign-in lets a
  // transient failure land a user who just proved their PIN on the signed-out
  // page. The retry holds the phrase only until success, cancel or timeout.
  const [unlockSignIn, setUnlockSignIn] = useState<'idle' | 'busy' | 'error'>('idle');
  const unlockPhraseRef = useRef<{ phrase: string; startedAt?: SignInStamp } | null>(null);
  // Held beside the phrase so the retry button keeps the intent.
  const unlockRecoverRef = useRef(false);

  /**
   * The "Forgot your PIN?" door, run only after the unlock proves the phrase
   * belongs here. NotesView is unmounted while the lock is up, so writing the
   * cache here is what carries the removal to the other devices.
   */
  async function applyPinRecovery(phrase: string) {
    const cleared = await clearPin(loadLocalSettings(), phrase);
    if (cleared) saveLocalSettings(cleared.settings);
    unlockRecoverRef.current = false;
  }

  /**
   * Carry a re-wrapped legacy PIN blob to the account, as the recovery above
   * does. Every device replaces a wrap that differs from the account's, so an
   * upgrade the account never learned of would be undone on the next pass.
   */
  function applyPinWrapUpgrade(blob: PinWrapBlob, replaced: ReplacedPinWrap) {
    // Held, not written: the first settings pass after the unlock that reads
    // the account's row saves it, and only over the wrap that opened
    // (saveHeldPinRehash in pinRecovery.ts). Written here, before any pull,
    // it goes out as a change made on this device, and a cache with no merge
    // base pushes it over a newer secret.
    holdPinWrapUpgrade({ blob, replaced });
  }

  async function runUnlockSignIn(phrase: string, startedAt?: SignInStamp) {
    setUnlockSignIn('busy');
    // No Turnstile widget here, so no captchaToken: if the link-pubkey gate
    // demands one on this rare path, fall through to onboarding, which has it.
    // An unlock is no sign-in made by hand: a device the owner removed is
    // signed out, not brought back (register-device `reactivate`).
    const result = await signInWithPhrase(phrase, isTrustedDevice(), false, undefined, false, startedAt);
    if (result.ok) {
      if (unlockRecoverRef.current) await applyPinRecovery(phrase);
      unlockPhraseRef.current = null;
      setUnlockSignIn('idle');
      setLocked(false);
      return;
    }
    // The account replaced the phrase this lock opened: the person passed
    // the lock, and the screen that asks for the new phrase takes over.
    if (result.phraseReplaced) {
      unlockPhraseRef.current = null;
      setUnlockSignIn('idle');
      setLocked(false);
      return;
    }
    if (result.captchaRequired) {
      unlockPhraseRef.current = null;
      setUnlockSignIn('idle');
      setLocked(false);
      return;
    }
    setUnlockSignIn('error');
  }

  /**
   * Every door on the lock screen lands here. A typed phrase's BIP-39 checksum
   * says only that the words are well formed, never whose they are. Answers
   * false when the phrase does not belong to the session behind the lock.
   */
  async function handleLockScreenUnlock(phrase: string, recover = false, startedAt?: SignInStamp): Promise<boolean> {
    // The lock screen is not a sign-in screen: the phrase must be the one of
    // the account behind the lock, refused before any side effect. A re-lock
    // compares the live phrase; a cold start checks the owner marker, which is
    // load-bearing: the full sign-in below would sign a foreign holder into
    // their own account and the owner-mismatch wipe would take the local vault.
    // A replaced phrase, or a cold start the local check refuses, asks the server.
    const localOnly = (await hasLocalOnlyVault()) || (await hasUnsyncedLocalVault());
    const onlineCheck = !localOnly;
    // At the device limit a pending switch still has the prior account's local doors.
    const retained = auth.status === 'device_limit_reached' && auth.priorOwner;
    const stillRetained = async () => {
      const owner = currentOwner();
      if (owner !== null) return owner === retained;
      const mirror = await readOwnerMirror();
      return (currentOwner() ?? mirror) === retained;
    };
    const belongsHere = retained
      ? await phraseSignsFor(phrase, retained, onlineCheck) && await stillRetained()
      : auth.status === 'authenticated' || auth.status === 'device_limit_reached'
        ? phraseMatches(phrase, auth.phrase)
        : auth.status === 'phrase_replaced' && auth.pubkey !== null
          ? await phraseSignsFor(phrase, auth.pubkey, onlineCheck)
          : await phraseOwnsThisDevice(phrase, onlineCheck);
    if (!belongsHere || (startedAt && signedOutSince(startedAt))) return false;
    markAppUnlocked();
    unlockRecoverRef.current = recover;
    // The curtain was up over the screen of a replaced phrase: lift it, and
    // that screen asks for the new phrase. Opening the vault with the
    // replaced one would only meet the change again.
    if (auth.status === 'phrase_replaced' || auth.status === 'device_limit_reached') {
      setLocked(false);
      return true;
    }
    if (auth.status === 'authenticated') {
      if (recover) await applyPinRecovery(phrase);
      setLocked(false);
      return true;
    }
    // Local-first, as on boot: app lock strips the stored phrase, so a cold
    // start has no session; render the notes already on this disk, then
    // establish the session. A revoked device is still caught by the heartbeat
    // on the first sync, the trade `tryFastBoot` makes on every normal boot.
    if (await unlockLocally(phrase, startedAt)) {
      // Before the sign-in, not after: it reads app lock's armed state to
      // decide whether to write the phrase back at rest, and after a
      // recovery the lock is off and that write is the right one.
      if (recover) await applyPinRecovery(phrase);
      unlockPhraseRef.current = null;
      setUnlockSignIn('idle');
      setLocked(false);
      // Not awaited and not surfaced: the user is in, and sync owns its
      // own error reporting from here. signInWithPhrase skips the phrase
      // persist while the lock is armed, so this cannot write the phrase
      // back to disk and undo the lock. Local-only vaults stay offline.
      if (!localOnly && !isLocalOnly() && !isUnsyncedLocalVault()) {
        void signInWithPhrase(phrase, isTrustedDevice(), false, undefined, false, startedAt);
      }
      return true;
    }
    if (localOnly || isLocalOnly() || isUnsyncedLocalVault()) {
      // Never fall through to network sign-in for a local-only vault: a
      // transient IndexedDB hiccup must not silently register/graduate the
      // vault or strand an offline user on a network error screen. Retry
      // once after reopening Dexie.
      try { await reopenDb(); } catch { /* ignore */ }
      if (await unlockLocally(phrase, startedAt)) {
        if (recover) await applyPinRecovery(phrase);
        unlockPhraseRef.current = null;
        setUnlockSignIn('idle');
        setLocked(false);
        return true;
      }
      return false;
    }
    // Nothing local to render (a wiped or brand-new device), so the
    // network sign-in is the only door.
    unlockPhraseRef.current = { phrase, startedAt };
    void runUnlockSignIn(phrase, startedAt);
    return true;
  }

  // Consume any `#phrase=…` fragment once on mount: it does not sign in.
  // dropPhraseFragment clears it from the address bar and answers true when
  // it held a valid phrase (an old sign-in QR read by a camera app); the
  // sign-in screen then says what the browser history kept. Elsewhere (signed
  // in, locked) it is dropped silently.
  const [qrLinkOpened, setQrLinkOpened] = useState(() => dropPhraseFragment());
  // A signed-in or locked device drops it silently: the notice must not
  // wait for a later sign-out in this tab.
  useEffect(() => {
    if (qrLinkOpened && auth.status === 'authenticated') setQrLinkOpened(false);
  }, [qrLinkOpened, auth.status]);

  // A shortcut that waits for sign-in offers the desktop app first, in a
  // computer browser.
  // Read on every render, so a target the notes view already opened never
  // shows on a later sign-in screen.
  const [shortcutCardOpen, setShortcutCardOpen] = useState(isComputerBrowser);
  const shortcutCard = shortcutCardOpen ? peekPendingShortcut() : null;
  const [collabInviteCardOpen, setCollabInviteCardOpen] = useState(() => !IS_DESKTOP);
  const collabInviteCard = !shortcutCard && collabInviteCardOpen ? peekPendingCollabLink() : null;

  // Retired apex only: the MoveScreen's stuck-state escape hatch. One
  // legacy boot of NotesView so a sync error or conflict can be fixed
  // where the tools live (ConflictModal, push-error banner, and the
  // MoveBanner to try the move again). Session-scoped on purpose - the
  // next visit lands on the MoveScreen again.
  const [legacyNotesOpen, setLegacyNotesOpen] = useState(false);

  // Fallback while a boot route or lazy chunk loads. The typewriter
  // LoadingScreen suits a returning user waiting on NotesView but would flash
  // on the marketing homepage before the hero paints, so it is gated like
  // showLoading and the signed-out marketing path gets a plain splash.
  const suspenseFallback =
    !marketingSlug && (hasSession || IS_DESKTOP || OAUTH_CALLBACK_AT_BOOT) ? (
      <LoadingScreen />
    ) : (
      <div className="min-h-dvh bg-surface-0" />
    );

  // The lock check comes before the loading check so a locked app stays
  // locked during auth restoration. Locale slugs (/en, /de, ...) render no
  // notes, so the lock must not gate them (it would fire a biometric prompt on
  // a plain website visit); entering the app clears the slug first.
  let screen: ReactNode;
  if (marketingSlug) {
    // Locale slug: the public marketing site, browsable in every language by
    // everyone - signed-out visitors, crawlers, and signed-in users who open an
    // in-app "Website" link here. A fresh sign-in strips the slug (effect
    // above); an already-signed-in visitor who taps a landing CTA is sent to
    // the app via onAuthedEnterApp.
    screen = (
      <Onboarding
        fallback={suspenseFallback}
        onAuthedEnterApp={() => {
          window.history.replaceState(null, '', appRootPath());
          setMarketingSlug(null);
        }}
      />
    );
  } else if (locked && lockReloading) {
    // A lock that reloads the page: nothing to read and no door to open while
    // the last save and the sync pass finish.
    screen = <div className="min-h-dvh bg-surface-0" aria-busy="true" />;
  } else if (locked) {
    screen = (
      <LockScreen
        onUnlock={handleLockScreenUnlock}
        // With the session live, the PIN or passcode may lift the screen by its
        // hash, for a device that has a PIN but no wrap (Lock app with the app
        // lock off). The notes are already open behind it; this is the same
        // UI-only gate as the idle re-lock.
        // Over the screen of a replaced phrase too: it opens no notes.
        onPinVerified={auth.status === 'authenticated' || auth.status === 'phrase_replaced' || auth.status === 'device_limit_reached' ? () => { markAppUnlocked(); setLocked(false); } : undefined}
        onWrapUpgraded={applyPinWrapUpgrade}
        onPendingPhraseChange={finishPhraseChangeWithPin}
        onDuress={(ctx) => executeDuressWipe(ctx)}
        signInState={unlockSignIn}
        onCancelSignIn={() => {
          unlockPhraseRef.current = null;
          unlockRecoverRef.current = false;
          setUnlockSignIn('idle');
        }}
        onRetrySignIn={() => {
          if (unlockPhraseRef.current) void runUnlockSignIn(unlockPhraseRef.current.phrase, unlockPhraseRef.current.startedAt);
        }}
      />
    );
  } else if (auth.status === 'oauth_hydrate_failed') {
    // OAuth hydration failed: a loud, retryable error, never a silent
    // fall-through to custody choice (data-orphaning footgun).
    screen = <OAuthRetryScreen trust={auth.trust} />;
  } else if (showLoading || (isDemoMode() && auth.status === 'loading')) {
    // Demo seeds + key derivation happen async on mount; hold the loading
    // screen until authenticated so the landing page never flashes.
    screen = <LoadingScreen />;
  } else if (auth.status === 'onboarding' || auth.status === 'oauth_custody_choice' || (!hasSession && auth.status === 'loading')) {
    // No stored phrase: treat 'loading' as 'onboarding' - show the
    // landing page immediately while Supabase resolves getSession() in
    // the background. The result will be 'onboarding' anyway; no point
    // showing a loading animation.
    screen = (
      <>
        <Onboarding fallback={suspenseFallback} />
        {shortcutCard && !qrLinkOpened && (
          <Suspense fallback={null}>
            <ShortcutSignInCard target={shortcutCard} onSignIn={() => setShortcutCardOpen(false)} />
          </Suspense>
        )}
        {collabInviteCard && !qrLinkOpened && (
          <Suspense fallback={null}>
            <CollabInviteSignInCard link={collabInviteCard} onSignIn={() => setCollabInviteCardOpen(false)} />
          </Suspense>
        )}
        {qrLinkOpened && <QrLinkNotice onClose={() => setQrLinkOpened(false)} />}
        {/* iOS 26: a Credential Exchange import another app handed over
            waits for the sign-in (signed out, not locked, no locale slug). */}
        {detectPlatform() === 'ios' && !isDemoMode() && (
          <Suspense fallback={null}>
            <CxpSignInNotice />
          </Suspense>
        )}
      </>
    );
  } else if (auth.status === 'device_limit_reached') {
    // Free-tier device cap hit - block the whole app until the user
    // either revokes a device or signs out. No notes rendered behind it.
    screen = <DeviceLimitModal />;
  } else if (auth.status === 'phrase_replaced') {
    // The account changed its recovery phrase on another device. No notes
    // rendered behind it and nothing wiped: the screen asks for the new phrase.
    screen = <PhraseReplacedScreen />;
  } else if (APEX_APP_RETIRED && !legacyNotesOpen) {
    // Apex retirement: a signed-in apex session gets the move screen,
    // not the notes app. See the constant above for the full story.
    screen = <MoveScreen onOpenNotes={() => setLegacyNotesOpen(true)} />;
  } else {
    screen = <NotesView fallback={suspenseFallback} />;
  }

  return (
    <>
      <VersionUpdateToast />
      {/* A build that syncs with another server never asks our release host. */}
      {usesOfficialServer() && (
        <>
          <DesktopUpdater />
          <AndroidUpdateToast />
          <StoreUpdateToast />
        </>
      )}
      <Suspense fallback={suspenseFallback}>{screen}</Suspense>
    </>
  );
}
