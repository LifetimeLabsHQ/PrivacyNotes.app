import { useTranslation } from 'react-i18next';
import type { CSSProperties, MouseEvent } from 'react';
import { ArrowRight, ChartBar, Clock, ClockCounterClockwise, Copy, Export, FileText, Moon, Package, Pill, PlusCircle, TerminalWindow } from '../icons';
import { TRACKER_ICONS } from '../trackers/icons';
import { Kicker, MEDS } from './shared';
import type { DoseState } from './shared';

/* A pill's value bubble hangs off the pill's own edge, never centered: a
   centered bubble is wider than its pill and ran off the page on the first
   pill of a row. Pills in the left half of the viewport anchor it to their
   start edge, pills in the right half to their end edge, so the bubble always
   grows toward the middle of the page. Decided per hover, on the row. */
function peekSide(e: MouseEvent<HTMLDivElement>) {
  const pill = (e.target as HTMLElement).closest('.pn-fx-peek');
  if (!pill) return;
  const r = pill.getBoundingClientRect();
  const rtl = getComputedStyle(pill).direction === 'rtl';
  const farHalf = r.left + r.width / 2 > window.innerWidth / 2;
  pill.classList.toggle('pn-fx-peek-end', rtl ? !farHalf : farHalf);
}

/* The built-in trackers in the app's own pill order, the first a person
   meets at the top of a journal. A tracker added to TRACKER_ICONS belongs
   here too; the landing row is the one place outside the app that lists them. */
const LANDING_TRACKERS = ['mood', 'emotions', 'sleep', 'sleepScore', 'heartRate', 'bloodPressure', 'activity', 'medication', 'energy', 'focus', 'weight', 'steps', 'water', 'screenTime', 'caffeine', 'pain', 'social'] as const;
/* Two weeks of doses for the Medication card, two of them skipped. */
const DOSE_DAYS = [true, true, true, false, true, true, true, true, true, false, true, true, true, true] as const;
export const MONTH_DOSES = [true, true, true, true, true, false, true, true, true, true, true, true, true, true, true, true, false, true, true, true, true, true, true, true, true, true, true] as const;
export const MONTH_TAKEN = MONTH_DOSES.filter(Boolean).length;

