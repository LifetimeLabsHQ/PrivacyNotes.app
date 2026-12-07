/**
 * Scroll-scrubbed "20 Big Tech apps -> 1 app" showcase directly below the
 * Markdown slab at the end of the Pillar Band, handing off into #downloads.
 *
 * Sweeps from 0 to 1 while the card itself is completely inside the viewport:
 * starts only once the card has fully entered (~36% from top) and finishes at
 * ~68 px from top (right below the 56 px sticky nav), so the reader sees all
 * 20 Big Tech icons intact first, watches them fly into the Trash mid-screen,
 * and sees PrivacyNotes finish completely on screen with zero dead spacer.
 *
 * Only mainstream Big Tech / corporate cloud apps across 20 distinct real
 * categories PrivacyNotes actually replaces - never browsers and never smaller
 * or privacy-focused alternatives. Reuses existing icons in public/help/icons/
 * plus landing-only 128 px WebPs in public/marketing/sweep/ (stripped from
 * native app builds by pn-strip-marketing-assets).
 *
 * Exempt from UI lint like LandingPage.tsx and LandingShowcase.tsx.
 */
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Brand } from './Brand';
import { LogoIcon } from './LogoIcon';

/** Brand names (untranslated, matching GUIDE_META in guides.ts), icon path, framing, badge, and category key. */
const BIG_TECH_APPS = [
  { name: 'Apple Notes', src: '/help/icons/apple-notes.svg', full: true, badge: '4', cat: 'shell:tagsRail.notes' },
  { name: 'Notion', src: '/help/icons/notion.webp', full: true, badge: '2', cat: 'notes:templates.title' },
  { name: 'Evernote', src: '/help/icons/evernote.svg', full: false, badge: '', cat: 'shell:extensionConnect.clips' },
  { name: 'Microsoft To Do', src: '/help/icons/microsoft-to-do.svg', full: false, badge: '9+', cat: 'shell:tagsRail.tasks' },
  { name: 'Trello', src: '/marketing/sweep/trello.webp', full: true, badge: '', cat: 'notes:newMenu.kanban' },
  { name: 'LastPass', src: '/help/icons/lastpass.svg', full: true, badge: '', cat: 'importExport:shell.tabVault' },
  { name: 'Google Auth', src: '/marketing/sweep/google-authenticator.webp', full: true, badge: '', cat: 'security:modal.tabTwoFactor' },
  { name: 'Google Calendar', src: '/help/icons/google-calendar.svg', full: true, badge: '3', cat: 'shell:tagsRail.calendar' },
  { name: 'Apple Contacts', src: '/marketing/sweep/apple-contacts.webp', full: true, badge: '', cat: 'shell:tagsRail.contacts' },
  { name: 'Google Drive', src: '/marketing/sweep/google-drive.webp', full: true, badge: '', cat: 'shell:tagsRail.files' },
  { name: 'Dropbox', src: '/marketing/sweep/dropbox.webp', full: true, badge: '', cat: 'sweep.catBackups' },
  { name: 'Apple Journal', src: '/help/icons/apple-journal.webp', full: true, badge: '', cat: 'pillars.journalName' },
  { name: 'Medisafe', src: '/marketing/sweep/medisafe.webp', full: true, badge: '1', cat: 'settings:calendar.reminderTitleMedications' },
  { name: 'Miro', src: '/marketing/sweep/miro.webp', full: true, badge: '', cat: 'notes:newMenu.mindmap' },
  { name: 'Lucidchart', src: '/marketing/sweep/lucidchart.webp', full: true, badge: '', cat: 'notes:newMenu.flowchart' },
  { name: 'Adobe Acrobat', src: '/marketing/sweep/adobe-acrobat.webp', full: true, badge: '', cat: 'sweep.catPdf' },
  { name: 'CamScanner', src: '/marketing/sweep/camscanner.webp', full: true, badge: '', cat: 'sweep.catPageScan' },
  { name: 'Google Translate', src: '/marketing/sweep/google-translate.webp', full: true, badge: '', cat: 'notes:translate.action' },
  { name: 'Voice Memos', src: '/marketing/sweep/apple-voice-memos.webp', full: true, badge: '', cat: 'sweep.catVoice' },
  { name: 'Strava', src: '/help/icons/strava.svg', full: true, badge: '', cat: 'sweep.catGpx' },
] as const;

