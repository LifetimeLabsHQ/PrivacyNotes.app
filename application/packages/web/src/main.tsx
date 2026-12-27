import React, { lazy, Suspense, useRef, useState } from 'react';
import ReactDOM from 'react-dom/client';
import App from './App';
import { AuthProvider } from './auth';
import { LoadingScreen } from './LoadingScreen';
import { initTheme, useIconWeight } from './theme';
import { initAppZoom } from './appZoom';
import { initMacTitlebar } from './macTitlebar';
import { initSystemTextSize } from './systemTextSize';
import { canonicalizeDemoUrl, clearFreshDemoCredentials, injectSyncPreconnect, isDemoMode } from './demo';
import { cryptoCheckoutReleased } from './cryptoRelease';
import { dropDoorsLeftBySignOut } from './biometric';
import { logAuthEvent } from './authDiag';
import { isAppHost } from './hosts';
import { LOCALE_TO_SLUG } from './localeRoutes';
import { dropApexPhraseFragment } from './qrSignIn';
import { captureShortcutFromLocation } from './noteShortcut';
import { captureCollabLinkFromLocation } from './collab/joinLink';
import { detectPlatform, isLinuxNative } from './devices';
import { desktopPanel } from './devices/platform';
import { IconDefaults } from './icons';
import { installAndroidBackBridge } from './androidBack';
import { installStrayDropGuard } from './strayDropGuard';
import { installCheckboxConfetti } from './checkboxConfetti';
import { installStatusBarTap } from './statusBarTap';
import { installTouchTooltips } from './touchTooltip';
import { i18nReady } from './i18n';
import { initWriterGenListener, announceSealedWriter } from './writerGen';
import { ROW_TYPE_SEALED_IN_PRODUCTION, SEALED_WRITES_IN_PRODUCTION, setRowTypeSealed, setSealedWrites } from './localSeal';
import { VERSION } from './version';
import { onPreloadError } from './chunkLoad';
import './index.css';

const NATIVE_MOBILE = __PN_BUILD_PLATFORM__ === 'ios' || __PN_BUILD_PLATFORM__ === 'android';
function hasReminderLeftovers(): boolean {
  try {
    return localStorage.getItem('privacynotes.reminderToCancel') !== null;
  } catch {
    return false;
  }
}

initTheme();

// The window's own scale, which the desktop app sets on its webview and
// every other platform ignores. After initTheme() because it is the same
// kind of device-local appearance choice, and it does not paint.
initAppZoom();
initMacTitlebar();
initSystemTextSize();
if (isLinuxNative()) void import('./linuxArabic').then((m) => m.installLinuxArabic());

// Windows omits country flag glyphs from Segoe UI Emoji; load the bundled
// flag-only WOFF2 fallback on Windows only so every other OS pays zero bytes.
if (typeof navigator !== 'undefined' && /\bWindows\b/i.test(navigator.userAgent)) {
  void import('./looks/flagFont').then((m) => m.installWindowsFlagFont());
}

// Android back button entry point - must exist before the first
// back press, even during onboarding (where an unhandled press
// correctly backgrounds the app). Inert on every other platform.
installAndroidBackBridge();

// A file dropped where nothing takes it must not navigate the page away.
// The desktop webviews depend on it - see strayDropGuard.ts.
installStrayDropGuard();

// A ticked task checkbox throws a little confetti. Experimental.
installCheckboxConfetti();

// A tap on the iOS status bar takes the note or list to the top.
// Inert on every other platform.
installStatusBarTap();

// Long-press on touch reveals HoverLabel tooltips above the finger without
// triggering the control (touchTooltip.ts).
installTouchTooltips();

// Off-screen grid tiles skip layout and paint wherever a grid track reads a
// skipped item's intrinsic size. The Linux app's web engine does not read it
// and crushes the grid into slivers, so it never gets the attribute. Set
// before React mounts, so the first grid drawn is already the right one, and
// absent by default, because the plain grid is the state that always works.
if (!isLinuxNative()) document.documentElement.dataset.lazyTiles = 'on';
// WebKitGTK composites backdrop-filter on the CPU whenever DMA-BUF is off
// (NVIDIA, or any software fallback), so sticky blur bars over the editor
// re-blur on every keystroke and scroll. Keep them solid in the Linux
// desktop app; every other platform keeps the blur.
if (isLinuxNative()) document.documentElement.dataset.noBlur = 'on';
// WebKitGTK paints overlay scrollbars above menus and dialogs; the attribute
// swaps them for styled ones (themes-prose-brand.css).
if (isLinuxNative()) document.documentElement.dataset.classicScrollbars = 'on';

