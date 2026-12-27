import { useLayoutEffect, useRef, useState } from 'react';
import type { TFunction } from 'i18next';
import { useTranslation } from 'react-i18next';
import { ArrowRight } from '../../icons';
import { formatDay, weekdayDate, weekdayLabel } from '../../intlFormat';
import { intlLocale } from '../../languages';
import { Button } from '../../ui';
import type { RangeId } from '../../wellnessTypes';
import { RewindCityCanvas } from './cityCanvas';
import { tweenInt, useRewindClock } from './clock';
import { RewindLapsCanvas } from './lapsCanvas';
import { RewindPlacesCanvas, RewindSankeyCanvas } from './sankeyCanvas';
import { scrubIndex, smoothPath } from './stage';
import type { CityDay, LapSegment, MoodLifter, PlacePoint, RewindStory } from './types';

function trackerLabel(id: string, t: TFunction): string {
  if (id === 'sleepHours' || id === 'sleepQuality' || id === 'bpSystolic' || id === 'bpDiastolic') return t(`stats:wellness.trackers.${id}`);
  if (id.startsWith('habit-')) return t(`trackers:habits.short.${id.slice(6)}`, { defaultValue: id.slice(6) });
  return t(`trackers:labels.${id}`, { defaultValue: id });
}

const lifterLabel = (l: MoodLifter, t: TFunction) =>
  l.tag ? t(`trackers:emotions.tags.${l.tag}`, { defaultValue: l.tag }) : trackerLabel(l.trackerId, t);

export function LapsSlide({ story, runKey, onInteract }: { story: RewindStory; runKey: string; onInteract: () => void }) {
  const { t } = useTranslation('stats');
  const { elapsed } = useRewindClock(1800, runKey);
  const [hovered, setHovered] = useState<LapSegment | null>(null);
  const fmt = (n: number) => n.toLocaleString(intlLocale());
  const laps = story.laps!;
  const live = tweenInt(laps.headlineCount, elapsed, 0, 1800);
  return (
    <div className="rw-stage-col rw-laps-layout">
      <div className="rw-copy">
        <div className="rw-kicker">{t('rewind.lapsKicker')}</div>
        <h2 className="rw-headline">
          {laps.kind === 'streak' ? <><span><b>{t('rewind.lapsStreakHead')}</b></span><span><b><strong>{t('rewind.moodDays', { count: live, formatted: fmt(live) })}</strong></b></span></>
            : laps.kind === 'meds' ? <><span><b>{t('rewind.lapsMedsHead')}</b></span><span><b><strong>{fmt(live)}%</strong></b></span></>
              : <><span><b>{t('rewind.lapsReadingHead')}</b></span><span><b><strong>{t('rewind.lapsReadingVal', { count: live })}</strong></b></span></>}
        </h2>
        <div className="rw-sub rw-reveal truncate">
          {hovered ? `${hovered.label}${hovered.day ? ` · ${formatDay(hovered.day, 'dayMonth')}` : ''}` : t('rewind.lapsHint')}
        </div>
      </div>
      <div className="rw-canvas-stage rw-laps-stage">
        <RewindLapsCanvas laps={laps} elapsed={elapsed} onInteract={onInteract} onHoverSegment={setHovered} />
      </div>
    </div>
  );
}

