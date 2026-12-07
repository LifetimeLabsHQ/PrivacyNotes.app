/**
 * Homepage Pillar Band showcase tiles for Canvas and Multiple spaces.
 *
 * Pure React + inline SVG on the washi landing tokens (--wl-*): zero heavy
 * canvas/diagram imports on the boot path, works in both light (washi cream)
 * and dark (sumi ink) modes, and obeys prefers-reduced-motion.
 * Exempt from UI lint like LandingPage.tsx, NinjaBox.tsx and LandingCli.tsx.
 */
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  AirplaneTilt,
  BookOpen,
  Briefcase,
  CalendarDots,
  Check,
  EyeSlash,
  FlowArrow,
  Folder,
  GitFork,
  House,
  LockSimple,
  Palette,
  Path,
  RocketLaunch,
  Scribble,
  ScribbleLoop,
  Shapes,
  SquaresFour,
  Stack,
  Swatches,
  TreeStructure,
} from './icons';

type CanvasTab = 'mindmap' | 'flowchart' | 'moodboard';

const CANVAS_CHIPS = [
  ['notes:newMenu.mindmap', GitFork, 'mindmap'],
  ['notes:newMenu.flowchart', FlowArrow, 'flowchart'],
  ['notes:newMenu.board', SquaresFour, null],
  ['notes:newMenu.moodboard', Swatches, 'moodboard'],
  ['notes:newMenu.drawing', Scribble, null],
  ['editor:doodle.title', ScribbleLoop, null],
  ['notes:newMenu.orgchart', TreeStructure, null],
  ['notes:newMenu.timeline', Path, null],
] as const;

const SWATCH_COLORS = ['#1E40AF', '#065F46', '#B45309'] as const;

