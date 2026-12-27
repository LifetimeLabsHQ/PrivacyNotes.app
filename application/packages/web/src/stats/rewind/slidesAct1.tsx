import { useId, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ArrowRight } from '../../icons';
import { formatDay } from '../../intlFormat';
import { intlLocale } from '../../languages';
import { SettingsSegmented } from '../../settingsUI';
import { Button } from '../../ui';
import type { RangeId } from '../../wellnessTypes';
import { RANGE_IDS } from '../wellnessRange';
import { clamp, easeOutQuart, tweenInt, useRewindClock } from './clock';
import { PILLAR_COLORS, PILLAR_LABEL_KEY, scrubIndex } from './stage';
import type { PillarKey, PillarSlice, RewindStory } from './types';

export const SHORT_RANGE = {
  '7d': 'oneWeek', '14d': 'twoWeeks', '30d': 'month', '3mo': 'threeMonths', '6mo': 'sixMonths', '12mo': 'year',
} as const;

const RACE_HEAD_COLORS: Record<PillarKey, string> = {
  notes: '#C2410C', tasks: '#047857', bookmarks: '#B45309', journal: '#5B21B6',
  files: '#1D4ED8', visuals: '#BE123C', calendar: '#0369A1', contacts: '#A21CAF', vault: '#3730A3',
};

export function CoverSlide({
  dates, range, onSelectRange, onStart,
}: {
  dates: string; range: RangeId; onSelectRange: (r: RangeId) => void; onStart: () => void;
}) {
  const { t } = useTranslation(['stats', 'editor']);
  const maskId = useId();
  const word = t('stats:rewind.title');
  return (
    <div className="rw-cover">
      <div className="rw-copy">
        <div className="rw-kicker">{dates}</div>
        <h2 className="rw-headline rw-headline-hero"><span><b>{t(`stats:rewind.coverRange.${range}`)}</b></span></h2>
      </div>
      <div className="rw-horizon" aria-hidden="true">
        <svg viewBox="0 0 680 230" preserveAspectRatio="xMidYMid meet" className="rw-horizon-svg">
          <defs>
            <linearGradient id={`${maskId}-g`} x1="0" x2="0" y1="0" y2="1">
              <stop offset="0%" stopColor="#ffffff" stopOpacity="0.52" />
              <stop offset="85%" stopColor="#ffffff" stopOpacity="0" />
            </linearGradient>
            <mask id={maskId}><rect x="0" y="118" width="680" height="112" fill={`url(#${maskId}-g)`} /></mask>
          </defs>
          <text
            x="340" y="108" textAnchor="middle" fill="var(--pop)"
            fontFamily="Inter, -apple-system, BlinkMacSystemFont, sans-serif" fontWeight="900" fontSize="144" letterSpacing="-7"
          >
            {word}
          </text>
          <line x1="20" y1="118" x2="660" y2="118" stroke="var(--ink)" strokeOpacity="0.28" strokeWidth="3" />
          <g mask={`url(#${maskId})`}>
            <text
              x="340" y="108" textAnchor="middle" fill="var(--pop)" transform="translate(0 236) scale(1 -1)"
              fontFamily="Inter, -apple-system, BlinkMacSystemFont, sans-serif" fontWeight="900" fontSize="144" letterSpacing="-7"
            >
              {word}
            </text>
          </g>
        </svg>
      </div>
      <div className="rw-cover-foot">
        <div className="rw-cover-ranges">
          <SettingsSegmented
            fill
            label={t('stats:writing.timeRangeAria')}
            value={range}
            onChange={onSelectRange}
            className="rw-ranges"
            options={RANGE_IDS.map((value) => ({
              value, title: t(`stats:range.${value}`), label: value === 'all' ? t('stats:range.all') : t(`stats:rewind.${SHORT_RANGE[value]}`),
            }))}
          />
        </div>
        <div className="rw-cover-cta">
          <Button icon={<ArrowRight />} iconEnd onClick={onStart}>{t('editor:doodle.start')}</Button>
          <p className="rw-cover-note">{t('stats:rewind.coverPrivacy')}</p>
        </div>
      </div>
    </div>
  );
}

