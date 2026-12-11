import { useTranslation } from 'react-i18next';
import type { Dispatch, RefObject, SetStateAction } from 'react';
import { ArrowUpRight, X } from '../icons';
import { LogoIcon } from '../LogoIcon';
import { Brand } from '../Brand';
import { LanguageMenu } from '../LanguageMenu';
import { LanguageSuggest } from '../LanguageSuggest';
import { HeaderRail, NavMeasurer, OverlayRows } from '../LandingNav';
import type { NavItem, NavMode } from '../LandingNav';
import { demoHref } from '../siteLinks';
import { ThemeToggle } from './shared';

export function LandingHeader({
  headerRef,
  brandRef,
  measurerRef,
  navMode,
  navItems,
  navOpen,
  setNavOpen,
  pastHero,
  onOpenAuth,
  onGoToSection,
}: {
  headerRef: RefObject<HTMLElement | null>;
  brandRef: RefObject<HTMLDivElement | null>;
  measurerRef: RefObject<HTMLDivElement | null>;
  navMode: NavMode;
  navItems: NavItem[];
  navOpen: boolean;
  setNavOpen: Dispatch<SetStateAction<boolean>>;
  pastHero: boolean;
  onOpenAuth: (intent: 'create' | 'login') => void;
  onGoToSection: (id: string) => void;
}) {
  const { t } = useTranslation('landing');
  return (
    <>
    {/* Top padding grows at lg, where the poster-sized brand wants the
        air; below lg it was dead space above the brand. */}
    <div className="relative mx-auto max-w-5xl xl:max-w-7xl px-5 sm:px-8 pt-[calc(var(--pn-safe-top)+0.75rem)] sm:pt-6 lg:pt-14">
      {/* The language picker lives in the header rail at every width;
          this row only carries the language suggestion, and has no margin
          of its own, so it takes no height when there is none. */}
      <div className="flex items-center justify-end gap-2">
        <LanguageSuggest className="mb-3 sm:mb-4" />
      </div>
      {/* Top brand row. Mirrored in plain HTML+CSS by landingHeader() in
          ../landing-pages.ts for the static SEO landing pages (same deal as
          SiteFooter.tsx / static-page-chrome.ts): presentation cannot be
          shared because the static pages ship no React/Tailwind and the two
          auth buttons here are JS - change the structure, links or CTAs
          here and update the twin in the same commit. */}
      <header ref={headerRef} className="relative flex items-center justify-between gap-x-3 sm:gap-x-6 mb-10 sm:mb-16">
        {/* Below lg the brand steps down a size (at sm or md it squeezed the
            demo out of the rail on the way up). min-w-0 + truncate are
            the backstop only: useNavMode picks a rail that fits beside
            the brand at its full width, so the name is never cut. */}
        <div ref={brandRef} className="flex min-w-0 items-center gap-2 lg:gap-3">
          <LogoIcon size={64} className="shrink-0 text-accent w-8 h-8 lg:w-16 lg:h-16" />
          <h1 className="truncate text-heading lg:text-display-4 tracking-tight">
            <Brand />
          </h1>
        </div>
        {/* The rail, in the widest mode that fits (LandingNav.tsx): every
            section, then Explore folding all but Downloads and Help, then
            all but Downloads, then the hamburger. Measured per locale and window, not by
            breakpoint. There is no Log in button: the App pill opens the
            same auth card, and the hero microcopy keeps an explicit
            log-in link. */}
        <div className="shrink-0">
          <HeaderRail mode={navMode} items={navItems} themeToggle={<ThemeToggle rail />} onApp={() => onOpenAuth('create')} onMenu={() => setNavOpen(true)} menuOpen={navOpen} />
        </div>
        <NavMeasurer measurerRef={measurerRef} items={navItems} themeToggle={<ThemeToggle rail />} onApp={() => {}} onMenu={() => {}} menuOpen={false} />
      </header>

      {/* Nav overlay: opened by the rail's hamburger modes, the only
          path to the sections there. Every row, flat, no Explore step. */}
      {navOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={t('header.menuLabel')}
          className="fixed inset-0 z-[70] overflow-y-auto bg-[var(--wl-bg)]"
        >
          <div className="mx-auto flex min-h-full max-w-5xl flex-col px-3 sm:px-8 pt-[calc(var(--pn-safe-top)+0.75rem)] pb-10">
            <div className="mb-10 flex items-center justify-between">
              <div className="flex items-center gap-2.5">
                <LogoIcon size={40} className="text-accent" />
                <span className="text-display tracking-tight text-[var(--wl-ink)]">
                  <Brand />
                </span>
              </div>
              <button
                type="button"
                onClick={() => setNavOpen(false)}
                aria-label={t('header.closeMenu')}
                className="inline-flex h-10 w-10 cursor-pointer items-center justify-center rounded-full border-[1.5px] border-[var(--wl-ink)] text-[var(--wl-ink)]"
              >
                <X size={20} />
              </button>
            </div>
            <nav className="flex flex-col text-display-3 font-black tracking-tight text-[var(--wl-ink)]">
              <OverlayRows items={navItems} onSection={onGoToSection} />
            </nav>
            <div className="mt-auto space-y-3 pt-10">
              {/* One auth button, not a create/log-in pair: the auth card
                  behind it is one unified flow, so a second button was a
                  choice with no consequence. Same story as the header's
                  App pill. */}
              <button
                type="button"
                onClick={() => { setNavOpen(false); onOpenAuth('create'); }}
                className="pn-fx-conic-btn cursor-pointer w-full rounded-full bg-[var(--wl-ink)] py-3.5 text-title font-bold text-[var(--wl-bg)]"
              >
                {t('header.openApp')}
              </button>
              <a
                href={demoHref()}
                className="pn-fx-amber flex w-full cursor-pointer items-center justify-center gap-2 rounded-full border-2 border-[var(--wl-amber-border)] py-3 text-title font-bold text-[var(--wl-amber-text)] transition"
              >
                {t('hero.tryDemo')}
                <ArrowUpRight className="shrink-0" aria-hidden="true" />
              </a>
              <div className="flex items-center justify-center gap-3 pt-3">
                <ThemeToggle />
                <LanguageMenu dropUp navigate />
              </div>
            </div>
          </div>
        </div>
      )}
    </div>

    {/* Compact sticky header: keeps nav + the primary CTA reachable on a
        page this tall. Rendered only after the top header scrolls out. */}
    {pastHero && (
      <div className="pn-sticky fixed inset-x-0 top-0 z-50 border-b border-[var(--wl-line)] bg-[var(--wl-bg)]/90 backdrop-blur">
        <div className="mx-auto flex h-14 max-w-5xl xl:max-w-7xl items-center justify-between gap-3 px-5 sm:px-8">
          <button type="button" onClick={() => window.scrollTo({ top: 0 })} className="flex min-w-0 cursor-pointer items-center gap-2">
            <LogoIcon size={28} className="shrink-0 text-accent" />
            <span className="truncate text-title tracking-tight text-[var(--wl-ink)]">
              <Brand />
            </span>
          </button>
          {/* Same rail and the same mode as the top header, so the two
              swap over on scroll without a control appearing or going.
              This brand is far narrower, so the mode that fits above
              fits here too. */}
          <div className="shrink-0">
            <HeaderRail mode={navMode} items={navItems} themeToggle={<ThemeToggle rail />} onApp={() => onOpenAuth('create')} onMenu={() => setNavOpen(true)} menuOpen={navOpen} />
          </div>
        </div>
      </div>
    )}
    </>
  );
}