// A fresh demo tab session must not inherit the previous visitor's
// demo PIN or app lock - see clearFreshDemoCredentials. Must run
// before React mounts (App.tsx reads the lock state synchronously).
clearFreshDemoCredentials();
canonicalizeDemoUrl();
injectSyncPreconnect();
// A sign-out from a tab on an older bundle can leave a wrapped door this
// bundle knows and that one did not. It goes before App.tsx reads the lock
// state, on proof that this browser is signed out (dropDoorsLeftBySignOut).
if (dropDoorsLeftBySignOut()) logAuthEvent('auth:boot-dropped-signed-out-doors');
// Reminder ids a teardown left unconfirmed when its page reloaded or died:
// cancelled at start, signed in or not, without holding the boot up. Only a
// phone hands reminders to the OS. The key is REMINDER_TO_CANCEL_KEY in
// notesView/useReminders.tsx, read here so a start with nothing to cancel
// loads nothing.
if (NATIVE_MOBILE && hasReminderLeftovers()) {
  void import('./notesView/useReminders').then((m) => m.cancelLeftoverReminders()).catch(() => {});
}
// The decrypted temp file a browser save left when its page ended before the
// timer removed it (saveFile.ts): removed at start, without holding the boot
// up, except the file of a save another tab still runs.
if (typeof navigator !== 'undefined' && typeof navigator.storage?.getDirectory === 'function') {
  void import('./saveFile').then((m) => m.removeDownloadTemps({ keepRunning: true })).catch(() => {});
}
// A reader-release tab reloads once when a sealed-writer tab appears.
initWriterGenListener();
// THE writer switch: with it on, every note-content write is sealed at
// rest and this tab announces itself to retire reader-mode tabs. The
// constant is false in exactly the reader release (read sealed rows,
// write plaintext) - the rollout's release A ships that way.
setSealedWrites(SEALED_WRITES_IN_PRODUCTION);
// The row type inside the seal, off until the release after
// the one that carries its reader.
setRowTypeSealed(ROW_TYPE_SEALED_IN_PRODUCTION);
announceSealedWriter();

// Keep the public demo and the app host out of search results so they do not
// compete with the marketing site (demo.ts, hosts.ts). The robots.txt Disallow
// in worker.ts is the belt, this meta is the suspender.
if (isDemoMode() || isAppHost()) {
  const robots = document.createElement('meta');
  robots.name = 'robots';
  robots.content = 'noindex, nofollow';
  document.head.appendChild(robots);
}

// An old paper QR opened on the apex: the fragment is cleared, the page
// leaves for the app host's sign-in screen with no fragment, and "Scan QR
// with camera" there reads the paper again. Nothing renders here.
const leavingApex = dropApexPhraseFragment();

// A shortcut (`/note#<id>`) waits in this tab for the vault to open, and the
// address goes back to `/` before anything reads the path below.
captureShortcutFromLocation();
captureCollabLinkFromLocation();

// A chunk that fails to load: one reload per tab session picks up a new
// deploy, never offline and never for a prefetch (chunkLoad.tsx).
window.addEventListener('vite:preloadError', onPreloadError);

