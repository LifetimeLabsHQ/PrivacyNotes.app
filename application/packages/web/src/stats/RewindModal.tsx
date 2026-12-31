import { useCallback, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ArrowCounterClockwise, ArrowLeft, ArrowRight, Pause, Play } from '../icons';
import { formatDay } from '../intlFormat';
import { useToday } from '../ListGroupHeader';
import { SettingsSegmented } from '../settingsUI';
import { Button, CloseButton, IconButton } from '../ui';
import { keepTabInside, useWindowFocus } from '../ui/Modal';
import { useEscapeToClose } from '../useEscapeToClose';
import { prefersReducedMotion } from '../usePhoneNoteTransition';
import type { RangeId } from '../wellnessTypes';
import { useLedger } from './overviewParts';
import { RewindPoster } from './RewindPoster';
import { buildRewind } from './rewind';
import { RewindPreviewSheet } from './rewind/RewindPreviewSheet';
import { BookSlide, CoverSlide, PulseSlide, RaceSlide, ShiftSlide, SHORT_RANGE } from './rewind/slidesAct1';
import { RhythmSlide, SnakeSlide, TasksSlide, ToolkitSlide, WordsSlide } from './rewind/slidesAct2';
import { CitySlide, ComebackSlide, EmptySlide, FlowSlide, LapsSlide, MoodSlide, PlacesSlide } from './rewind/slidesAct3';
import type { RewindSceneId, RewindSource } from './rewind/types';
import { RANGE_IDS } from './wellnessRange';
import './rewind.css';

const SCENE_BG: Record<RewindSceneId, string> = {
  cover: '#d5c4ff', pulse: '#f3f0e8', shift: '#0f1117', race: '#e4e9f7', book: '#082a20',
  words: '#141218', snake: '#f2541b', toolkit: '#ffd02e', rhythm: '#fff3e2', tasks: '#2b1166',
  laps: '#ffb8da', places: '#072540', mood: '#361332', flow: '#04392c', comeback: '#05352a',
  city: '#3d1ba8', poster: '#d5c4ff', empty: '#153cc6',
};

type Props = RewindSource & { onClose: () => void; onOpenNote: (id: string) => void };

