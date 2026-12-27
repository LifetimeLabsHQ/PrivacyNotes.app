/**
 * The cover banner of a note: the first picture, as wide as the text column,
 * at the top of the note. It scrolls away with the text. Its height follows
 * the column's width (`.pn-cover` in editor-images.css), so a phone gets a
 * strip and a wide window never a wall.
 *
 * Moving the picture inside the banner is a step of its own: Reposition, then
 * a drag, then Save position (or Cancel, or Escape). Outside that step a drag
 * does nothing to the picture, because everywhere else in a note a drag moves
 * the block. A click selects the node as on any picture. The tools show on
 * hover and while the cover is selected, the only state a touch screen has.
 */
import { useCallback, useEffect, useRef, useState, type MouseEvent as ReactMouseEvent, type PointerEvent as ReactPointerEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { ArrowsOutCardinal, Image as ImageGlyph } from '../icons';
import { clampCoverY } from '../noteCover';
import { Button, DeleteButton, IconButton } from '../ui';
import { useEscapeToClose } from '../useEscapeToClose';

export function CoverFrame({
  url, alt, y, editable, active,
  onSelect, onPressStart, onMouseDown, onContextMenu, onReposition, onChange, onRemove,
}: {
  url: string;
  alt: string;
  y: number;
  editable: boolean;
  /** The node is selected or tapped: the tools stay. */
  active: boolean;
  onSelect: (e: ReactMouseEvent) => void;
  onPressStart: (e: ReactPointerEvent) => void;
  onMouseDown: (e: ReactMouseEvent) => void;
  onContextMenu: (e: ReactMouseEvent<HTMLImageElement>) => void;
  onReposition: (y: number) => void;
  /** Opens the cover's menu under `anchor`. */
  onChange: (anchor: HTMLElement) => void;
  onRemove: () => void;
}) {
  const { t } = useTranslation('media');
  const bannerRef = useRef<HTMLDivElement>(null);
  const imgRef = useRef<HTMLImageElement>(null);
  // The Reposition step: the position it would save, or null outside it.
  const [draftY, setDraftY] = useState<number | null>(null);
  const positioning = draftY !== null;
  const drag = useRef<{ id: number; at: number; from: number; span: number } | null>(null);
  const [grabbing, setGrabbing] = useState(false);

  const cancel = useCallback(() => { drag.current = null; setGrabbing(false); setDraftY(null); }, []);
  useEffect(() => { if (!editable) cancel(); }, [editable, cancel]);
  const save = () => {
    if (editable && draftY !== null && draftY !== y) onReposition(draftY);
    cancel();
  };
  useEscapeToClose(cancel, positioning);

  /** How far the picture can move behind the banner, in pixels; zero when it
   *  is no taller than the banner. */
  const slack = () => {
    const img = imgRef.current;
    const banner = bannerRef.current;
    if (!img || !banner || !img.naturalWidth) return 0;
    return Math.max(0, banner.clientWidth * (img.naturalHeight / img.naturalWidth) - banner.clientHeight);
  };

  const handlePointerDown = (e: ReactPointerEvent<HTMLImageElement>) => {
    if (!positioning) { onPressStart(e); return; }
    if (drag.current || e.isPrimary === false || e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    drag.current = { id: e.pointerId, at: e.clientY, from: draftY, span: Math.max(1, slack()) };
    try { e.currentTarget.setPointerCapture(e.pointerId); } catch { /* synthetic events */ }
    setGrabbing(true);
  };
  const handlePointerMove = (e: ReactPointerEvent<HTMLImageElement>) => {
    const d = drag.current;
    if (!d || e.pointerId !== d.id) return;
    setDraftY(clampCoverY(d.from - ((e.clientY - d.at) / d.span) * 100));
  };
  const handlePointerEnd = (e: ReactPointerEvent<HTMLImageElement>) => {
    if (!drag.current || e.pointerId !== drag.current.id) return;
    drag.current = null;
    setGrabbing(false);
  };
  const handleClick = (e: ReactMouseEvent) => {
    // In the step a click is part of moving the picture, not a selection.
    if (positioning) { e.preventDefault(); e.stopPropagation(); return; }
    onSelect(e);
  };
  // A button's press must not reach the editor or start a block drag.
  const keep = (e: ReactMouseEvent | ReactPointerEvent) => { e.preventDefault(); e.stopPropagation(); };

  return (
    <div
      ref={bannerRef}
      className={`pn-cover${active ? ' pn-cover--on' : ''}${positioning ? ' pn-cover--positioning' : ''}${grabbing ? ' pn-cover--moving' : ''}`}
      data-editable={editable || undefined}
      // In the step the node must not start ProseMirror's block drag.
      onDragStart={positioning ? (e) => e.preventDefault() : undefined}
    >
      <img
        ref={imgRef}
        src={url}
        alt={alt}
        draggable={false}
        style={{ objectPosition: `50% ${draftY ?? y}%` }}
        onClick={handleClick}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerEnd}
        onPointerCancel={handlePointerEnd}
        onLostPointerCapture={handlePointerEnd}
        onMouseDown={positioning ? keep : onMouseDown}
        onContextMenu={positioning ? keep : onContextMenu}
      />
      {positioning && (
        <span className="pn-cover-hint text-small" aria-live="polite">{t('cover.dragHint')}</span>
      )}
      {editable && (
        <div className="pn-cover-tools" onPointerDown={(e) => e.stopPropagation()} onMouseDown={keep}>
          {positioning ? (
            <>
              <Button action="cancel" onClick={cancel} />
              <Button action="save" onClick={save} />
            </>
          ) : (
            <>
              <Button icon={<ArrowsOutCardinal aria-hidden="true" />} onClick={(e) => { e.stopPropagation(); setDraftY(y); }}>
                {t('cover.reposition')}
              </Button>
              <IconButton
                label={t('cover.change')}
                position="above-end"
                onClick={(e) => { e.stopPropagation(); onChange(e.currentTarget); }}
              >
                <ImageGlyph aria-hidden="true" />
              </IconButton>
              <DeleteButton label={t('cover.remove')} kind="remove" position="above-end" onConfirm={onRemove} />
            </>
          )}
        </div>
      )}
    </div>
  );
}