// Standalone screens live behind their own URL, not a nested route: the
// pathname picks one to lazy-load, so only the notes app enters the default
// bundle. No react-router for a few routes. The admin console is deliberately
// not among them: it is its own app on its own host, so no operator code
// ships to a user.
// Admin panel: dash.privacynotes.app, gated by Cloudflare Access.
const BurnNote = lazy(() => import('./BurnNote'));
const CheckoutLauncher = lazy(() => import('./CheckoutLauncher'));
// The crypto checkout is its own page and its own chunk: it shares no code
// with the Paddle one beyond checkoutParts.tsx (crypto-payments.md, 3d).
const CryptoCheckoutLauncher = lazy(() => import('./CryptoCheckoutLauncher'));
const AboutWindow = lazy(() => import('./AboutWindow'));
const NinjaWindow = lazy(() => import('./NinjaWindow'));
const UiCatalog = lazy(() => import('./ui/Catalog'));
const CollabProtoPage = lazy(() => import('./collab/CollabProtoPage'));
const pathname = window.location.pathname.replace(/\/+$/, '');
// A URL fragment never reaches the Worker. Handle old site bookmarks
// even for a returning visitor who would otherwise open the app at /.
if ((!pathname || Object.values(LOCALE_TO_SLUG).includes(pathname)) && detectPlatform() === 'web' && !isDemoMode()) {
  const followDownloadBookmark = () => {
    if (location.hash === '#downloads') location.replace('/downloads' + location.search);
  };
  followDownloadBookmark();
  window.addEventListener('hashchange', followDownloadBookmark);
}
const isBurnRoute = pathname === '/burn';
const isCheckoutRoute = pathname === '/checkout';
// While the crypto release switch is off, the path opens the normal app.
const isCryptoCheckoutRoute = pathname === '/crypto-checkout' && cryptoCheckoutReleased();
// The UI catalog (every standard part in every state) for sessions and
// reviews, in the demo and in a dev build only.
const isUiCatalog = window.location.hash === '#ui-catalog' && (isDemoMode() || import.meta.env.DEV);
// Dev-only 2-editor live E2EE collab prototype. Dead-code-eliminated in prod builds.
const isCollabProto = import.meta.env.DEV && window.location.hash === '#collab-proto';

// About and the global Ninja hotkey use separate desktop panels without
// an auth provider or app shell.
const panel = desktopPanel();

// Privacy policy and ToS live on lifetimelabs.dev - redirect legacy routes
if (pathname === '/privacy') {
  window.location.replace('https://lifetimelabs.dev/privacy/');
}
if (pathname === '/terms') {
  window.location.replace('https://lifetimelabs.dev/terms/');
}

// ── The screen a failed render leaves behind ──────────────────────
// ENGLISH ONLY, ON PURPOSE: do not translate this screen or route its text
// through i18n, and a locale batch must skip it: a translator call fails
// exactly when the screen is needed. Icons, theme, auth, bugReportUrl.ts and
// stylesheets are out too (inline styles). `pnpm check:house` enforces it.
const ISSUES_URL = 'https://github.com/LifetimeLabsHQ/PrivacyNotes.app/issues';

/** Everything a reporter should hand over, in one selectable block. */
function bootErrorReport(error: Error): string {
  return [
    `PrivacyNotes ${VERSION}`,
    navigator.userAgent,
    `${error.name}: ${error.message}`,
    error.stack ?? '(no stack)',
  ].join('\n');
}

function BootErrorScreen({ error }: { error: Error }) {
  // Asks for light and lands on dark when the platform cannot answer,
  // which is the same way round as the theme module's own resolver.
  const dark =
    typeof window.matchMedia !== 'function' ||
    !window.matchMedia('(prefers-color-scheme: light)').matches;
  const c = dark
    ? { bg: '#171514', card: '#23211E', line: '#403C37', text: '#E4E0D9', dim: '#ABA69E', link: '#96B7FF' }
    : { bg: '#F1F6FE', card: '#FFFFFF', line: '#D4DFEF', text: '#101B2D', dim: '#54637A', link: '#2858D9' };

  const report = bootErrorReport(error);
  const reportRef = useRef<HTMLPreElement>(null);
  const [copyState, setCopyState] = useState<'idle' | 'copied' | 'selected'>('idle');

  const button: React.CSSProperties = {
    font: 'inherit',
    padding: '8px 14px',
    borderRadius: 8,
    border: `1px solid ${c.line}`,
    background: c.card,
    color: c.text,
    cursor: 'pointer',
  };

  async function copy() {
    try {
      await navigator.clipboard.writeText(report);
      setCopyState('copied');
      return;
    } catch {
      // No clipboard, or permission refused. A button that does nothing
      // strands the one person who came here to send us the text, so
      // select the block and let the keyboard finish it.
    }
    const block = reportRef.current;
    if (block) {
      const range = document.createRange();
      range.selectNodeContents(block);
      const selection = window.getSelection();
      selection?.removeAllRanges();
      selection?.addRange(range);
    }
    setCopyState('selected');
  }

  return (
    <div
      style={{
        position: 'fixed',
        inset: 0,
        overflow: 'auto',
        background: c.bg,
        color: c.text,
        fontFamily: 'system-ui, sans-serif',
        fontSize: 15,
        lineHeight: 1.5,
        padding: `calc(24px + var(--pn-safe-top, 0px))
                  calc(24px + var(--pn-safe-right, 0px))
                  calc(24px + var(--pn-safe-bottom, 0px))
                  calc(24px + var(--pn-safe-left, 0px))`,
      }}
    >
      <div style={{ maxWidth: 640, margin: '0 auto' }}>
        <h1 style={{ fontSize: 20, fontWeight: 600, margin: '8px 0 12px' }}>
          PrivacyNotes could not start
        </h1>
        <p style={{ margin: '0 0 16px', color: c.dim }}>
          Something failed while the screen was being drawn. Your notes are
          untouched. Copy the details below into a bug report and we will fix
          it.
        </p>
        <pre
          ref={reportRef}
          style={{
            margin: '0 0 16px',
            padding: 12,
            maxHeight: '40vh',
            overflow: 'auto',
            background: c.card,
            border: `1px solid ${c.line}`,
            borderRadius: 8,
            fontSize: 12,
            whiteSpace: 'pre-wrap',
            wordBreak: 'break-word',
          }}
        >
          {report}
        </pre>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <button type="button" style={button} onClick={copy}>
            {copyState === 'copied'
              ? 'Copied'
              : copyState === 'selected'
                ? 'Selected, now copy it'
                : 'Copy details'}
          </button>
          <button type="button" style={button} onClick={() => window.location.reload()}>
            Reload
          </button>
        </div>
        <p style={{ margin: '16px 0 0', color: c.dim, fontSize: 13 }}>
          Report it at{' '}
          <a href={ISSUES_URL} style={{ color: c.link, wordBreak: 'break-all' }}>
            {ISSUES_URL}
          </a>
        </p>
      </div>
    </div>
  );
}