export function PulseSlide({
  story, runKey, onInteract,
}: {
  story: RewindStory; runKey: string; onInteract: () => void;
}) {
  const { t } = useTranslation(['stats', 'common']);
  const { elapsed } = useRewindClock(1800, runKey);
  const [selected, setSelected] = useState<number | null>(null);
  const scrubbing = useRef(false);
  const fmt = (n: number) => n.toLocaleString(intlLocale());
  const target = story.totalItems > 0 ? story.totalItems : story.words;
  const shown = tweenInt(target, elapsed, 120, 1200);
  const bars = story.pulse;
  const maxScore = Math.max(1, ...bars.map((b) => b.score));
  const firstActive = bars.findIndex((b) => b.score > 0);
  const activeIdx = selected ?? (story.peakPulse >= 0 ? story.peakPulse : firstActive);
  const inspected = selected !== null ? bars[selected] : undefined;
  const since = formatDay(story.from, 'dayMonth');
  const end = formatDay(story.today, 'dayMonth');
  const pickAt = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!bars.length) return;
    setSelected(scrubIndex(e.clientX, e.currentTarget.getBoundingClientRect(), bars.length));
    onInteract();
  };
  const countText = (n: number) =>
    story.totalItems > 0 ? t('common:quickSwitcher.tagItems', { count: n }) : t('stats:rewind.words', { count: target, formatted: fmt(n) });
  const detail = inspected
    ? inspected.words > 0 ? t('stats:rewind.skylineWords', { items: fmt(inspected.items), words: fmt(inspected.words) })
      : inspected.items > 0 ? t('common:quickSwitcher.tagItems', { count: inspected.items })
        : inspected.activeDays > 0 ? t('stats:rewind.skylineActive', { count: inspected.activeDays, formatted: fmt(inspected.activeDays) })
          : t('stats:rewind.skylineQuiet')
    : '';

  return (
    <div className="rw-stage-col">
      <div className="rw-copy">
        <div className="rw-kicker">
          {story.longest > 1
            ? t('stats:rewind.skylineKickerStreak', { active: fmt(story.active), streak: fmt(story.longest) })
            : t('stats:rewind.skylineKicker', { active: fmt(story.active), span: fmt(story.span) })}
        </div>
        <h2 className="rw-headline">
          <span><b><strong className="rw-num-lock"><span className="rw-num-ghost">{countText(target)}</span><span aria-hidden="true" className="rw-num-live">{countText(shown)}</span></strong></b></span>
          <span><b>{t('stats:rewind.pulseSince', { date: since })}</b></span>
        </h2>
      </div>
      <div className="rw-pulse-stage" dir="ltr">
        {inspected && (
          <div className="rw-callout rw-callout-float" aria-live="polite">
            <span>{inspected.from === inspected.to ? formatDay(inspected.from, 'dayMonth') : `${formatDay(inspected.from, 'dayMonth')} - ${formatDay(inspected.to, 'dayMonth')}`}</span>
            <b>{detail}</b>
          </div>
        )}
        <div
          className="rw-pulse-bars rw-scrub-svg"
          onTouchStart={(e) => e.stopPropagation()}
          onPointerDown={(e) => { scrubbing.current = true; e.currentTarget.setPointerCapture?.(e.pointerId); pickAt(e); }}
          onPointerMove={(e) => { if (scrubbing.current || e.pointerType === 'mouse') pickAt(e); }}
          onPointerUp={() => { scrubbing.current = false; }}
          onPointerCancel={() => { scrubbing.current = false; }}
          onPointerLeave={() => { if (!scrubbing.current) setSelected(null); }}
        >
          {bars.map((bar, i) => {
            const grow = easeOutQuart(clamp(0, (elapsed - (140 + (i / Math.max(1, bars.length)) * 520)) / 560, 1));
            const heightPct = bar.score > 0 ? Math.max(8, Math.pow(bar.score / maxScore, 0.56) * 95) : 1.2;
            const accent = i === firstActive || i === activeIdx;
            return <span key={bar.from} className={accent ? 'rw-pulse-bar rw-pulse-bar-accent' : bar.score > 0 ? 'rw-pulse-bar' : 'rw-pulse-bar rw-pulse-bar-dim'} style={{ height: `${(heightPct * grow).toFixed(2)}%` }} />;
          })}
        </div>
        <div className="rw-axis-ends"><span className="rw-axis-accent">{since}</span><span>{end}</span></div>
      </div>
    </div>
  );
}

