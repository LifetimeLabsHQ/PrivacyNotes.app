import { useEffect, useRef, useState } from 'react';
import { Trans, useTranslation } from 'react-i18next';
import { ArrowUpRight, GithubLogo, Lock } from '../icons';
import { HeroApp } from '../HeroApp';
import { FooterLines } from '../SiteFooter';
import { cipherOf } from '../typewriter';
import { DEMO_SCREENSHOTS } from '../demoScreenshots';
import { GITHUB_RELEASES_URL } from '../downloadLinks';
import { demoHref } from '../siteLinks';
import { CtaPair, Kicker } from './shared';

/**
 * The nouns the hero's first line takes turns through (`hero.rotate.<key>`). Each phrase
 * must fit one line of the hero column (480 px at 60 px type; "Your credit cards." is the
 * widest), so long names take a short form: "medication", not "medication tracker".
 */
export const HERO_WORDS = ['notes', 'tasks', 'canvas', 'vault', 'sshKeys', 'cards', 'journal', 'mood', 'medication', 'files', 'calendar', 'contacts', 'bookmarks', 'clipper', 'markdown'] as const;

const ROTATE_MS = 3200;
const DECRYPT_FRAME_MS = 32;
const DECRYPT_FRAMES_PER_LETTER = 2;

/**
 * The hero's first line, "Your notes.", with the noun decrypting in place through the
 * pillars. A whole phrase per pillar, never a bare noun, so a locale can inflect the words
 * around it. `onFit` shrinks the heading when the widest phrase is wider than it.
 */