const DOCK_ICONS = [
  { src: '/help/icons/apple-notes.svg', full: true },
  { src: '/help/icons/notion.webp', full: true },
  { src: '/marketing/sweep/trello.webp', full: true },
  { src: '/help/icons/lastpass.svg', full: true },
  { src: '/help/icons/google-calendar.svg', full: true },
  { src: '/marketing/sweep/google-drive.webp', full: true },
  { src: '/marketing/sweep/miro.webp', full: true },
  { src: '/marketing/sweep/adobe-acrobat.webp', full: true },
] as const;

const END_TOP_PX = 68;
const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v);

export function LandingAppSweep() {
  const { t } = useTranslation('landing');
  const cardRef = useRef<HTMLDivElement>(null);
  const tileRefs = useRef<(HTMLDivElement | null)[]>([]);
  const afterRef = useRef<HTMLDivElement>(null);
  const trashSvgRef = useRef<SVGSVGElement>(null);
  const trashBitsRef = useRef<HTMLDivElement>(null);
  const dockJunkRefs = useRef<(HTMLSpanElement | null)[]>([]);
  const dockPnRef = useRef<HTMLSpanElement>(null);

  const [trashed, setTrashed] = useState(0);
  // Optional manual toggle when clicking the Trash bin (or under reduced motion);
  // cleared as soon as the user scrolls again on motion-enabled devices.
  const overrideRef = useRef<number | null>(null);
  const lastScrollY = useRef(0);

  const applyProgress = (p: number) => {
    const clamped = clamp01(p);
    let count = 0;
    const isNarrow = typeof window !== 'undefined' && window.innerWidth < 640;
    const cols = isNarrow ? 4 : 5;

    for (let i = 0; i < BIG_TECH_APPS.length; i++) {
      const el = tileRefs.current[i];
      const start = (i / BIG_TECH_APPS.length) * 0.54;
      const local = clamp01((clamped - start) / 0.34);
      if (local > 0.58) count++;
      if (!el) continue;
      const row = Math.floor(i / cols);
      const col = i % cols;
      const dx = isNarrow ? -(col * 40 + 18) * local : -(175 + col * 28) * local;
      const dy = isNarrow ? -(48 + row * 42) * local : -(18 + row * 40) * local;
      const scale = 1 - 0.86 * local;
      const rot = -18 * local;
      el.style.transform = local === 0 ? '' : `translate3d(${dx.toFixed(1)}px, ${dy.toFixed(1)}px, 0) scale(${scale.toFixed(3)}) rotate(${rot.toFixed(1)}deg)`;
      el.style.opacity = String(1 - local);
    }

    const afterEl = afterRef.current;
    if (afterEl) {
      const ap = clamp01((clamped - 0.58) / 0.3);
      afterEl.style.opacity = String(ap);
      afterEl.style.transform = `scale(${(0.88 + 0.12 * ap).toFixed(3)})`;
      afterEl.style.pointerEvents = ap > 0.5 ? 'auto' : 'none';
    }

    const bits = trashBitsRef.current;
    if (bits) {
      const bp = count > 1 ? clamp01(count / 10) : 0;
      bits.style.opacity = bp.toFixed(2);
      bits.style.transform = `translateY(${(4 * (1 - bp)).toFixed(1)}px)`;
    }
    const trashSvg = trashSvgRef.current;
    if (trashSvg) {
      trashSvg.style.transform = count >= 14 ? 'scale(1.12)' : count >= 4 ? 'scale(1.05)' : 'scale(1)';
    }

    const dockCollapse = clamp01((clamped - 0.2) / 0.5);
    for (let i = 0; i < DOCK_ICONS.length; i++) {
      const dot = dockJunkRefs.current[i];
      if (!dot) continue;
      dot.style.width = `${(20 * (1 - dockCollapse)).toFixed(1)}px`;
      dot.style.opacity = String(1 - dockCollapse);
      dot.style.marginInlineEnd = `${(5 * (1 - dockCollapse)).toFixed(1)}px`;
    }
    const pnChip = dockPnRef.current;
    if (pnChip) {
      const show = clamp01((clamped - 0.56) / 0.3);
      pnChip.style.opacity = String(show);
      pnChip.style.transform = `scale(${(0.9 + 0.1 * show).toFixed(3)})`;
    }

    setTrashed((prev) => (prev === count ? prev : count));
  };

  useEffect(() => {
    const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    if (reduced) {
      overrideRef.current = 1;
      applyProgress(1);
      return;
    }

    lastScrollY.current = window.scrollY;
    let raf = 0;

    const measure = () => {
      raf = 0;
      if (overrideRef.current !== null) {
        applyProgress(overrideRef.current);
        return;
      }
      const card = cardRef.current;
      if (!card) return;
      const vh = window.innerHeight || 800;
      const rect = card.getBoundingClientRect();
      // Start only after the card is solidly in view (~36% from top, or once
      // the bottom has entered on shorter screens) and finish right below the
      // 56 px sticky navbar so the whole punchline lands on screen.
      const startY = Math.max(END_TOP_PX + 150, Math.min(vh * 0.36, vh - rect.height + 24));
      const p = clamp01((startY - rect.top) / Math.max(140, startY - END_TOP_PX));
      applyProgress(p);
    };

    const schedule = () => {
      if (Math.abs(window.scrollY - lastScrollY.current) > 8) {
        overrideRef.current = null;
        lastScrollY.current = window.scrollY;
      }
      if (!raf) raf = window.requestAnimationFrame(measure);
    };

    measure();
    window.addEventListener('scroll', schedule, { passive: true });
    window.addEventListener('resize', schedule, { passive: true });
    return () => {
      if (raf) window.cancelAnimationFrame(raf);
      window.removeEventListener('scroll', schedule);
      window.removeEventListener('resize', schedule);
    };
  }, []);

  const toggleManual = () => {
    const next = trashed >= BIG_TECH_APPS.length - 2 ? 0 : 1;
    overrideRef.current = next;
    applyProgress(next);
  };

  const done = trashed >= BIG_TECH_APPS.length;
  const remaining = done ? 1 : Math.max(1, BIG_TECH_APPS.length - trashed);

  return (
    <div
      ref={cardRef}
      className="mt-2.5 sm:mt-3 rounded-2xl border-2 border-[var(--wl-edge)] bg-[var(--wl-card)] p-5 sm:p-7"
    >
      <div className="mb-4 sm:mb-5">
        <div className="font-mono text-meta font-semibold uppercase tracking-[0.2em] text-accent">
          {'// '}{t('sweep.kicker')}
        </div>
        <h2 className="mt-2 text-display-2 sm:text-display-3 font-black tracking-tight text-[var(--wl-ink)]">
          {t('sweep.heading')}
        </h2>
        <p className="mt-1.5 text-body leading-relaxed text-[var(--wl-sub)]">
          {t('sweep.sub')}
        </p>
      </div>

      {/* Desktop frame: light & dark washi desktop surface */}
      <div
        dir="ltr" // rtl-ok: desktop window chrome and trash flight coordinates stay left-to-right
        className="overflow-hidden rounded-2xl border-2 border-[var(--wl-edge)] bg-gradient-to-br from-[var(--wl-tint-blue)] via-[var(--wl-card)] to-[var(--wl-tint)]"
      >
        {/* Window top bar */}
        <div className="flex items-center justify-between gap-2 border-b border-[var(--wl-line)] bg-[var(--wl-card)] px-3.5 py-2">
          <div aria-hidden="true" className="flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-full bg-[var(--wl-line)]" />
            <span className="h-2.5 w-2.5 rounded-full bg-[var(--wl-line)]" />
            <span className="h-2.5 w-2.5 rounded-full bg-[var(--wl-line)]" />
          </div>
          <span
            className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 font-mono text-meta font-bold transition-colors ${
              done
                ? 'bg-[var(--wl-tint-green)] text-[var(--wl-emerald)]'
                : 'bg-[var(--wl-cost)]/15 text-[var(--wl-cost)]'
            }`}
          >
            <span aria-hidden="true" className="h-1.5 w-1.5 rounded-full bg-current" />
            {t('sweep.countApps', { count: remaining })}
          </span>
        </div>

        {/* Desktop stage: Trash + Launcher */}
        <div className="grid grid-cols-1 gap-3 p-3.5 sm:grid-cols-[84px_minmax(0,1fr)] sm:p-5">
          <div className="flex items-center justify-start sm:flex-col sm:justify-start sm:pt-2">
            <button
              type="button"
              onClick={toggleManual}
              aria-label={t('sweep.trashAria')}
              className="group relative flex cursor-pointer items-center gap-2 rounded-xl px-2 py-1.5 transition hover:bg-[var(--wl-ink)]/5 sm:flex-col sm:gap-1"
            >
              <div className="relative h-12 w-12 shrink-0">
                {/* Overflowing Big Tech icons peeking out of the Trash bin */}
                <div
                  ref={trashBitsRef}
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-x-0 top-0 flex justify-center opacity-0"
                >
                  <img src="/marketing/sweep/adobe-acrobat.webp" alt="" width={16} height={16} className="-rotate-12 h-4 w-4 rounded-[4px]" loading="lazy" />
                  <img src="/marketing/sweep/miro.webp" alt="" width={16} height={16} className="-mx-1 -mt-1 rotate-6 h-4 w-4 rounded-[4px]" loading="lazy" />
                  <img src="/marketing/sweep/dropbox.webp" alt="" width={16} height={16} className="rotate-12 h-4 w-4 rounded-[4px]" loading="lazy" />
                </div>
                <svg
                  ref={trashSvgRef}
                  width="48"
                  height="48"
                  viewBox="0 0 48 48"
                  fill="none"
                  aria-hidden="true"
                  className="relative transition-transform duration-200 motion-reduce:transition-none"
                >
                  <path
                    d="M12 16h24l-2.4 25a2.5 2.5 0 0 1-2.5 2.3H16.9a2.5 2.5 0 0 1-2.5-2.3L12 16Z"
                    fill="var(--wl-card)"
                    stroke="var(--wl-ink)"
                    strokeWidth="2.2"
                    strokeLinejoin="round"
                  />
                  <path d="M9.5 16h29" stroke="var(--wl-ink)" strokeWidth="2.2" strokeLinecap="round" />
                  <path d="M19 22v15M24 22v15M29 22v15" stroke="var(--wl-sub)" strokeWidth="1.8" strokeLinecap="round" />
                </svg>
              </div>
              <span className="text-center font-mono text-meta font-semibold text-[var(--wl-sub)]">
                {t('sweep.trashCount', { count: trashed })}
              </span>
            </button>
          </div>

          {/* Launcher card */}
          <div className="relative overflow-hidden rounded-xl border-[1.5px] border-[var(--wl-line)] bg-[var(--wl-card)]/92 p-3.5 sm:p-5">
            <div className="grid grid-cols-4 gap-x-2 gap-y-3 sm:grid-cols-5 sm:gap-x-3 sm:gap-y-3.5">
              {BIG_TECH_APPS.map(({ name, src, full, badge, cat }, i) => (
                <div
                  key={name}
                  ref={(el) => { tileRefs.current[i] = el; }}
                  className="flex flex-col items-center gap-1 will-change-transform"
                >
                  <span aria-hidden="true" className="relative inline-flex">
                    <span
                      /* theme-ok: fixed white app-icon surface so transparent Big Tech marks stay crisp in dark mode */
                      className={`flex h-10 w-10 items-center justify-center overflow-hidden rounded-[11px] border border-[var(--wl-line)] bg-white shadow-sm sm:h-11 sm:w-11${full ? '' : ' p-1.5'}`}
                    >
                      <img
                        src={src}
                        alt=""
                        width={44}
                        height={44}
                        loading="lazy"
                        className={full ? 'h-full w-full object-cover' : 'h-full w-full object-contain'}
                      />
                    </span>
                    {badge && (
                      <span className="absolute -end-1.5 -top-1.5 rounded-full border-[1.5px] border-[var(--wl-card)] bg-red-600 px-1.5 py-px font-mono text-meta font-extrabold leading-none text-white">
                        {badge}
                      </span>
                    )}
                  </span>
                  <span className="w-full truncate text-center text-meta font-bold leading-tight text-[var(--wl-ink)]">
                    {name}
                  </span>
                  <span className="hidden w-full truncate text-center text-meta leading-tight text-[var(--wl-sub)] sm:block">
                    {t(cat)}
                  </span>
                </div>
              ))}
            </div>

            {/* Clean after-state overlay */}
            <div
              ref={afterRef}
              className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center gap-2 p-5 text-center opacity-0"
            >
              <LogoIcon size={56} className="text-accent drop-shadow-sm" />
              <div className="text-heading sm:text-display font-black tracking-tight text-[var(--wl-ink)]">
                <Brand />
              </div>
              <p className="max-w-sm text-small sm:text-body leading-relaxed text-[var(--wl-sub)]">
                {t('sweep.afterBody')}
              </p>
              <span className="mt-1 inline-flex items-center gap-1.5 rounded-full bg-[var(--wl-tint-green)] px-3 py-1 font-mono text-meta font-bold text-[var(--wl-emerald)]">
                <span aria-hidden="true" className="h-1.5 w-1.5 rounded-full bg-current" />
                {t('sweep.afterBadge')}
              </span>
            </div>
          </div>
        </div>

        {/* Bottom dock bar */}
        <div className="flex items-center justify-between gap-2 border-t border-[var(--wl-line)] bg-[var(--wl-card)]/90 px-3.5 py-2">
          <div className="flex min-h-[24px] items-center">
            {DOCK_ICONS.map(({ src, full }, i) => (
              <span
                key={src}
                ref={(el) => { dockJunkRefs.current[i] = el; }}
                aria-hidden="true"
                /* theme-ok: fixed white mini-dock tile so icons stay legible in dark mode */
                className={`inline-flex h-5 w-5 items-center justify-center overflow-hidden rounded-[5px] bg-white${full ? '' : ' p-0.5'}`}
                style={{ marginInlineEnd: 5 }}
              >
                <img src={src} alt="" width={20} height={20} loading="lazy" className={full ? 'h-full w-full shrink-0 object-cover' : 'h-full w-full shrink-0 object-contain'} />
              </span>
            ))}
            <span
              ref={dockPnRef}
              className="inline-flex items-center gap-1.5 rounded-md bg-[var(--wl-tint-blue)] px-2 py-0.5 text-meta font-bold text-accent opacity-0"
            >
              <LogoIcon size={14} className="shrink-0 text-accent" />
              <Brand />
            </span>
          </div>
          <span className="font-mono text-meta font-semibold text-[var(--wl-sub)] tabular-nums">
            {t('sweep.running', { count: remaining })}
          </span>
        </div>
      </div>
    </div>
  );
}
