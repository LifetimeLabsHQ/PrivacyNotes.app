/**
 * Shared interactive perfect-freehand board, toolbar, and pen settings panel.
 * Reused by both inline TipTap Doodle blocks (`DoodleView.tsx`) and standalone
 * Doodle items (`DoodleItem.tsx`) so drawing physics, settings, and controls stay
 * identical with zero forked UI (rule AD).
 */
import { useCallback, useContext, useEffect, useId, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { Checkbox, Popover, RangeSlider, Select } from '../ui';
import { ResetDefaultsButton } from '../settingsUI';
import { GroupHeading } from '../formFields';
import { ColorSwatch } from '../ColorSwatch';
import { ColorBar, TB_ICON, TipSideContext, ToolbarBtn } from '../editorToolbarParts';
import { FormatBarContext } from '../formatBarContext';
import { isTouchOnly } from '../touchOnly';
import { useIsTouchDevice } from '../useIsMobile';
import { ArrowUUpLeft, ArrowUUpRight, ArrowsOut, Eraser, Keyboard, PaintBucket, PencilSimple, SlidersHorizontal, Trash } from '../icons';
import { setDoodlePen, setDoodleTool, useDoodle } from './doodleStore';
import { BOARD_WIDTH, doodlePointBudget, type DoodleData } from './doodleFormat';
import { hitsStroke, paintOf, strokeOutline, svgPath } from './strokes';
import {
  DEFAULT_STYLE, EASING_NAMES, INK_COLORS, PAPER_COLORS, RANGES, type DoodleStroke, type DoodleStyle, type Easing,
} from './doodleStyle';

/** The editor's own colour names where it has one, else the block's. */
const EDITOR_COLOR_NAMES = new Set(['gray', 'orange', 'yellow', 'green', 'blue', 'purple', 'pink']);
function colorKey(name: string): string {
  if (name === 'none') return 'shell:noteOptionsMenu.colorNone';
  if (name === 'dark') return 'settings:appearance.dark';
  return EDITOR_COLOR_NAMES.has(name) ? `color.names.${name}` : `doodle.colors.${name}`;
}

type DoodleViewBox = { x: number; y: number; w: number; h: number };

export type DoodleEdit = {
  data: DoodleData;
  height: number;
  editable: boolean;
  commit: (strokes: DoodleStroke[]) => void;
  setStyle: (patch: Partial<DoodleStyle>) => void;
  setPaper: (paper: string | null) => void;
  /** Absent while the note is read-only or in standalone Doodle pane mode. */
  commitHeight?: (height: number) => void;
  undo: () => void;
  redo: () => void;
  canUndo?: boolean;
  canRedo?: boolean;
};

/** Compute a fitted SVG viewBox centered on a board of `BOARD_WIDTH x boardHeight`. */
function fitDoodleView(rect: { width: number; height: number }, boardHeight: number): DoodleViewBox | null {
  if (!rect.width || !rect.height) return null;
  const margin = 24;
  const scale = Math.min(rect.width / (BOARD_WIDTH + margin * 2), rect.height / (boardHeight + margin * 2));
  const w = rect.width / scale;
  const h = rect.height / scale;
  return { x: (BOARD_WIDTH - w) / 2, y: (boardHeight - h) / 2, w, h };
}

export function useDoodleSurface(edit: DoodleEdit, showSidePanel: boolean, areaClass: string) {
  const { t } = useTranslation('editor');
  const title = t('doodle.title');
  const areaRef = useRef<HTMLDivElement>(null);
  const [view, setView] = useState<DoodleViewBox | null>(null);
  const fit = useCallback(() => {
    const r = areaRef.current?.getBoundingClientRect();
    if (!r) return;
    const next = fitDoodleView(r, edit.height);
    if (next) setView(next);
  }, [edit.height]);

  const surface = (
    <div className="flex min-h-0 flex-1 flex-col md:flex-row">
      <div ref={areaRef} data-no-swipe-dismiss="" className={`relative flex-1 overflow-hidden ${areaClass}`}>
        {view && <DoodleBoard edit={edit} view={view} drawable={edit.editable} onView={setView} label={title} />}
      </div>
      {showSidePanel && (
        <div className="max-h-[45%] shrink-0 overflow-y-auto border-t border-divider p-4 md:max-h-none md:w-80 md:border-s md:border-t-0">
          <h3 className="mb-4 text-body font-semibold text-pn">{t('doodle.settings')}</h3>
          <DoodlePenPanel edit={edit} />
        </div>
      )}
    </div>
  );
  return { areaRef, fit, surface, title };
}

/** The tool row, in inline blocks, the standalone pane/window, and custom bottom slot. */
export function DoodleTools({
  edit,
  onFull,
  slot,
  onShowKeys,
}: {
  edit: DoodleEdit;
  onFull?: () => void;
  /** Pane bottom-bar slot (omitted for inline note blocks & full-screen modals). */
  slot?: HTMLElement | null;
  onShowKeys?: () => void;
}) {
  const { t } = useTranslation('editor');
  const { tool, pen } = useDoodle();
  const [paperOpen, setPaperOpen] = useState(false);
  const [panelOpen, setPanelOpen] = useState(false);
  const paperRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLButtonElement>(null);
  const inPopoverPanel = Boolean(onFull || slot !== undefined);
  const place = useContext(FormatBarContext).position;
  const atBottom = slot !== undefined && place === 'bottom';
  const inSlot = atBottom && !!slot;
  const touch = useIsTouchDevice();

  const bar = (
    <TipSideContext.Provider value={atBottom ? 'above' : 'below'}>
      <div
        data-doodle-surface=""
        data-drag-handle={onFull ? '' : undefined}
        role="toolbar"
        aria-label={t('doodle.title')}
        className={`flex shrink-0 items-center gap-0.5 ${
          slot !== undefined
            ? `px-4 sm:px-6 py-1 ${touch ? 'overflow-x-auto pn-format-strip' : ''} ${inSlot ? '' : `border-divider bg-surface-2/90 ${atBottom ? 'order-last border-t' : 'border-b'}`}`
            : 'border-b border-divider px-1.5 py-0.5'
        }`}
      >
        {edit.editable && (
          <>
            <ToolbarBtn label={t('notes:drawing.tools.pen')} active={tool === 'draw'} onClick={() => setDoodleTool('draw')}><PencilSimple size={TB_ICON} /></ToolbarBtn>
            <ToolbarBtn label={t('notes:drawing.tools.eraser')} active={tool === 'erase'} onClick={() => setDoodleTool('erase')}><Eraser size={TB_ICON} /></ToolbarBtn>
          </>
        )}
        <span className="flex-1" />
        {edit.editable && (
          <>
            <ToolbarBtn label={t('notes:editor.undo')} disabled={edit.canUndo === false} onClick={edit.undo}><ArrowUUpLeft size={TB_ICON} /></ToolbarBtn>
            <ToolbarBtn label={t('notes:editor.redo')} disabled={edit.canRedo === false} onClick={edit.redo}><ArrowUUpRight size={TB_ICON} /></ToolbarBtn>
            <ToolbarBtn label={t('doodle.clear')} disabled={edit.data.strokes.length === 0} onClick={() => edit.data.strokes.length > 0 && edit.commit([])}><Trash size={TB_ICON} /></ToolbarBtn>
            <span className="relative">
              <ToolbarBtn label={t('doodle.paper')} btnRef={paperRef} active={paperOpen} hideTip={paperOpen} onClick={() => setPaperOpen((o) => !o)}>
                <PaintBucket size={TB_ICON} />
              </ToolbarBtn>
              {/* White paper on a white bar would vanish: the bar has a rim. */}
              <ColorBar place="below" color={edit.data.paper ?? 'transparent'} className="outline outline-1 outline-pn-muted/60" />
            </span>
            {inPopoverPanel ? (
              <ToolbarBtn label={t('doodle.settings')} btnRef={panelRef} active={panelOpen} hideTip={panelOpen} onClick={() => setPanelOpen((o) => !o)}><SlidersHorizontal size={TB_ICON} /></ToolbarBtn>
            ) : (
              <ToolbarBtn label={t('doodle.settings')} active={pen.panel} onClick={() => setDoodlePen({ panel: !pen.panel })}><SlidersHorizontal size={TB_ICON} /></ToolbarBtn>
            )}
          </>
        )}
        {onShowKeys && !isTouchOnly() && (
          <ToolbarBtn label={t('common:palette.commands.help')} onClick={onShowKeys}><Keyboard size={TB_ICON} /></ToolbarBtn>
        )}
        {onFull && <ToolbarBtn label={t('notes:drawing.fullScreen')} onClick={onFull}><ArrowsOut size={TB_ICON} /></ToolbarBtn>}
        <Popover open={paperOpen} anchorRef={paperRef} onClose={() => setPaperOpen(false)} title={t('doodle.paper')} align="end" className="w-72 z-[60] !overflow-visible">
          <div className="flex flex-wrap gap-1">
            {PAPER_COLORS.map((c) => (
              <ColorSwatch
                key={c.name}
                label={t(colorKey(c.name))}
                none={c.value === null}
                background={c.value ?? undefined}
                selected={edit.data.paper === c.value}
                labelPosition="below"
                onClick={() => edit.setPaper(c.value)}
              />
            ))}
          </div>
          <p className="mt-2 text-small text-pn-muted">{t('doodle.paperNone')}</p>
        </Popover>
        {inPopoverPanel && (
          <Popover open={panelOpen} anchorRef={panelRef} onClose={() => setPanelOpen(false)} title={t('doodle.settings')} align="end" className="w-80 max-h-[70vh] z-[60]">
            <DoodlePenPanel edit={edit} />
          </Popover>
        )}
      </div>
    </TipSideContext.Provider>
  );

  if (inSlot) return createPortal(bar, slot);
  if (slot !== undefined && !atBottom) return <div className="pn-content-col shrink-0">{bar}</div>;
  return bar;
}

/**
 * The drawing surface. One finger, pen or mouse draws or erases. When `onView`
 * is set two fingers pinch to zoom and pan, and a wheel pans (with Ctrl or Cmd
 * it zooms). Strokes stay in board units so zoom never changes them.
 */
export function DoodleBoard({ edit, view, drawable, onTap, onView, label }: {
  edit: DoodleEdit;
  view: DoodleViewBox;
  drawable: boolean;
  onTap?: () => void;
  onView?: (v: DoodleViewBox) => void;
  label: string;
}) {
  const { tool, pen } = useDoodle();
  const { data } = edit;
  const style = data.style;
  const svgRef = useRef<SVGSVGElement>(null);
  const viewRef = useRef(view);
  viewRef.current = view;
  const [live, setLive] = useState<DoodleStroke | null>(null);
  const liveRef = useRef<DoodleStroke | null>(null);
  const budget = useMemo(() => doodlePointBudget(data.strokes), [data.strokes]);
  const [erasing, setErasing] = useState<DoodleStroke[] | null>(null);
  const erasingRef = useRef<DoodleStroke[] | null>(null);
  const pointers = useRef(new Map<number, { x: number; y: number }>());
  const pinch = useRef<{ dist: number; mid: { x: number; y: number }; view: DoodleViewBox } | null>(null);
  const tap = useRef<{ x: number; y: number } | null>(null);

  const shown = erasing ?? data.strokes;
  const outlines = useMemo(() => shown.map((s) => strokeOutline(s, style)), [shown, style]);

  const local = (e: { clientX: number; clientY: number }) => {
    const r = svgRef.current!.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top, rw: r.width || 1, rh: r.height || 1 };
  };
  const toBoard = (p: { x: number; y: number; rw: number; rh: number }): [number, number] => {
    const v = viewRef.current;
    return [v.x + (p.x / p.rw) * v.w, v.y + (p.y / p.rh) * v.h];
  };
  const twoPointers = () => {
    const [a, b] = [...pointers.current.values()];
    return a && b ? { dist: Math.hypot(a.x - b.x, a.y - b.y) || 1, mid: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 } } : null;
  };
  const eraseAt = (p: number[]) => {
    const base = erasingRef.current ?? data.strokes;
    const left = base.filter((s) => !hitsStroke(p, s, strokeOutline(s, style)));
    if (left.length !== base.length) {
      erasingRef.current = left;
      setErasing(left);
    }
  };

  const onDown = (e: ReactPointerEvent<SVGSVGElement>) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    if (!drawable) {
      tap.current = { x: e.clientX, y: e.clientY };
      return;
    }
    try {
      svgRef.current?.setPointerCapture(e.pointerId);
    } catch {
      // A pointer that is already gone: the stroke still draws while it moves.
    }
    const p = local(e);
    pointers.current.set(e.pointerId, p);
    if (pointers.current.size === 2 && onView) {
      const two = twoPointers();
      if (two) pinch.current = { ...two, view: viewRef.current };
      liveRef.current = null;
      setLive(null);
      return;
    }
    if (pointers.current.size > 1) return;
    const [x, y] = toBoard(p);
    if (tool === 'erase') {
      erasingRef.current = data.strokes;
      eraseAt([x, y]);
      return;
    }
    const isPen = e.pointerType === 'pen';
    if (budget(isPen) === 0) return;
    const stroke = { points: [[x, y, isPen ? e.pressure : 0.5]], fill: pen.fill, stroke: pen.stroke, pressure: isPen };
    liveRef.current = stroke;
    setLive(stroke);
  };

  const onMove = (e: ReactPointerEvent<SVGSVGElement>) => {
    if (!pointers.current.has(e.pointerId)) return;
    const p = local(e);
    pointers.current.set(e.pointerId, p);
    const pz = pinch.current;
    const two = pz ? twoPointers() : null;
    if (pz && two && onView) {
      const k = pz.dist / two.dist;
      const w = Math.min(BOARD_WIDTH * 20, Math.max(BOARD_WIDTH / 20, pz.view.w * k));
      const h = (pz.view.h / pz.view.w) * w;
      const bx = pz.view.x + (pz.mid.x / p.rw) * pz.view.w;
      const by = pz.view.y + (pz.mid.y / p.rh) * pz.view.h;
      onView({ x: bx - (two.mid.x / p.rw) * w, y: by - (two.mid.y / p.rh) * h, w, h });
      return;
    }
    if (erasingRef.current) {
      eraseAt(toBoard(p));
      return;
    }
    const s = liveRef.current;
    if (!s) return;
    const events = typeof e.nativeEvent.getCoalescedEvents === 'function' ? e.nativeEvent.getCoalescedEvents() : [];
    const added = (events.length ? events : [e.nativeEvent]).map((ev) => {
      const [x, y] = toBoard({ ...local(ev), rw: p.rw, rh: p.rh });
      return [x, y, s.pressure ? ev.pressure : 0.5];
    });
    const remaining = budget(s.pressure) - s.points.length;
    if (remaining <= 0) return;
    const next = { ...s, points: [...s.points, ...added.slice(0, remaining)] };
    liveRef.current = next;
    setLive(next);
  };

  const onUp = (e: ReactPointerEvent<SVGSVGElement>) => {
    const start = tap.current;
    tap.current = null;
    if (start && onTap && e.type === 'pointerup' && Math.hypot(e.clientX - start.x, e.clientY - start.y) < 10) {
      onTap();
      return;
    }
    pointers.current.delete(e.pointerId);
    if (pinch.current) {
      if (pointers.current.size < 2) pinch.current = null;
      return;
    }
    if (erasingRef.current) {
      const left = erasingRef.current;
      erasingRef.current = null;
      setErasing(null);
      if (left.length !== data.strokes.length) edit.commit(left);
      return;
    }
    const s = liveRef.current;
    liveRef.current = null;
    setLive(null);
    if (s && e.type === 'pointerup' && s.points.length <= budget(s.pressure)) edit.commit([...data.strokes, s]);
  };

  // The wheel listener is not passive, so the page does not scroll under it.
  useEffect(() => {
    const el = svgRef.current;
    if (!el || !onView) return;
    const wheel = (e: WheelEvent) => {
      e.preventDefault();
      const r = el.getBoundingClientRect();
      const v = viewRef.current;
      if (e.ctrlKey || e.metaKey) {
        const k = Math.exp(e.deltaY * 0.01);
        const w = Math.min(BOARD_WIDTH * 20, Math.max(BOARD_WIDTH / 20, v.w * k));
        const h = (v.h / v.w) * w;
        const fx = (e.clientX - r.left) / (r.width || 1);
        const fy = (e.clientY - r.top) / (r.height || 1);
        onView({ x: v.x + fx * v.w - fx * w, y: v.y + fy * v.h - fy * h, w, h });
      } else {
        onView({ ...v, x: v.x + (e.deltaX / (r.width || 1)) * v.w, y: v.y + (e.deltaY / (r.height || 1)) * v.h });
      }
    };
    el.addEventListener('wheel', wheel, { passive: false });
    return () => el.removeEventListener('wheel', wheel);
  }, [onView]);

  const liveOutline = live ? strokeOutline(live, style, false) : null;
  const cursor = !drawable ? (onTap ? 'cursor-pointer' : 'cursor-default') : tool === 'erase' ? 'cursor-cell' : 'cursor-crosshair';
  return (
    <svg
      ref={svgRef}
      role="img"
      aria-label={label}
      viewBox={`${view.x} ${view.y} ${view.w} ${view.h}`}
      preserveAspectRatio="none"
      className={`absolute inset-0 h-full w-full select-none ${drawable ? 'touch-none' : ''} ${cursor}`}
      onPointerDown={onDown}
      onPointerMove={onMove}
      onPointerUp={onUp}
      onPointerCancel={onUp}
    >
      {onView && (data.paper
        ? <rect x={0} y={0} width={BOARD_WIDTH} height={edit.height} fill={data.paper} />
        : <rect x={0} y={0} width={BOARD_WIDTH} height={edit.height} fill="none" stroke="currentColor" strokeOpacity={0.25} strokeDasharray="6 6" vectorEffect="non-scaling-stroke" />)}
      {shown.map((s, i) => <StrokePath key={i} stroke={s} outline={outlines[i] ?? []} style={style} />)}
      {live && liveOutline && <StrokePath stroke={live} outline={liveOutline} style={style} />}
    </svg>
  );
}