export function ShiftSlide({ story }: { story: RewindStory }) {
  const { t } = useTranslation(['stats', 'shell', 'notes', 'settings']);
  const weeks = story.weeks;
  const present = new Set<PillarKey>();
  const leaders: PillarKey[] = [];
  for (const w of weeks) {
    let best: PillarSlice | undefined;
    for (const s of w.slices) {
      present.add(s.key);
      if (!best || s.count > best.count) best = s;
    }
    if (best) leaders.push(best.key);
  }
  const switches = leaders.filter((p, i) => i > 0 && p !== leaders[i - 1]).length;
  const counts = new Map<PillarKey, number>();
  for (const p of leaders) counts.set(p, (counts.get(p) ?? 0) + 1);
  const ranked = [...counts.entries()].sort((a, b) => b[1] - a[1]).map(([k]) => k);
  const topA = ranked[0] ?? story.mix[0]?.key ?? 'notes';
  const topB = ranked[1];
  const legend = story.mix.filter((s) => present.has(s.key)).slice(0, 6);
  const showPct = weeks.length <= 14;
  const tickCount = Math.min(weeks.length, 5);
  const axisWeeks = tickCount <= 1
    ? weeks
    : Array.from({ length: tickCount }, (_, i) => weeks[Math.round((i / (tickCount - 1)) * (weeks.length - 1))]!);

  return (
    <div className="rw-stage-col">
      <div className="rw-copy">
        <div className="rw-kicker">{t('stats:rewind.shiftKicker')}</div>
        <h2 className="rw-headline">
          {!topB ? (
            <><span><b>{t('stats:rewind.shiftStuck')}</b></span><span><b style={{ color: PILLAR_COLORS[topA] }}>{t(PILLAR_LABEL_KEY[topA])}.</b></span></>
          ) : (
            <>
              <span><b><span style={{ color: PILLAR_COLORS[topA] }}>{t(PILLAR_LABEL_KEY[topA])}</span> / <span style={{ color: PILLAR_COLORS[topB] }}>{t(PILLAR_LABEL_KEY[topB])}</span></b></span>
              <span><b>{switches === 1 ? t('stats:rewind.shiftOnce') : switches === 2 ? t('stats:rewind.shiftTwice') : t('stats:rewind.shiftMany', { count: switches })}</b></span>
            </>
          )}
        </h2>
      </div>
      <div className="rw-legend-row">
        {legend.map((s) => (
          <span key={s.key} className="rw-legend-item"><i className="rw-dot" style={{ background: PILLAR_COLORS[s.key] }} /><span>{t(PILLAR_LABEL_KEY[s.key])}</span></span>
        ))}
      </div>
      <div className="rw-shift-cols" data-dense={weeks.length > 6 ? '' : undefined} dir="ltr">
        {weeks.map((week, idx) => {
          const total = Math.max(1, week.total);
          const lead = week.slices.reduce<PillarSlice | undefined>((a, b) => (!a || b.count > a.count ? b : a), undefined);
          return (
            <div key={week.from} className="rw-shift-col rw-grow-y" style={{ animationDelay: `${140 + idx * 38}ms` }}>
              {week.slices.map((slice) => {
                const pct = Math.round((slice.count / total) * 100);
                return (
                  <span key={slice.key} className="rw-shift-seg" style={{ flex: `${slice.count} 0 0`, background: PILLAR_COLORS[slice.key] }}>
                    {showPct && lead?.key === slice.key && pct >= 18 ? <span className="rw-shift-pct">{pct}%</span> : null}
                  </span>
                );
              })}
            </div>
          );
        })}
      </div>
      <div className="rw-shift-axis" dir="ltr">
        {axisWeeks.map((week) => <span key={week.from}>{formatDay(week.from, 'dayMonth')}</span>)}
      </div>
    </div>
  );
}

