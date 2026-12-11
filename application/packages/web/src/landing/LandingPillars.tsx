import { useTranslation } from 'react-i18next';
import { ArrowLineRight, Bell, Book, Bookmarks, CalendarBlank, CalendarCheck, CalendarDots, CalendarPlus, ChartBar, Check, CheckCircle, Clock, ClockCounterClockwise, FileText, Folder, Hash, Image as ImageIcon, LinkSimple, ListChecks, MusicNotes, Package, Pill, Play, Shield, Smiley, Sparkle, UserCheck, VideoCamera } from '../icons';
import { LandingCanvasTile, LandingSpacesTile } from '../LandingShowcase';
import { LandingAppSweep } from '../LandingAppSweep';
import { NinjaBox } from '../NinjaBox';
import { MarkdownDemo } from '../MarkdownDemo';
import { NinjaShotsButton } from '../NinjaGallery';
import { KATANA_LINE, NinjaIcon } from '../NinjaIcon';
import { KEY_OS } from '../shortcutMatch';
import { demoHref } from '../siteLinks';
import { Kicker, MEDS } from './shared';

/* ── Pillars (tile grid) ─────────────────────────────── */
export function LandingPillars() {
  const { t } = useTranslation('landing');
  return (
    <div className="max-w-5xl mx-auto mb-2">
      <Kicker>{t('pillars.kicker')}</Kicker>
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5 sm:gap-3">
        <div className="pn-fx-invert col-span-2 sm:col-span-1 rounded-2xl border-2 border-[var(--wl-slab-line)] bg-[var(--wl-slab)] p-4 sm:p-6">
          <FileText size={30} weight="duotone" className="text-blue-400" />
          <div className="mt-2.5 sm:mt-3 text-display sm:text-display-2 lg:text-display font-extrabold tracking-tight text-[var(--wl-on-slab)]">{t('shell:tagsRail.notes')}</div>
          <p className="mt-1 text-body leading-relaxed text-[var(--wl-slab-sub)]">
            {t('pillars.notesBlurb')}
          </p>
        </div>
        <div className="pn-fx-draw rounded-2xl bg-[var(--wl-tint-blue)] border-2 border-accent/30 p-4 sm:p-6">
          <svg className="pn-fx-draw-rect" aria-hidden="true"><rect /></svg>
          <CheckCircle size={30} weight="duotone" className="text-accent" />
          <div className="mt-2.5 sm:mt-3 text-display sm:text-display-2 lg:text-display font-extrabold tracking-tight text-[var(--wl-ink)]">{t('shell:tagsRail.tasks')}</div>
          <p className="mt-1 text-body leading-relaxed text-[var(--wl-sub)]">
            {t('pillars.tasksBlurb')}
          </p>
        </div>
        <div className="pn-fx-stamp rounded-2xl bg-[var(--wl-tint-green)] border-2 border-[var(--wl-emerald)]/30 p-4 sm:p-6" data-stamp="SECURE">
          <Shield size={30} weight="duotone" className="text-[var(--wl-emerald)]" />
          <div className="mt-2.5 sm:mt-3 text-display sm:text-display-2 lg:text-display font-extrabold tracking-tight text-[var(--wl-ink)]">{t('shell:tagsRail.vault')}</div>
          <p className="mt-1 text-body leading-relaxed text-[var(--wl-sub)]">
            {t('pillars.vaultBlurb')}
          </p>
        </div>
        <div className="pn-fx-grid col-span-2 sm:col-span-1 rounded-2xl bg-[var(--wl-card)] border-2 border-accent/30 p-4 sm:p-6">
          <Book size={30} weight="duotone" className="text-[var(--wl-ink)]" />
          <div className="mt-2.5 sm:mt-3 text-display sm:text-display-2 lg:text-display font-extrabold tracking-tight text-[var(--wl-ink)]">{t('pillars.journalName')}</div>
          <p className="mt-1 text-body leading-relaxed text-[var(--wl-sub)]">
            {t('pillars.journalBlurb')}
          </p>
        </div>
        {/* The blurb's four kinds as four chips, and on hover they seal
            one after another: each chip fills with ink and its glyph
            turns cream, start to end, while the ENCRYPTED stamp lands.
            The tile shows what it says and counts nothing. It carries the
            Vault tile's stamp as well, so the two tiles that hold your
            bytes share one gesture; the stamp text is a literal for the
            same reason SECURE is. The ground is a warm neutral so the sealed
            chips can be pure ink. */}
        <div className="pn-fx-seal pn-fx-stamp col-span-2 sm:col-span-1 rounded-2xl bg-[var(--wl-tile-files)] border-2 border-[var(--wl-ink)]/25 p-4 sm:p-6" data-stamp="ENCRYPTED">
          <Folder size={30} weight="duotone" className="text-[var(--wl-ink)]" />
          <div className="mt-2.5 sm:mt-3 text-display sm:text-display-2 lg:text-display font-extrabold tracking-tight text-[var(--wl-ink)]">{t('shell:tagsRail.files')}</div>
          <p className="mt-1 text-body leading-relaxed text-[var(--wl-sub)]">
            {t('pillars.filesBlurb')}
          </p>
          <div aria-hidden="true" className="mt-3 sm:mt-4 flex gap-1.5">
            {[ImageIcon, FileText, MusicNotes, VideoCamera].map((Glyph, i) => (
              <span key={i} className="pn-fx-seal-chip flex h-7 w-7 items-center justify-center rounded-md border border-[var(--wl-ink)]/25 text-[var(--wl-ink)]">
                <Glyph weight="duotone" />
              </span>
            ))}
          </div>
        </div>
        {/* A week row with today filled, the pillar's own shape. On hover
            a multi-day event stretches from one day to three and the alert
            bell rings: the two things the calendar does that a date field
            does not. The pill and the bell are the only hover here that
            grows or swings. The digits are literals for the same reason the
            meter's are: a numeral reads the same in every catalog. */}
        <div className="pn-fx-cal col-span-2 sm:col-span-1 rounded-2xl bg-[var(--wl-tint-teal)] border-2 border-[var(--wl-teal)]/30 p-4 sm:p-6">
          <CalendarDots size={30} weight="duotone" className="text-[var(--wl-teal)]" />
          <Bell weight="duotone" aria-hidden="true" className="pn-fx-cal-bell absolute top-4 end-4 sm:top-6 sm:end-6 text-[var(--wl-teal)]" />
          <div className="mt-2.5 sm:mt-3 text-display sm:text-display-2 lg:text-display font-extrabold tracking-tight text-[var(--wl-ink)]">{t('shell:tagsRail.calendar')}</div>
          <p className="mt-1 text-body leading-relaxed text-[var(--wl-sub)]">
            {t('pillars.calendarBlurb')}
          </p>
          <div dir="ltr" aria-hidden="true" className="pn-fx-cal-week mt-3 sm:mt-4"> {/* rtl-ok: a week of digits stays LTR */}
            <span>12</span><span>13</span><span className="pn-fx-cal-today">14</span><span>15</span><span>16</span><span>17</span><span>18</span>
            <span className="pn-fx-cal-pill" />
          </div>
        </div>
        {/* A faint accent wash slides across from the left, the one hover
            on this grid that fills rather than outlines. A person glyph
            rather than an address card: the pillar's own row chips are
            circles holding initials, and the tile carries that reading
            up to the homepage. */}
        <div className="pn-fx-fill col-span-2 sm:col-span-1 rounded-2xl bg-[var(--wl-card)] border-2 border-[var(--wl-line)] p-4 sm:p-6">
          <UserCheck size={30} weight="duotone" className="text-accent" />
          <div className="mt-2.5 sm:mt-3 text-display sm:text-display-2 lg:text-display font-extrabold tracking-tight text-[var(--wl-ink)]">{t('shell:tagsRail.contacts')}</div>
          <p className="mt-1 text-body leading-relaxed text-[var(--wl-sub)]">
            {t('pillars.contactsBlurb')}
          </p>
        </div>
        {/* The accent ribbon reads as a bookmark tucked into a page edge:
            it sits in the tile at rest (a bookmark IS the feature) and
            slides away on hover, the one hover here that moves on the
            vertical axis. The tile is ink, the corner diagonal to Notes, so
            the two anchors frame the grid; a blue tint made it a twin of
            Tasks. The ribbon takes the Notes glyph's light blue, because
            the accent blue sinks into ink.
            Tile order is a checkerboard of grounds, not the app's pillar
            order: ink, blue, green, cream above tan, teal, cream, ink, so
            no tile sits beside or under one of its own hue. */}
        <div className="pn-fx-ribbon pn-fx-ribbon-ink col-span-2 sm:col-span-1 rounded-2xl border-2 border-[var(--wl-slab-line)] bg-[var(--wl-slab)] p-4 sm:p-6">
          <Bookmarks size={30} weight="duotone" className="text-blue-400" />
          <div className="mt-2.5 sm:mt-3 text-display sm:text-display-2 lg:text-display font-extrabold tracking-tight text-[var(--wl-on-slab)]">{t('pillars.bookmarksName')}</div>
          <p className="mt-1 text-body leading-relaxed text-[var(--wl-slab-sub)]">
            {t('pillars.bookmarksBlurb')}
          </p>
        </div>
      </div>
      {/* Ninja, the ⌘K box, takes the full width right under the grid: it
          is the "one key" of the kicker, the door to every pillar above
          it, so it closes the grid before the Medication tile and the
          Markdown slab. Left: the key caps, the tagline, the name, the
          blurb and nine chips, one per thing the box does. Right: a copy
          of the box that types four scenes in a loop (NinjaBox.tsx). */}
      <div className="pn-fx-ninja mt-2.5 sm:mt-3 grid lg:grid-cols-2 gap-6 sm:gap-8 items-center lg:items-stretch rounded-2xl bg-[var(--wl-tint-blue)] border-2 border-accent/40 p-5 sm:p-7">
        <div className="flex flex-col">
          {/* The mark, the key and its memory trick on one line: K for
              Katana. */}
          <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
            <NinjaIcon size={40} tone="real" className="shrink-0" />
            <span className="inline-flex gap-1" aria-hidden="true">
              {(KEY_OS === 'mac' ? ['⌘', 'K'] : ['Ctrl', 'K']).map((k) => (
                <span key={k} className="inline-flex h-8 min-w-8 items-center justify-center rounded-md border-2 border-b-4 border-[var(--wl-ink)] bg-[var(--wl-card)] px-2 font-mono text-compact font-bold text-[var(--wl-ink)]">{k}</span>
              ))}
            </span>
            <span className="font-mono text-meta font-semibold uppercase tracking-[0.2em] text-accent dark:text-blue-300">{'// '}{KATANA_LINE}</span>
          </div>
          <div className="mt-3 flex flex-wrap items-baseline gap-x-3 gap-y-1">
            <span className="text-display-3 sm:text-display-4 font-black tracking-tight text-[var(--wl-ink)]">{t('common:quickSwitcher.jumpTo')}</span>
            <span className="text-title sm:text-heading font-semibold text-[var(--wl-sub)]">{t('ninja.tileTagline')}</span>
          </div>
          <p className="mt-2 text-heading sm:text-display font-bold leading-snug tracking-tight text-[var(--wl-ink)]">{t('ninja.tileLead')}</p>
          <p className="mt-2 text-title leading-relaxed text-[var(--wl-sub)] max-w-lg">
            {t('ninja.tileBlurb', { key: KEY_OS === 'mac' ? '⌘K' : 'Ctrl+K' })}
          </p>
          <div className="mt-4 flex flex-wrap gap-1.5">
            {([['chipDates', CalendarPlus], ['chipSyntax', Sparkle], ['chipAppend', ListChecks], ['chipTab', ArrowLineRight], ['chipTags', Hash], ['chipDay', CalendarBlank], ['chipLink', LinkSimple]] as const).map(([k, Glyph]) => (
              <span key={k} className="inline-flex items-center gap-1 rounded-full border-[1.5px] border-[var(--wl-chip-border)] bg-[var(--wl-card)] px-2.5 py-1 text-meta font-semibold text-[var(--wl-chip-text)] [&_svg]:text-accent dark:[&_svg]:text-blue-300">
                <Glyph weight="duotone" />
                {t(`ninja.${k}`)}
              </span>
            ))}
          </div>
          {/* Two doors, side by side under the chips: the demo, where
              the key works for real, and the screenshots of the real box
              in the shared viewer (NinjaGallery.tsx). */}
          <div className="mt-5 lg:mt-auto lg:pt-5 flex flex-wrap items-center gap-2.5">
            <a href={demoHref()} className="pn-fx-conic-btn inline-flex items-center gap-2 rounded-full px-5 py-2.5 text-body font-bold text-[var(--wl-bg)]">
              <Play weight="fill" aria-hidden="true" />
              {t('ninja.tryDemo')}
            </a>
            <NinjaShotsButton />
          </div>
        </div>
        <NinjaBox />
      </div>
      {/* Canvas (mind maps, flowcharts, boards, moodboards, drawings & doodles)
          and Multiple spaces (up to 6 customizable view filters): full-width
          interactive showcase tiles in the Pillar Band. */}
      <LandingCanvasTile />
      <LandingSpacesTile />
      {/* The ninth pillar takes the full width under the grid, above the
          Markdown slab: a ninth small tile would leave a row of one, and a
          new pillar earns more room than its siblings for a while. The right
          half is one day: a capsule and three dose rows. On hover the day
          gets taken, start to end, like the Files chips seal: each row's
          hollow ring fills with a check, one after another, while the
          capsule straightens and its green half grows until the whole
          capsule reads Taken. The tile shows what one tap a day does.
          Below lg the capsule and rows sit under the text: a tablet's
          half-width column holds the chips on three rows and clips the
          capsule label. Without a pointer the tile rests at the due
          state, which reads on its own. */}
      <div className="pn-fx-meds mt-2.5 sm:mt-3 grid lg:grid-cols-[1.4fr_1fr] gap-6 sm:gap-8 items-center rounded-2xl bg-[var(--wl-tint-green)] border-2 border-[var(--wl-emerald)]/40 p-5 sm:p-7">
        <div>
          <Pill size={30} weight="duotone" className="text-[var(--wl-emerald)]" />
          <div className="mt-2.5 sm:mt-3 text-display-2 sm:text-display-3 font-black tracking-tight text-[var(--wl-ink)]">{t('meds.tileName')}</div>
          <p className="mt-2 text-body leading-relaxed text-[var(--wl-sub)] max-w-md">
            {t('meds.tileBlurb')}
          </p>
          {/* Nine chips on two rows at every desktop width, with room
              for a longer catalog: short labels, the metadata size, tight
              gaps. A third row pushes the day below the text. */}
          <div className="mt-4 flex flex-wrap gap-1.5">
            {([['chipReminders', Bell], ['chipSchedules', Clock], ['chipHistory', ClockCounterClockwise], ['chipRefills', Package], ['chipStats', ChartBar], ['chipDoctor', FileText], ['chipPrompt', Sparkle], ['chipMood', Smiley], ['chipAdherence', CalendarCheck]] as const).map(([k, Glyph]) => (
              <span key={k} className="inline-flex items-center gap-1 rounded-full border-[1.5px] border-[var(--wl-chip-border)] bg-[var(--wl-card)] px-2.5 py-1 text-meta font-semibold text-[var(--wl-chip-text)] [&_svg]:text-[var(--wl-emerald)]">
                <Glyph weight="duotone" />
                {t(`meds.${k}`)}
              </span>
            ))}
          </div>
        </div>
        <div aria-hidden="true">
          <div className="pn-fx-meds-cap relative mx-2 h-16 overflow-hidden rounded-full border-[2.5px] border-[var(--wl-edge)] bg-[var(--wl-card)]">
            <div className="pn-fx-meds-fill absolute inset-y-0 start-0 flex items-center justify-center bg-[var(--wl-emerald)] text-body font-extrabold text-[var(--wl-bg)]">
              <span dir="ltr" className="pn-fx-meds-due inline-flex items-center gap-2 font-mono"><Clock size={20} weight="bold" />{MEDS[0][0]}</span> {/* rtl-ok: a clock time stays LTR */}
              <span className="pn-fx-meds-done absolute inline-flex items-center gap-2"><Check size={20} weight="bold" />{t('meds.tileTaken')}</span>
            </div>
            <div className="pn-fx-meds-next absolute inset-y-0 end-0 flex w-1/2 items-center justify-center whitespace-nowrap font-mono text-compact text-[var(--wl-ink)]">
              {t('meds.med1')}<span className="hidden sm:inline"> · {t('meds.dose1')}</span>
            </div>
          </div>
          <div className="mt-4 space-y-1.5">
            {MEDS.slice(0, 3).map(([time, name, dose]) => (
              <div key={name} className="pn-fx-meds-row flex items-center gap-3 rounded-lg border-[1.5px] border-[var(--wl-line)] bg-[var(--wl-card)] px-3 py-2 text-body">
                <span dir="ltr" className="font-mono text-meta text-[var(--wl-sub)]">{time}</span> {/* rtl-ok: a clock time stays LTR */}
                <span className="font-semibold text-[var(--wl-ink)]">{t(`meds.${name}`)}</span>
                <span className="whitespace-nowrap text-small text-[var(--wl-sub)]">{t(`meds.${dose}`)}</span>
                <span className="pn-fx-meds-ring ms-auto flex h-5 w-5 shrink-0 items-center justify-center rounded-full border-2 border-[var(--wl-line)] text-[var(--wl-bg)]">
                  <Check size={12} weight="bold" />
                </span>
              </div>
            ))}
          </div>
        </div>
      </div>
      {/* The slab under the grid, and deliberately outside the "one key"
          story above it: the Markdown editor works on plain local files with
          no sync and no encryption, so it keeps the dashed (marching-ants)
          border the small tile used to carry - the selection marquee marks
          the odd one out. It spans the full width because it is the "and one
          on your disk" half of the kicker, not a pillar. */}
      <div className="pn-fx-ants mt-2.5 sm:mt-3 grid sm:grid-cols-2 gap-6 sm:gap-8 items-center rounded-2xl p-6 sm:p-8">
        <div>
          <h2 className="text-display-2 sm:text-display-3 font-black tracking-tight text-[var(--wl-ink)]">
            {t('mdEditor.title')}
          </h2>
          <p className="mt-3 text-body leading-relaxed text-[var(--wl-sub)]">
            {t('mdEditor.body')}
          </p>
          <div className="mt-4 flex flex-wrap gap-2">
            {['shell:markdown.useObsidian', 'shell:markdown.useGit', 'shell:markdown.useAgent'].map((k) => (
              <span key={k} className="rounded-full border border-[var(--wl-amber-border)] px-3 py-1 text-small font-semibold text-[var(--wl-amber-text)]">
                {t(k)}
              </span>
            ))}
          </div>
          <p className="mt-4 text-small text-[var(--wl-sub)]">{t('mdEditor.platforms')}</p>
        </div>
        <MarkdownDemo />
      </div>
      <LandingAppSweep />
    </div>
  );
}