export function PlacesSlide({ story, runKey, onInteract }: { story: RewindStory; runKey: string; onInteract: () => void }) {
  const { t } = useTranslation(['stats', 'common']);
  const { elapsed } = useRewindClock(2200, runKey);
  const [pinned, setPinned] = useState<PlacePoint | null>(null);
  const [hovered, setHovered] = useState<PlacePoint | null>(null);
  const fmt = (n: number) => n.toLocaleString(intlLocale());
  const places = story.places!;
  const topPlace = places.places.reduce<PlacePoint | null>((top, p) => (!top || p.count > top.count ? p : top), null);
  const shown = hovered ?? pinned ?? topPlace;
  const liveKm = tweenInt(Math.round(places.distanceKm), elapsed, 180, 1500);
  return (
    <div className="rw-stage-col">
      <div className="rw-copy">
        <div className="rw-kicker">{t('stats:rewind.placesKicker')}</div>
        <h2 className="rw-headline">
          {places.distanceKm >= 10
            ? <><span><b><strong>{t('stats:rewind.placesDistance', { km: fmt(liveKm) })}</strong></b></span><span><b>{t('stats:rewind.placesAcross', { count: places.places.length })}</b></span></>
            : <><span><b>{t('stats:rewind.placesLivedIn')}</b></span><span><b><strong>{t('stats:rewind.placesCount', { count: places.places.length })}</strong></b></span></>}
        </h2>
        {/* Always rendered on one line so hovering a pin never shifts the canvas underneath the cursor. */}
        {shown && <div className="rw-sub truncate" dir="auto">{shown.name} · {t('common:quickSwitcher.tagItems', { count: shown.count })} · {formatDay(shown.firstDay, 'dayMonth')}</div>}
      </div>
      <div className="rw-canvas-stage">
        <RewindPlacesCanvas
          places={places}
          elapsed={elapsed}
          activeName={pinned?.name ?? null}
          onInteract={onInteract}
          onHoverPlace={setHovered}
          onPinPlace={(place) => setPinned((cur) => (cur?.name === place.name ? null : place))}
        />
      </div>
      <div className="rw-chip-row">
        {[...places.places].sort((a, b) => b.count - a.count || a.name.localeCompare(b.name)).slice(0, 6).map((place) => {
          const active = (hovered ?? pinned)?.name === place.name;
          return (
            <button key={place.name} type="button" className={active ? 'rw-link-chip rw-link-chip-active' : 'rw-link-chip'} onClick={() => { setPinned(pinned?.name === place.name ? null : place); onInteract(); }}>
              <span className="truncate">{place.name}</span><b>{fmt(place.count)}</b>
            </button>
          );
        })}
      </div>
    </div>
  );
}