export function LandingCanvasTile() {
  const { t } = useTranslation('landing');
  const [tab, setTab] = useState<CanvasTab>('mindmap');
  const [activeBranch, setActiveBranch] = useState<number>(0);
  const [swatch, setSwatch] = useState<number>(0);
  const [moodDone, setMoodDone] = useState<[boolean, boolean]>([true, false]);

  const branches = [
    { key: 'mindBranch1', color: 'rgb(var(--pn-accent))', tint: 'var(--wl-tint-blue)', y: 26 },
    { key: 'mindBranch2', color: 'var(--wl-emerald)', tint: 'var(--wl-tint-green)', y: 82 },
    { key: 'mindBranch3', color: 'var(--wl-amber-border)', tint: 'var(--wl-tint-amber)', y: 138 },
    { key: 'mindBranch4', color: 'var(--wl-teal)', tint: 'var(--wl-tint-teal)', y: 194 },
  ] as const;

  const tabs: readonly { key: CanvasTab; label: string; Icon: typeof GitFork }[] = [
    { key: 'mindmap', label: 'notes:newMenu.mindmap', Icon: GitFork },
    { key: 'flowchart', label: 'notes:newMenu.flowchart', Icon: FlowArrow },
    { key: 'moodboard', label: 'notes:newMenu.moodboard', Icon: Swatches },
  ];

  return (
    <div className="mt-2.5 sm:mt-3 grid lg:grid-cols-[1.15fr_1fr] gap-6 sm:gap-8 items-center rounded-2xl border-2 border-[var(--wl-edge)] bg-[var(--wl-card)] p-5 sm:p-7">
      <div>
        <div className="flex flex-wrap items-center gap-2.5">
          <Shapes size={30} weight="duotone" className="text-accent" aria-hidden="true" />
          <span className="rounded-full border border-accent/30 bg-[var(--wl-tint-blue)] px-2.5 py-0.5 text-meta font-bold text-accent">
            {t('canvas.freeBadge')}
          </span>
        </div>
        <div className="mt-2.5 sm:mt-3 text-display-2 sm:text-display-3 font-black tracking-tight text-[var(--wl-ink)]">
          {t('shell:tagsRail.drawings')}
        </div>
        <p className="mt-2 text-body leading-relaxed text-[var(--wl-sub)] max-w-md">
          {t('canvas.tileBlurb')}
        </p>
        <div className="mt-4 flex flex-wrap gap-1.5">
          {CANVAS_CHIPS.map(([labelKey, Glyph, linkedTab]) =>
            linkedTab ? (
              <button
                key={labelKey}
                type="button"
                aria-pressed={tab === linkedTab}
                onClick={() => setTab(linkedTab)}
                className={`inline-flex cursor-pointer items-center gap-1 rounded-full border-[1.5px] px-2.5 py-1 text-meta font-semibold transition ${
                  tab === linkedTab
                    ? 'border-accent bg-[var(--wl-tint-blue)] text-accent'
                    : 'border-[var(--wl-chip-border)] bg-[var(--wl-bg)] text-[var(--wl-chip-text)] hover:border-accent [&_svg]:text-accent'
                }`}
              >
                <Glyph weight="duotone" aria-hidden="true" />
                {t(labelKey)}
              </button>
            ) : (
              <span
                key={labelKey}
                className="inline-flex items-center gap-1 rounded-full border-[1.5px] border-[var(--wl-chip-border)] bg-[var(--wl-bg)] px-2.5 py-1 text-meta font-semibold text-[var(--wl-chip-text)] [&_svg]:text-accent"
              >
                <Glyph weight="duotone" aria-hidden="true" />
                {t(labelKey)}
              </span>
            ),
          )}
        </div>
      </div>

      {/* Live interactive mini-canvas on a dotted paper grid */}
      <div className="overflow-hidden rounded-xl border-2 border-[var(--wl-line)] bg-[var(--wl-bg)]">
        <div
          role="tablist"
          aria-label={t('canvas.modesLabel')}
          className="flex flex-wrap items-center gap-1 border-b border-[var(--wl-line)] bg-[var(--wl-card)] px-2.5 py-2"
        >
          {tabs.map(({ key, label, Icon }) => (
            <button
              key={key}
              type="button"
              role="tab"
              aria-selected={tab === key}
              onClick={() => setTab(key)}
              className={`inline-flex cursor-pointer items-center gap-1.5 rounded-lg px-2.5 py-1 text-meta font-semibold transition ${
                tab === key
                  ? 'bg-[var(--wl-ink)] text-[var(--wl-bg)]'
                  : 'text-[var(--wl-sub)] hover:bg-[var(--wl-tint)] hover:text-[var(--wl-ink)]'
              }`}
            >
              <Icon size={13} weight="duotone" aria-hidden="true" />
              {t(label)}
            </button>
          ))}
        </div>

        <div
          role="tabpanel"
          dir="ltr" // rtl-ok: spatial diagram coordinates stay left-to-right
          className="relative min-h-[228px] p-4"
          style={{
            backgroundImage: 'radial-gradient(var(--wl-line) 1.25px, transparent 1.25px)',
            backgroundSize: '14px 14px',
          }}
        >
          {tab === 'mindmap' && (
            <div className="pn-hero-in relative mx-auto h-[196px] max-w-[360px]">
              <svg viewBox="0 0 360 220" className="pointer-events-none absolute inset-0 h-full w-full" aria-hidden="true">
                {branches.map((b, i) => {
                  const active = activeBranch === i;
                  return (
                    <path
                      key={b.key}
                      d={`M 116 110 C 166 110, 174 ${b.y}, 218 ${b.y}`}
                      fill="none"
                      stroke={b.color}
                      strokeWidth={active ? 2.6 : 1.7}
                      strokeOpacity={active ? 1 : 0.45}
                      strokeLinecap="round"
                    />
                  );
                })}
              </svg>
              <div className="absolute start-2 top-1/2 -translate-y-1/2 rounded-xl border-2 border-[var(--wl-ink)] bg-[var(--wl-ink)] px-3.5 py-2 text-compact font-extrabold text-[var(--wl-bg)] shadow-sm">
                {t('canvas.mindRoot')}
              </div>
              <div className="absolute end-2 top-0 bottom-0 flex w-[132px] flex-col justify-between py-1">
                {branches.map((b, i) => {
                  const active = activeBranch === i;
                  return (
                    <button
                      key={b.key}
                      type="button"
                      aria-pressed={active}
                      onClick={() => setActiveBranch(i)}
                      className="flex cursor-pointer items-center gap-2 rounded-lg border-[1.5px] px-2.5 py-1 text-start text-small font-bold transition"
                      style={{
                        backgroundColor: active ? b.tint : 'var(--wl-card)',
                        borderColor: active ? b.color : 'var(--wl-line)',
                        color: 'var(--wl-ink)',
                      }}
                    >
                      <span className="h-2 w-2 shrink-0 rounded-full" style={{ backgroundColor: b.color }} />
                      <span className="truncate">{t(`canvas.${b.key}`)}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {tab === 'flowchart' && (
            <div className="pn-hero-in relative mx-auto flex h-[196px] max-w-[360px] flex-col items-center justify-between py-1">
              <div className="rounded-full border-2 border-accent bg-[var(--wl-tint-blue)] px-4 py-1 text-small font-bold text-accent">
                {t('canvas.flowStart')}
              </div>
              <svg viewBox="0 0 24 22" className="h-5 w-6 text-[var(--wl-muted)]" aria-hidden="true">
                <line x1="12" y1="0" x2="12" y2="17" stroke="currentColor" strokeWidth="2" />
                <polyline points="7 12 12 18 17 12" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
              </svg>
              <div className="rounded-xl border-2 border-[var(--wl-amber-border)] bg-[var(--wl-tint-amber)] px-4 py-1.5 text-small font-bold text-[var(--wl-amber-text)]">
                {t('canvas.flowCheck')}
              </div>
              <svg viewBox="0 0 220 26" className="h-6 w-[220px] text-[var(--wl-muted)]" aria-hidden="true">
                <path d="M 110 0 L 110 10 L 52 10 L 52 22" fill="none" stroke="currentColor" strokeWidth="2" />
                <path d="M 110 10 L 168 10 L 168 22" fill="none" stroke="currentColor" strokeWidth="2" />
                <polyline points="47 17 52 23 57 17" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
                <polyline points="163 17 168 23 173 17" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
              </svg>
              <div className="grid w-full max-w-[270px] grid-cols-2 gap-3">
                <div className="rounded-lg border-2 border-[var(--wl-emerald)]/50 bg-[var(--wl-tint-green)] px-3 py-1.5 text-center text-small font-bold text-[var(--wl-emerald)]">
                  {t('canvas.flowYes')}
                </div>
                <div className="rounded-lg border-2 border-[var(--wl-line)] bg-[var(--wl-card)] px-3 py-1.5 text-center text-small font-bold text-[var(--wl-ink)]">
                  {t('canvas.flowNo')}
                </div>
              </div>
            </div>
          )}

          {tab === 'moodboard' && (
            <div className="pn-hero-in mx-auto grid h-[196px] max-w-[360px] grid-cols-2 gap-2.5">
              <div
                className="flex flex-col justify-between rounded-xl border-2 bg-[var(--wl-tint-amber)] p-3 transition-colors"
                style={{ borderColor: SWATCH_COLORS[swatch] }}
              >
                <div>
                  <div className="text-small font-extrabold text-[var(--wl-ink)]">{t('canvas.moodNoteTitle')}</div>
                  <p className="mt-1 text-meta leading-snug text-[var(--wl-sub)]">{t('canvas.moodNoteBody')}</p>
                </div>
                <div className="flex items-center gap-1.5 pt-2">
                  {SWATCH_COLORS.map((hex, i) => (
                    <button
                      key={hex}
                      type="button"
                      aria-label={hex}
                      aria-pressed={swatch === i}
                      onClick={() => setSwatch(i)}
                      className={`h-5 w-5 cursor-pointer rounded-full border-2 transition ${swatch === i ? 'scale-110 border-[var(--wl-ink)]' : 'border-transparent'}`}
                      style={{ backgroundColor: hex }}
                    />
                  ))}
                </div>
              </div>
              <div className="flex flex-col gap-2.5">
                <div className="rounded-xl border border-[var(--wl-line)] bg-[var(--wl-card)] p-2.5 space-y-1.5">
                  {(['moodTask1', 'moodTask2'] as const).map((k, i) => (
                    <button
                      key={k}
                      type="button"
                      aria-pressed={moodDone[i]}
                      onClick={() => setMoodDone((prev) => (i === 0 ? [!prev[0], prev[1]] : [prev[0], !prev[1]]))}
                      className="flex w-full cursor-pointer items-center gap-1.5 text-start text-meta font-semibold text-[var(--wl-ink)]"
                    >
                      <span
                        className={`flex h-3.5 w-3.5 shrink-0 items-center justify-center rounded-[3px] border ${
                          moodDone[i]
                            ? 'border-[var(--wl-emerald)] bg-[var(--wl-emerald)] text-[var(--wl-bg)]'
                            : 'border-[var(--wl-line)]'
                        }`}
                      >
                        {moodDone[i] && <Check size={9} weight="bold" aria-hidden="true" />}
                      </span>
                      <span className={moodDone[i] ? 'text-[var(--wl-sub)] line-through' : ''}>{t(`canvas.${k}`)}</span>
                    </button>
                  ))}
                </div>
                <div className="flex flex-1 flex-col justify-between rounded-xl border border-[var(--wl-line)] bg-[var(--wl-card)] p-2.5">
                  <svg viewBox="0 0 120 36" className="h-9 w-full" aria-hidden="true">
                    <path
                      d="M 6 26 C 22 6, 36 32, 54 14 C 70 0, 86 30, 114 10"
                      fill="none"
                      stroke={SWATCH_COLORS[swatch]}
                      strokeWidth="3"
                      strokeLinecap="round"
                    />
                  </svg>
                  <div className="font-mono text-meta text-[var(--wl-sub)]">{t('canvas.moodDoodleLabel')}</div>
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

type SpaceKey = 'all' | 'personal' | 'work' | 'study' | 'sideProject' | 'travel';

const SPACE_SAMPLES: readonly {
  key: SpaceKey;
  labelKey: string;
  Icon: typeof Stack;
  accent: string;
  tint: string;
  foldersKey: string;
  eventKey: string;
  themeKey: string;
  dotShape: 'both' | 'round' | 'square';
}[] = [
  {
    key: 'all',
    labelKey: 'shell:spaces.allSpaces',
    Icon: Stack,
    accent: 'var(--wl-ink)',
    tint: 'var(--wl-tint)',
    foldersKey: 'spaces.allFolders',
    eventKey: 'spaces.allEvent',
    themeKey: 'spaces.allTheme',
    dotShape: 'both',
  },
  {
    key: 'personal',
    labelKey: 'shell:spaces.personal',
    Icon: House,
    accent: 'rgb(var(--pn-accent))',
    tint: 'var(--wl-tint-blue)',
    foldersKey: 'spaces.personalFolders',
    eventKey: 'spaces.personalEvent',
    themeKey: 'spaces.personalTheme',
    dotShape: 'round',
  },
  {
    key: 'work',
    labelKey: 'shell:spaces.work',
    Icon: Briefcase,
    accent: 'var(--wl-emerald)',
    tint: 'var(--wl-tint-green)',
    foldersKey: 'spaces.workFolders',
    eventKey: 'spaces.workEvent',
    themeKey: 'spaces.workTheme',
    dotShape: 'square',
  },
  {
    key: 'study',
    labelKey: 'spaces.study',
    Icon: BookOpen,
    accent: 'var(--wl-amber-border)',
    tint: 'var(--wl-tint-amber)',
    foldersKey: 'spaces.studyFolders',
    eventKey: 'spaces.studyEvent',
    themeKey: 'spaces.studyTheme',
    dotShape: 'square',
  },
  {
    key: 'sideProject',
    labelKey: 'spaces.sideProject',
    Icon: RocketLaunch,
    accent: 'var(--wl-teal)',
    tint: 'var(--wl-tint-teal)',
    foldersKey: 'spaces.sideProjectFolders',
    eventKey: 'spaces.sideProjectEvent',
    themeKey: 'spaces.sideProjectTheme',
    dotShape: 'square',
  },
  {
    key: 'travel',
    labelKey: 'shell:folders.seedTravel',
    Icon: AirplaneTilt,
    accent: 'rgb(var(--pn-accent))',
    tint: 'var(--wl-tint-blue)',
    foldersKey: 'spaces.travelFolders',
    eventKey: 'spaces.travelEvent',
    themeKey: 'spaces.travelTheme',
    dotShape: 'square',
  },
];

const SPACE_CHIPS = [
  ['spaces.chipSix', Stack],
  ['spaces.chipIcons', Shapes],
  ['spaces.chipThemes', Palette],
  ['spaces.chipCalendars', CalendarDots],
  ['spaces.chipHide', EyeSlash],
  ['spaces.chipOneKey', LockSimple],
] as const;

export function LandingSpacesTile() {
  const { t } = useTranslation('landing');
  const [space, setSpace] = useState<SpaceKey>('work');
  const active = SPACE_SAMPLES.find((s) => s.key === space) ?? SPACE_SAMPLES[0]!;
  const ActiveIcon = active.Icon;

  return (
    <div className="mt-2.5 sm:mt-3 grid lg:grid-cols-[1.15fr_1fr] gap-6 sm:gap-8 items-center rounded-2xl border-2 border-[var(--wl-ink)]/25 bg-[var(--wl-tile-files)] p-5 sm:p-7">
      <div>
        <Stack size={30} weight="duotone" className="text-[var(--wl-ink)]" aria-hidden="true" />
        <div className="mt-2.5 sm:mt-3 text-display-2 sm:text-display-3 font-black tracking-tight text-[var(--wl-ink)]">
          {t('spaces.tileName')}
        </div>
        <p className="mt-2 text-body leading-relaxed text-[var(--wl-sub)] max-w-md">
          {t('spaces.tileBlurb')}
        </p>
        <div className="mt-4 flex flex-wrap gap-1.5">
          {SPACE_CHIPS.map(([k, Glyph]) => (
            <span
              key={k}
              className="inline-flex items-center gap-1 rounded-full border-[1.5px] border-[var(--wl-chip-border)] bg-[var(--wl-card)] px-2.5 py-1 text-meta font-semibold text-[var(--wl-chip-text)] [&_svg]:text-[var(--wl-ink)]"
            >
              <Glyph weight="duotone" aria-hidden="true" />
              {t(k)}
            </span>
          ))}
        </div>
      </div>

      {/* Interactive 6-space switcher preview */}
      <div className="rounded-xl border-2 border-[var(--wl-edge)] bg-[var(--wl-card)] p-4">
        <div
          role="tablist"
          aria-label={t('spaces.switcherLabel')}
          className="flex flex-wrap gap-1.5"
        >
          {SPACE_SAMPLES.map((item) => {
            const Glyph = item.Icon;
            const on = item.key === space;
            return (
              <button
                key={item.key}
                type="button"
                role="tab"
                aria-selected={on}
                onClick={() => setSpace(item.key)}
                className={`inline-flex cursor-pointer items-center gap-1.5 rounded-full border-[1.5px] px-2.5 py-1 text-meta font-bold transition ${
                  on
                    ? 'border-[var(--wl-ink)] bg-[var(--wl-ink)] text-[var(--wl-bg)]'
                    : 'border-[var(--wl-line)] bg-[var(--wl-bg)] text-[var(--wl-sub)] hover:border-[var(--wl-ink)] hover:text-[var(--wl-ink)]'
                }`}
              >
                <Glyph size={13} weight={on ? 'fill' : 'duotone'} aria-hidden="true" />
                {t(item.labelKey)}
              </button>
            );
          })}
        </div>

        <div
          role="tabpanel"
          key={active.key}
          className="pn-hero-in mt-3.5 overflow-hidden rounded-xl border border-[var(--wl-line)] bg-[var(--wl-bg)]"
        >
          <div
            className="flex items-center justify-between gap-2 border-b border-[var(--wl-line)] px-3 py-2"
            style={{ backgroundColor: active.tint }}
          >
            <span className="inline-flex items-center gap-2 text-compact font-extrabold text-[var(--wl-ink)]">
              <ActiveIcon size={16} weight="fill" style={{ color: active.accent }} aria-hidden="true" />
              {t(active.labelKey)}
            </span>
            <span className="inline-flex items-center gap-1.5 rounded-full bg-[var(--wl-card)] px-2 py-0.5 font-mono text-meta font-semibold text-[var(--wl-sub)]">
              <span className="h-2 w-2 rounded-full" style={{ backgroundColor: active.accent }} />
              {t(active.themeKey)}
            </span>
          </div>
          <div className="divide-y divide-[var(--wl-line)] px-3 text-small">
            <div className="flex items-start gap-2.5 py-2.5">
              <Folder size={15} weight="duotone" className="mt-0.5 shrink-0 text-[var(--wl-sub)]" aria-hidden="true" />
              <div className="min-w-0">
                <div className="font-mono text-meta uppercase tracking-[0.12em] text-[var(--wl-muted)]">
                  {t('spaces.foldersLabel')}
                </div>
                <div className="mt-0.5 font-semibold text-[var(--wl-ink)]">{t(active.foldersKey)}</div>
              </div>
            </div>
            <div className="flex items-start gap-2.5 py-2.5">
              <CalendarDots size={15} weight="duotone" className="mt-0.5 shrink-0 text-[var(--wl-sub)]" aria-hidden="true" />
              <div className="min-w-0">
                <div className="font-mono text-meta uppercase tracking-[0.12em] text-[var(--wl-muted)]">
                  {t('spaces.calendarLabel')}
                </div>
                <div className="mt-0.5 flex items-center gap-1.5 font-semibold text-[var(--wl-ink)]">
                  {active.dotShape === 'both' ? (
                    <span aria-hidden="true" className="inline-flex items-center gap-1">
                      <span className="h-2 w-2 rounded-full bg-accent" />
                      <span className="h-2 w-2 rounded-[2px] bg-[var(--wl-emerald)]" />
                    </span>
                  ) : (
                    <span
                      aria-hidden="true"
                      className={`h-2 w-2 shrink-0 ${active.dotShape === 'round' ? 'rounded-full' : 'rounded-[2px]'}`}
                      style={{ backgroundColor: active.accent }}
                    />
                  )}
                  <span>{t(active.eventKey)}</span>
                </div>
              </div>
            </div>
          </div>
        </div>
        <div className="mt-2.5 flex items-center gap-1.5 font-mono text-meta text-[var(--wl-muted)]">
          <LockSimple size={12} weight="fill" aria-hidden="true" />
          <span>{t('spaces.footerNote')}</span>
        </div>
      </div>
    </div>
  );
}