/** One stroke as the demo paints it: the outline under the fill. */
function StrokePath({ stroke, outline, style }: { stroke: DoodleStroke; outline: number[][]; style: DoodleStyle }) {
  const d = svgPath(outline);
  const paint = paintOf(stroke, style);
  return (
    <>
      {paint.line && <path d={d} fill="none" stroke={paint.line} strokeWidth={paint.lineWidth} strokeLinejoin="round" strokeLinecap="round" />}
      {paint.fill && <path d={d} fill={paint.fill} />}
    </>
  );
}

/** Pen tuning panel shared across inline blocks, standalone Doodles, and full-screen mode. */
function DoodlePenPanel({ edit }: { edit: DoodleEdit }) {
  const { t } = useTranslation('editor');
  const { pen } = useDoodle();
  const style = edit.data.style;
  const easingLabel = (e: Easing) => {
    if (e === 'linear') return t('doodle.easing.linear');
    const m = /^ease(InOut|In|Out)(\w+)$/.exec(e);
    if (!m) return e;
    const way = m[1] === 'InOut' ? 'inOut' : m[1] === 'In' ? 'in' : 'out';
    return t(`doodle.easing.${way}`, { curve: t(`doodle.curve.${(m[2] ?? '').toLowerCase()}`) });
  };
  const easingSelect = (key: 'easing' | 'easingStart' | 'easingEnd', label: string) => (
    <SelectRow label={label} value={style[key]} onChange={(v) => edit.setStyle({ [key]: v as Easing })}>
      {EASING_NAMES.map((e) => <option key={e} value={e}>{easingLabel(e)}</option>)}
    </SelectRow>
  );
  const slider = (key: keyof typeof RANGES, label: string) => (
    <SliderRow label={label} value={style[key]} range={RANGES[key]} onChange={(v) => edit.setStyle({ [key]: v })} />
  );
  return (
    <div className="space-y-4">
      <section className="space-y-2">
        <GroupHeading>{t('doodle.stroke')}</GroupHeading>
        {slider('size', t('shell:listPrefs.size'))}
        {slider('thinning', t('doodle.thinning'))}
        {slider('streamline', t('doodle.streamline'))}
        {slider('smoothing', t('doodle.smoothing'))}
        {easingSelect('easing', t('doodle.easingLabel'))}
      </section>
      <section className="space-y-2">
        <GroupHeading>{t('doodle.start')}</GroupHeading>
        {slider('taperStart', t('doodle.taperStart'))}
        {style.taperStart > 0
          ? easingSelect('easingStart', t('doodle.easingStart'))
          : <Checkbox label={t('doodle.capStart')} checked={style.capStart} onChange={(e) => edit.setStyle({ capStart: e.target.checked })} />}
      </section>
      <section className="space-y-2">
        <GroupHeading>{t('doodle.end')}</GroupHeading>
        {slider('taperEnd', t('doodle.taperEnd'))}
        {style.taperEnd > 0
          ? easingSelect('easingEnd', t('doodle.easingEnd'))
          : <Checkbox label={t('doodle.capEnd')} checked={style.capEnd} onChange={(e) => edit.setStyle({ capEnd: e.target.checked })} />}
      </section>
      <section className="space-y-2">
        <GroupHeading>{t('shell:noteOptionsMenu.color')}</GroupHeading>
        <Checkbox label={t('doodle.fill')} checked={style.isFilled} onChange={(e) => edit.setStyle({ isFilled: e.target.checked })} />
        {style.isFilled && <InkRow label={t('doodle.fill')} value={pen.fill} onPick={(c) => setDoodlePen({ fill: c })} />}
        {slider('strokeWidth', t('doodle.outline'))}
        {style.strokeWidth > 0 && <InkRow label={t('doodle.outline')} value={pen.stroke} onPick={(c) => setDoodlePen({ stroke: c })} />}
      </section>
      <ResetDefaultsButton
        onReset={() => {
          edit.setStyle(DEFAULT_STYLE);
          setDoodlePen({ fill: INK_COLORS[0].value, stroke: INK_COLORS[0].value });
        }}
        className="pt-1"
      />
    </div>
  );
}