export function RaceSlide({ story, runKey }: { story: RewindStory; runKey: string }) {
  const { t } = useTranslation(['stats', 'shell', 'notes', 'settings']);
  const { elapsed } = useRewindClock(2700, runKey);
  const race = story.race!;
  const totalSlots = Math.max(1, race.dailyWinner.length);
  const litSlots = Math.round(clamp(0, (elapsed - 180) / 2400, 1) * totalSlots);
  const lanes = race.wins.slice(0, 4);
  const winsSoFar = (p: PillarKey) => {
    let n = 0;
    for (let i = 0; i < litSlots; i++) if (race.dailyWinner[i] === p) n++;
    return n;
  };
  const runnerUp = lanes[1];
  const fmt = (n: number) => n.toLocaleString(intlLocale());
  const topLive = winsSoFar(race.topPillar);

  return (
    <div className="rw-stage-col">
      <div className="rw-copy">
        <div className="rw-kicker">{t('stats:rewind.raceKicker')}</div>
        <h2 className="rw-headline">
          <span><b style={{ color: RACE_HEAD_COLORS[race.topPillar] }}>{t(PILLAR_LABEL_KEY[race.topPillar])}</b></span>
          <span>
            <b>
              <span className="rw-num-lock">
                <span className="rw-num-ghost">{t('stats:rewind.raceLedFor', { count: race.topWins, days: fmt(race.topWins) })}</span>
                <span aria-hidden="true" className="rw-num-live">{t('stats:rewind.raceLedFor', { count: race.topWins, days: fmt(topLive) })}</span>
              </span>
            </b>
          </span>
        </h2>
        <div className="rw-sub rw-reveal">
          {race.switches > 0 ? t('stats:rewind.raceSwitches', { count: race.switches })
            : runnerUp ? t('stats:rewind.raceRunnerUp', { pillar: t(PILLAR_LABEL_KEY[runnerUp.key]), days: runnerUp.count }) : null}
        </div>
      </div>
      <div className="rw-race-lanes" dir="ltr">
        {lanes.map((lane) => {
          const color = PILLAR_COLORS[lane.key];
          return (
            <div key={lane.key} className="rw-race-row">
              <div className="rw-race-meta">
                <span className="rw-legend-item"><i className="rw-dot" style={{ background: color }} /><b>{t(PILLAR_LABEL_KEY[lane.key])}</b></span>
                <span className="rw-race-count">{winsSoFar(lane.key)}</span>
              </div>
              <div className="rw-race-track">
                {race.dailyWinner.map((winner, idx) =>
                  winner === lane.key && idx < litSlots ? (
                    <span key={idx} className="rw-race-mark" style={{ left: `${(idx / totalSlots) * 100}%`, width: `calc(${100 / totalSlots}% + 0.6px)`, background: color }} />
                  ) : null,
                )}
              </div>
            </div>
          );
        })}
      </div>
      <div className="rw-axis-ends" dir="ltr"><span>{formatDay(story.from, 'dayMonth')}</span><span>{formatDay(story.today, 'dayMonth')}</span></div>
    </div>
  );
}

