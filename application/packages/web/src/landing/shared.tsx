import { useEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import type { ReactNode } from 'react';
import { ArrowLeft, ArrowUpRight, Moon, Sun } from '../icons';
import { LogoIcon } from '../LogoIcon';
import { Brand } from '../Brand';
import { LanguageMenu } from '../LanguageMenu';
import { useTheme } from '../theme';
import { keyboardViewportHeightClass, useKeyboardOpen } from '../useKeyboardOpen';
import { demoHref } from '../siteLinks';
import { FX_CSS } from './fxCss';

/**
 * The public repository, and the documents that answer "prove it".
 *
 * Every URL below is written out in full rather than built from the repo
 * root, because `pnpm check:docs` finds these links by scanning for the
 * literal `/blob/main/` prefix. It then reads the private source of each
 * document and fails when a heading we link no longer exists. A composed
 * URL would be invisible to it, and a renamed heading is invisible to
 * everyone else: GitHub serves a stale anchor as the top of the page.
 */
export const GITHUB_REPO_URL = 'https://github.com/LifetimeLabsHQ/PrivacyNotes.app';
export const VERIFY_DOC_URL = 'https://github.com/LifetimeLabsHQ/PrivacyNotes.app/blob/main/VERIFY.md';
export const THREAT_MODEL_DOC_URL = 'https://github.com/LifetimeLabsHQ/PrivacyNotes.app/blob/main/THREAT_MODEL.md';
export const SECURITY_DOC_URL = 'https://github.com/LifetimeLabsHQ/PrivacyNotes.app/blob/main/SECURITY.md';
export const CRYPTO_SRC_URL = 'https://github.com/LifetimeLabsHQ/PrivacyNotes.app/blob/main/crypto/crypto.ts';

/* The medication tile and section: a day of plain supplements, catalog keys
   for the names and doses, literal times. Nothing here names a condition:
   a prescription on a homepage says what the reader has. The 28th day of
   the section's month is today, drawn from the capsule's own state. */
export const MEDS = [['08:00', 'med1', 'dose1'], ['13:00', 'med2', 'dose2'], ['20:00', 'med3', 'dose3'], ['22:30', 'med4', 'dose4']] as const;

/* 0 due, 1 taken, 2 skipped; a tap moves a dose one step round. */
export type DoseState = 0 | 1 | 2;

/**
 * Two-state theme switch for the marketing chrome: it flips to the opposite
 * of what is on screen and pins that choice (theme.ts toggle semantics -
 * the same stored mode the app's Appearance pane and the static pages'
 * toggle use). The system preference applies on its own until the first
 * click; there is deliberately no third "system" position here - Auto
 * stays one click away in the app's Appearance pane. The icon shows the
 * mode a click switches TO. Rendered in both swap-over headers (rule: the
 * two headers carry the same controls), in the mobile nav overlay, and on
 * the auth view's header row.
 */
export function ThemeToggle({ compact, rail }: { compact?: boolean; rail?: boolean }) {
  const { t } = useTranslation('landing');
  const { theme, toggle } = useTheme();
  return (
    <button
      type="button"
      onClick={toggle}
      aria-label={t('header.themeToggle')}
      className={rail
        ? 'inline-flex h-[29px] w-[30px] cursor-pointer items-center justify-center rounded-lg transition hover:text-accent'
        : `cursor-pointer inline-flex ${compact ? 'h-9 w-9' : 'h-10 w-10'} items-center justify-center rounded-full border-[1.5px] border-[var(--wl-ink)] text-[var(--wl-ink)] hover:bg-[var(--wl-ink)]/10 transition`}
    >
      {theme === 'dark' ? <Sun size={rail ? 16 : 18} /> : <Moon size={rail ? 16 : 18} />}
    </button>
  );
}

export function Kicker({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <div className={`font-mono text-meta font-semibold uppercase tracking-[0.2em] mb-5 ${className ?? 'text-accent'}`}>
      {'// '}{children}
    </div>
  );
}

/**
 * The page's call to action: create a vault, or try the demo. Each button
 * takes the width of its label on one line, and the second one moves under
 * the first when the two do not fit side by side (a narrow phone, a long
 * translation); on its own line a button fills the row. A fixed two-column
 * grid broke both labels over two lines at 320 px. `onSlab` turns the ink
 * button light for the dark box of the price section.
 */
export function CtaPair({ label, onCreate, className, onSlab }: { label: string; onCreate: () => void; className?: string; onSlab?: boolean }) {
  const { t } = useTranslation('landing');
  return (
    <div className={`flex flex-wrap items-center gap-2 sm:gap-3 ${className ?? ''}`}>
      <button
        type="button"
        onClick={onCreate}
        className={`flex-auto sm:flex-none cursor-pointer rounded-full px-4 sm:px-7 py-3.5 text-body sm:text-title font-bold ${onSlab ? 'bg-[var(--wl-on-slab)] text-[var(--wl-slab)] transition hover:opacity-90' : 'pn-fx-conic-btn bg-[var(--wl-ink)] text-[var(--wl-bg)]'}`}
      >
        {label}
      </button>
      <a
        href={demoHref()}
        className="pn-fx-amber flex-auto sm:flex-none inline-flex items-center justify-center gap-2 rounded-full border-2 border-[var(--wl-amber-border)] text-[var(--wl-amber-text)] px-4 sm:px-6 py-3 text-body sm:text-title font-bold transition"
      >
        {t('hero.tryDemo')}
        <ArrowUpRight className="shrink-0" aria-hidden="true" />
      </a>
    </div>
  );
}

/**
 * Viewport-bounded scrollable shell for the auth card (ChooseMode, CreatePhrase,
 * ImportPhrase, SignInStep). On iOS `scroll_pin.rs` pins the root WKWebView
 * scroll view so keyboard focus never jumps the page, which means top-level
 * screens must scroll inside their own overflow container (GitHub #958).
 * Mounted only while `authIntent` is active so `useKeyboardOpen` never touches
 * the public marketing page.
 */
export function AuthCardShell({
  headerBack,
  scrollResetKey,
  children,
}: {
  headerBack: (() => void) | undefined;
  scrollResetKey?: string;
  children: ReactNode;
}) {
  const { t } = useTranslation('landing');
  useKeyboardOpen();
  const scrollRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (scrollRef.current) scrollRef.current.scrollTop = 0;
  }, [scrollResetKey]);
  const heightClass = keyboardViewportHeightClass();
  const logoInner = (
    <>
      <LogoIcon size={44} className="shrink-0 text-accent" />
      <span className="truncate text-display-2 tracking-tight"><Brand /></span>
    </>
  );
  return (
    <div
      ref={scrollRef}
      className={`pn-washi ${heightClass} overflow-y-auto overflow-x-hidden bg-[var(--wl-bg)] text-[var(--wl-ink)]`}
    >
      {/* The auth view wears the same washi shell as the marketing page
          (this style tag carries the --wl-* variables), so the handoff
          between the two is seamless in both modes. The onboarding steps
          inside the card keep the app's own surfaces. */}
      <style>{FX_CSS}</style>
      <div
        className="mx-auto max-w-3xl pl-[calc(var(--pn-safe-left,0px)+1.25rem)] pr-[calc(var(--pn-safe-right,0px)+1.25rem)] sm:pl-[calc(var(--pn-safe-left,0px)+2rem)] sm:pr-[calc(var(--pn-safe-right,0px)+2rem)] pt-[calc(var(--pn-safe-top)+1rem)] sm:pt-[calc(var(--pn-safe-top)+3.5rem)] pb-[calc(var(--pn-safe-bottom)+4rem)]" /* rtl-ok: physical hardware safe-area insets */
      >
        {/* Brand on the left, exactly one control on the right: the Back
            exit on the web, the language icon on native. The website link,
            the language selector and the theme toggle all rode this row
            until those four controls at 375px pushed the wordmark
            underneath them. min-w-0 + truncate + shrink-0 are the backstop
            for the narrowest phones, same as the landing header. */}
        <div className="flex items-center justify-between gap-3 mb-5 sm:mb-8">
          {headerBack ? (
            <button type="button" onClick={headerBack} className="flex min-w-0 cursor-pointer items-center gap-3">
              {logoInner}
            </button>
          ) : (
            <div className="flex min-w-0 items-center gap-3">{logoInner}</div>
          )}
          {headerBack ? (
            <button
              type="button"
              onClick={headerBack}
              className="inline-flex shrink-0 cursor-pointer items-center gap-1.5 text-body text-[var(--wl-sub)] hover:text-[var(--wl-ink)] transition"
            >
              {/* The icon, not a bare &larr;: it is the one arrow in this
                  file that has to mirror for Arabic, and icons.tsx does
                  that for every ArrowLeft call site. */}
              <ArrowLeft aria-hidden="true" /> {t('common:actions.back')}
            </button>
          ) : (
            /* Native opens straight on this card, so it is the only
               screen before sign-in and the only place to correct a
               wrong language guess. In-place switch, no `navigate`: a
               slug navigation would drop the visitor out of the auth
               flow. Detection already picked the browser language; this
               is the override. */
            <span className="shrink-0">
              <LanguageMenu iconOnly compact />
            </span>
          )}
        </div>
        <div className="rounded-2xl border border-[var(--wl-line)] bg-[var(--wl-card)] shadow-sm p-2.5 sm:p-6">
          {children}
        </div>
      </div>
    </div>
  );
}
