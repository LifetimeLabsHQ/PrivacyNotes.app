import { Trans, useTranslation } from 'react-i18next';
import { AddressBook, ArrowRight, ArrowUpRight, Key, Repeat, TerminalWindow, X } from '../icons';
import { helpPath } from '../localeRoutes';
import { activeLocale } from '../languages';
import { EARLY_PRICE, PRO_PRICE } from '../pricing';
import { demoHref } from '../siteLinks';
import { GUIDE_META, GUIDE_ORDER } from '../guides';
import { CtaPair, Kicker } from './shared';

export function LandingClosing({
  onOpenAuth,
}: {
  onOpenAuth: (intent: 'create' | 'login') => void;
}) {
  const { t } = useTranslation('landing');
  return (
    <>
      {/* No recovery warning - dark terminal style matching "Under the Hood" */}
      <div className="mx-auto max-w-5xl px-5 sm:px-8">
        <div className="pn-fx-stamp pn-fx-stamp-bright rounded-xl border border-[var(--wl-ink-line)] bg-[var(--wl-ink-card)] p-6 sm:p-7 relative overflow-hidden" data-stamp="YOUR KEY">
          {/* Subtle grid background */}
          <div
            aria-hidden
            className="pointer-events-none absolute inset-0 opacity-[0.04]"
            style={{ backgroundImage: 'linear-gradient(rgba(255,255,255,.1) 1px, transparent 1px), linear-gradient(90deg, rgba(255,255,255,.1) 1px, transparent 1px)', backgroundSize: '24px 24px' }}
          />
          <div className="relative">
            <div className="flex items-center gap-2 mb-5">
              <TerminalWindow className="text-emerald-400" />
              <span className="text-small font-mono font-medium text-emerald-400 uppercase tracking-widest">{t('noRecovery.heading')}</span>
            </div>
            <p className="text-body text-[var(--wl-ink-text)] leading-relaxed mb-5">
              {t('noRecovery.body')}
            </p>
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-5 [&>*]:min-w-0 [overflow-wrap:anywhere]">
              <div className="space-y-1">
                <div className="font-mono text-body font-semibold text-white">{t('noRecovery.noRecoveryTerm')}</div>
                <div className="text-small text-[var(--wl-ink-sub)]">{t('noRecovery.noRecoveryDesc')}</div>
              </div>
              <div className="space-y-1">
                <div className="font-mono text-body font-semibold text-white">{t('noRecovery.deviceTerm')}</div>
                <div className="text-small text-[var(--wl-ink-sub)]">{t('noRecovery.deviceDesc')}</div>
              </div>
              <div className="space-y-1">
                <div className="font-mono text-body font-semibold text-white">{t('noRecovery.zkTerm')}</div>
                <div className="text-small text-[var(--wl-ink-sub)]">{t('noRecovery.zkDesc')}</div>
              </div>
              <div className="space-y-1">
                <div className="font-mono text-body font-semibold text-white">{t('noRecovery.writeTerm')}</div>
                <div className="text-small text-[var(--wl-ink-sub)]">{t('noRecovery.writeDesc')}</div>
              </div>
              <div className="space-y-1">
                <div className="font-mono text-body font-semibold text-white">{t('noRecovery.printTerm')}</div>
                <div className="text-small text-[var(--wl-ink-sub)]">{t('noRecovery.printDesc')}</div>
              </div>
              <div className="space-y-1">
                <div className="font-mono text-body font-semibold text-white">{t('noRecovery.googleTerm')}</div>
                <div className="text-small text-[var(--wl-ink-sub)]">{t('noRecovery.googleDesc')}</div>
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* ── As seen on: the three sites that list us ──────────
           A credential strip, not an endorsement: each mark links
           back to the listing it names. One slim bar between hairlines,
           the marks set to one height, in their own colours. Hovering one
           lifts it (.pn-seen in FX_CSS). PrivacyTools is
           here as a listing too; its rated badge up by the demo shot stays,
           because it carries the live star rating. AlternativeTo publishes
           its logo in one colour only, so it stays in the page ink. */}
      <div className="mx-auto max-w-5xl px-5 sm:px-8 mt-12 sm:mt-16">
        <div className="flex flex-col sm:flex-row items-center gap-5 sm:gap-10 border-y border-[var(--wl-line)] py-6">
          <Kicker className="!mb-0 shrink-0 text-[var(--wl-muted)]">{t('badges.asSeenOn')}</Kicker>
          <div className="flex flex-1 flex-wrap items-center justify-center sm:justify-around gap-x-9 gap-y-4">
            <a href="https://privacytools.io/app/privacynotes" target="_blank" rel="noopener noreferrer" className="pn-seen">
              {/* PrivacyTools' own colour logos (privacytools.io/brand): the
                  light-background file on cream, the dark one on sumi ink. */}
              <img src="/marketing/privacytools-light.svg" alt={t('badges.privacyToolsAlt')} width="141" height="28" loading="lazy" className="block h-7 w-auto dark:hidden" />
              <img src="/marketing/privacytools-dark.svg" alt={t('badges.privacyToolsAlt')} width="141" height="28" loading="lazy" className="hidden h-7 w-auto dark:block" />
            </a>
            <a href="https://alternativeto.net/software/privacynotes/about/" target="_blank" rel="noopener noreferrer" className="pn-seen">
              {/* Painted through a mask rather than drawn as an image: the
                  lockup is one flat colour, and the page ink is two
                  different colours by mode. A mask takes the ink token
                  itself, so there is one file instead of a light and a
                  dark copy that have to be kept identical by hand. */}
              <span
                role="img"
                aria-label={t('badges.alternativeToAlt')}
                className="block h-8 w-[135px] bg-[var(--wl-ink)]"
                style={{
                  maskImage: 'url(/marketing/alternativeto.svg)',
                  WebkitMaskImage: 'url(/marketing/alternativeto.svg)',
                  maskSize: 'contain',
                  WebkitMaskSize: 'contain',
                  maskRepeat: 'no-repeat',
                  WebkitMaskRepeat: 'no-repeat',
                  maskPosition: 'center',
                  WebkitMaskPosition: 'center',
                }}
              />
            </a>
            {/* nosubscription.org has no logo, so the domain is set as one:
                the name in page ink, the TLD in accent blue. The accent is too
                dark to read on sumi ink, hence the lighter blue in dark. */}
            <a
              href="https://nosubscription.org/software/privacynotes"
              target="_blank"
              rel="noopener noreferrer"
              className="pn-seen text-heading font-bold tracking-tight text-[var(--wl-ink)]"
            >
              <Trans
                i18nKey="landing:badges.nosubscription"
                components={{ tld: <span className="text-accent dark:text-blue-500" /> }}
              />
            </a>
            <a href="https://itsfoss.com/privacy-notes/" target="_blank" rel="noopener noreferrer" className="pn-seen">
              {/* Two brand greens that hold up on cream and on sumi ink
                  alike, so this one mark stays as it was drawn. */}
              <img
                src="/marketing/itsfoss.webp"
                alt={t('badges.itsFossAlt')}
                width="114"
                height="41"
                loading="lazy"
                className="block h-7 w-auto"
              />
            </a>
          </div>
        </div>
      </div>

      {/* ── Closing: the page ends on an ask, not a warning ─────
           One framed panel: the call to action on top, and under a
           hairline the apps people move from, as an even grid of tiles.
           Loose centered pills read as a pile, and the ragged last row
           pulled the eye off the buttons. */}
      <div className="mx-auto max-w-5xl px-5 sm:px-8 mt-12 sm:mt-16">
        <div className="overflow-hidden rounded-3xl border-2 border-[var(--wl-edge)] bg-[var(--wl-card)]">
          <div className="px-5 pt-12 pb-10 sm:px-10 text-center">
            <Kicker>{t('closing.kicker')}</Kicker>
            <h2 className="text-display-3 sm:text-display-5 font-black tracking-tight text-[var(--wl-ink)] text-balance">
              {t('closing.heading')}
            </h2>
            <CtaPair className="mt-7 justify-center" label={t('header.createVault')} onCreate={() => onOpenAuth('create')} />
            <p className="mt-3 text-small text-[var(--wl-muted)]">{t('hero.microcopy')}</p>
          </div>
          <div className="border-t border-[var(--wl-line)] bg-[var(--wl-bg)]/60 px-5 py-7 sm:px-10">
            <p className="text-body font-semibold text-[var(--wl-ink)]">
              {t('closing.importNote')}
            </p>
            <div className="mt-4 grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-2">
              {GUIDE_ORDER.map((id) => {
                const meta = GUIDE_META[id];
                if (!meta) return null;
                return (
                  <a
                    key={id}
                    href={`${helpPath(activeLocale())}/import/${id}`}
                    className="group flex min-w-0 items-center gap-2 rounded-lg border-[1.5px] border-[var(--wl-line)] bg-[var(--wl-card)] px-2.5 py-2 text-small leading-tight font-semibold text-[var(--wl-chip-text)] transition hover:border-[var(--wl-edge)] hover:bg-[var(--wl-bg)]"
                  >
                    {meta.icon ? (
                      <img src={`/help/icons/${meta.icon}`} alt="" width={16} height={16} loading="lazy" className={`h-4 w-4 shrink-0${meta.icon === 'markdown.svg' ? ' dark:invert' : ''}`} />
                    ) : id === 'contacts' ? (
                      // A guide with no app logo wears the pillar glyph instead.
                      <AddressBook aria-hidden="true" className="h-4 w-4 shrink-0" />
                    ) : (
                      <Key aria-hidden="true" className="h-4 w-4 shrink-0" />
                    )}
                    <span className="min-w-0 sm:truncate">{meta.name}</span>
                    <ArrowRight aria-hidden="true" className="ms-auto hidden shrink-0 opacity-0 transition-opacity group-hover:opacity-60 sm:block" />
                  </a>
                );
              })}
            </div>
            {/* The demo runs every importer with zero server calls, and a
                closed tab clears it, so a visitor can
                test their own export before they commit to anything. */}
            <div className="mt-5 flex flex-col gap-4 rounded-xl border-2 border-[var(--wl-amber-border)] bg-[var(--wl-tint-amber)] px-5 py-4 sm:flex-row sm:items-center">
              {/* The app's own Import & Export glyph (SETTINGS_SECTION_ICONS). */}
              <Repeat size={28} weight="bold" className="shrink-0 text-[var(--wl-amber-text)]" aria-hidden="true" />
              <div className="min-w-0 flex-1">
                <div className="text-body font-extrabold text-[var(--wl-ink)]">{t('closing.importDemoTitle')}</div>
                <p className="mt-0.5 text-body leading-relaxed text-[var(--wl-sub)]">{t('closing.importDemoBody')}</p>
              </div>
              <a
                href={demoHref()}
                className="pn-fx-amber inline-flex shrink-0 items-center justify-center gap-2 self-start rounded-full border-2 border-[var(--wl-amber-border)] px-5 py-2.5 text-body font-bold text-[var(--wl-amber-text)] transition sm:self-auto"
              >
                {t('hero.tryDemo')}
                <ArrowUpRight className="shrink-0" aria-hidden="true" />
              </a>
            </div>
          </div>
        </div>
      </div>
    </>
  );
}