export function MoodSlide({ story, onInteract }: { story: RewindStory; onInteract: () => void }) {
  const { t } = useTranslation(['stats', 'trackers']);
  const mood = story.mood!;
  const [selected, setSelected] = useState(Math.max(0, mood.points.length - 1));
  const scrubbing = useRef(false);
  const fmt = (n: number) => n.toLocaleString(intlLocale());
  const pts = mood.points;
  const active = pts[selected];
  const coords = pts.map((p, i) => [pts.length === 1 ? 360 : 32 + (i / (pts.length - 1)) * 656, 182 - ((Math.max(1, Math.min(10, p.mood)) - 1) / 9) * 144] as const);
  const line = coords.length > 1 ? smoothPath(coords) : '';
  const area = coords.length > 1 ? `${line} L${coords.at(-1)![0].toFixed(1)},204 L${coords[0]![0].toFixed(1)},204 Z` : '';
  const scrubAt = (e: React.PointerEvent<SVGSVGElement>) => {
    if (!pts.length) return;
    setSelected(scrubIndex(e.clientX, e.currentTarget.getBoundingClientRect(), pts.length, 32 / 720, 32 / 720));
    onInteract();
  };
  const weekLine = mood.bestWeekday && mood.worstWeekday
    ? t('stats:rewind.moodWeekSpan', {
      best: weekdayLabel(weekdayDate(mood.bestWeekday.day), 'long'), bestAvg: mood.bestWeekday.avg.toFixed(1),
      worst: weekdayLabel(weekdayDate(mood.worstWeekday.day), 'long'), worstAvg: mood.worstWeekday.avg.toFixed(1),
    })
    : '';
  return (
    <div className="rw-stage-col">
      <div className="rw-copy">
        <div className="rw-kicker">{t('stats:rewind.moodKicker', { count: mood.loggedDays, formatted: fmt(mood.loggedDays) })}</div>
        <h2 className="rw-headline">
          {mood.avgMood !== null
            ? <><span><b><strong>{t('stats:rewind.moodAvg', { avg: mood.avgMood.toFixed(1) })}</strong></b></span><span><b>{t('stats:rewind.moodLine')}</b></span></>
            : <><span><b>{t('stats:rewind.moodLogged')}</b></span><span><b><strong>{t('stats:rewind.moodDays', { count: mood.loggedDays, formatted: fmt(mood.loggedDays) })}</strong></b></span></>}
        </h2>
        <div className="rw-sub rw-reveal">{mood.avgSleepHours !== null ? `${t('stats:rewind.moodSleep', { hours: mood.avgSleepHours.toFixed(1) })} ` : ''}{weekLine || t('stats:rewind.moodTap')}</div>
      </div>
      {(mood.lifter || mood.shifts.length > 0) && (
        <div className="rw-mix-pills rw-reveal">
          {mood.lifter && (
            <span className="rw-pill rw-pill-pop">
              {t('stats:rewind.moodLifter', {
                delta: `${mood.lifter.delta >= 0 ? '+' : ''}${mood.lifter.delta.toFixed(1)}`,
                name: lifterLabel(mood.lifter, t),
                when: mood.lifter.lag === 1 ? t('stats:home.nextDay') : t('stats:wellness.effects.sameDay'),
              })}
            </span>
          )}
          {mood.shifts.slice(0, 3).map((s) => (
            <span key={s.trackerId} className="rw-pill"><span>{trackerLabel(s.trackerId, t)}</span><b>{s.delta >= 0 ? '+' : ''}{s.delta.toFixed(1)}</b></span>
          ))}
        </div>
      )}
      {coords.length > 1 && (
        <div className="rw-skyline-wrap" dir="ltr">
          {active && <div className="rw-callout" aria-live="polite"><span>{formatDay(active.date, 'dayMonth')}</span><b>{t('stats:rewind.moodScore', { mood: active.mood })}</b></div>}
          <svg
            className="rw-svg-fill rw-scrub-svg" viewBox="0 0 720 208" preserveAspectRatio="none"
            onTouchStart={(e) => e.stopPropagation()}
            onPointerDown={(e) => { scrubbing.current = true; e.currentTarget.setPointerCapture?.(e.pointerId); scrubAt(e); }}
            onPointerMove={(e) => { if (scrubbing.current || e.pointerType === 'mouse') scrubAt(e); }}
            onPointerUp={() => { scrubbing.current = false; }}
            onPointerCancel={() => { scrubbing.current = false; }}
          >
            <path d={area} fill="var(--pop)" opacity="0.22" className="rw-reveal" />
            <path d={line} fill="none" stroke="var(--pop)" strokeWidth={coords.length > 32 ? '3.5' : '5'} strokeLinecap="round" pathLength="1" className="rw-thread" />
            {coords.map(([cx, cy], i) => (
              coords.length <= 32 || i === selected
                ? <circle key={pts[i]!.date} cx={cx} cy={cy} r={i === selected ? 7.5 : 4.2} fill={i === selected ? '#ffffff' : 'var(--pop)'} stroke="var(--paper)" strokeWidth="2.5" />
                : null
            ))}
          </svg>
        </div>
      )}
      {mood.topEmotions.length > 0 && (
        <div className="rw-mix-pills">
          {mood.topEmotions.slice(0, 5).map((e) => (
            <span key={e.key} className="rw-pill">
              <span>{t(`trackers:emotions.tags.${e.key}`, { defaultValue: e.key.replace(/^./, (c) => c.toUpperCase()) })}</span>
              <b>{fmt(e.count)}</b>
            </span>
          ))}
        </div>
      )}
    </div>
  );
}

export function FlowSlide({ story, runKey, onOpenNote, onInteract }: { story: RewindStory; runKey: string; onOpenNote: (id: string) => void; onInteract: () => void }) {
  const { t } = useTranslation(['stats', 'editor']);
  const { elapsed } = useRewindClock(2000, runKey);
  const fmt = (n: number) => n.toLocaleString(intlLocale());
  const flow = story.flow!;
  return (
    <div className="rw-stage-col">
      <div className="rw-copy">
        <div className="rw-kicker">{flow.kind === 'tags' ? t('stats:rewind.flowKickerTags') : t('stats:rewind.flowKickerDomains')}</div>
        <h2 className="rw-headline">
          {flow.kind === 'tags'
            ? <><span><b dir="auto"><strong>#{flow.headlineLabel.replace(/^#+/, '')}</strong></b></span><span><b>{t('stats:rewind.flowTagSub')}</b></span></>
            : <><span><b><strong>{t('stats:rewind.flowDomainHead', { count: flow.headlineCount, formatted: fmt(flow.headlineCount) })}</strong></b></span><span><b dir="ltr">{t('stats:rewind.flowDomainSub', { domain: flow.headlineLabel })}</b></span></>}
        </h2>
        {(flow.breakoutTag || (flow.kind === 'domains' && flow.sampleId)) && (
          <div className="rw-chip-row rw-reveal">
            {flow.breakoutTag && (
              <span className="rw-pill rw-pill-pop">
                {t('stats:rewind.flowBreakout', { tag: flow.breakoutTag.tag, now: fmt(flow.breakoutTag.now), before: fmt(flow.breakoutTag.before) })}
              </span>
            )}
            {flow.kind === 'domains' && flow.sampleId && (
              <Button icon={<ArrowRight />} iconEnd onClick={() => onOpenNote(flow.sampleId!)}>{t('editor:noteLink.open')}</Button>
            )}
          </div>
        )}
      </div>
      <div className="rw-canvas-stage"><RewindSankeyCanvas flow={flow} elapsed={elapsed} onInteract={onInteract} /></div>
    </div>
  );
}

