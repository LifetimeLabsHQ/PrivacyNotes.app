import { lazy, Suspense, useEffect, useState, type ReactNode } from 'react';
import { applyStoredTheme, previewColorTheme, getStoredColorTheme } from './theme';
import { detectPlatform } from './devices';
import { useAuth } from './auth';
import { isDemoMode } from './demo';
import { APP_ORIGIN, isAppHost, isApexHost, isBetaHost } from './hosts';
import { openExternal } from './openExternal';
import { captureSource, withSource } from './campaignSource';
import { marketingHomeHref } from './siteLinks';
import { AuthCardShell } from './landing/shared';

export { FX_CSS } from './landing/fxCss';

/** Native (Tauri) apps skip the marketing homepage and open on the auth card. */
const IS_DESKTOP = detectPlatform() !== 'web';

// Keep the React site for the local /old reference and legacy entry points.
const LocalizedHome = lazy(() => import('./landing/LocalizedHome'));

export function LandingPage({
  children,
  onAuthedEnterApp,
  scrollResetKey,
}: {
  children: ReactNode;
  onAuthedEnterApp?: () => void;
  /** Resets the auth shell's scroll position to top when the onboarding step changes. */
  scrollResetKey?: string;
}) {
  const { auth } = useAuth();
  const appEntry =
    isAppHost() ||
    ((import.meta.env.DEV || isBetaHost()) && location.pathname.replace(/\/+$/, '') === '/app');
  const [authIntent, setAuthIntent] = useState<'create' | 'login' | null>(
    IS_DESKTOP || appEntry ? 'login' : null,
  );

  // The homepage and the auth card are brand surfaces designed for the default
  // palette, so force it while this component owns the screen (every platform,
  // since the card is a returning user's first screen) and restore the stored
  // color theme on unmount. previewColorTheme does not persist. Light/dark is
  // not forced: the card follows the stored mode (see openAuth and Onboarding).
  useEffect(() => {
    previewColorTheme('light', 'default');
    previewColorTheme('dark', 'default');
    return () => {
      previewColorTheme('light', getStoredColorTheme('light'));
      previewColorTheme('dark', getStoredColorTheme('dark'));
    };
  }, []);

  // Capture ?ref= (or an allowlisted referring site) into sessionStorage and strip
  // it from the address bar, on the apex and on the app host where the handoff
  // lands. First touch wins, so a re-mount cannot overwrite the arrival.
  // Referrer resolved server-side in the Worker, never sent raw from the browser.
  useEffect(() => {
    captureSource();
  }, []);

  // The marketing and auth pages have no dense editor inputs, so allow pinch-zoom
  // (a locked viewport fails Lighthouse a11y); the restrictive index.html viewport
  // that blocks iOS auto-zoom is restored on unmount. Native apps keep it locked:
  // an unlocked one zooms into the autofocused phrase field on iOS first start.
  useEffect(() => {
    const vp = document.querySelector('meta[name="viewport"]');
    if (!vp || IS_DESKTOP) return;
    const restrictive = vp.getAttribute('content');
    // Keep interactive-widget=resizes-content so Android Chrome still resizes
    // 100dvh when the soft keyboard opens inside AuthCardShell.
    vp.setAttribute('content', 'width=device-width, initial-scale=1, viewport-fit=cover, interactive-widget=resizes-content');
    return () => {
      if (restrictive) vp.setAttribute('content', restrictive);
    };
  }, []);

  // Only the signed-out landing screen can hand the smart root to the
  // static site. App sessions, OAuth callbacks and the demo keep their URL.
  const section = location.hash.slice(1);
  const onSite = !authIntent && !IS_DESKTOP && !isAppHost() && !isDemoMode();
  const siteRoot = onSite && location.pathname === '/' && /^[a-z0-9-]*$/i.test(section) &&
    section !== 'downloads';

  useEffect(() => {
    if (!siteRoot) return;
    let home = '/en';
    try {
      home = marketingHomeHref();
    } catch { /* Storage is optional on a public page. */ }
    location.replace(home + location.search + location.hash);
  }, [siteRoot]);

  function openAuth(intent: 'create' | 'login') {
    // Already signed in (a returning visitor on a locale-slug URL): go straight to
    // the app instead of a redundant sign-in form. Only slug URLs get the handler.
    if (
      onAuthedEnterApp &&
      (auth.status === 'authenticated' || auth.status === 'device_limit_reached')
    ) {
      onAuthedEnterApp();
      return;
    }
    // New sessions belong to the app host: on the apex, hand the visitor to
    // use.privacynotes.app instead of opening the auth card. No intent travels,
    // since one onboarding flow serves create and sign-in. Signed-in visitors,
    // demo, native, localhost and the app host itself keep the in-place paths.
    // No feature flag: rollback means reverting the retirement commit.
    if (
      isApexHost() &&
      !isDemoMode() &&
      detectPlatform() === 'web' &&
      auth.status !== 'authenticated' &&
      auth.status !== 'device_limit_reached'
    ) {
      window.location.href = withSource(APP_ORIGIN);
      return;
    }
    setAuthIntent(intent);
    applyStoredTheme();
    window.scrollTo(0, 0);
  }

  function closeAuth() {
    // App builds strip the marketing assets (pn-strip-marketing-assets in
    // vite.config.ts), so native cannot render the homepage: hand the visitor to
    // the website in the system browser. The header never calls closeAuth on
    // native, so this branch is defense in depth.
    if (IS_DESKTOP) {
      // openExternal keeps the iOS in-app browser sheet behavior in one place.
      openExternal(marketingHomeHref());
      return;
    }
    // The marketing page lives on the apex and worker.ts 301s every other
    // marketing path off this origin, so leave for it in the visitor's language.
    if (appEntry) {
      window.location.href = marketingHomeHref();
      return;
    }
    setAuthIntent(null);
    // Back to the marketing page. It follows the stored/system mode like
    // the rest of the app; the header ThemeToggle pins an explicit choice.
    applyStoredTheme();
    window.scrollTo(0, 0);
  }

  if (siteRoot) return null;
  if (authIntent) {
    // Web only: the header Back (and the logo) exit the auth card to the marketing
    // page. Native has nothing to exit to; each onboarding step past the first
    // carries its own back control inside the card.
    return (
      <AuthCardShell
        headerBack={IS_DESKTOP ? undefined : closeAuth}
        scrollResetKey={scrollResetKey}
      >
        {children}
      </AuthCardShell>
    );
  }

  return (
    <Suspense fallback={null}>
      <LocalizedHome openAuth={openAuth} />
    </Suspense>
  );
}