class BootErrorBoundary extends React.Component<
  { children: React.ReactNode },
  { error: Error | null }
> {
  state: { error: Error | null } = { error: null };

  static getDerivedStateFromError(error: Error) {
    return { error };
  }

  componentDidCatch(error: Error, info: React.ErrorInfo) {
    // The component stack exists here and nowhere else. It reaches a
    // console on the web and in a dev build; the screen carries what a
    // packaged build can hand over instead.
    console.error('[boot] render failed', error, info.componentStack);
  }

  render() {
    const { error } = this.state;
    return error ? <BootErrorScreen error={error} /> : this.props.children;
  }
}
// ── end of the failed-render screen ───────────────────────────────

function ThemedIconDefaults({ children }: { children: React.ReactNode }) {
  const weight = useIconWeight();
  return <IconDefaults weight={weight}>{children}</IconDefaults>;
}

const tree = (
  <React.StrictMode>
    <BootErrorBoundary>
      <ThemedIconDefaults>
        {isCollabProto ? (
          <Suspense fallback={null}>
            <CollabProtoPage />
          </Suspense>
        ) : isUiCatalog ? (
          <Suspense fallback={null}>
            <UiCatalog />
          </Suspense>
        ) : panel === 'about' ? (
          <Suspense fallback={null}>
            <AboutWindow />
          </Suspense>
        ) : panel === 'ninja' ? (
          <Suspense fallback={null}>
            <NinjaWindow />
          </Suspense>
        ) : isBurnRoute ? (
          <Suspense fallback={<LoadingScreen />}>
            <BurnNote />
          </Suspense>
        ) : isCheckoutRoute ? (
          <Suspense fallback={<LoadingScreen />}>
            <CheckoutLauncher />
          </Suspense>
        ) : isCryptoCheckoutRoute ? (
          <Suspense fallback={<LoadingScreen />}>
            <CryptoCheckoutLauncher />
          </Suspense>
        ) : (
          <AuthProvider>
            <App />
          </AuthProvider>
        )}
      </ThemedIconDefaults>
    </BootErrorBoundary>
  </React.StrictMode>
);

// Locale catalogs are lazy (see i18n.ts): English is bundled, any other boot
// locale is fetched. Gate the first render on that fetch so a non-English
// visitor never sees an English frame flash past. `i18nReady` never rejects -
// a failed fetch resolves having kept English - so the app always mounts.
// English visitors resolve on the microtask queue and pay nothing.
void i18nReady.then(() => {
  if (leavingApex) return;
  ReactDOM.createRoot(document.getElementById('root')!).render(tree);
});
