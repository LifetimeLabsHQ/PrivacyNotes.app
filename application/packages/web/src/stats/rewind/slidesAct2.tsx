import { useId, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ArrowRight } from '../../icons';
import { weekdayDate, weekdayLabel } from '../../intlFormat';
import { intlLocale } from '../../languages';
import { SettingsSegmented } from '../../settingsUI';
import { Button } from '../../ui';
import { clamp, tweenInt, useRewindClock } from './clock';
import { RewindSnakeCanvas } from './snakeCanvas';
import { hourLabel, scrubIndex, smoothPath } from './stage';
import type { RewindStory, ToolkitKind } from './types';

const WORD_PALETTE = ['#F5E663', '#F08A5D', '#7CF3C2', '#C4B5FD', '#8FD3FF'] as const;
const TOOLKIT_COLORS: Record<ToolkitKind, string> = {
  clips: '#1B33D1', drawings: '#D9381E', files: '#0B6B4B', code: '#1A1300', tables: '#5B21B6', checklists: '#0E7490', notes: '#785600',
};
const TOOLKIT_LABEL_KEY: Record<ToolkitKind, string> = {
  clips: 'stats:rewind.toolkitKind.clips',
  drawings: 'settings:appearance.defaultAppsDrawings',
  files: 'shell:tagsRail.files',
  code: 'stats:rewind.toolkitKind.code',
  tables: 'shell:markdown.chipTables',
  checklists: 'stats:rewind.toolkitKind.checklists',
  notes: 'shell:tagsRail.notes',
};
const SUNSET_STOPS = [
  ['0%', '#4C1D95'], ['25%', '#6D28D9'], ['46%', '#BE123C'],
  ['64%', '#EA580C'], ['78%', '#FBBF24'], ['90%', '#EA580C'], ['100%', '#4C1D95'],
] as const;