export function EarlyPriceFooterBar({
  earlyDaysLeft,
  onDismiss,
}: {
  earlyDaysLeft: number;
  onDismiss: () => void;
}) {
  const { t } = useTranslation('landing');
  return (
    <div
      role="region"
      aria-label={t('billing:upgrade.earlyPriceLimited')}
      className="fixed inset-x-0 bottom-0 z-40 border-t border-[var(--wl-amber-border)] bg-[var(--wl-tint-amber)]/95 backdrop-blur pb-[var(--pn-safe-bottom)] shadow-[0_-4px_20px_rgba(0,0,0,0.12)]"
    >
      <div className="mx-auto flex max-w-5xl xl:max-w-7xl items-center justify-between gap-3 px-4 sm:px-8 py-3">
        <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-3 gap-y-1 text-body leading-snug">
          <span className="shrink-0 rounded-full bg-[var(--wl-amber-text)] px-3 py-1 text-small font-semibold leading-snug text-white dark:text-[var(--wl-bg)] tabular-nums">
            {t('billing:upgrade.earlyPriceLimited')} · {t('billing:upgrade.earlyPriceDaysLeft', { count: earlyDaysLeft })}
          </span>
          <span className="sm:hidden font-semibold text-[var(--wl-ink)]">
            {t('billing:upgrade.earlyPriceBarNarrow', { early: EARLY_PRICE, price: PRO_PRICE })}
          </span>
          <span className="hidden sm:inline text-[var(--wl-ink)]">
            <strong className="font-bold">{t('billing:upgrade.earlyPriceBarHeadline')}</strong>
            {' '}
            <span className="font-medium">{t('billing:upgrade.earlyPriceEndsPrice', { early: EARLY_PRICE, price: PRO_PRICE })}</span>
          </span>
        </div>
        <div className="flex shrink-0 items-center gap-1.5 sm:gap-2">
          <a
            href="#price"
            className="rounded-lg border border-[var(--wl-edge)]/25 bg-[var(--wl-card)] px-3.5 py-1.5 text-body font-semibold text-[var(--wl-ink)] transition hover:border-[var(--wl-edge)]/55 whitespace-nowrap"
          >
            {t('header.pricing')}
          </a>
          <button
            type="button"
            aria-label={t('common:updateToast.dismiss')}
            onClick={onDismiss}
            className="inline-flex h-7 w-7 cursor-pointer items-center justify-center rounded-md text-[var(--wl-sub)] transition hover:bg-[var(--wl-ink)]/10 hover:text-[var(--wl-ink)]"
          >
            <X size={15} aria-hidden="true" />
          </button>
        </div>
      </div>
    </div>
  );
}
