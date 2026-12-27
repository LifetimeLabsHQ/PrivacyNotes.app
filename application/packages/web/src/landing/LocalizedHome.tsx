import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { LandingCli } from '../LandingCli';
import { usePriceMath } from '../PriceMath';
import { AnnouncementBanner } from '../AnnouncementBanner';
import { EARLY_PRICE_BANNER_ID, siteDismissedIds, dismissOnSite } from '../announcements';
import { SiteFooter } from '../SiteFooter';
import { hasMenu, useNavItems, useNavMode } from '../LandingNav';
import { useTheme } from '../theme';
import { useProOffer } from '../useProOffer';
import { updateOfferMetadata } from '../proOffer';
import { useLinuxArch, usePlatformVersions } from '../downloadLinks';
import type { LinuxArch } from '../downloadLinks';
import { FX_CSS } from './fxCss';
import { Kicker, MEDS } from './shared';
import type { DoseState } from './shared';
import { LandingHeader } from './LandingHeader';
import { HERO_WORDS, LandingHero } from './LandingHero';
import { LandingPillars } from './LandingPillars';
import { LandingDownloads } from './LandingDownloads';
import { LandingWellness, MONTH_DOSES, MONTH_TAKEN } from './LandingWellness';
import { LandingPriceSection, LandingTrustAndPrivacy, LandingUnderTheHood } from './LandingSecurityAndPrice';
import { EarlyPriceFooterBar, LandingClosing } from './LandingClosing';

export default function LocalizedHome({ openAuth }: { openAuth: (intent: 'create' | 'login') => void }) {
  const { t } = useTranslation('landing');
  // The hero heading's shrink factor, from HeroRotator (1 when it fits).
  const [heroFit, setHeroFit] = useState(1);
  // The noun the hero heading shows, which the small app window follows.
  const [heroWord, setHeroWord] = useState<string>(HERO_WORDS[0]);
  const { web, days: earlyDaysLeft } = useProOffer(false, null);
  const priceMath = usePriceMath(web.usd, web.current, earlyDaysLeft !== null);
  useEffect(() => { if (web.future) updateOfferMetadata(web); }, [web]);
  // Drives the live-demo shot below, which ships as a light and a dark
  // capture. Read here rather than through a CSS class pair so only the
  // one in view downloads; initTheme() paints before React mounts, so the
  // first render already picks the right file and there is no swap.
  const { theme } = useTheme();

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
  const navMode = useNavMode(headerRef, brandRef, measurerRef);
  // The overlay belongs to the hamburger modes; a window widened past them
  // must not leave it open with no button to close it from.
  useEffect(() => {
    if (!hasMenu(navMode)) setNavOpen(false);
  }, [navMode]);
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
    const el = headerRef.current;
    if (!el || typeof IntersectionObserver === 'undefined') return;
    const io = new IntersectionObserver(([entry]) => {
      setPastHero(!entry!.isIntersecting && entry!.boundingClientRect.top < 0);
    });
    io.observe(el);
    return () => io.disconnect();
  }, []);

  const platformVersions = usePlatformVersions(true);
  const section = location.hash.slice(1);
  useEffect(() => {
    // Translated sections are client-rendered, after the initial hash scroll.
    if (!section) return;
    const raf = requestAnimationFrame(() => document.getElementById(section)?.scrollIntoView());
    return () => cancelAnimationFrame(raf);
  }, [section]);

  // Overlay links scroll after the overlay unmounts and its scroll lock
  // lifts; a plain href="#..." would try to jump while the page can't move.
  function goToSection(id: string) {
    setNavOpen(false);
    requestAnimationFrame(() => {
      document.getElementById(id)?.scrollIntoView();
    });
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
            offer={web}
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