export function WordsSlide({ story }: { story: RewindStory }) {
  const { t } = useTranslation(['stats', 'settings']);
  const words = story.signatureWords.slice(0, 5);
  const top = words[0];
  const maxCount = Math.max(1, top?.count ?? 1);

  return (
    <div className="rw-stage-col">
      <div className="rw-copy">
        <div className="rw-kicker">{t('stats:rewind.wordsKicker')}</div>
        <h2 className="rw-headline">
          <span><b>{t('stats:rewind.wordsHeadline')}</b></span>
          {top && <span><b dir="auto"><strong>{top.word}</strong></b></span>}
        </h2>
        <div className="rw-sub rw-reveal">
          {top && t('stats:rewind.wordsMentions', { count: top.count, notes: t('settings:danger.unsyncedNotes', { count: top.notes }) })} · {t('stats:rewind.wordsInAppOnly')}
        </div>
      </div>
      <div className="rw-words-stack">
        {words.map((item, idx) => {
          const color = WORD_PALETTE[idx % WORD_PALETTE.length]!;
          return (
            <div key={item.word} className="rw-word-row rw-reveal" style={{ animationDelay: `${120 + idx * 80}ms` }}>
              <div className="rw-word-head">
                <span className={idx === 0 ? 'rw-word-text rw-word-top' : 'rw-word-text'} dir="auto" style={{ color }}>{item.word}</span>
                <span className="rw-word-badge">{t('stats:rewind.wordsMentions', { count: item.count, notes: t('settings:danger.unsyncedNotes', { count: item.notes }) })}</span>
              </div>
              <div className="rw-word-bar-track" aria-hidden="true">
                <span className="rw-word-bar" style={{ width: `${Math.round(Math.max(0.28, item.count / maxCount) * 100)}%`, background: color }} />
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

export function SnakeSlide({
  story, runKey, onOpenNote, onInteract,
}: {
  story: RewindStory; runKey: string; onOpenNote: (id: string) => void; onInteract: () => void;
}) {
  const { t } = useTranslation(['stats', 'editor']);
  const { elapsed } = useRewindClock(2600, runKey);
  const [hovered, setHovered] = useState<{ index: number; words: number; label: string } | null>(null);
  const fmt = (n: number) => n.toLocaleString(intlLocale());
  const deepest = story.deepest!;
  const liveWords = tweenInt(deepest.words, elapsed, 220, 2100);

  return (
    <div className="rw-stage-col">
      <div className="rw-copy">
        <div className="rw-kicker">{t('stats:rewind.snakeKicker')}</div>
        <h2 className="rw-headline">
          <span><b>{t('stats:rewind.snakeOneNote')}</b></span>
          <span>
            <b>
              <strong className="rw-num-lock">
                <span className="rw-num-ghost">{t('stats:rewind.words', { count: deepest.words, formatted: fmt(deepest.words) })}</span>
                <span aria-hidden="true" className="rw-num-live">{t('stats:rewind.words', { count: deepest.words, formatted: fmt(liveWords) })}</span>
              </strong>
            </b>
          </span>
        </h2>
      </div>
      <div className="rw-canvas-stage">
        {hovered && (
          <div className="rw-callout rw-callout-float" aria-live="polite">
            <span>{hovered.label}</span>
            <b>{t('stats:rewind.words', { count: hovered.words, formatted: fmt(hovered.words) })}</b>
          </div>
        )}
        <RewindSnakeCanvas deepest={deepest} elapsed={elapsed} onInteract={onInteract} onHoverChunk={setHovered} />
      </div>
      <div className="rw-title-card rw-title-card-vermilion">
        <div className="min-w-0">
          <div className="rw-card-title truncate" dir="auto">{deepest.title}</div>
          <div className="rw-card-meta">{t('stats:rewind.masterpieceMeta', { words: fmt(deepest.words), minutes: fmt(deepest.minutes) })}</div>
        </div>
        <Button icon={<ArrowRight />} iconEnd onClick={() => onOpenNote(deepest.id)}>{t('editor:noteLink.open')}</Button>
      </div>
    </div>
  );
}

export function ToolkitSlide({ story, runKey }: { story: RewindStory; runKey: string }) {
  const { t } = useTranslation(['stats', 'settings', 'shell']);
  const { elapsed } = useRewindClock(1800, runKey);
  const fmt = (n: number) => n.toLocaleString(intlLocale());
  const slices = story.toolkit;
  const top = slices[0];
  const lit = tweenInt(100, elapsed, 140, 1400);

  // Allocate 100 mosaic tiles proportionally via largest-remainder rounding.
  const total = Math.max(1, story.toolkitTotal);
  const exact = slices.map((s) => (s.count / total) * 100);
  const counts = exact.map(Math.floor);
  const rem = 100 - counts.reduce((a, b) => a + b, 0);
  const order = exact.map((v, i) => ({ i, f: v - counts[i]! })).sort((a, b) => b.f - a.f);
  for (let k = 0; k < rem && k < order.length; k++) counts[order[k]!.i]! += 1;
  const tiles: ToolkitKind[] = [];
  slices.forEach((s, i) => { for (let j = 0; j < (counts[i] ?? 0); j++) tiles.push(s.kind); });
  while (tiles.length < 100) tiles.push(top?.kind ?? 'notes');

  return (
    <div className="rw-stage-col">
      <div className="rw-copy">
        <div className="rw-kicker">{t('stats:rewind.toolkitKicker')}</div>
        <h2 className="rw-headline">
          <span><b><strong>{t('stats:rewind.toolkitHeadline', { count: slices.length })}</strong></b></span>
          {top && <span><b>{t('stats:rewind.toolkitLead', { mode: t(TOOLKIT_LABEL_KEY[top.kind]), pct: Math.round(top.pct) })}</b></span>}
        </h2>
      </div>
      <div className="rw-mosaic" aria-hidden="true" dir="ltr">
        {tiles.map((kind, i) => (
          <span key={i} className="rw-mosaic-tile" style={{ background: TOOLKIT_COLORS[kind], opacity: i < lit ? 1 : 0.12, transform: i < lit ? 'scale(1)' : 'scale(0.65)' }} />
        ))}
      </div>
      <div className="rw-mix-pills">
        {slices.map((s) => (
          <span key={s.kind} className="rw-pill rw-pill-gold">
            <i className="rw-dot" style={{ background: TOOLKIT_COLORS[s.kind] }} />
            <b>{fmt(s.count)}</b>
            <span>{t(TOOLKIT_LABEL_KEY[s.kind])}</span>
          </span>
        ))}
      </div>
    </div>
  );
}

export function RhythmSlide({ story, onInteract }: { story: RewindStory; onInteract: () => void }) {
  const { t } = useTranslation('stats');
  const gradId = useId();
  const [mode, setMode] = useState<'wave' | 'punch'>('wave');
  const [selected, setSelected] = useState(story.peak);
  const scrubbing = useRef(false);
  const fmt = (n: number) => n.toLocaleString(intlLocale());
  const { hours, peak, quietWindow, punch } = story;
  const maxHour = Math.max(1, ...hours);
  const bestDayName = weekdayLabel(weekdayDate((punch.bestWeekday + 1) % 7), 'long');
  const curve = smoothPath([
    [0, hours[23] ?? 0] as const,
    ...hours.map((v, h) => [((h + 0.5) / 24) * 1000, v] as const),
    [1000, hours[0] ?? 0] as const,
  ].map(([x, v]) => [x, 1000 - Math.max(12, (v / maxHour) * 840)] as const));
  const quietBands: [number, number][] = quietWindow
    ? quietWindow.fromHour < quietWindow.toHour
      ? [[quietWindow.fromHour, quietWindow.toHour]]
      : [[quietWindow.fromHour, 24], [0, quietWindow.toHour]]
    : [];
  const scrubAt = (e: React.PointerEvent<HTMLDivElement>) => {
    setSelected(scrubIndex(e.clientX, e.currentTarget.getBoundingClientRect(), 24));
    onInteract();
  };

  return (
    <div className="rw-stage-col rw-bleed-wrap">
      <div className="rw-pad-x rw-rhythm-head">
        <div className="rw-copy">
          <div className="rw-kicker">
            {peak >= 21 || peak < 4 ? t('rewind.owl') : peak >= 5 && peak <= 8 ? t('rewind.early') : t('rewind.rhythmKicker')}
          </div>
          <h2 className="rw-headline">
            {quietWindow ? (
              <><span><b>{t('rewind.rhythmQuiet')}</b></span><span><b><strong>{t('rewind.rhythmSpan', { from: hourLabel(quietWindow.fromHour), to: hourLabel(quietWindow.toHour) })}</strong></b></span></>
            ) : (
              <><span><b><strong>{hourLabel(peak)}</strong></b></span><span><b>{t('rewind.peak')}</b></span></>
            )}
          </h2>
          <div className="rw-sub rw-reveal">
            {punch.maxCell > 0
              ? t('rewind.rhythmPowerDay', { hour: hourLabel(peak), day: bestDayName })
              : t('rewind.rhythmBusiest', { hour: hourLabel(peak) })}
          </div>
          {punch.maxCell > 0 && (
            <div className="rw-rhythm-toggle">
              <SettingsSegmented
                compact
                label={t('rewind.rhythmViewAria')}
                value={mode}
                onChange={(v) => { setMode(v); onInteract(); }}
                className="rw-ranges"
                options={[{ value: 'wave', label: t('rewind.rhythmWave') }, { value: 'punch', label: t('rewind.rhythmPunchcard') }]}
              />
            </div>
          )}
        </div>
      </div>
      {mode === 'wave' ? (
        <div className="rw-rhythm-stage" dir="ltr">
          <div
            className="rw-rhythm-plot rw-scrub-svg"
            onTouchStart={(e) => e.stopPropagation()}
            onPointerDown={(e) => { scrubbing.current = true; e.currentTarget.setPointerCapture?.(e.pointerId); scrubAt(e); }}
            onPointerMove={(e) => { if (scrubbing.current || e.pointerType === 'mouse') scrubAt(e); }}
            onPointerUp={() => { scrubbing.current = false; }}
            onPointerCancel={() => { scrubbing.current = false; }}
          >
            {quietBands.map(([from, to]) => (
              <div key={from} className="rw-quiet-band" style={{ left: `${(from / 24) * 100}%`, width: `${((to - from) / 24) * 100}%` }} />
            ))}
            <svg viewBox="0 0 1000 1000" preserveAspectRatio="none" aria-hidden="true" className="rw-wave-svg rw-grow-y">
              <defs><linearGradient id={gradId} x1="0" x2="1" y1="0" y2="0">{SUNSET_STOPS.map(([o, c]) => <stop key={o} offset={o} stopColor={c} />)}</linearGradient></defs>
              <path d={`${curve} V1000 H0 Z`} fill={`url(#${gradId})`} />
            </svg>
            <div className="rw-peak-line" style={{ left: `${((selected + 0.5) / 24) * 100}%` }}>
              <span className="rw-peak-tag" style={{ transform: selected > 19 ? 'translateX(-100%)' : selected < 4 ? 'translateX(0)' : 'translateX(-50%)' }}>
                <b>{hourLabel(selected)}</b> <span>{t('rewind.hourEdits', { count: hours[selected] ?? 0, formatted: fmt(hours[selected] ?? 0) })}</span>
              </span>
            </div>
          </div>
          <div className="rw-pad-x rw-hour-axis">{[0, 6, 12, 18].map((h) => <span key={h}>{hourLabel(h)}</span>)}</div>
        </div>
      ) : (
        <div className="rw-pad-x rw-punch-wrap" dir="ltr">
          <div className="rw-punch-grid">
            {punch.grid.map((row, dayIdx) => (
              <div key={dayIdx} className="rw-punch-row">
                <span className="rw-punch-day">{weekdayLabel(weekdayDate((dayIdx + 1) % 7), 'short')}</span>
                <div className="rw-punch-dots">
                  {row.map((val, h) => {
                    const ratio = val / Math.max(1, punch.maxCell);
                    const isPeak = dayIdx === punch.bestWeekday && h === punch.bestHour;
                    return (
                      <span
                        key={h}
                        className={isPeak ? 'rw-punch-cell rw-punch-peak' : 'rw-punch-cell'}
                        style={{ opacity: val > 0 ? 0.2 + ratio * 0.8 : 0.08, transform: `scale(${val > 0 ? (0.45 + ratio * 0.55).toFixed(2) : '0.3'})` }}
                      />
                    );
                  })}
                </div>
              </div>
            ))}
          </div>
          <div className="rw-axis-ends">
            <span>{t('rewind.rhythmFlowSlot', { day: bestDayName, hour: hourLabel(punch.bestHour) })}</span>
            <span>{hourLabel(0)} - {hourLabel(23)}</span>
          </div>
        </div>
      )}
    </div>
  );
}

export function TasksSlide({
  story, runKey, onOpenNote,
}: {
  story: RewindStory; runKey: string; onOpenNote: (id: string) => void;
}) {
  const { t } = useTranslation('stats');
  const { elapsed } = useRewindClock(2500, runKey);
  const fmt = (n: number) => n.toLocaleString(intlLocale());
  const tasks = story.tasks!;
  const keepDots = clamp(0, Math.round(tasks.pct), 100);
  const ramp = clamp(0, (elapsed - 140) / 1160, 1);
  const shownDone = tweenInt(tasks.done, elapsed, 140, 1160);
  const shownPct = Math.round(tasks.pct * ramp);
  const elimProgress = clamp(0, (elapsed - 260) / 1100, 1);
  const eliminated = 100 - keepDots;

  return (
    <div className="rw-stage-col">
      <div className="rw-copy">
        <div className="rw-kicker">{t('rewind.tasksKicker')}</div>
        <h2 className="rw-headline">
          <span><b><strong>{t('rewind.tasksHeadline', { done: fmt(shownDone), total: fmt(tasks.total) })}</strong></b></span>
          <span><b>{t('rewind.tasksPct', { pct: fmt(shownPct) })}</b></span>
        </h2>
        <div className="rw-sub rw-reveal">{tasks.open.length === 0 ? t('rewind.tasksAllDone') : t('rewind.stillOpen')}</div>
      </div>
      <div className="rw-dots-stage" dir="ltr">
        <svg viewBox="0 0 200 100" preserveAspectRatio="xMidYMid meet" aria-hidden="true" className="rw-dots-svg">
          {Array.from({ length: 100 }, (_, i) => {
            const gone = i >= keepDots && elimProgress >= (eliminated > 0 ? (99 - i) / eliminated : 1);
            return <circle key={i} cx={(i % 20) * 10 + 5} cy={Math.floor(i / 20) * 20 + 10} r={gone ? 2.4 : 4.2} className={gone ? 'rw-dot-dim' : 'rw-dot-lit'} />;
          })}
        </svg>
      </div>
      {(tasks.oldestOpen || tasks.open.length > 0) && (
        <div className="rw-chip-row">
          {tasks.oldestOpen && (
            <button type="button" className="rw-link-chip rw-link-chip-nudge" onClick={() => onOpenNote(tasks.oldestOpen!.id)}>
              <span className="truncate">{t('rewind.tasksOldest', { count: tasks.oldestOpen.daysWaiting })} · {tasks.oldestOpen.title}</span>
              <ArrowRight className="shrink-0" />
            </button>
          )}
          {tasks.open.filter((item) => item.id !== tasks.oldestOpen?.id).slice(0, 3).map((item) => (
            <button key={item.id + item.title} type="button" className="rw-link-chip" onClick={() => onOpenNote(item.id)}>
              <span className="truncate">{item.title}</span>
              <ArrowRight className="shrink-0" />
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