export function ComebackSlide({ story, onOpenNote }: { story: RewindStory; onOpenNote: (id: string) => void }) {
  const { t } = useTranslation('stats');
  const fmt = (n: number) => n.toLocaleString(intlLocale());
  const cb = story.comeback!;
  const linkCount = Math.min(6, cb.links);
  return (
    <div className="rw-stage-col">
      <div className="rw-copy">
        <div className="rw-kicker">{cb.daysGap > 0 && (cb.links > 0 || cb.revivedEdit) ? t('rewind.comebackKickerGap', { days: fmt(cb.daysGap) }) : t('rewind.comebackKicker')}</div>
        <h2 className="rw-headline">
          {cb.links > 0 ? <><span><b>{t('rewind.comebackHeadline1')}</b></span><span><b><strong>{t('rewind.comebackHeadline2')}</strong></b></span></>
            : cb.starredGem ? <><span><b>{t('rewind.comebackStarred1')}</b></span><span><b><strong>{t('rewind.comebackStarred2')}</strong></b></span></>
              : cb.revivedEdit ? <><span><b>{t('rewind.comebackReturned1')}</b></span><span><b><strong>{t('rewind.comebackReturned2')}</strong></b></span></>
                : <><span><b>{t('rewind.remember')}</b></span><span><b><strong>{formatDay(cb.day, 'date')}</strong></b></span></>}
        </h2>
        <div className="rw-sub rw-reveal">{t('rewind.privateTitleHint')}</div>
      </div>
      <div className="rw-focus-wrap">
        {linkCount > 0 ? (
          <svg aria-hidden="true" className="rw-svg-fill" viewBox="0 0 720 156" preserveAspectRatio="xMidYMid meet">
            {Array.from({ length: linkCount }, (_, i) => {
              const y = 24 + (linkCount === 1 ? 0.5 : i / (linkCount - 1)) * 108;
              return <path key={i} className="rw-thread" style={{ animationDelay: `${100 + i * 75}ms` }} d={`M64 ${y} C260 ${y} 350 78 632 78`} stroke={['#7CF3C2', '#B2C8FF', '#FFF6D5', '#FEAA89'][i % 4]} strokeWidth="6" strokeLinecap="round" fill="none" pathLength="1" />;
            })}
            <circle cx="644" cy="78" r="22" fill="var(--pop)" className="rw-sheet" />
          </svg>
        ) : (
          <svg aria-hidden="true" className="rw-svg-fill" viewBox="0 0 720 120" preserveAspectRatio="xMidYMid meet">
            <path className="rw-thread" d="M64 60 H610" stroke="var(--pop)" strokeWidth="4" strokeDasharray="8 10" strokeLinecap="round" fill="none" pathLength="1" opacity="0.55" />
            <circle cx="64" cy="60" r="10" fill="var(--pop)" opacity="0.45" />
            <circle cx="634" cy="60" r="24" fill="var(--pop)" opacity="0.2" className="rw-sheet" />
            <circle cx="634" cy="60" r="13" fill="var(--pop)" className="rw-sheet" />
          </svg>
        )}
        <div className="rw-title-card">
          <div className="min-w-0">
            <div className="rw-card-title truncate" dir="auto">{cb.title}</div>
            <div className="rw-card-meta">
              {cb.links > 0 ? t('rewind.comebackLinked', { date: formatDay(cb.day, 'date'), count: cb.links })
                : cb.revivedEdit ? t('rewind.comebackEdited', { date: formatDay(cb.day, 'date'), days: cb.daysGap })
                  : t('rewind.comebackCreated', { date: formatDay(cb.day, 'date') })}
            </div>
          </div>
          <Button icon={<ArrowRight />} iconEnd onClick={() => onOpenNote(cb.id)}>{t('rewind.revisit')}</Button>
        </div>
        {cb.sources.length > 0 && (
          <div className="rw-chip-row">
            {cb.sources.map((src) => (
              <button key={src.id} type="button" className="rw-link-chip" onClick={() => onOpenNote(src.id)}>
                <span className="truncate" dir="auto">{src.title}</span>
                <ArrowRight className="shrink-0" />
              </button>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

export function CitySlide({ story, runKey, onInteract }: { story: RewindStory; runKey: string; onInteract: () => void }) {
  const { t } = useTranslation('stats');
  const { elapsed } = useRewindClock(3200, runKey);
  const headRef = useRef<HTMLDivElement>(null);
  const [headlineBox, setHeadlineBox] = useState<{ right: number; bottom: number } | undefined>(undefined);
  const [hovered, setHovered] = useState<CityDay | null>(null);
  const fmt = (n: number) => n.toLocaleString(intlLocale());

  useLayoutEffect(() => {
    const el = headRef.current;
    if (!el) return;
    const measure = () => setHeadlineBox({ right: el.offsetLeft + el.offsetWidth + 24, bottom: el.offsetTop + el.offsetHeight + 24 });
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const obs = new ResizeObserver(measure);
    obs.observe(el);
    return () => obs.disconnect();
  }, []);

  const receipts: string[] = [];
  if (story.totalItems > 0) receipts.push(t('rewind.receiptItems', { count: story.totalItems, formatted: fmt(story.totalItems) }));
  if ((story.tasks?.done ?? 0) > 0) receipts.push(t('rewind.receiptTasks', { count: story.tasks!.done, formatted: fmt(story.tasks!.done) }));
  else if (story.connections > 0) receipts.push(t('rewind.receiptLinks', { count: story.connections, formatted: fmt(story.connections) }));
  else if (story.words > 0) receipts.push(t('milestone.words', { count: story.words, formatted: fmt(story.words) }));
  if (receipts.length < 2 && story.active > 0) receipts.push(t('rewind.skylineActive', { count: story.active, formatted: fmt(story.active) }));

  return (
    <div className="rw-city-wrap">
      {story.city && <div className="rw-city-canvas"><RewindCityCanvas city={story.city} elapsed={elapsed} onInteract={onInteract} onSelectDay={setHovered} headlineBox={headlineBox} /></div>}
      <div ref={headRef} className="rw-city-overlay rw-copy">
        <div className="rw-kicker">{t('rewind.cityYouAre')}</div>
        <h2 className="rw-headline rw-headline-hero"><span><b><strong>{t(`rewind.archetype.${story.archetype}.name`)}</strong></b></span></h2>
        <div className="rw-sub rw-reveal">{t(`rewind.archetype.${story.archetype}.line`)}</div>
        <div className="rw-chip-row rw-reveal">{receipts.slice(0, 2).map((line) => <span key={line} className="rw-receipt">{line}</span>)}</div>
      </div>
      {story.city && (
        <div className="rw-city-readout" aria-live="polite">
          <span className="rw-city-hint">
            {hovered
              ? `${formatDay(hovered.day, 'dayMonth')} · ${t('rewind.skylineWords', { items: fmt(hovered.items), words: fmt(hovered.words) })}`
              : `${t('rewind.cityRecord', { date: formatDay(story.city.recordDay, 'dayMonth'), items: fmt(story.city.recordItems) })} · ${t('rewind.cityTapHint')}`}
          </span>
        </div>
      )}
    </div>
  );
}

export function EmptySlide({ dates, range, onSelectRange }: { dates: string; range: RangeId; onSelectRange: (r: RangeId) => void }) {
  const { t } = useTranslation('stats');
  return (
    <div className="rw-stage-col rw-empty-stage">
      <div className="rw-copy">
        <div className="rw-kicker">{dates}</div>
        <h2 className="rw-headline"><span><b>{t('rewind.empty')}</b></span></h2>
        <div className="rw-sub">{t('rewind.tryRange')}</div>
      </div>
      <div className="rw-empty-actions">
        {range !== '30d' && <Button icon={<ArrowRight />} iconEnd onClick={() => onSelectRange('30d')}>{t('rewind.tryJump', { range: t('rewind.month') })}</Button>}
        {range !== 'all' && <Button icon={<ArrowRight />} iconEnd onClick={() => onSelectRange('all')}>{t('rewind.tryJump', { range: t('range.all') })}</Button>}
      </div>
    </div>
  );
}
