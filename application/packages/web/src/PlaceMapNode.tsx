/**
 * A map (or GPS track map) inside a note's body, put there with Insert >
 * Location, a GPX/KML/GeoJSON import, or dragging a route file into the note.
 * Stored as a fenced block that any Markdown app shows as readable text:
 *
 *     ```map
 *     35.3606, 138.7274
 *     Taishikan hut
 *     ```
 *
 * An optional third line (`track: {...}`) carries simplified polyline points,
 * waypoints and stats; when present, `PlaceTrackView` lazy-loads to draw the
 * route, stats, elevation scrubber, and GPX download without adding bytes to
 * the boot path.
 * Spec: docs/internal/specs/note-location.md (section 4b)
 */
import { Suspense, useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import { Node, mergeAttributes } from '@tiptap/core';
import { NodeViewWrapper, ReactNodeViewRenderer, type NodeViewProps } from '@tiptap/react';
import { useTranslation } from 'react-i18next';
import { MapPin, Notches } from './icons';
import { HoverLabel } from './HoverLabel';
import { lazyPart } from './chunkLoad';
import { intlLocale } from './languages';
import { IMAGE_WIDTH_MAX, clampImageWidth } from './imageWidth';
import { openExternal } from './openExternal';
import { MAP_FENCE, MAP_HEIGHT_DEFAULT, clampMapHeight, formatCoordinates, makeLocation, mapFenceBody, osmUrl, parseMapFence } from './noteLocation';
import { ShownMap } from './notesView/NoteLocationChip';

const PlaceTrackViewLazy = lazyPart(() => import('./notesView/PlaceTrackView').then((m) => m.default));

const TRACK_LINE_PREFIX = 'track: ';
/** Keep in step with `MAX_TRACK_PAYLOAD_BYTES` in `geoTrack.ts` without pulling `geoTrack.ts` onto the boot path. */
const MAX_TRACK_PAYLOAD_BYTES = 131_072;

/** Split a ` ```map ` fence body into place lines + optional raw `track:` payload without pulling in `geoTrack.ts`. */
function splitFenceTrackLine(raw: string): { placeText: string; trackRaw: string | null } {
  const lines = raw.trim().split('\n');
  let trackRaw: string | null = null;
  const placeLines: string[] = [];
  for (const line of lines) {
    if (trackRaw === null && line.startsWith(TRACK_LINE_PREFIX)) {
      const payload = line.slice(TRACK_LINE_PREFIX.length).trim();
      if (payload.startsWith('{') && payload.length <= MAX_TRACK_PAYLOAD_BYTES) trackRaw = payload;
    } else {
      placeLines.push(line);
    }
  }
  return { placeText: placeLines.join('\n'), trackRaw };
}

function serializeFenceWithRawTrack(place: NonNullable<ReturnType<typeof makeLocation>>, trackRaw: string | null): string {
  const base = mapFenceBody(place);
  if (!trackRaw) return base;
  return `${base}\n${TRACK_LINE_PREFIX}${trackRaw.replace(/`{3,}/g, '``')}`;
}

type MapAttrs = {
  lat: number;
  lng: number;
  label: string | null;
  track: string | null;
  width: number | null;
  height: number | null;
};

function PlaceMapView({ node, selected, editor, updateAttributes }: NodeViewProps) {
  const { t } = useTranslation('notes');
  const attrs = node.attrs as MapAttrs;
  const place = makeLocation(attrs.lat, attrs.lng, attrs.label ?? undefined);
  const width = clampImageWidth(attrs.width ?? IMAGE_WIDTH_MAX) ?? IMAGE_WIDTH_MAX;
  const height = clampMapHeight(attrs.height ?? MAP_HEIGHT_DEFAULT) ?? MAP_HEIGHT_DEFAULT;

  const [editable, setEditable] = useState(editor.isEditable);
  useEffect(() => {
    const sync = () => setEditable(editor.isEditable);
    sync();
    editor.on('update', sync);
    return () => { editor.off('update', sync); };
  }, [editor]);

  const boxRef = useRef<HTMLDivElement | null>(null);
  const [dragSize, setDragSize] = useState<{ width: number; height: number } | null>(null);
  const drag = useRef<{ x: number; y: number; px: number; h: number; column: number; dir: number } | null>(null);
  const shown = dragSize ?? { width, height };
  const resizeStart = (e: ReactPointerEvent<HTMLButtonElement>) => {
    if (e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    const column = boxRef.current?.parentElement?.getBoundingClientRect().width;
    if (!column) return;
    drag.current = { x: e.clientX, y: e.clientY, px: (width / 100) * column, h: height, column, dir: document.documentElement.dir === 'rtl' ? -1 : 1 };
    e.currentTarget.setPointerCapture(e.pointerId);
    setDragSize({ width, height });
  };
  const resizeMove = (e: ReactPointerEvent<HTMLButtonElement>) => {
    const d = drag.current;
    if (!d) return;
    setDragSize({
      width: clampImageWidth(((d.px + (e.clientX - d.x) * d.dir) / d.column) * 100) ?? width,
      height: clampMapHeight(d.h + e.clientY - d.y) ?? height,
    });
  };
  const resizeEnd = (e: ReactPointerEvent<HTMLButtonElement>) => {
    if (!drag.current) return;
    drag.current = null;
    if (e.type === 'pointerup' && dragSize && (dragSize.width !== width || dragSize.height !== height)) {
      updateAttributes({
        width: dragSize.width === IMAGE_WIDTH_MAX ? null : dragSize.width,
        height: dragSize.height === MAP_HEIGHT_DEFAULT ? null : dragSize.height,
      });
    }
    setDragSize(null);
  };

  const resizeOverlay = editable ? (
    <>
      <div className="pn-map-resize">
        <HoverLabel label={t('media:image.resizeHint')} position="start" disabled={dragSize !== null}>
          <button
            type="button"
            tabIndex={-1}
            aria-label={t('media:image.resizeHint')}
            className="pn-resize-plate cursor-nwse-resize rtl:cursor-nesw-resize"
            onPointerDown={resizeStart}
            onPointerMove={resizeMove}
            onPointerUp={resizeEnd}
            onPointerCancel={resizeEnd}
            onMouseDown={(e) => { e.preventDefault(); e.stopPropagation(); }}
            onDragStart={(e) => e.preventDefault()}
          >
            <Notches aria-hidden="true" className="rtl:-scale-x-100" />
          </button>
        </HoverLabel>
      </div>
      {dragSize && (
        <span className="pn-map-resize-value">
          {(dragSize.width / 100).toLocaleString(intlLocale(), { style: 'percent' })}
        </span>
      )}
    </>
  ) : null;

  return (
    <NodeViewWrapper
      className={`pn-place-map my-6 rounded-lg ${selected ? 'outline outline-2 outline-accent' : ''}`}
      contentEditable={false}
    >
      {place && (
        <div ref={boxRef} className="flex flex-col gap-1.5" style={{ width: `${shown.width}%` }}>
          {attrs.track ? (
            <Suspense fallback={<div style={{ height: shown.height }} aria-hidden="true" />}>
              <PlaceTrackViewLazy
                place={place}
                rawTrack={attrs.track}
                height={shown.height}
                resizeOverlay={resizeOverlay}
              />
            </Suspense>
          ) : (
            <>
              <div data-drag-handle className="flex cursor-grab items-center gap-1.5 text-small text-pn-muted active:cursor-grabbing">
                <MapPin className="shrink-0 text-accent" aria-hidden="true" />
                <a
                  href={osmUrl(place.lat, place.lng)}
                  draggable={false}
                  className="truncate underline"
                  dir="auto"
                  onClick={(e) => {
                    if (e.defaultPrevented) return;
                    e.preventDefault();
                    openExternal(osmUrl(place.lat, place.lng), { browser: true });
                  }}
                >
                  {place.label ?? formatCoordinates(place)}
                </a>
              </div>
              <div
                className="relative"
                data-map-surface=""
                onDragStart={(e) => { e.preventDefault(); e.stopPropagation(); }}
              >
                <ShownMap place={place} height={shown.height} />
                {resizeOverlay}
              </div>
            </>
          )}
        </div>
      )}
    </NodeViewWrapper>
  );
}

let pressInMap = false;

export const PlaceMapNode = Node.create({
  name: 'placeMap',
  group: 'block',
  atom: true,
  draggable: true,
  selectable: true,

  addAttributes() {
    return {
      lat: { default: 0 },
      lng: { default: 0 },
      label: { default: null },
      track: { default: null },
      width: { default: null },
      height: { default: null },
    };
  },

  parseHTML() {
    return [
      {
        tag: 'pre',
        priority: 60,
        getAttrs(dom) {
          const code = (dom as HTMLElement).querySelector('code');
          if (!code || !code.classList.contains(`language-${MAP_FENCE}`)) return false;
          const { placeText, trackRaw } = splitFenceTrackLine(code.textContent ?? '');
          const place = parseMapFence(placeText);
          if (!place) return false;
          const el = dom as HTMLElement;
          const w = el.dataset['width'] ? clampImageWidth(Number(el.dataset['width'])) : null;
          const h = el.dataset['height'] ? clampMapHeight(Number(el.dataset['height'])) : null;
          return {
            lat: place.lat,
            lng: place.lng,
            label: place.label ?? null,
            track: trackRaw,
            width: w === IMAGE_WIDTH_MAX ? null : w,
            height: h === MAP_HEIGHT_DEFAULT ? null : h,
          };
        },
      },
    ];
  },

  renderHTML({ node, HTMLAttributes }) {
    const place = makeLocation(node.attrs['lat'], node.attrs['lng'], node.attrs['label'] ?? undefined);
    const trackRaw = typeof node.attrs['track'] === 'string' ? node.attrs['track'] : null;
    const size = {
      ...(node.attrs['width'] ? { 'data-width': String(node.attrs['width']) } : {}),
      ...(node.attrs['height'] ? { 'data-height': String(node.attrs['height']) } : {}),
    };
    return ['pre', mergeAttributes(HTMLAttributes, size), ['code', { class: `language-${MAP_FENCE}` }, place ? serializeFenceWithRawTrack(place, trackRaw) : '']];
  },

  addNodeView() {
    return ReactNodeViewRenderer(PlaceMapView as never, {
      stopEvent: ({ event }) => {
        const target = event.target as Element | null;
        const inMap = Boolean(target?.closest?.('[data-map-surface]'));
        if (event.type === 'mousedown' || event.type === 'touchstart') pressInMap = inMap;
        if (event.type === 'dragstart' && (inMap || pressInMap)) {
          event.preventDefault();
          return true;
        }
        if (/^(dragover|dragenter|dragleave|drop)$/.test(event.type)) return false;
        return inMap;
      },
    });
  },

  addStorage() {
    return {
      markdown: {
        serialize(
          state: { write: (s: string) => void; ensureNewLine: () => void; closeBlock: (n: unknown) => void },
          node: { attrs: MapAttrs },
        ) {
          const place = makeLocation(node.attrs.lat, node.attrs.lng, node.attrs.label ?? undefined);
          if (!place) return;
          const size = `${node.attrs.width ? ` width=${node.attrs.width}` : ''}${node.attrs.height ? ` height=${node.attrs.height}` : ''}`;
          state.write(`\`\`\`${MAP_FENCE}${size}\n${serializeFenceWithRawTrack(place, node.attrs.track)}\n\`\`\``);
          state.closeBlock(node);
        },
        parse: {},
      },
    };
  },
});
