import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { ReactNode } from 'react';
import { LandingCli } from './LandingCli';
import { usePriceMath } from './PriceMath';
import { AnnouncementBanner } from './AnnouncementBanner';
import { EARLY_PRICE_BANNER_ID, siteDismissedIds, dismissOnSite } from './announcements';
import { SiteFooter } from './SiteFooter';
import { hasMenu, useNavItems, useNavMode } from './LandingNav';
import { applyStoredTheme, previewColorTheme, getStoredColorTheme, useTheme } from './theme';
import { isBetaPricing } from './paddle';
import { PRO_PRICE, EARLY_PRICE, earlyPriceDaysLeft } from './pricing';
import { detectPlatform } from './devices';
import { useAuth } from './auth';
import { isDemoMode } from './demo';
import { APP_ORIGIN, isAppHost, isApexHost } from './hosts';
import { openExternal } from './openExternal';
import { useLinuxArch, usePlatformVersions } from './downloadLinks';
import type { LinuxArch } from './downloadLinks';
import { captureSource, withSource } from './campaignSource';
import { marketingHomeHref } from './siteLinks';
import { FX_CSS } from './landing/fxCss';
import { AuthCardShell, Kicker, MEDS } from './landing/shared';
import type { DoseState } from './landing/shared';
import { LandingHeader } from './landing/LandingHeader';
import { HERO_WORDS, LandingHero } from './landing/LandingHero';
import { LandingPillars } from './landing/LandingPillars';
import { LandingDownloads } from './landing/LandingDownloads';
import { LandingWellness, MONTH_DOSES, MONTH_TAKEN } from './landing/LandingWellness';
import { LandingPriceSection, LandingTrustAndPrivacy, LandingUnderTheHood } from './landing/LandingSecurityAndPrice';
import { EarlyPriceFooterBar, LandingClosing } from './landing/LandingClosing';

export { FX_CSS } from './landing/fxCss';

