/**
 * A doodle block in the note (issue #736): draw right in the note, or open
 * the same board full screen with the corner button. On a touch screen with
 * no pointer that hovers (a phone, a tablet), a tap opens it full screen,
 * because a finger on the block in the note must still scroll the note.
 *
 * The interactive board, toolbar, and pen settings panel live in `DoodleBoard.tsx`
 * so standalone Doodle items (`DoodleItem.tsx`) reuse the exact same engine.
 */
import { useCallback, useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import { createPortal } from 'react-dom';
import { NodeViewWrapper, type NodeViewProps } from '@tiptap/react';
import { useTranslation } from 'react-i18next';
import { Modal } from '../ui';
import { ToolbarBtn } from '../editorToolbarParts';
import { HoverLabel } from '../HoverLabel';
import { ArrowsOut, Notches } from '../icons';
import { setDoodlePen, setFullDoodle, useDoodle } from './doodleStore';
import { BOARD_HEIGHT_DEFAULT, BOARD_WIDTH, clampBoardHeight, parseDoodle, serializeDoodle, type DoodleData } from './doodleFormat';
import { DEFAULT_STYLE } from './doodleStyle';
import { DoodleBoard, DoodlePenPanel, DoodleTools, fitDoodleView, type DoodleEdit, type DoodleViewBox } from './DoodleBoard';

/** A touch screen whose pointer cannot hover: drawing happens full screen. */
function useTouchOnly(): boolean {
  const query = '(hover: none) and (pointer: coarse)';
  const [touch, setTouch] = useState(() => typeof matchMedia === 'function' && matchMedia(query).matches);
  useEffect(() => {
    if (typeof matchMedia !== 'function') return;
    const m = matchMedia(query);
    const on = () => setTouch(m.matches);
    m.addEventListener('change', on);
    return () => m.removeEventListener('change', on);
  }, []);
  return touch;
}

/** The node view: the block in the note, and its full-screen window. */
export function DoodleView({ node, editor, selected, updateAttributes }: NodeViewProps) {
  const { t } = useTranslation('editor');
  const text = node.attrs['text'] as string;
  const data = useMemo(() => parseDoodle(text), [text]);
  const height = clampBoardHeight(Number(node.attrs['height'] ?? BOARD_HEIGHT_DEFAULT)) ?? BOARD_HEIGHT_DEFAULT;
  const doodle = useDoodle();
  const touchOnly = useTouchOnly();
  const [preview, setPreview] = useState(false);
  useEffect(() => {
    setPreview(!editor.view.dom.closest('.pn-editor-topgapped'));
  }, [editor]);
  const [editable, setEditable] = useState(editor.isEditable);
  useEffect(() => {
    const sync = () => setEditable(editor.isEditable);
    sync();
    editor.on('update', sync);
    return () => { editor.off('update', sync); };
  }, [editor]);

  const dataRef = useRef(data);
  dataRef.current = data;
  const patch = useCallback((p: Partial<DoodleData>) => {
    const d = dataRef.current;
    if (d) updateAttributes({ text: serializeDoodle({ ...d, ...p }) });
  }, [updateAttributes]);
  const edit: DoodleEdit | null = data && {
    data,
    height,
    editable,
    commit: (strokes) => patch({ strokes }),
    setStyle: (p) => {
      const style = { ...(dataRef.current?.style ?? DEFAULT_STYLE), ...p };
      patch({ style });
      setDoodlePen({ style });
    },
    setPaper: (paper) => {
      patch({ paper });
      setDoodlePen({ paper });
    },
    commitHeight: editable ? (h) => updateAttributes({ height: h === BOARD_HEIGHT_DEFAULT ? null : h }) : undefined,
    undo: () => { editor.commands.undo(); },
    redo: () => { editor.commands.redo(); },
  };
  if (!data || !edit) return <NodeViewWrapper />;
  const full = !preview && doodle.fullId === data.id;
  const open = () => { if (!preview) setFullDoodle(data.id); };

  return (
    <NodeViewWrapper className={`pn-doodle my-6 rounded-lg ${selected ? 'outline outline-2 outline-accent' : ''}`} contentEditable={false}>
      <div className="overflow-hidden rounded-lg border border-divider">
        {preview ? null : editable && !touchOnly ? (
          <DoodleTools edit={edit} onFull={open} />
        ) : (
          <div data-drag-handle className="flex justify-end border-b border-divider px-1 py-0.5">
            <ToolbarBtn label={t('notes:drawing.fullScreen')} onClick={open}><ArrowsOut /></ToolbarBtn>
          </div>
        )}
        <InlineBoard edit={edit} drawable={editable && !touchOnly && !preview} onTap={open} />
      </div>
      {full && createPortal(<DoodleWindow edit={edit} />, document.body)}
    </NodeViewWrapper>
  );
}

function InlineBoard({ edit, drawable, onTap }: { edit: DoodleEdit; drawable: boolean; onTap: () => void }) {
  const { t } = useTranslation('editor');
  const { height } = edit;
  const boxRef = useRef<HTMLDivElement>(null);
  const [dragHeight, setDragHeight] = useState<number | null>(null);
  const drag = useRef<{ y: number; h: number; scale: number } | null>(null);
  const shownHeight = dragHeight ?? height;
  const resizeStart = (e: ReactPointerEvent<HTMLButtonElement>) => {
    if (e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    const w = boxRef.current?.getBoundingClientRect().width;
    if (!w) return;
    drag.current = { y: e.clientY, h: height, scale: BOARD_WIDTH / w };
    e.currentTarget.setPointerCapture(e.pointerId);
    setDragHeight(height);
  };
  const resizeMove = (e: ReactPointerEvent<HTMLButtonElement>) => {
    const d = drag.current;
    if (d) setDragHeight(clampBoardHeight(d.h + (e.clientY - d.y) * d.scale) ?? d.h);
  };
  const resizeEnd = (e: ReactPointerEvent<HTMLButtonElement>) => {
    if (!drag.current) return;
    drag.current = null;
    if (e.type === 'pointerup' && dragHeight !== null && dragHeight !== height) edit.commitHeight?.(dragHeight);
    setDragHeight(null);
  };
  return (
    <div ref={boxRef} data-doodle-surface="" className="relative" style={{ aspectRatio: `${BOARD_WIDTH} / ${shownHeight}`, background: edit.data.paper ?? undefined }}>
      <DoodleBoard edit={edit} view={{ x: 0, y: 0, w: BOARD_WIDTH, h: shownHeight }} drawable={drawable} onTap={drawable ? undefined : onTap} label={t('doodle.title')} />
      {edit.editable && edit.commitHeight && (
        <div className="pn-map-resize">
          <HoverLabel label={t('media:image.resizeHint')} position="start" disabled={dragHeight !== null}>
            <button
              type="button"
              tabIndex={-1}
              aria-label={t('media:image.resizeHint')}
              className="pn-resize-plate cursor-ns-resize"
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
      )}
    </div>
  );
}

function DoodleWindow({ edit }: { edit: DoodleEdit }) {
  const { t } = useTranslation('editor');
  const { pen } = useDoodle();
  const areaRef = useRef<HTMLDivElement>(null);
  const [view, setView] = useState<DoodleViewBox | null>(null);
  const fit = useCallback(() => {
    const r = areaRef.current?.getBoundingClientRect();
    if (!r) return;
    const next = fitDoodleView(r, edit.height);
    if (next) setView(next);
  }, [edit.height]);
  useEffect(() => {
    fit();
    const el = areaRef.current;
    if (!el || typeof ResizeObserver !== 'function') return;
    const ro = new ResizeObserver(fit);
    ro.observe(el);
    return () => ro.disconnect();
  }, [fit]);
  return (
    <Modal
      title={t('doodle.title')}
      header="bar"
      onClose={() => setFullDoodle(null)}
      className="flex h-full max-w-none flex-col overflow-hidden"
    >
      <DoodleTools edit={edit} />
      <div className="flex min-h-0 flex-1 flex-col md:flex-row">
        <div ref={areaRef} className="relative min-h-[10rem] flex-1 overflow-hidden bg-surface-1">
          {view && <DoodleBoard edit={edit} view={view} drawable={edit.editable} onView={setView} label={t('doodle.title')} />}
        </div>
        {edit.editable && pen.panel && (
          <div className="max-h-[45%] shrink-0 overflow-y-auto border-t border-divider p-4 md:max-h-none md:w-80 md:border-s md:border-t-0">
            <h3 className="mb-4 text-body font-semibold text-pn">{t('doodle.settings')}</h3>
            <DoodlePenPanel edit={edit} />
          </div>
        )}
      </div>
    </Modal>
  );
}