export function RewindModal({
  notes, isNoteLocked, linkIndex, writingDays, trackerSettings, medications,
  factors, notesCreated, firstSeenAt, trackersVisible, isPro, onClose, onOpenNote,
}: Props) {
  const { t, i18n } = useTranslation(['stats', 'media', 'notes', 'common']);
  const today = useToday();
  const rows = useLedger(notes, 'rewind')?.rows;
  const [range, setRange] = useState<RangeId>('30d');
  const [current, setCurrent] = useState<RewindSceneId>('cover');
  const [visit, setVisit] = useState(0);
  const [curtain, setCurtain] = useState<{ bg: string; dir: 'next' | 'prev'; tick: number } | null>(null);
  const [playing, setPlaying] = useState(false);
  const [previewId, setPreviewId] = useState<string | null>(null);
  const touch = useRef<{ x: number; y: number } | null>(null);
  const rootRef = useRef<HTMLDivElement>(null);

  const clearCurtain = useCallback((tick?: number) => {
    setCurtain((prev) => (prev && (tick === undefined || prev.tick === tick) ? null : prev));
  }, []);

  const bindCurtain = useCallback((el: HTMLDivElement | null) => {
    if (!el) return;
    const tick = Number(el.dataset.curtainTick);
    let active = true;
    const finish = () => { if (active) clearCurtain(tick); };
    el.addEventListener('animationcancel', finish);
    const cs = window.getComputedStyle(el);
    const durMs = parseFloat(cs.animationDuration || '0') * (cs.animationDuration.endsWith('ms') ? 1 : 1000);
    if (cs.display === 'none' || cs.animationName === 'none' || !Number.isFinite(durMs) || durMs <= 0) {
      finish();
    } else if (typeof el.getAnimations === 'function') {
      const anims = el.getAnimations();
      if (anims.length === 0) finish();
      else void Promise.allSettled(anims.map((a) => a.finished)).then(finish);
    }
    return () => {
      active = false;
      el.removeEventListener('animationcancel', finish);
    };
  }, [clearCurtain]);

  useEscapeToClose(() => { if (previewId) setPreviewId(null); else onClose(); }, true);
  useWindowFocus(rootRef, true);

  const story = useMemo(
    () => rows && buildRewind(
      { notes, isNoteLocked, linkIndex, writingDays, trackerSettings, medications, factors, notesCreated, firstSeenAt, trackersVisible, isPro },
      rows, range, today,
    ),
    [notes, isNoteLocked, linkIndex, writingDays, trackerSettings, medications, factors, notesCreated, firstSeenAt, trackersVisible, isPro, rows, range, today],
  );

  const scenes = story?.scenes ?? [];
  const rawIndex = scenes.indexOf(current);
  const at = rawIndex >= 0 ? rawIndex : current === 'cover' ? 0 : Math.min(1, Math.max(0, scenes.length - 1));
  const scene: RewindSceneId = scenes[at] ?? 'cover';
  const isCover = scene === 'cover';
  const last = at === scenes.length - 1;
  const dir = i18n.dir() === 'rtl' ? -1 : 1;
  const dates = story ? `${formatDay(story.from, 'date')} - ${formatDay(today, 'date')}` : '';
  const storyScenes = scenes[0] === 'cover' ? scenes.slice(1) : scenes;
  const storyIndex = scenes[0] === 'cover' ? at - 1 : at;
  const runKey = `${range}-${scene}-${visit}`;
  // Start and other scene controls can unmount while they own the keyboard.
  useLayoutEffect(() => {
    if (document.activeElement === document.body) rootRef.current?.focus({ preventScroll: true });
  }, [runKey]);

  const previewNote = useMemo(
    () => (previewId ? notes.find((n) => n.id === previewId && !isNoteLocked(n)) ?? null : null),
    [previewId, notes, isNoteLocked],
  );

  function jumpTo(targetIndex: number) {
    const next = scenes[targetIndex];
    if (!next || next === scene) return;
    setPreviewId(null);
    if (prefersReducedMotion()) {
      clearCurtain();
    } else {
      setCurtain((prev) => ({ bg: SCENE_BG[scene], dir: targetIndex > at ? 'next' : 'prev', tick: (prev?.tick ?? 0) + 1 }));
    }
    setCurrent(next);
    setVisit((v) => v + 1);
  }
  const move = (delta: number) => jumpTo(at + delta);
  const handleInteract = () => { if (playing) setPlaying(false); };
  const handleSelectRange = (nextRange: RangeId) => { setRange(nextRange); setPreviewId(null); setVisit((v) => v + 1); };
  const handlePeekNote = (id: string) => {
    if (playing) setPlaying(false);
    setPreviewId(id);
  };

  function handleStageClick(e: React.MouseEvent<HTMLDivElement>) {
    if (isCover || previewId || scenes.length <= 1 || window.getSelection()?.toString()) return;
    const target = e.target as HTMLElement | null;
    if (target?.closest('button, a, input, canvas, [role="button"], .rw-scrub-svg, .rw-title-card, .rw-poster-svg, .rw-ranges, .rw-card-toggle')) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const frac = (e.clientX - rect.left) / Math.max(1, rect.width);
    if (frac < 0.25) move(-dir);
    else if (frac > 0.75) move(dir);
  }

  function renderScene() {
    if (!story) return <p className="text-body opacity-80 rw-pad-x">{t('common:state.loading')}</p>;
    switch (scene) {
      case 'cover': return <CoverSlide dates={dates} range={range} onSelectRange={handleSelectRange} onStart={() => jumpTo(1)} />;
      case 'pulse': return <PulseSlide story={story} runKey={runKey} onInteract={handleInteract} />;
      case 'shift': return <ShiftSlide story={story} />;
      case 'race': return <RaceSlide story={story} runKey={runKey} />;
      case 'book': return <BookSlide story={story} runKey={runKey} />;
      case 'words': return <WordsSlide story={story} />;
      case 'snake': return <SnakeSlide story={story} runKey={runKey} onOpenNote={handlePeekNote} onInteract={handleInteract} />;
      case 'toolkit': return <ToolkitSlide story={story} runKey={runKey} />;
      case 'rhythm': return <RhythmSlide story={story} onInteract={handleInteract} />;
      case 'tasks': return <TasksSlide story={story} runKey={runKey} onOpenNote={handlePeekNote} />;
      case 'laps': return <LapsSlide story={story} runKey={runKey} onInteract={handleInteract} />;
      case 'places': return <PlacesSlide story={story} runKey={runKey} onInteract={handleInteract} />;
      case 'mood': return <MoodSlide story={story} onInteract={handleInteract} />;
      case 'flow': return <FlowSlide story={story} runKey={runKey} onOpenNote={handlePeekNote} onInteract={handleInteract} />;
      case 'comeback': return <ComebackSlide story={story} onOpenNote={handlePeekNote} />;
      case 'city': return <CitySlide story={story} runKey={runKey} onInteract={handleInteract} />;
      case 'poster':
        return (
          <div className="rw-poster-scene">
            <div className="rw-copy rw-copy-tight">
              <div className="rw-kicker">{t('stats:rewind.posterKicker')}</div>
              <h2 className="rw-headline rw-headline-compact">
                <span><b>{t('stats:rewind.posterTitle1')}</b></span>{' '}
                <span><b><strong>{t('stats:rewind.posterTitle2')}</strong></b></span>
              </h2>
            </div>
            <RewindPoster story={story} dates={dates} onInteract={handleInteract} />
          </div>
        );
      default: return <EmptySlide dates={dates} range={range} onSelectRange={handleSelectRange} />;
    }
  }

  return (
    <div
      ref={rootRef}
      tabIndex={-1}
      role="dialog"
      aria-modal="true"
      aria-label={t('stats:rewind.title')}
      className="rw-stage"
      data-scene={scene}
      onKeyDown={(e) => {
        keepTabInside(e, rootRef.current);
        if (previewId) return;
        if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
          e.preventDefault(); e.stopPropagation(); move(e.key === 'ArrowRight' ? dir : -dir);
        } else if (e.key === ' ' && e.target === rootRef.current) {
          e.preventDefault();
          if (isCover) jumpTo(1);
          else if (last) { jumpTo(scenes[0] === 'cover' ? 1 : 0); setPlaying(true); }
          else setPlaying((p) => !p);
        }
      }}
      onTouchStart={(e) => {
        const start = e.touches[0];
        touch.current = start && e.touches.length === 1 ? { x: start.clientX, y: start.clientY } : null;
      }}
      onTouchEnd={(e) => {
        const start = touch.current;
        const end = e.changedTouches[0];
        touch.current = null;
        if (!start || !end) return;
        const dx = start.x - end.clientX;
        if (Math.abs(dx) > Math.max(44, Math.abs(start.y - end.clientY))) move(Math.sign(dx) * dir);
      }}
    >
      {curtain && (
        <div
          ref={bindCurtain}
          key={curtain.tick}
          data-curtain-tick={curtain.tick}
          aria-hidden="true"
          className={`rw-curtain rw-curtain-${curtain.dir}`}
          style={{ backgroundColor: curtain.bg }}
          onAnimationEnd={() => clearCurtain(curtain.tick)}
        />
      )}
      {!isCover && storyScenes.length > 1 && (
        <div className="rw-top-rail" key={`${range}-${scene}-${playing ? 'p' : 'm'}`} aria-hidden="true">
          {storyScenes.map((id, i) => (
            <span key={id} className="rw-rail-track">
              {i <= storyIndex && <i className={i === storyIndex && !last && playing ? 'rw-clock' : 'rw-filled'} onAnimationEnd={() => { if (i === storyIndex && playing) move(1); }} />}
            </span>
          ))}
        </div>
      )}
      <div className="rw-corner">
        {!isCover && storyScenes.length > 1 && <span className="rw-corner-count" dir="ltr">{storyIndex + 1} / {storyScenes.length}</span>}
        <div className="rw-close-slot"><CloseButton onClick={onClose} /></div>
      </div>
      <main key={runKey} className={scene === 'city' ? 'rw-main rw-main-city' : 'rw-main'} onClick={handleStageClick}>
        <div className="rw-scene" aria-live="polite" aria-atomic="true">{renderScene()}</div>
      </main>
      {!isCover && scenes.length > 1 && (
        <footer className="rw-controls">
          <div className="rw-dock">
            <SettingsSegmented
              compact
              label={t('stats:writing.timeRangeAria')}
              value={range}
              onChange={handleSelectRange}
              className="rw-ranges rw-dock-ranges"
              options={RANGE_IDS.map((value) => ({
                value, title: t(`stats:range.${value}`), label: value === 'all' ? t('stats:range.all') : t(`stats:rewind.${SHORT_RANGE[value]}`),
              }))}
            />
            <div className="rw-transport-pill">
              <IconButton label={t('media:viewer.previous')} position="start" disabled={!at} onClick={() => move(-1)}><ArrowLeft /></IconButton>
              <Button
                icon={last ? <ArrowCounterClockwise /> : playing ? <Pause weight="fill" /> : <Play weight="fill" />}
                onClick={() => { if (last) { jumpTo(scenes[0] === 'cover' ? 1 : 0); setPlaying(true); } else setPlaying((p) => !p); }}
              >
                {last ? t('notes:graph.replay') : playing ? t('media:attachment.pause') : t('media:attachment.play')}
              </Button>
              <IconButton label={t('common:actions.next')} position="end" disabled={last} onClick={() => move(1)}><ArrowRight /></IconButton>
            </div>
          </div>
        </footer>
      )}
      {previewNote && (
        <RewindPreviewSheet
          note={previewNote}
          onClose={() => setPreviewId(null)}
          onOpenInEditor={(id) => { setPreviewId(null); onOpenNote(id); }}
        />
      )}
    </div>
  );
}