export function BookSlide({ story, runKey }: { story: RewindStory; runKey: string }) {
  const { t } = useTranslation('stats');
  const { elapsed } = useRewindClock(1700, runKey);
  const fmt = (n: number) => n.toLocaleString(intlLocale());
  const shown = tweenInt(story.words, elapsed, 120, 1250);
  const readLine = story.minutes >= 120
    ? t('rewind.hours', { count: Math.round(story.minutes / 60), formatted: fmt(Math.round(story.minutes / 60)) })
    : t('rewind.read', { count: story.minutes, formatted: fmt(story.minutes) });

  const pages = Math.max(1, Math.round(story.words / 250));
  const scaleBadge = story.novels >= 0.5
    ? t('rewind.novelsWorth', { count: Number(story.novels.toFixed(1)) })
    : t('rewind.bookPages', { count: pages });

  return (
    <div className="rw-stage-col">
      <div className="rw-copy">
        <div className="rw-kicker">{story.recordedWords ? t('rewind.device') : t('rewind.snapshot')}</div>
        <h2 className="rw-headline">
          <span><b><strong className="rw-num-lock"><span className="rw-num-ghost">{t('rewind.words', { count: story.words, formatted: fmt(story.words) })}</span><span aria-hidden="true" className="rw-num-live">{t('rewind.words', { count: story.words, formatted: fmt(shown) })}</span></strong></b></span>
          <span><b>{readLine}</b></span>
        </h2>
      </div>
      <div className="rw-book-stage">
        <svg aria-hidden="true" className="rw-book-svg" viewBox="0 0 420 264" preserveAspectRatio="xMidYMid meet">
          <rect x="24" y="42" width="372" height="196" rx="16" fill="#041913" stroke="#6EE7B7" strokeOpacity="0.42" strokeWidth="2" />
          <rect x="34" y="34" width="174" height="194" rx="8" fill="#D5ECE0" />
          <rect x="212" y="34" width="174" height="194" rx="8" fill="#CFE8DA" />
          <rect x="38" y="28" width="170" height="194" rx="7" fill="#F7F3E8" />
          <rect x="212" y="28" width="170" height="194" rx="7" fill="#F1EBDC" />
          {[58, 76, 94, 112, 130, 148, 166, 184].map((y, i) => (
            <rect key={y} x="58" y={y} width={i % 3 === 2 ? 96 : 128} height="6" rx="3" fill="#0D4833" opacity={i === 0 ? 0.65 : 0.25} />
          ))}
          {[58, 76, 94, 112, 130, 148, 166].map((y, i) => (
            <rect key={y} x="232" y={y} width={i % 2 === 1 ? 104 : 130} height="6" rx="3" fill="#0D4833" opacity={0.22} />
          ))}
          {[0, 1, 2].map((idx) => (
            <g key={idx} className="rw-book-page" style={{ animationDelay: `${idx * 780}ms` }}>
              <rect x="210" y="28" width="170" height="194" rx="7" fill="#FFFDF7" stroke="#A7D7C2" strokeWidth="1.4" />
              {[62, 82, 102, 122, 142, 162].map((y, j) => (
                <rect key={y} x="230" y={y} width={j % 2 === 0 ? 124 : 92} height="5.5" rx="3" fill="#0F5132" opacity={0.28} />
              ))}
            </g>
          ))}
          <rect x="206" y="28" width="8" height="196" fill="#082A20" opacity="0.24" />
          <path d="M236 28 H258 V94 L247 82 L236 94 Z" fill="#F08A5D" />
        </svg>
      </div>
      <div className="rw-book-foot rw-reveal">
        <span className="rw-pill">{scaleBadge}</span>
        {story.milestonesReached > 0 && <span className="rw-pill">{t('rewind.milestonesBadge', { count: story.milestonesReached })}</span>}
        {story.bestDay && (
          <span className="rw-pill">
            {formatDay(story.bestDay.date, 'dayMonth')} · {t('rewind.words', { count: story.bestDay.words, formatted: fmt(story.bestDay.words) })}
          </span>
        )}
      </div>
    </div>
  );
}