export function LandingWellness({
  doses,
  dosesTaken,
  adherencePct,
  onCycleDose,
}: {
  doses: DoseState[];
  dosesTaken: number;
  adherencePct: number;
  onCycleDose: (i: number) => void;
}) {
  const { t } = useTranslation('landing');
  return (
    <>
      {/* ── Mood & Wellness Tracker deep dive ─────────────── */}
      <div className="mx-auto mb-14">
        <Kicker className="text-[var(--wl-emerald)]">{t('mood.kicker')}</Kicker>
        <h2 className="text-display-3 sm:text-display-5 font-black tracking-tight text-[var(--wl-ink)]">
          {t('mood.heading')}
        </h2>
        <p className="mt-4 text-title text-[var(--wl-sub)] leading-relaxed">
          {t('mood.intro')}
        </p>

        {/* Every built-in tracker as a pill, in the app's own order and with
            the app's own glyphs (TRACKER_ICONS) and names (the trackers
            catalog), so the row cannot drift from the real set. A pill
            presses flat on hover like the "And also" pills, fills with ink,
            and a sample value pops up above it: the one number a tracker
            holds on a day. The rows sit 2rem apart where a pointer can hover, so
            the bubble lands in the gap and covers no pill; a touch screen
            keeps the tight rows and gets no bubble at all, because iOS
            fakes a hover on tap and would leave it over the row before; a value inside the pill was tried
            and widened it, which pushed the row's last pill onto a new line
            while you looked. The samples are marketing copy, not app data.
            The last pill is the custom tracker and the one Pro thing here. */}
        <div className="pn-fx-popmix mt-7 flex flex-wrap gap-x-2.5 gap-y-2.5 [@media(hover:hover)]:gap-y-8" onMouseOver={peekSide}>
          {LANDING_TRACKERS.map((id) => (
            <span key={id} data-peek={t(`mood.peek.${id}`)} className="pn-fx-peek inline-flex items-center gap-1.5 rounded-full border-[1.5px] border-[var(--wl-chip-border)] bg-[var(--wl-card)] px-3 py-1.5 text-small font-semibold text-[var(--wl-chip-text)] [&_svg]:text-[var(--wl-emerald)]">
              {TRACKER_ICONS[id]}
              {t(`trackers:labels.${id}`)}
            </span>
          ))}
          <span data-peek={t('mood.peek.custom')} className="pn-fx-peek pn-fx-peek-pro inline-flex items-center gap-1.5 rounded-full border-[1.5px] border-dashed border-[var(--wl-amber-border)] bg-[var(--wl-card)] px-3 py-1.5 text-small font-semibold text-[var(--wl-amber-text)]">
            <PlusCircle />
            {t('mood.pillCustom')}
          </span>
        </div>

        {/* What you get back: four cards, each with the shape of its own
            result, and each result moves on hover. The digits are literals
            for the same reason the pillar tiles' are: a numeral reads the
            same in every catalog. */}
        <div className="mt-6 grid sm:grid-cols-2 gap-4">
          <div className="pn-fx-rank rounded-2xl border-2 border-[var(--wl-edge)] bg-[var(--wl-card)] p-5 space-y-2">
            <div className="inline-flex h-9 w-9 items-center justify-center rounded-lg bg-[var(--wl-tint-green)] text-[var(--wl-emerald)]">
              <ChartBar size={20} weight="duotone" />
            </div>
            <div className="font-extrabold text-[var(--wl-ink)]">{t('stats:wellness.subTabs.patterns')}</div>
            <p className="text-body text-[var(--wl-sub)] leading-relaxed">
              {t('mood.cardPatternsBody')}
            </p>
            <div aria-hidden="true" className="pt-2 space-y-1.5 font-mono text-meta text-[var(--wl-sub)]">
              {([['sleep', '70%', '+2.1'], ['steps', '48%', '+1.4'], ['caffeine', '22%', '-0.7']] as const).map(([id, w, delta]) => (
                <div key={id} className="pn-fx-rank-row flex items-center gap-2">
                  <span className="shrink-0 min-w-16">{t(`trackers:labels.${id}`)}</span>
                  <span className="flex-1 h-2 rounded-full bg-[var(--wl-ink)]/10 overflow-hidden">
                    <span className={`pn-fx-rank-bar block h-full rounded-full ${delta.startsWith('-') ? 'bg-[var(--wl-amber-border)]' : 'bg-[var(--wl-emerald)]'}`} style={{ '--w': w } as CSSProperties} />
                  </span>
                  <span dir="ltr" className="w-9 text-end tabular-nums">{delta}</span> {/* rtl-ok: a signed number stays LTR */}
                </div>
              ))}
            </div>
          </div>

          <div className="pn-fx-rank pn-fx-next rounded-2xl border-2 border-[var(--wl-edge)] bg-[var(--wl-card)] p-5 space-y-2">
            <div className="inline-flex h-9 w-9 items-center justify-center rounded-lg bg-[var(--wl-tint-green)] text-[var(--wl-emerald)]">
              <Moon size={20} weight="duotone" />
            </div>
            <div className="font-extrabold text-[var(--wl-ink)]">{t('stats:wellness.subTabs.explore')}</div>
            <p className="text-body text-[var(--wl-sub)] leading-relaxed">
              {t('mood.cardExploreBody')}
            </p>
            <div aria-hidden="true" className="pt-2 space-y-1.5 font-mono text-meta text-[var(--wl-sub)]">
              <div className="pn-fx-rank-row flex items-center gap-2">
                <span className="shrink-0 min-w-16">{t('mood.vizTonight')}</span>
                <span className="flex-1 h-2 rounded-full bg-[var(--wl-ink)]/10 overflow-hidden">
                  <span className="pn-fx-rank-bar block h-full rounded-full bg-[var(--wl-ink)]/60" style={{ '--w': '44%' } as CSSProperties} />
                </span>
                <span dir="ltr" className="w-14 text-end tabular-nums">7.5 h</span> {/* rtl-ok: a measurement stays LTR */}
              </div>
              <div className="flex items-center gap-2 ps-1 text-[var(--wl-emerald)]">
                <ArrowRight weight="bold" className="pn-fx-next-arrow" />
              </div>
              <div className="pn-fx-rank-row flex items-center gap-2">
                <span className="shrink-0 min-w-16">{t('mood.vizTomorrow')}</span>
                <span className="flex-1 h-2 rounded-full bg-[var(--wl-ink)]/10 overflow-hidden">
                  <span className="pn-fx-rank-bar block h-full rounded-full bg-[var(--wl-emerald)]" style={{ '--w': '78%' } as CSSProperties} />
                </span>
                <span dir="ltr" className="w-14 text-end tabular-nums">7.8</span> {/* rtl-ok: a number stays LTR */}
              </div>
            </div>
          </div>

          <div className="pn-fx-dose rounded-2xl border-2 border-[var(--wl-edge)] bg-[var(--wl-card)] p-5 space-y-2">
            <div className="inline-flex h-9 w-9 items-center justify-center rounded-lg bg-[var(--wl-tint-green)] text-[var(--wl-emerald)]">
              <Pill size={20} weight="duotone" />
            </div>
            <div className="font-extrabold text-[var(--wl-ink)]">{t('mood.cardMedsTitle')}</div>
            <p className="text-body text-[var(--wl-sub)] leading-relaxed">
              {t('mood.cardMedsBody')}
            </p>
            <div aria-hidden="true" className="pt-2 grid grid-cols-14 gap-1.5">
              {DOSE_DAYS.map((taken, i) => (
                <span key={i} className={`pn-fx-dose-dot block aspect-square rounded-full ${taken ? 'bg-[var(--wl-emerald)]' : 'bg-[var(--wl-line)]'}`} />
              ))}
            </div>
          </div>

          <div className="pn-fx-hand rounded-2xl border-2 border-[var(--wl-edge)] bg-[var(--wl-card)] p-5 space-y-2">
            <div className="inline-flex h-9 w-9 items-center justify-center rounded-lg bg-[var(--wl-tint-green)] text-[var(--wl-emerald)]">
              <Export size={20} weight="duotone" />
            </div>
            <div className="font-extrabold text-[var(--wl-ink)]">{t('mood.cardShareTitle')}</div>
            <p className="text-body text-[var(--wl-sub)] leading-relaxed">
              {t('mood.cardShareBody')}
            </p>
            <div aria-hidden="true" className="pt-2 flex gap-2">
              <span className="pn-fx-hand-chip inline-flex items-center gap-1.5 rounded-lg border-[1.5px] border-[var(--wl-line)] bg-[var(--wl-bg)] px-2.5 py-1.5 text-small font-semibold text-[var(--wl-ink)]">
                <FileText weight="duotone" className="text-[var(--wl-emerald)]" />
                {t('mood.vizReport')}
              </span>
              <span className="pn-fx-hand-chip inline-flex items-center gap-1.5 rounded-lg border-[1.5px] border-[var(--wl-line)] bg-[var(--wl-bg)] px-2.5 py-1.5 text-small font-semibold text-[var(--wl-ink)]">
                <Copy weight="duotone" className="text-[var(--wl-emerald)]" />
                {t('mood.vizPrompt')}
              </span>
            </div>
          </div>
        </div>

        {/* Privacy angle callout - terminal style, matching Under the hood */}
        <div className="pn-fx-stamp pn-fx-stamp-bright mt-4 rounded-xl border border-[var(--wl-ink-line)] bg-[var(--wl-ink-card)] p-6 relative overflow-hidden" data-stamp="NO BACKDOOR">
          <div
            aria-hidden
            className="pointer-events-none absolute inset-0 opacity-[0.04]"
            style={{ backgroundImage: 'linear-gradient(rgba(255,255,255,.1) 1px, transparent 1px), linear-gradient(90deg, rgba(255,255,255,.1) 1px, transparent 1px)', backgroundSize: '24px 24px' }}
          />
          <div className="relative">
            <div className="flex items-center gap-2 mb-3">
              <TerminalWindow className="text-emerald-400" />
              <span className="text-small font-mono font-medium text-emerald-400 uppercase tracking-widest">{t('mood.encryptedHeading')}</span>
            </div>
            <p className="text-body text-[var(--wl-ink-text)] leading-relaxed">
              {t('mood.encryptedBody')}
            </p>
          </div>
        </div>
      </div>

      {/* ── Medication deep dive ───────────────────────────── */}
      <div className="mx-auto mb-14">
        <Kicker className="text-[var(--wl-emerald)]">{t('meds.kicker')}</Kicker>
        <h2 className="text-display-3 sm:text-display-5 font-black tracking-tight text-[var(--wl-ink)]">
          {t('meds.heading')}
        </h2>
        <p className="mt-4 text-title text-[var(--wl-sub)] leading-relaxed">
          {t('meds.intro')}
        </p>

        {/* The day as one capsule, cut into one segment per dose. A tap
            moves a dose round: due, taken, skipped, due. The count above,
            the adherence figure and today's dot in the month below follow
            it, so the reader does the one thing the pillar asks and sees
            every surface answer. Green is taken, amber is skipped, the
            same two colours the Statistics calendar uses. The month is
            marketing data, like the tracker pills' sample values; only the
            last dot is live. Below sm a segment shows the time and hides
            the dose, or four segments cannot share a phone's width. */}
        <div className="mt-7 flex items-baseline justify-between font-mono text-meta uppercase tracking-widest text-[var(--wl-sub)]">
          <span>{t('meds.todayLabel')}</span>
          <span>{t('meds.todayCount', { taken: dosesTaken, total: MEDS.length })}</span>
        </div>
        <div className="mt-2 flex h-20 overflow-hidden rounded-full border-[3px] border-[var(--wl-edge)] bg-[var(--wl-card)]">
          {MEDS.map(([time, name, dose], i) => {
            const state = doses[i];
            const stateLabel = t(state === 1 ? 'meds.stateTaken' : state === 2 ? 'meds.stateSkipped' : 'meds.stateDue');
            return (
              <button
                key={name}
                type="button"
                aria-label={`${t(`meds.${name}`)} ${time}: ${stateLabel}`}
                onClick={() => onCycleDose(i)}
                className={`pn-fx-meds-seg flex flex-1 cursor-pointer flex-col items-center justify-center gap-0.5 border-e-[3px] border-[var(--wl-edge)] last:border-e-0 ${state === 1 ? 'bg-[var(--wl-emerald)] text-[var(--wl-bg)]' : state === 2 ? 'bg-[var(--wl-tint-amber)] text-[var(--wl-amber-text)]' : 'text-[var(--wl-ink)] hover:bg-[var(--wl-tint-green)]'}`}
              >
                <span className="text-small font-extrabold sm:text-compact">{t(`meds.${name}`)}</span>
                <span dir="ltr" className="font-mono text-meta opacity-80">{time}<span className="hidden sm:inline"> · {t(`meds.${dose}`)}</span></span> {/* rtl-ok: a clock time and a dose stay LTR */}
              </button>
            );
          })}
        </div>
        <div className="mt-4 flex flex-wrap items-baseline gap-x-4 gap-y-1">
          <span dir="ltr" className="text-display-4 font-black tracking-tight tabular-nums text-[var(--wl-ink)]">{t('meds.adherencePct', { pct: adherencePct })}</span> {/* rtl-ok: a percentage stays LTR */}
          <span className="font-mono text-meta text-[var(--wl-sub)]">{t('meds.adherenceLabel', { days: MONTH_DOSES.length + 1 })}</span>
          <span className="ms-auto flex gap-3 font-mono text-meta text-[var(--wl-sub)]">
            <span className="inline-flex items-center gap-1.5"><span className="h-2 w-2 rounded-full bg-[var(--wl-emerald)]" />{t('meds.legendTaken')}</span>
            <span className="inline-flex items-center gap-1.5"><span className="h-2 w-2 rounded-full bg-[var(--wl-amber-border)]" />{t('meds.legendSkipped')}</span>
          </span>
        </div>
        <div aria-hidden="true" className="mt-3 grid grid-cols-14 sm:grid-cols-28 gap-1">
          {MONTH_DOSES.map((taken, i) => (
            <span key={i} className={`block aspect-square rounded-full ${taken ? 'bg-[var(--wl-emerald)]' : 'bg-[var(--wl-amber-border)]'}`} />
          ))}
          <span className={`block aspect-square rounded-full outline outline-2 outline-offset-1 outline-[var(--wl-ink)] ${dosesTaken === MEDS.length ? 'bg-[var(--wl-emerald)]' : dosesTaken > 0 ? 'bg-[var(--wl-emerald)]/50' : doses.includes(2) ? 'bg-[var(--wl-amber-border)]' : 'bg-[var(--wl-line)]'}`} />
        </div>

        {/* What the pillar adds beyond a log: three cards on the slab lift. */}
        <div className="mt-6 grid sm:grid-cols-3 gap-4">
          <div className="pn-fx-slab rounded-2xl border-2 border-[var(--wl-edge)] bg-[var(--wl-card)] p-5 space-y-2">
            <div className="inline-flex h-9 w-9 items-center justify-center rounded-lg bg-[var(--wl-tint-green)] text-[var(--wl-emerald)]">
              <Clock size={20} weight="duotone" />
            </div>
            <div className="font-extrabold text-[var(--wl-ink)]">{t('meds.cardScheduleTitle')}</div>
            <p className="text-body text-[var(--wl-sub)] leading-relaxed">
              {t('meds.cardScheduleBody')}
            </p>
            <div aria-hidden="true" className="flex flex-wrap gap-1.5 pt-1">
              {(['schedDaily', 'schedTwice', 'schedAlternate', 'schedWeekly', 'schedAsNeeded'] as const).map((k) => (
                <span key={k} className="rounded-md border-[1.5px] border-[var(--wl-line)] bg-[var(--wl-bg)] px-2 py-0.5 text-meta font-semibold text-[var(--wl-ink)]">{t(`meds.${k}`)}</span>
              ))}
            </div>
          </div>

          <div className="pn-fx-slab rounded-2xl border-2 border-[var(--wl-edge)] bg-[var(--wl-card)] p-5 space-y-2">
            <div className="inline-flex h-9 w-9 items-center justify-center rounded-lg bg-[var(--wl-tint-green)] text-[var(--wl-emerald)]">
              <ClockCounterClockwise size={20} weight="duotone" />
            </div>
            <div className="font-extrabold text-[var(--wl-ink)]">{t('meds.cardHistoryTitle')}</div>
            <p className="text-body text-[var(--wl-sub)] leading-relaxed">
              {t('meds.cardHistoryBody')}
            </p>
            <div aria-hidden="true" dir="ltr" className="relative mt-1 h-9 font-mono text-meta text-[var(--wl-sub)]"> {/* rtl-ok: a timeline runs left to right */}
              <span className="absolute inset-x-0 top-5 h-0.5 bg-[var(--wl-line)]" />
              <span className="absolute start-0 top-[14px] h-3 w-3 rounded-full bg-[var(--wl-emerald)]" />
              <span className="absolute start-[46%] top-[14px] h-3 w-3 rounded-full bg-[var(--wl-emerald)]" />
              <span className="absolute start-0 top-0">{t('meds.dose2')}</span>
              <span className="absolute start-[46%] top-0 font-bold text-[var(--wl-ink)]">{t('meds.dose1')}</span>
              <span className="absolute end-0 top-0">{t('meds.historyToday')}</span>
            </div>
          </div>

          <div className="pn-fx-slab rounded-2xl border-2 border-[var(--wl-edge)] bg-[var(--wl-card)] p-5 space-y-2">
            <div className="inline-flex h-9 w-9 items-center justify-center rounded-lg bg-[var(--wl-tint-green)] text-[var(--wl-emerald)]">
              <Package size={20} weight="duotone" />
            </div>
            <div className="font-extrabold text-[var(--wl-ink)]">{t('meds.cardRefillTitle')}</div>
            <p className="text-body text-[var(--wl-sub)] leading-relaxed">
              {t('meds.cardRefillBody')}
            </p>
            <div aria-hidden="true" className="flex items-baseline gap-2 pt-1">
              <span className="text-display-2 font-black tracking-tight text-[var(--wl-ink)]">11</span>
              <span className="font-mono text-meta text-[var(--wl-sub)]">{t('meds.refillLeft')} · {t('meds.refillBy', { days: 12 })}</span>
            </div>
          </div>
        </div>
      </div>
    </>
  );
}
