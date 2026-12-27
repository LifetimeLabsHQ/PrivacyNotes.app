import { Trans, useTranslation } from 'react-i18next';
import type { ReactNode } from 'react';
import { ArrowRight, ArrowUpRight, Check, Eye, GithubLogo, Key, Lock, Megaphone, PencilSimple, SealCheck, Shield, TerminalWindow } from '../icons';
import type { usePriceMath } from '../PriceMath';
import { LogoIcon } from '../LogoIcon';
import { Brand } from '../Brand';
import { isBetaPricing } from '../paddle';
import { EARLY_PRICE, PRO_PRICE, STORAGE_ADDON_PRICE } from '../pricing';
import { cryptoCheckoutReleased } from '../cryptoRelease';
import { CRYPTO_SRC_URL, CtaPair, GITHUB_REPO_URL, Kicker, SECURITY_DOC_URL, THREAT_MODEL_DOC_URL, VERIFY_DOC_URL } from './shared';

function FeaturePill({ children }: { children: ReactNode }) {
  return (
    <span className="rounded-full border-[1.5px] border-[var(--wl-chip-border)] bg-[var(--wl-card)] text-[var(--wl-chip-text)] px-3.5 py-1.5 text-small font-semibold">
      {children}
    </span>
  );
}

const WONT_FIND_KEYS = [
  'wontFind.noTracking',
  'wontFind.noAds',
  'wontFind.noHarvesting',
  'wontFind.noAiTraining',
  'wontFind.noLockIn',
  'wontFind.noEmail',
  'wontFind.noDarkPatterns',
  'wontFind.noBackdoor',
];
const CRYPTO_ITEM_KEYS = ['crypto.xchacha', 'crypto.bip39', 'crypto.ed25519', 'crypto.swissServers', 'crypto.noTracking', 'crypto.rls'];

/**
 * The "read it yourself" rows, in the reader's route: the walkthrough that needs no tools,
 * then the attacker's view, then the server's, and the cipher last.
 * The file name renders under every label because these are English documents on GitHub,
 * and a translated label alone would promise a page in the reader's language.
 */
const READ_IT_DOCS = [
  { file: 'VERIFY.md', href: VERIFY_DOC_URL, labelKey: 'readIt.verify', icon: SealCheck },
  { file: 'THREAT_MODEL.md', href: THREAT_MODEL_DOC_URL, labelKey: 'readIt.threatModel', icon: Shield },
  { file: 'SECURITY.md', href: SECURITY_DOC_URL, labelKey: 'readIt.security', icon: Lock },
  { file: 'crypto/crypto.ts', href: CRYPTO_SRC_URL, labelKey: 'readIt.crypto', icon: Key },
] as const;