function SliderRow({ label, value, range, onChange }: {
  label: string;
  value: number;
  range: { min: number; max: number; step: number };
  onChange: (v: number) => void;
}) {
  const id = useId();
  return (
    <div className="grid grid-cols-[6.5rem_minmax(0,1fr)_2.75rem] items-center gap-2">
      <label htmlFor={id} className="text-small text-pn">{label}</label>
      <RangeSlider
        id={id}
        min={range.min}
        max={range.max}
        step={range.step}
        value={value}
        onChange={(e) => onChange(Number(e.target.value))}
        className="min-w-0"
      />
      <span className="text-end text-small tabular-nums text-pn-muted">{value.toFixed(range.step < 1 ? 2 : 0)}</span>
    </div>
  );
}

function SelectRow({ label, value, onChange, children }: { label: string; value: string; onChange: (v: string) => void; children: ReactNode }) {
  const id = useId();
  return (
    <div className="grid grid-cols-[6.5rem_minmax(0,1fr)] items-center gap-2">
      <label htmlFor={id} className="text-small text-pn">{label}</label>
      <Select id={id} size="sm" value={value} onChange={(e) => onChange(e.target.value)}>{children}</Select>
    </div>
  );
}

function InkRow({ label, value, onPick }: { label: string; value: string; onPick: (c: string) => void }) {
  const { t } = useTranslation('editor');
  return (
    <div role="group" aria-label={label} className="flex flex-wrap gap-1">
      {INK_COLORS.map((c) => (
        <ColorSwatch
          key={c.value}
          label={t(colorKey(c.name))}
          background={c.value}
          selected={value === c.value}
          labelPosition="below"
          onClick={() => onPick(c.value)}
        />
      ))}
    </div>
  );
}