/** Native (Tauri) apps skip the marketing homepage and open on the auth card. */
const IS_DESKTOP = detectPlatform() !== 'web';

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
  const { t } = useTranslation('landing');
  // The hero heading's shrink factor, from HeroRotator (1 when it fits).
  const [heroFit, setHeroFit] = useState(1);
  // The noun the hero heading shows, which the small app window follows.
  const [heroWord, setHeroWord] = useState<string>(HERO_WORDS[0]);
  const priceMath = usePriceMath(isBetaPricing() ? EARLY_PRICE : PRO_PRICE);
  const earlyDaysLeft = isBetaPricing() ? earlyPriceDaysLeft() : null;
  const { auth } = useAuth();
  // Drives the live-demo shot below, which ships as a light and a dark
  // capture. Read here rather than through a CSS class pair so only the
  // one in view downloads; initTheme() paints before React mounts, so the
  // first render already picks the right file and there is no swap.
  const { theme } = useTheme();
  // Native apps and the app host open straight on the auth card: a visitor who
  // reached use.privacynotes.app came for the app, not the pitch, and an apex CTA
  // lands without a marketing flash. Web on the apex starts on the homepage.
  // Apex is marketing-only, a signed-in visitor there sees MoveScreen.
  const [authIntent, setAuthIntent] = useState<'create' | 'login' | null>(
    IS_DESKTOP || isAppHost() ? 'login' : null,
  );

  // Announcement ribbon dismissal: per browser, because the
  // apex visitor has no account. Read synchronously in the initializer so
  // the bar is part of the first paint and never appears after it.
  const [dismissedAnnouncements, setDismissedAnnouncements] =
    useState<string[]>(siteDismissedIds);

  // The Linux download tile is a click-to-reveal disclosure (two Linux formats)
  // rather than a single direct download. Collapsed by default.
  const [linuxOpen, setLinuxOpen] = useState(false);
  const [androidOpen, setAndroidOpen] = useState(false);
  const [doses, setDoses] = useState<DoseState[]>([1, 1, 0, 0]);
  const dosesTaken = doses.filter((d) => d === 1).length;
  const adherencePct = Math.round((MONTH_TAKEN + dosesTaken / MEDS.length) / (MONTH_DOSES.length + 1) * 100);
  const cycleDose = (i: number) => setDoses((prev) => prev.map((d, j) => (j === i ? (((d + 1) % 3) as DoseState) : d)));
  const [pkgOpen, setPkgOpen] = useState(false);

  // Detected architecture first, and the other one behind a toggle. When detection
  // returns null both groups render and the toggle never appears, which is the panel
  // as it was before. `linuxArchShown` drives the artifact rows AND the apt footnote
  // together, so opening the toggle can never leave the two halves disagreeing.
  const linuxArch = useLinuxArch();
  const [linuxOtherArch, setLinuxOtherArch] = useState(false);
  const linuxPrimaryArch: LinuxArch = linuxArch === 'aarch64' ? 'aarch64' : 'x86_64';
  const linuxSecondArch: LinuxArch = linuxArch === 'aarch64' ? 'x86_64' : 'aarch64';
  const linuxArchShown: LinuxArch[] = linuxArch === null || linuxOtherArch
    ? [linuxPrimaryArch, linuxSecondArch]
    : [linuxPrimaryArch];

  // Mobile nav overlay (below lg, where the inline nav links are hidden) and
  // the compact sticky header that appears once the top header scrolls away.
  const [navOpen, setNavOpen] = useState(false);
  const [pastHero, setPastHero] = useState(false);
  const headerRef = useRef<HTMLElement>(null);
  const brandRef = useRef<HTMLDivElement>(null);
  const measurerRef = useRef<HTMLDivElement>(null);
  const navItems = useNavItems();
  const navMode = useNavMode(headerRef, brandRef, measurerRef, !authIntent);
  // The overlay belongs to the hamburger modes; a window widened past them
  // must not leave it open with no button to close it from.
  useEffect(() => {
    if (!hasMenu(navMode)) setNavOpen(false);
  }, [navMode]);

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

  // Mobile nav overlay: lock page scroll while open, close on Escape.
  useEffect(() => {
    if (!navOpen) return;
    const prevOverflow = document.documentElement.style.overflow;
    document.documentElement.style.overflow = 'hidden';
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setNavOpen(false);
    };
    window.addEventListener('keydown', onKey);
    return () => {
      document.documentElement.style.overflow = prevOverflow;
      window.removeEventListener('keydown', onKey);
    };
  }, [navOpen]);

  // Show the sticky bar only after the real header has scrolled off the
  // top, so the two are never on screen together.
  useEffect(() => {
    if (authIntent !== null) return;
    const el = headerRef.current;
    if (!el || typeof IntersectionObserver === 'undefined') return;
    const io = new IntersectionObserver(([entry]) => {
      setPastHero(!entry!.isIntersecting && entry!.boundingClientRect.top < 0);
    });
    io.observe(el);
    return () => io.disconnect();
  }, [authIntent]);

  const platformVersions = usePlatformVersions(!IS_DESKTOP && !isAppHost());

  // Deep links to a section (e.g. /en#downloads from the in-app Downloads
  // button) land at the top on a fresh load: the target is client-rendered,
  // so the browser's initial hash scroll finds nothing. Re-run it once the
  // marketing content is on screen.
  useEffect(() => {
    if (authIntent !== null) return;
    const id = window.location.hash.slice(1);
    if (!id) return;
    const raf = requestAnimationFrame(() => {
      document.getElementById(id)?.scrollIntoView();
    });
    return () => cancelAnimationFrame(raf);
  }, [authIntent]);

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
    // Adapt to the user's system (or stored) light/dark preference the
    // moment they commit to signing up, so the app feels familiar right
    // away. The landing page itself stays forced-light (see Onboarding).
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
    if (isAppHost()) {
      window.location.href = marketingHomeHref();
      return;
    }
    setAuthIntent(null);
    // Back to the marketing page. It follows the stored/system mode like
    // the rest of the app; the header ThemeToggle pins an explicit choice.
    applyStoredTheme();
    window.scrollTo(0, 0);
  }

  // Overlay links scroll after the overlay unmounts and its scroll lock
  // lifts; a plain href="#..." would try to jump while the page can't move.
  function goToSection(id: string) {
    setNavOpen(false);
    requestAnimationFrame(() => {
      document.getElementById(id)?.scrollIntoView();
    });
  }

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

  const showEarlyFooterBar = earlyDaysLeft !== null && !dismissedAnnouncements.includes(EARLY_PRICE_BANNER_ID);

  return (
    <div className={`pn-washi min-h-screen bg-[var(--wl-bg)] text-[var(--wl-ink)] overflow-x-clip${showEarlyFooterBar ? ' pb-16 sm:pb-14' : ''}`}>
      <style>{FX_CSS}</style>

      <AnnouncementBanner
        surface="site"
        dismissedIds={dismissedAnnouncements}
        onDismiss={(id) => {
          dismissOnSite(id);
          setDismissedAnnouncements((prev) => [...prev, id]);
        }}
      />

      <LandingHeader
        headerRef={headerRef}
        brandRef={brandRef}
        measurerRef={measurerRef}
        navMode={navMode}
        navItems={navItems}
        navOpen={navOpen}
        setNavOpen={setNavOpen}
        pastHero={pastHero}
        onOpenAuth={openAuth}
        onGoToSection={goToSection}
      />

      <main>
        <div className="relative mx-auto max-w-5xl px-5 sm:px-8 pb-10 sm:pb-14">
          <LandingHero
            heroFit={heroFit}
            onHeroFit={setHeroFit}
            heroWord={heroWord}
            onHeroWord={setHeroWord}
            theme={theme}
            onOpenAuth={openAuth}
          />
          <LandingPillars />
          <LandingDownloads
            platformVersions={platformVersions}
            linuxOpen={linuxOpen}
            setLinuxOpen={setLinuxOpen}
            androidOpen={androidOpen}
            setAndroidOpen={setAndroidOpen}
            pkgOpen={pkgOpen}
            setPkgOpen={setPkgOpen}
            linuxArch={linuxArch}
            linuxOtherArch={linuxOtherArch}
            setLinuxOtherArch={setLinuxOtherArch}
            linuxSecondArch={linuxSecondArch}
            linuxArchShown={linuxArchShown}
            onOpenAuth={openAuth}
          />
          <LandingUnderTheHood />

        {/* ── The command line pn: a terminal, a phone, three ways in. */}
        <LandingCli kicker={<Kicker className="text-[var(--wl-emerald)]">{t('cli.kicker')}</Kicker>} />

          <LandingWellness
            doses={doses}
            dosesTaken={dosesTaken}
            adherencePct={adherencePct}
            onCycleDose={cycleDose}
          />
          <LandingPriceSection
            priceMath={priceMath}
            earlyDaysLeft={earlyDaysLeft}
            onOpenAuth={openAuth}
          />
          <LandingTrustAndPrivacy />
        </div>

        <LandingClosing onOpenAuth={openAuth} />
      </main>

      <SiteFooter />

      {/* Fixed, dismissable bottom bar: stays clear of the sticky top nav and
          persists dismissal in localStorage (siteDismissedIds). */}
      {showEarlyFooterBar && (
        <EarlyPriceFooterBar
          earlyDaysLeft={earlyDaysLeft}
          onDismiss={() => {
            dismissOnSite(EARLY_PRICE_BANNER_ID);
            setDismissedAnnouncements((prev) =>
              prev.includes(EARLY_PRICE_BANNER_ID) ? prev : [...prev, EARLY_PRICE_BANNER_ID],
            );
          }}
        />
      )}

    </div>
  );
}