/* ── Under the hood - dark terminal aesthetic ─────────── */
export function LandingUnderTheHood() {
  const { t } = useTranslation('landing');
  return (
    <div className="mx-auto mb-14">
      <div className="pn-fx-stamp pn-fx-stamp-bright rounded-xl border border-[var(--wl-ink-line)] bg-[var(--wl-ink-card)] p-6 sm:p-7 relative overflow-hidden" data-stamp="ENCRYPTED">
        {/* Subtle grid background */}
        <div
          aria-hidden
          className="pointer-events-none absolute inset-0 opacity-[0.04]"
          style={{ backgroundImage: 'linear-gradient(rgba(255,255,255,.1) 1px, transparent 1px), linear-gradient(90deg, rgba(255,255,255,.1) 1px, transparent 1px)', backgroundSize: '24px 24px' }}
        />
        <div className="relative">
          {/* The crypto-claims strip lives inside this card so the
              page has one security moment instead of two. */}
          <div className="mb-5 border-b border-[var(--wl-ink-line)] pb-4 overflow-hidden whitespace-nowrap font-mono text-meta font-semibold uppercase tracking-[0.18em] text-[var(--wl-ink-text)]">
            {CRYPTO_ITEM_KEYS.map((k) => t(k)).join('  ·  ')}
          </div>
          <div className="flex items-center gap-2 mb-5">
            <TerminalWindow className="text-emerald-400" />
            <span className="text-small font-mono font-medium text-emerald-400 uppercase tracking-widest">{t('underHood.heading')}</span>
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-5 [&>*]:min-w-0 [overflow-wrap:anywhere]">
            <div className="space-y-1">
              <div className="font-mono text-body font-semibold text-white">{t('underHood.cipherTerm')}</div>
              <div className="text-small text-[var(--wl-ink-sub)]">{t('underHood.cipherDesc')}</div>
            </div>
            <div className="space-y-1">
              <div className="font-mono text-body font-semibold text-white">{t('underHood.phraseTerm')}</div>
              <div className="text-small text-[var(--wl-ink-sub)]">{t('underHood.phraseDesc')}</div>
            </div>
            <div className="space-y-1">
              <div className="font-mono text-body font-semibold text-white">{t('landing:crypto.rls')}</div>
              <div className="text-small text-[var(--wl-ink-sub)]">{t('underHood.rlsDesc')}</div>
            </div>
            <div className="space-y-1">
              <div className="font-mono text-body font-semibold text-white">{t('underHood.trackingTerm')}</div>
              <div className="text-small text-[var(--wl-ink-sub)]">{t('underHood.trackingDesc')}</div>
            </div>
            <div className="space-y-1">
              <div className="font-mono text-body font-semibold text-white">{t('underHood.authTerm')}</div>
              <div className="text-small text-[var(--wl-ink-sub)]">{t('underHood.authDesc')}</div>
            </div>
            <div className="space-y-1">
              <div className="font-mono text-body font-semibold text-white">{t('landing:crypto.swissServers')}</div>
              <div className="text-small text-[var(--wl-ink-sub)]">{t('underHood.serversDesc')}</div>
            </div>
            <div className="space-y-1">
              <div className="font-mono text-body font-semibold text-white">{t('underHood.sshTerm')}</div>
              <div className="text-small text-[var(--wl-ink-sub)]">{t('underHood.sshDesc')}</div>
            </div>
            <div className="space-y-1">
              <div className="font-mono text-body font-semibold text-white">{t('common:ninja.features.generator.label')}</div>
              <div className="text-small text-[var(--wl-ink-sub)]">{t('underHood.pwgenDesc')}</div>
            </div>
            {/* The one cell in the grid that goes somewhere. Every other
                term names a property of the build; this one names a place
                the reader can go and check, so it reads as a dead end
                while the other eight are meant to. */}
            <div className="space-y-1">
              <a
                href={GITHUB_REPO_URL}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 font-mono text-body font-semibold text-white transition hover:text-[var(--wl-emerald)]"
              >
                {t('underHood.opensourceTerm')}
                <ArrowUpRight className="shrink-0" aria-hidden="true" />
              </a>
              <div className="text-small text-[var(--wl-ink-sub)]">{t('underHood.opensourceDesc')}</div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

/* ── The price, one section: what you pay today, what it costs,
     and the one answer. The picker spans the slab; under it the
     receipt and the bars sit beside the black box, which carries
     the whole offer (Free, then Pro and its storage add-ons) and
     the ask. The header's "Price" lands on #price, older links on
     #pricing. */
export function LandingPriceSection({
  priceMath,
  offer,
  earlyDaysLeft,
  onOpenAuth,
}: {
  priceMath: ReturnType<typeof usePriceMath>;
  offer: { current: string; future: string | null };
  earlyDaysLeft: number | null;
  onOpenAuth: (intent: 'create' | 'login') => void;
}) {
  const { t } = useTranslation('landing');
  return (
    <div id="price" className="mx-auto mb-14 scroll-mt-24">
      <Kicker>{t('comparison.kicker')}</Kicker>
      <h2 className="text-display-2 sm:text-display-4 font-black tracking-tight text-[var(--wl-ink)] mb-6">
        {priceMath.heading}
        {earlyDaysLeft !== null && (
          <span className="ms-2.5 inline-flex align-middle rounded-full bg-[var(--wl-amber-text)] px-3 py-1 text-small font-semibold leading-snug tracking-normal text-white dark:text-[var(--wl-bg)] tabular-nums">
            {t('billing:upgrade.earlyPriceLimited')} · {t('billing:upgrade.earlyPriceDaysLeft', { count: earlyDaysLeft })}
          </span>
        )}
      </h2>
      <div className="rounded-2xl border-2 border-[var(--wl-edge)] overflow-hidden text-body">
        {priceMath.picker}
        <div className="grid border-t border-[var(--wl-line)] lg:grid-cols-2">
        {priceMath.result}
        <div id="pricing" className="flex scroll-mt-24 flex-col justify-center bg-[var(--wl-slab)] p-6 sm:p-7 text-[var(--wl-on-slab)]">
          <div className="flex items-center gap-2.5">
            <LogoIcon size={30} className="shrink-0 text-accent" />
            <span className="text-display font-black tracking-tight"><Brand tone="invert" /></span>
          </div>
          <div className="mt-1 text-body text-[var(--wl-slab-sub)]">{t('comparison.usKicker')}</div>
          {/* Free first: the app costs nothing; Pro is a few extras paid
              once. The bars beside it price the Pro case, the most a
              person can ever pay us. */}
          <div className="mt-5 flex flex-wrap items-baseline gap-x-3">
            <span className="text-display-5 font-black tracking-tight">$0</span>
            <span className="text-title font-bold">{t('comparison.usFreeBig')}</span>
          </div>
          <div className="mt-1 text-small text-[var(--wl-slab-sub)]">{t('pricing.freeSubLabel')}</div>
          <ul className="mt-4 space-y-1.5 text-compact">
            <li className="flex items-start gap-2"><Check className="mt-[3px] shrink-0 text-emerald-400" />{t('pricing.freeAllPillars')}</li>
            <li className="flex items-start gap-2"><Check className="mt-[3px] shrink-0 text-emerald-400" />{t('pricing.freeSync')}</li>
            <li className="flex items-start gap-2"><Check className="mt-[3px] shrink-0 text-emerald-400" />{t('pricing.freeVault')}</li>
            <li className="flex items-start gap-2"><Check className="mt-[3px] shrink-0 text-emerald-400" />{t('pricing.freeImport')}</li>
            <li className="flex items-start gap-2"><Check className="mt-[3px] shrink-0 text-emerald-400" />{t('pricing.freeAnon')}</li>
          </ul>
          {/* Pro in one line: a few extras, paid once, and the one
              thing ever billed yearly (more storage). */}
          <div className="mt-5 rounded-xl border border-white/10 bg-white/5 px-4 py-3">
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
              <span className="text-meta font-bold uppercase tracking-[0.14em] text-[var(--wl-slab-sub)]">{t('billing:checkout.stepPro')}</span>
              {isBetaPricing() && <span className="text-body font-bold text-[var(--wl-slab-sub)] line-through">${PRO_PRICE}</span>}
              <span className="text-display-2 font-black">{offer.current}</span>
              <span className="text-small font-semibold">{t('comparison.usProOnce')}</span>
              {isBetaPricing() && (
                earlyDaysLeft !== null ? (
                  <span className="rounded-full bg-amber-400 px-3 py-1 text-small font-semibold leading-snug text-neutral-950 tabular-nums">
                    {t('billing:upgrade.earlyPriceLimited')} · {t('billing:upgrade.earlyPriceDaysLeft', { count: earlyDaysLeft })}
                  </span>
                ) : (
                  <span className="rounded-full bg-white/10 px-2 py-0.5 text-meta font-bold uppercase tracking-wider">{t('pricing.earlyAdopterBadge')}</span>
                )
              )}
            </div>
            {offer.future && <div className="mt-1.5 text-small font-medium">{t('billing:upgrade.futurePrice', { price: offer.future })}</div>}
            {earlyDaysLeft !== null && (
              <div className="mt-1.5 text-small font-medium leading-relaxed text-[var(--wl-on-slab)]">
                {t('billing:upgrade.earlyPriceEndsPrice', { early: EARLY_PRICE, price: PRO_PRICE })}
              </div>
            )}
            <div className="mt-1.5 text-small leading-relaxed text-[var(--wl-slab-sub)]">{t('comparison.usProLine', { price: STORAGE_ADDON_PRICE })}</div>
            {cryptoCheckoutReleased() && <div className="mt-1 text-small leading-relaxed text-[var(--wl-slab-sub)]">{t('pricing.payMethods')}</div>}
          </div>
          {/* The ask sits right under the answer. */}
          <CtaPair onSlab className="pt-7" label={t('ctaRepeat.getStarted')} onCreate={() => onOpenAuth('create')} />
        </div>
        </div>
      </div>
    </div>
  );
}

export function LandingTrustAndPrivacy() {
  const { t } = useTranslation('landing');
  return (
    <>
      {/* ── Plus extras pills ───────────────────────────────── */}
      <div className="mx-auto mb-2">
        <Kicker>{t('extras.kicker')}</Kicker>
      </div>
      <div className="pn-fx-popmix flex flex-wrap gap-2 text-small text-[var(--wl-sub)] mb-14 mx-auto">
        <FeaturePill>{t('extras.canvasBoards')}</FeaturePill>
        <FeaturePill>{t('extras.freehandDoodles')}</FeaturePill>
        <FeaturePill>{t('extras.multipleSpaces')}</FeaturePill>
        <FeaturePill>{t('extras.fileVault')}</FeaturePill>
        <FeaturePill>{t('extras.passwordVault')}</FeaturePill>
        <FeaturePill>{t('extras.cardStorage')}</FeaturePill>
        <FeaturePill>{t('extras.browserImport')}</FeaturePill>
        <FeaturePill>{t('extras.contactImport')}</FeaturePill>
        <FeaturePill>{t('extras.moodScale')}</FeaturePill>
        <FeaturePill>{t('extras.emotionTags')}</FeaturePill>
        <FeaturePill>{t('extras.sleepTracking')}</FeaturePill>
        <FeaturePill>{t('extras.activityLevel')}</FeaturePill>
        <FeaturePill>{t('extras.medAdherence')}</FeaturePill>
        <FeaturePill>{t('extras.energyFocus')}</FeaturePill>
        <FeaturePill>{t('extras.patternDetection')}</FeaturePill>
        <FeaturePill>{t('extras.doctorExport')}</FeaturePill>
        <FeaturePill>{t('extras.weekInReview')}</FeaturePill>
        <FeaturePill>{t('extras.selfDestruct')}</FeaturePill>
        <FeaturePill>{t('extras.anonAccounts')}</FeaturePill>
        <FeaturePill>{t('common:palette.commands.zen')}</FeaturePill>
        <FeaturePill>{t('extras.darkMode')}</FeaturePill>
      </div>

      {/* ── Why it matters: the ad loop (variant A, 2026-10-24) ────
           Concrete, pedestrian example. Kept neutral on purpose:
           the homepage has to read as a normal consumer product
           for payment processors. No law-enforcement angle, no
           surveillance framing - just the everyday "your notes
           shouldn't shop for you" story. */}
      <div className="mx-auto mb-14">
        <Kicker>{t('whyPrivacy.kicker')}</Kicker>
        <h3 className="text-display-2 sm:text-display-4 font-black tracking-tight text-[var(--wl-ink)]">
          <Trans i18nKey="landing:whyPrivacy.heading" components={{ accent: <span className="text-accent" /> }} />
        </h3>
        <p className="mt-4 text-body leading-relaxed text-[var(--wl-sub)]">{t('whyPrivacy.lead')}</p>
        {/* The ad loop as three steps: what you type, who reads it, what
            follows you. */}
        <ol className="mt-6 grid gap-2 sm:grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)_auto_minmax(0,1fr)] sm:items-stretch">
          {([['type', PencilSimple], null, ['read', Eye], null, ['ads', Megaphone]] as const).map((step, i) =>
            step === null ? (
              <li key={i} aria-hidden="true" className="flex items-center justify-center text-[var(--wl-muted)]">
                <ArrowRight className="rotate-90 sm:rotate-0" />
              </li>
            ) : (
              <li
                key={step[0]}
                className={`pn-fx-lift rounded-xl border-[1.5px] px-4 py-3 ${step[0] === 'ads' ? 'border-[var(--wl-cost)]/40 bg-[var(--wl-cost)]/10' : 'border-[var(--wl-line)] bg-[var(--wl-card)]'}`}
              >
                <div className={`flex items-center gap-2 text-body font-bold ${step[0] === 'ads' ? 'text-[var(--wl-cost)]' : 'text-[var(--wl-ink)]'}`}>
                  {(() => { const Glyph = step[1]; return <Glyph weight="duotone" className="shrink-0" aria-hidden="true" />; })()}
                  {t(`whyPrivacy.step.${step[0]}`)}
                </div>
                <div className={`mt-1 text-small ${step[0] === 'ads' ? 'text-[var(--wl-cost)]' : 'text-[var(--wl-sub)]'} ${step[0] === 'read' ? 'font-mono' : ''}`}>{t(`whyPrivacy.step.${step[0]}Sub`)}</div>
              </li>
            ),
          )}
        </ol>
        <div className="pn-fx-stamp mt-4 rounded-2xl border-2 border-accent bg-[var(--wl-tint-blue)] p-5 sm:p-6" data-stamp="PRIVATE">
          <div className="font-mono text-meta font-semibold uppercase tracking-[0.18em] text-accent dark:text-blue-300 mb-2">
            {t('whyPrivacy.differenceLabel')}
          </div>
          <p className="text-body sm:text-title leading-relaxed text-[var(--wl-ink)]">
            <Trans
              i18nKey="landing:whyPrivacy.differenceBody"
              components={{ brand: <Brand /> }}
            />
          </p>
        </div>
        <div className="mt-6 border-t border-[var(--wl-line)] pt-3 text-small text-[var(--wl-muted)] leading-relaxed">
          <Trans i18nKey="landing:whyPrivacy.keyboardNote" components={{ b: <span className="font-semibold text-[var(--wl-sub)]" /> }} />
        </div>
      </div>

      {/* ── Read it yourself ────────────────────────────────────
           Placed directly after the trust claim above, because it is
           the answer to it: the section before says we cannot read
           your notes, and this one hands over the files that prove
           it. The four rows are the whole route - the walkthrough,
           the attacker's view, the server's view, and the cipher.
           Every label names a real file, so a reader who does not
           recognise "threat model" still sees where they land. */}
      <div className="mx-auto mb-14">
        <div className="rounded-xl border border-[var(--wl-ink-line)] bg-[var(--wl-ink-card)] p-6 sm:p-7">
          {/* 60/40 rather than even halves: the left column is a heading,
              a paragraph and a button, and at 50% the paragraph broke into
              short ragged lines while the file rows on the right sat in
              empty space. */}
          <div className="grid gap-7 sm:grid-cols-[3fr_2fr] sm:items-start">
            <div>
              <div className="flex items-center gap-2 mb-3">
                <GithubLogo weight="fill" className="text-emerald-400" />
                <span className="text-small font-mono font-medium text-emerald-400 uppercase tracking-widest">{t('landing:underHood.opensourceTerm')}</span>
              </div>
              <h3 className="text-display-2 font-black tracking-tight text-white">{t('readIt.heading')}</h3>
              <p className="mt-3 text-body leading-relaxed text-[var(--wl-ink-sub)]">{t('readIt.body')}</p>
              <a
                href={GITHUB_REPO_URL}
                target="_blank"
                rel="noopener noreferrer"
                className="mt-5 inline-flex items-center gap-2 rounded-lg bg-white px-4 py-2.5 text-body font-bold text-[var(--wl-ink-card)] transition hover:opacity-90"
              >
                <GithubLogo weight="fill" className="shrink-0" aria-hidden="true" />
                {t('readIt.cta')}
              </a>
            </div>
            <div className="flex flex-col">
              {READ_IT_DOCS.map((d, i) => (
                <a
                  key={d.file}
                  href={d.href}
                  target="_blank"
                  rel="noopener noreferrer"
                  className={`group flex items-center gap-3 py-3 transition ${i > 0 ? 'border-t border-[var(--wl-ink-line)]' : ''}`}
                >
                  <d.icon size={18} className="shrink-0 text-emerald-400" aria-hidden="true" />
                  <span className="min-w-0 flex-1">
                    <span className="block text-body font-bold text-white transition group-hover:text-emerald-400">{t(d.labelKey)}</span>
                    <span dir="ltr" className="block font-mono text-small text-[var(--wl-ink-sub)]">{d.file}</span> {/* rtl-ok: file name stays LTR */}
                  </span>
                  <ArrowUpRight className="shrink-0 text-[var(--wl-ink-sub)]" aria-hidden="true" />
                </a>
              ))}
            </div>
          </div>
        </div>
      </div>

      {/* ── What you won't find ─────────────────────────────── */}
      <div className="mx-auto mb-4">
        <Kicker className="text-[var(--wl-amber-text)]">{t('wontFind.kicker')}</Kicker>
        <div className="flex flex-wrap gap-2">
          {WONT_FIND_KEYS.map((k) => (
            <span key={k} className="pn-fx-shake rounded-full border-[1.5px] border-[var(--wl-amber-border)] bg-[var(--wl-tint-amber)] text-[var(--wl-amber-text)] px-3.5 py-1.5 text-small font-bold">{t(k)}</span>
          ))}
        </div>
      </div>
    </>
  );
}