function HeroRotator({ onFit, onWord }: { onFit?: (fit: number) => void; onWord?: (key: string) => void }) {
  const { t } = useTranslation('landing');
  const [at, setAt] = useState(0);
  const [decrypt, setDecrypt] = useState<{ chars: string[]; done: number; cipher: string[] }>();
  const [width, setWidth] = useState<number>();
  const root = useRef<HTMLSpanElement>(null);
  const ruler = useRef<HTMLSpanElement>(null);
  const widest = useRef<HTMLSpanElement>(null);
  const parts = HERO_WORDS.map((key) => {
    const m = /^(.*)<w>(.*)<\/w>(.*)$/s.exec(t(`hero.rotate.${key}`));
    return m ? { before: m[1] ?? '', word: m[2] ?? '', after: m[3] ?? '' } : { before: '', word: t(`hero.rotate.${key}`), after: '' };
  });
  const now = parts[at];
  const words = useRef(parts);
  words.current = parts;
  const onWordRef = useRef(onWord);
  onWordRef.current = onWord;
  useEffect(() => {
    const measure = () => setWidth(ruler.current?.getBoundingClientRect().width);
    measure();
    window.addEventListener('resize', measure);
    void document.fonts?.ready.then(measure);
    return () => window.removeEventListener('resize', measure);
  }, [at, now?.word]);
  // A translated phrase can be far wider than "Your credit cards.". Widths
  // are read in em of their own text, so the factor does not change when the
  // heading shrinks. The ruler splits each phrase as the line does, since
  // the split sets wider than one run.
  const phraseKey = parts.map((p) => p.before + p.word + p.after).join('\u0000');
  useEffect(() => {
    const measure = () => {
      const h2 = root.current?.closest('h2');
      if (!h2 || !widest.current) return;
      const em = (el: Element) => el.getBoundingClientRect().width / (parseFloat(getComputedStyle(el).fontSize) || 1);
      const stroke = h2.querySelector('[data-hero-stroke]');
      const need = Math.max(em(widest.current), stroke ? em(stroke) : 0) * parseFloat(getComputedStyle(h2).fontSize);
      onFit?.(need > h2.clientWidth ? Math.floor((h2.clientWidth / need) * 1000) / 1000 : 1);
    };
    measure();
    window.addEventListener('resize', measure);
    void document.fonts?.ready.then(measure);
    return () => window.removeEventListener('resize', measure);
  }, [phraseKey, onFit]);
  useEffect(() => {
    const el = root.current;
    if (!el || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    let timer = 0;
    let live = false;
    let i = 0;
    const next = () => {
      i = (i + 1) % HERO_WORDS.length;
      const word = words.current[i]?.word ?? '';
      const chars = Array.from(word);
      let frame = 0;
      const step = () => {
        const done = Math.floor(frame / DECRYPT_FRAMES_PER_LETTER);
        const cipher = cipherOf(word);
        if (done < chars.length) {
          setDecrypt({ chars, done, cipher });
          frame++;
          timer = window.setTimeout(step, DECRYPT_FRAME_MS);
        } else if (frame === chars.length * DECRYPT_FRAMES_PER_LETTER) {
          setDecrypt({ chars, done, cipher });
          frame++;
          timer = window.setTimeout(step, 180);
        } else {
          setDecrypt(undefined);
          if (live) timer = window.setTimeout(next, ROTATE_MS);
        }
      };
      setAt(i);
      onWordRef.current?.(HERO_WORDS[i]!);
      step();
    };
    const io = new IntersectionObserver(([e]) => {
      const on = !!e?.isIntersecting;
      if (on === live) return;
      live = on;
      window.clearTimeout(timer);
      if (live) timer = window.setTimeout(next, ROTATE_MS);
      else setDecrypt(undefined);
    });
    io.observe(el);
    return () => {
      io.disconnect();
      live = false;
      window.clearTimeout(timer);
    };
  }, []);
  return (
    <span ref={root} className="relative whitespace-nowrap">
      <span ref={widest} className="invisible absolute start-0 top-0 flex flex-col items-start">
        {parts.map((p, i) => (
          <span key={i}>
            {p.before}
            <span className="inline-block">{p.word}</span>
            {p.after}
          </span>
        ))}
      </span>
      {now?.before}
      <span
        className="relative inline-block align-bottom text-accent transition-[width] duration-500 ease-[cubic-bezier(.22,1,.36,1)] motion-reduce:transition-none"
        style={{ width }}
      >
        <span ref={ruler} className="invisible absolute start-0 top-0">{now?.word}</span>
        {decrypt ? decrypt.chars.map((c, j) => (
          <span
            key={`${at}-${j}`}
            className={
              j < decrypt.done
                ? 'pn-hero-ch pn-hero-ch-settled'
                : j === decrypt.done
                  ? 'pn-hero-ch pn-hero-ch-edge'
                  : 'pn-hero-ch pn-hero-ch-scram'
            }
          >
            {j < decrypt.done ? c : decrypt.cipher[j]}
          </span>
        )) : now?.word}
      </span>
      {now?.after}
    </span>
  );
}

export function LandingHero({
  heroFit,
  onHeroFit,
  heroWord,
  onHeroWord,
  theme,
  onOpenAuth,
}: {
  heroFit: number;
  onHeroFit: (fit: number) => void;
  heroWord: string;
  onHeroWord: (word: string) => void;
  theme: 'light' | 'dark';
  onOpenAuth: (intent: 'create' | 'login') => void;
}) {
  const { t } = useTranslation('landing');
  return (
    <>
      {/* ── Hero (poster, two-column) ───────────────────────── */}
      <div className="relative grid lg:grid-cols-[minmax(0,1fr)_400px] xl:grid-cols-[minmax(0,1fr)_440px] gap-12 lg:gap-12 xl:gap-16 xl:-me-28 items-center mb-12 sm:mb-16">
      {/* Below lg the card column (and its asanoha patch) is hidden, so
          this twin keeps the motif on phones and tablets: same pattern,
          bleeding off the top end corner behind the hero text. Own ids
          (-sm): the lg instance sits in a display:none subtree at these
          widths, and pattern/mask refs into hidden defs are unreliable. */}
      <svg
        viewBox="0 0 240 240"
        className="pointer-events-none absolute -top-16 -end-24 h-[380px] w-[380px] text-accent opacity-[0.11] dark:opacity-[0.15] lg:hidden"
        fill="none"
        aria-hidden="true"
      >
        <defs>
          <pattern id="pn-asanoha-sm" width="40" height="46" patternUnits="userSpaceOnUse">
            <g stroke="currentColor" strokeWidth="1.4">
              <path d="M20 0 L20 23 M20 23 L0 11.5 M20 23 L40 11.5 M20 23 L0 34.5 M20 23 L40 34.5 M20 23 L20 46" />
              <path d="M0 11.5 L20 0 L40 11.5 M0 34.5 L20 46 L40 34.5 M0 11.5 L0 34.5 M40 11.5 L40 34.5" />
            </g>
          </pattern>
          <radialGradient id="pn-asanoha-sm-fade">
            <stop offset="45%" stopColor="#fff" />
            <stop offset="100%" stopColor="#fff" stopOpacity="0" />
          </radialGradient>
          <mask id="pn-asanoha-sm-mask">
            <circle cx="120" cy="120" r="120" fill="url(#pn-asanoha-sm-fade)" />
          </mask>
        </defs>
        <rect width="240" height="240" fill="url(#pn-asanoha-sm)" mask="url(#pn-asanoha-sm-mask)" />
      </svg>
      <div className="max-w-3xl">
        <a
          href="https://github.com/LifetimeLabsHQ/PrivacyNotes.app"
          target="_blank"
          rel="noopener noreferrer"
          className="pn-fx-track inline-flex items-center gap-2 rounded-full border border-[var(--wl-emerald)]/40 bg-[var(--wl-tint-green)] px-3 py-1 text-meta font-bold text-[var(--wl-emerald)] uppercase tracking-[0.08em] hover:bg-[var(--wl-emerald)]/15 transition mb-6"
        >
          <Lock className="shrink-0" />
          {t('hero.badge')}
        </a>
        <h2 className="text-display-5 sm:text-display-7 lg:text-display-6 font-black tracking-tight leading-[1.05] text-[var(--wl-ink)]">
          <span className="sr-only">{t('hero.headlineSr')}</span>
          <Trans
            i18nKey="landing:hero.headline"
            parent="span"
            aria-hidden="true"
            className="block"
            // Shrunk to fit the widest rotating word on a narrow screen: a fitted size, outside the type roles.
            data-type-exempt=""
            style={heroFit < 1 ? { fontSize: `${heroFit}em` } : undefined}
            components={{
              rotate: <HeroRotator onFit={onHeroFit} onWord={onHeroWord} />,
              br: <br />,
              stroke: (
                <span
                  data-hero-stroke
                  className="block w-fit leading-[1.05]"
                  style={{
                    WebkitTextStroke: '2.5px rgb(var(--pn-accent))',
                    color: 'var(--wl-bg)',
                    paintOrder: 'stroke',
                  }}
                />
              ),
            }}
          />
        </h2>
        <p className="mt-6 text-heading sm:text-display text-[var(--wl-sub)] leading-relaxed max-w-xl">
          {t('hero.subhead')}
        </p>
        <CtaPair className="mt-8" label={t('header.createVault')} onCreate={() => onOpenAuth('create')} />
        <p className="mt-3 text-small text-[var(--wl-muted)]">
          {t('hero.microcopy')}
          {' '}
          <button
            type="button"
            onClick={() => onOpenAuth('login')}
            className="cursor-pointer text-accent font-semibold underline hover:no-underline"
          >
            {t('hero.alreadyHaveVault')}
          </button>
        </p>
        {/* Trust chip: release-integrity proof at the moment of the first
            decision. Deliberately just this one - the PrivacyTools badge
            and the nosubscription.org badge keep their own sections. */}
        <div className="mt-6 flex flex-wrap items-center gap-2">
          <a
            href={GITHUB_RELEASES_URL}
            target="_blank"
            rel="noopener"
            className="pn-fx-arrow inline-flex items-center gap-1.5 rounded-full border border-[var(--wl-line)] bg-[var(--wl-card)]/70 px-3 py-1.5 text-small font-semibold text-[var(--wl-sub)] hover:text-[var(--wl-ink)] transition"
          >
            <GithubLogo weight="fill" className="shrink-0" aria-hidden="true" />
            {t('hero.trustSigned')}
          </a>
        </div>
      </div>

      {/* Hero visual: a small copy of the app, pure CSS */}
      <div className="relative hidden lg:block h-[480px]">
        {/* Asanoha (hemp leaf) patch in faint brand blue: the washi
            pattern behind the tilted cards, replacing the old sparkle
            glyph. Inline SVG, about 1 KB; the radial mask dissolves the
            edges so it reads as a watermark, not a tile. */}
        <svg
          viewBox="0 0 240 240"
          className="pointer-events-none absolute -top-10 -start-16 h-[560px] w-[560px] text-accent opacity-[0.13] dark:opacity-[0.17]"
          fill="none"
          aria-hidden="true"
        >
          <defs>
            <pattern id="pn-asanoha" width="40" height="46" patternUnits="userSpaceOnUse">
              <g stroke="currentColor" strokeWidth="1.4">
                <path d="M20 0 L20 23 M20 23 L0 11.5 M20 23 L40 11.5 M20 23 L0 34.5 M20 23 L40 34.5 M20 23 L20 46" />
                <path d="M0 11.5 L20 0 L40 11.5 M0 34.5 L20 46 L40 34.5 M0 11.5 L0 34.5 M40 11.5 L40 34.5" />
              </g>
            </pattern>
            <radialGradient id="pn-asanoha-fade">
              <stop offset="45%" stopColor="#fff" />
              <stop offset="100%" stopColor="#fff" stopOpacity="0" />
            </radialGradient>
            <mask id="pn-asanoha-mask">
              <circle cx="120" cy="120" r="120" fill="url(#pn-asanoha-fade)" />
            </mask>
          </defs>
          <rect width="240" height="240" fill="url(#pn-asanoha)" mask="url(#pn-asanoha-mask)" />
        </svg>
        {/* The app, small and live: each pillar in the sidebar opens its
            own panel, and until a visitor picks one the window follows the
            heading's noun. */}
        <HeroApp word={heroWord} />
      </div>
      </div>

      {/* ── Live demo shot: click-through into the sandbox ────
          Sits directly under the hero, ABOVE the pillar grid: the real
          app is the strongest proof on the page, so it comes before the
          feature claims. */}
      <div className="max-w-5xl mx-auto mb-8 sm:mb-10">
        <Kicker className="text-[var(--wl-amber-text)]">{t('demoShot.kicker')}</Kicker>
        <a
          href={demoHref()}
          className="group relative block overflow-hidden rounded-2xl border-2 border-[var(--wl-edge)] bg-[var(--wl-card)]"
        >
          {/* Two captures of the same screen, one per mode, so the shot
              matches the page around it instead of pasting a white app
              onto sumi ink. `key` forces a fresh element on a toggle:
              React reuses one <img> across a src change, and the browser
              keeps painting the old frame until the new file decodes.

              The capture is wider than any column it lands in, so the
              srcset hands the browser a preview sized for the column
              instead of the full-resolution press-kit file. Paths and
              dimensions come from demoScreenshots.ts, which /brand reads
              too.

              loading=lazy keeps the shot out of the first-paint fetch
              race on mobile, where it sits below the fold. NOT
              decoding=async - that attribute left this exact image
              decoded but never painted in Chromium (see the section 49
              gotcha in ui-patterns.md). */}
          <img
            key={theme}
            src={DEMO_SCREENSHOTS[theme === 'dark' ? 'dark' : 'light'].src}
            srcSet={DEMO_SCREENSHOTS[theme === 'dark' ? 'dark' : 'light'].srcSet}
            sizes="(max-width: 1088px) 100vw, 1024px"
            alt=""
            width={DEMO_SCREENSHOTS.light.width}
            height={DEMO_SCREENSHOTS.light.height}
            loading="lazy"
            className="block w-full"
          />
          <span aria-hidden="true" className="absolute inset-0 bg-neutral-950/0 transition group-hover:bg-neutral-950/[0.06]" />
          {/* Amber, like every other "try the demo" CTA on this page. Filled
              rather than the outlined pill used elsewhere, because this one
              sits on a photograph and an outline disappears into it. Note it
              does NOT take pn-fx-conic-btn: that hover paints a black
              background, which would flip an amber button back to black. */}
          <span className="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 inline-flex items-center gap-2 whitespace-nowrap rounded-full bg-amber-500 px-5 sm:px-7 py-3 sm:py-3.5 text-body sm:text-title font-bold text-neutral-950 shadow-[0_4px_14px_rgba(10,10,10,0.28)] transition group-hover:bg-amber-400">
            {t('hero.tryDemo')}
            <ArrowUpRight className="shrink-0" aria-hidden="true" />
          </span>
        </a>
        <p className="mt-3 text-center text-small text-[var(--wl-muted)]">{t('demoShot.caption')}</p>
      </div>

      {/* ── The typewriter on a seam ──────────────────────────
          The footer's closing line (footerLines.ts), set on a hairline
          under the demo shot's caption: half above the line, half
          below, like the footer's own seam. Spec: */}
      <div className="pn-seam -mx-5 sm:-mx-8 mt-14 mb-14 sm:mb-16 border-t border-[var(--wl-line)]">
        <FooterLines />
      </div>

      {/* ── Featured on PrivacyTools.io badge ─────────────────
          Live star rating, served from our own origin: worker.ts
          proxies it at /badge/privacytools.svg for the same reason
          it proxies favicons - this page promises no tracking, so
          it stays single-origin. The badge is a fixed brand asset;
          its light artwork sits on its own card in both modes. */}
      <div className="mb-14 sm:mb-20 flex flex-col items-center">
        <a href="https://privacytools.io/app/privacynotes" target="_blank" rel="noopener">
          <img
            src="/badge/privacytools.svg"
            alt={t('badges.privacyToolsAlt')}
            width="272"
            height="46"
            loading="lazy"
          />
        </a>
      </div>
    </>
  );
}
