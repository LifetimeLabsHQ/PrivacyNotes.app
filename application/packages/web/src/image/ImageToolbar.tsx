import { useCallback, useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { HoverLabel } from '../HoverLabel';
import { editorViewportInfo } from '../TableControls';
import { ArrowsOutSimple, Check, Copy, Download, LinkSimple, Scan, Subtitles, TextAlignCenter, TextAlignLeft, TextAlignRight, TextT, X } from '../icons';
import { computeImageToolbarPlacement, effectiveImageAlign, type ImageToolbarAlign } from '../imageToolbarPlacement';
import { IMAGE_WIDTH_MAX, IMAGE_WIDTH_MIN, clampImageWidth } from '../imageWidth';
import { isImeComposing } from '../imeComposing';
import { keyText } from '../shortcutMatch';
import { DeleteButton, IconButton } from '../ui';
import { TextField } from '../ui/fields';
import type { CaptionAlign } from './store';

/** The size bar's width presets (percent of the column). Any whole percent
 *  from IMAGE_WIDTH_MIN to IMAGE_WIDTH_MAX is a valid width (imageWidth.ts). */
type ImageWidth = 25 | 50 | 75 | 100;
const IMAGE_WIDTHS: ImageWidth[] = [25, 50, 75, 100];
const IMAGE_WIDTH_LABEL_KEYS: Record<ImageWidth, string> = {
  25: 'image.widthXs',
  50: 'image.widthS',
  75: 'image.widthM',
  100: 'image.widthL',
};

/**
 * The percent field after the presets: it shows the width (live while the
 * corner handle drags) and takes a typed one on Enter or when focus leaves.
 * Escape puts the shown width back.
 */
function WidthField({ width, onResize, onEscape }: { width: number; onResize: (w: number) => void; onEscape?: () => void }) {
  const { t } = useTranslation('media');
  const [draft, setDraft] = useState(String(width));
  // Escape blurs the field, and the blur must not apply what Escape undid.
  const cancelled = useRef(false);
  // The picture's node is draggable, and Firefox will not select text in a
  // field inside a draggable element: a double click or a drag in the field
  // did nothing. The node stops being draggable while the field is in use.
  const dragHost = useRef<HTMLElement | null>(null);
  const releaseDrag = () => {
    if (dragHost.current) dragHost.current.draggable = true;
    dragHost.current = null;
  };
  useEffect(() => releaseDrag, []);
  useEffect(() => { setDraft(String(width)); }, [width]);
  const commit = () => {
    const w = clampImageWidth(parseFloat(draft));
    setDraft(String(w ?? width));
    if (w !== null && w !== width) onResize(w);
  };
  return (
    <span className="pn-image-toolbar-width">
      <TextField
        size="sm"
        type="number"
        inputMode="numeric"
        min={IMAGE_WIDTH_MIN}
        max={IMAGE_WIDTH_MAX}
        step={1}
        aria-label={t('image.widthAria')}
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        onPointerDown={(e) => {
          e.stopPropagation();
          const host = e.currentTarget.closest<HTMLElement>('[draggable="true"]');
          if (!host) return;
          host.draggable = false;
          dragHost.current = host;
        }}
        onBlur={() => {
          releaseDrag();
          if (cancelled.current) cancelled.current = false;
          else commit();
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            e.preventDefault();
            e.stopPropagation();
            commit();
          } else if (e.key === 'Escape') {
            e.preventDefault();
            e.stopPropagation();
            cancelled.current = true;
            setDraft(String(width));
            e.currentTarget.blur();
            onEscape?.();
          }
        }}
      />
      <span aria-hidden="true">{t('image.percentSign')}</span>
    </span>
  );
}

/** A press on a bar tool must not move the editor's caret or focus. */
export const keepEditorFocus = (e: { preventDefault: () => void; stopPropagation: () => void }) => {
  e.preventDefault();
  e.stopPropagation();
};

/**
 * Normalize a caption for single-line CommonMark storage: collapse newlines
 * into spaces and trim surrounding whitespace. Empty returns null.
 */
function normalizeCaption(raw: string): string | null {
  const clean = raw.replace(/[\r\n]+/g, ' ').trim();
  return clean.length > 0 ? clean : null;
}

/**
 * Inline caption display and editor below the image frame. It takes no space
 * with no caption and the editor closed. Enter saves; Escape cancels (restoring
 * text and alignment); blur commits.
 */
export function ImageCaption({
  caption,
  captionAlign,
  alignStyle,
  editing,
  editable,
  widthPercent,
  onStartEdit,
  onSave,
  onCancel,
}: {
  caption: string;
  captionAlign: CaptionAlign;
  alignStyle: CSSProperties | null;
  editing: boolean;
  editable: boolean;
  widthPercent: number;
  onStartEdit: () => void;
  onSave: (next: string | null, nextAlign: CaptionAlign, close: boolean) => void;
  onCancel: () => void;
}) {
  const { t } = useTranslation('media');
  const [draft, setDraft] = useState(caption);
  const [draftAlign, setDraftAlign] = useState<CaptionAlign>(captionAlign);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const cancelled = useRef(false);
  const dragHost = useRef<HTMLElement | null>(null);

  const releaseDrag = useCallback(() => {
    if (dragHost.current) dragHost.current.draggable = true;
    dragHost.current = null;
  }, []);

  useEffect(() => releaseDrag, [releaseDrag]);

  // Sync draft when opening editor or when external undo/redo changes caption.
  useEffect(() => {
    setDraft(caption);
    setDraftAlign(captionAlign);
  }, [caption, captionAlign, editing]);

  const autoSize = useCallback(() => {
    const el = inputRef.current;
    if (!el) return;
    const border = el.offsetHeight - el.clientHeight;
    el.style.height = '0px';
    el.style.height = `${el.scrollHeight + border}px`;
  }, []);

  useEffect(() => {
    if (!editing) return;
    cancelled.current = false;
    const el = inputRef.current;
    if (!el) return;
    // Disable draggable on the ProseMirror node host while editing so Firefox
    // allows text selection inside the textarea (same guard as WidthField).
    const host = el.closest<HTMLElement>('[draggable="true"]');
    if (host) {
      host.draggable = false;
      dragHost.current = host;
    }
    autoSize();
    el.focus();
    el.setSelectionRange(el.value.length, el.value.length);
    return () => releaseDrag();
  }, [editing, autoSize, releaseDrag]);

  useEffect(() => {
    if (editing) autoSize();
  }, [draft, draftAlign, widthPercent, editing, autoSize]);

  if (!editing && !caption) return null;

  if (!editing) {
    return (
      <figcaption
        dir="auto"
        data-caption-shell=""
        contentEditable={false}
        suppressContentEditableWarning
        className={`pn-image-caption${editable ? ' pn-image-caption-editable' : ''}`}
        style={{ ...alignStyle, ...(captionAlign !== 'left' ? { textAlign: captionAlign } : null) }}
        onClick={editable ? (e) => { e.preventDefault(); e.stopPropagation(); onStartEdit(); } : undefined}
        onPointerDown={editable ? (e) => { e.stopPropagation(); } : undefined}
      >
        {caption}
      </figcaption>
    );
  }

  const alignOptions: Array<{ value: CaptionAlign; label: string; Icon: typeof TextAlignLeft }> = [
    { value: 'left', label: t('editor:align.left'), Icon: TextAlignLeft },
    { value: 'center', label: t('editor:align.center'), Icon: TextAlignCenter },
    { value: 'right', label: t('editor:align.right'), Icon: TextAlignRight },
  ];

  return (
    <div
      data-caption-editor=""
      data-caption-shell=""
      contentEditable={false}
      suppressContentEditableWarning
      className="pn-image-caption-editor"
      style={alignStyle ?? undefined}
      onPointerDown={(e) => { e.stopPropagation(); }}
      onClick={(e) => { e.stopPropagation(); }}
    >
      <div className="pn-image-caption-field">
        <textarea
          ref={inputRef}
          dir="auto"
          rows={1}
          value={draft}
          placeholder={t('image.captionPlaceholder')}
          aria-label={t('image.captionLabel')}
          className={`pn-image-caption-input${draft ? ' has-clear' : ''}${draft && draftAlign === 'center' ? ' is-centered' : ''}`}
          style={draftAlign !== 'left' ? { textAlign: draftAlign } : undefined}
          onChange={(e) => {
            setDraft(e.target.value.replace(/[\r\n]+/g, ' '));
          }}
          onBlur={() => {
            releaseDrag();
            if (cancelled.current) {
              cancelled.current = false;
              return;
            }
            onSave(normalizeCaption(draft), draftAlign, true);
          }}
          onKeyDown={(e) => {
            if (isImeComposing(e)) return;
            if (e.key === 'Enter' && !e.shiftKey) {
              e.preventDefault();
              e.stopPropagation();
              onSave(normalizeCaption(draft), draftAlign, true);
            } else if (e.key === 'Escape') {
              e.preventDefault();
              e.stopPropagation();
              cancelled.current = true;
              setDraft(caption);
              setDraftAlign(captionAlign);
              onCancel();
            }
          }}
        />
        {draft && (
          <button
            type="button"
            aria-label={t('image.captionClearAria')}
            className="pn-image-caption-clear"
            onMouseDown={(e) => { e.preventDefault(); e.stopPropagation(); }}
            onPointerDown={(e) => { e.preventDefault(); e.stopPropagation(); }}
            onClick={(e) => {
              e.preventDefault();
              e.stopPropagation();
              setDraft('');
              onSave(null, draftAlign, false);
              inputRef.current?.focus();
            }}
          >
            <X />
          </button>
        )}
      </div>
      <div className="pn-image-caption-bar">
        <div className="pn-image-caption-align" role="group" aria-label={t('editor:toolbar.align')}>
          {alignOptions.map(({ value, label, Icon }) => (
            <HoverLabel key={value} label={label} position="below-start">
              <button
                type="button"
                aria-label={label}
                aria-pressed={draftAlign === value}
                className={`pn-image-caption-align-btn${draftAlign === value ? ' active' : ''}`}
                onMouseDown={(e) => { e.preventDefault(); e.stopPropagation(); }}
                onPointerDown={(e) => { e.preventDefault(); e.stopPropagation(); }}
                onClick={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  setDraftAlign(value);
                  inputRef.current?.focus();
                }}
              >
                <Icon size={14} aria-hidden="true" />
              </button>
            </HoverLabel>
          ))}
        </div>
        <span className="pn-image-caption-hint">{t('image.captionHint')}</span>
      </div>
    </div>
  );
}

/**
 * Floating two-row toolbar docked below (or flipped above / viewport-pinned for
 * tall photos) a selected image. Portaled into `[data-pn-editor-root]` so
 * `.pn-image-frame`, callouts and `.ProseMirror` overflow never clip it, while
 * it still slides under sticky editor chrome (`z-index: 9`).
 */
export function ImageToolbar({
  toolbarRef,
  frameRef,
  wrapperRef,
  portalHost,
  width,
  textAlign,
  layoutKey,
  onResize,
  onAlign,
  onCopy,
  copied,
  hasLink,
  onLink,
  hasCaption,
  editingCaption,
  onCaption,
  onView,
  onDownload,
  onDelete,
  onText,
  onScan,
  onToolbarFocusChange,
  onRestoreEditorFocus,
}: {
  toolbarRef: RefObject<HTMLDivElement | null>;
  frameRef: RefObject<HTMLDivElement | null>;
  wrapperRef: RefObject<HTMLElement | null>;
  portalHost: HTMLElement;
  width: number;
  textAlign: string | null | undefined;
  layoutKey: string;
  onResize: (w: number) => void;
  onAlign: (align: ImageToolbarAlign) => void;
  onCopy: () => void;
  copied: boolean;
  hasLink: boolean;
  onLink: (() => void) | null;
  hasCaption: boolean;
  editingCaption: boolean;
  onCaption: () => void;
  onView: () => void;
  onDownload: (() => void) | null;
  onDelete: () => void;
  /** Text in pictures: opens "Copy text" and "Add text to note" below the button (absent before its release). */
  onText: ((anchor: HTMLElement) => void) | null;
  /** Scan a page: crops and flattens this picture in place (absent in a note that cannot be edited). */
  onScan: (() => void) | null;
  onToolbarFocusChange: (focused: boolean, nextTarget?: EventTarget | null) => void;
  onRestoreEditorFocus: () => void;
}) {
  const { t } = useTranslation('media');
  const [placementMode, setPlacementMode] = useState<'below' | 'above' | 'pinned'>('below');
  const textAlignRef = useRef(textAlign);
  textAlignRef.current = textAlign;

  useLayoutEffect(() => {
    const toolbar = toolbarRef.current;
    const frame = frameRef.current;
    const wrapper = wrapperRef.current;
    if (!toolbar || !frame || !wrapper) return;
    let raf = 0;

    const place = () => {
      raf = 0;
      const frameRect = frame.getBoundingClientRect();
      const captionShell = wrapper.querySelector<HTMLElement>('[data-caption-shell]');
      const captionBottom = captionShell ? captionShell.getBoundingClientRect().bottom : frameRect.bottom;
      const anchorBottom = Math.max(frameRect.bottom, captionBottom);
      const wrapperRect = portalHost.getBoundingClientRect();
      const viewInfo = editorViewportInfo(portalHost, toolbar, frameRect);
      const availWidth = Math.max(0, Math.floor(viewInfo.box.right - viewInfo.box.left - 16));

      toolbar.style.display = '';
      toolbar.style.maxWidth = availWidth > 0 ? `${availWidth}px` : '';
      const barSize = { width: toolbar.offsetWidth, height: toolbar.offsetHeight };
      const rtl = getComputedStyle(wrapper).direction === 'rtl';
      const align = effectiveImageAlign(textAlignRef.current, rtl);

      const next = computeImageToolbarPlacement({
        frameRect,
        anchorBottom,
        wrapperRect,
        viewBox: viewInfo.box,
        barSize,
        align,
      });

      if (!next.visible) {
        toolbar.style.display = 'none';
        return;
      }

      toolbar.style.position = next.position;
      toolbar.style.top = `${Math.round(next.top)}px`;
      toolbar.style.left = `${Math.round(next.left)}px`;
      toolbar.style.maxWidth = next.maxWidth > 0 ? `${next.maxWidth}px` : '';
      toolbar.dataset.placement = next.placement;
      setPlacementMode((prev) => (prev === next.placement ? prev : next.placement));
    };

    const schedule = () => {
      if (!raf) raf = requestAnimationFrame(place);
    };

    const onScroll = (e: Event) => {
      if (e.target === toolbar) return;
      place();
    };

    place();
    window.addEventListener('scroll', onScroll, { capture: true, passive: true });
    window.addEventListener('resize', schedule);
    const vv = window.visualViewport;
    vv?.addEventListener('resize', schedule);
    vv?.addEventListener('scroll', schedule);
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(schedule) : null;
    ro?.observe(frame);
    ro?.observe(wrapper);
    ro?.observe(toolbar);
    ro?.observe(portalHost);

    return () => {
      window.removeEventListener('scroll', onScroll, true);
      window.removeEventListener('resize', schedule);
      vv?.removeEventListener('resize', schedule);
      vv?.removeEventListener('scroll', schedule);
      ro?.disconnect();
      if (raf) cancelAnimationFrame(raf);
    };
  }, [portalHost, toolbarRef, frameRef, wrapperRef, layoutKey]);

  const activeAlign: ImageToolbarAlign =
    textAlign === 'center' ? 'center' : textAlign === 'right' ? 'right' : 'left';
  const alignOptions: Array<{ value: ImageToolbarAlign; label: string; Icon: typeof TextAlignLeft }> = [
    { value: 'left', label: t('editor:align.left'), Icon: TextAlignLeft },
    { value: 'center', label: t('editor:align.center'), Icon: TextAlignCenter },
    { value: 'right', label: t('editor:align.right'), Icon: TextAlignRight },
  ];
  const row2TipPos = placementMode === 'pinned' ? 'above' : 'below';

  return createPortal(
    <div
      ref={toolbarRef}
      className="pn-image-toolbar"
      contentEditable={false}
      suppressContentEditableWarning
      onFocus={() => onToolbarFocusChange(true)}
      onBlur={(e) => {
        if (!toolbarRef.current?.contains(e.relatedTarget as globalThis.Node | null)) {
          onToolbarFocusChange(false, e.relatedTarget);
        }
      }}
    >
      <div className="pn-image-toolbar-row pn-image-toolbar-row-layout">
        <div className="pn-image-toolbar-sizes" role="group" aria-label={t('image.sizeLabel')}>
          {IMAGE_WIDTHS.map((w) => (
            <button
              key={w}
              type="button"
              aria-pressed={w === width}
              className={`pn-image-toolbar-size${w === width ? ' active' : ''}`}
              onPointerDown={keepEditorFocus}
              onMouseDown={keepEditorFocus}
              onClick={(e) => { e.preventDefault(); e.stopPropagation(); onResize(w); }}
            >
              {t(IMAGE_WIDTH_LABEL_KEYS[w])}
            </button>
          ))}
        </div>
        <WidthField width={width} onResize={onResize} onEscape={onRestoreEditorFocus} />
        <div className="pn-image-toolbar-align" dir="ltr" role="group" aria-label={t('editor:toolbar.align')}>
          {alignOptions.map(({ value, label, Icon }) => (
            <IconButton
              key={value}
              label={label}
              active={activeAlign === value}
              aria-pressed={activeAlign === value}
              position="above"
              onPointerDown={keepEditorFocus}
              onMouseDown={keepEditorFocus}
              onClick={(e) => { e.preventDefault(); e.stopPropagation(); onAlign(value); }}
            >
              <Icon aria-hidden="true" />
            </IconButton>
          ))}
        </div>
      </div>
      <div className="pn-image-toolbar-row-divider" />
      <div className="pn-image-toolbar-row pn-image-toolbar-row-actions">
        {/* The house parts: row-2 tips open away from row 1 (or above when pinned),
            and delete arms a "Delete?" in place before it removes the picture. */}
        <IconButton
          label={t('image.copyAria')}
          position={row2TipPos}
          onPointerDown={keepEditorFocus}
          onMouseDown={keepEditorFocus}
          onClick={(e) => { e.preventDefault(); e.stopPropagation(); onCopy(); }}
        >
          {copied ? <Check /> : <Copy />}
        </IconButton>
        {onLink && (
          <IconButton
            label={hasLink ? t('editor:link.menuEdit') : t('editor:toolbar.addLink')}
            keys={keyText('insertLink')}
            active={hasLink}
            position={row2TipPos}
            onPointerDown={keepEditorFocus}
            onMouseDown={keepEditorFocus}
            onClick={(e) => { e.preventDefault(); e.stopPropagation(); onLink(); }}
          >
            <LinkSimple />
          </IconButton>
        )}
        <HoverLabel label={hasCaption ? t('image.captionEditAria') : t('image.captionAddAria')} position={row2TipPos}>
          <button
            type="button"
            aria-label={hasCaption ? t('image.captionEditAria') : t('image.captionAddAria')}
            aria-pressed={hasCaption || editingCaption}
            className={`pn-image-toolbar-btn${hasCaption || editingCaption ? ' active' : ''}`}
            onPointerDown={keepEditorFocus}
            onMouseDown={keepEditorFocus}
            onClick={(e) => { e.preventDefault(); e.stopPropagation(); onCaption(); }}
          >
            <Subtitles aria-hidden="true" />
            <span className="pn-image-toolbar-btn-text">{t('image.captionLabel')}</span>
          </button>
        </HoverLabel>
        {/* One labelled button, not two bare icons: nobody found those (owner, 2026-11-18). */}
        {onText && (
          <button
            type="button"
            aria-label={t('text')}
            className="pn-image-toolbar-btn"
            onPointerDown={keepEditorFocus}
            onMouseDown={keepEditorFocus}
            onClick={(e) => { e.preventDefault(); e.stopPropagation(); onText(e.currentTarget); }}
          >
            <TextT aria-hidden="true" />
            <span className="pn-image-toolbar-btn-text">{t('text')}</span>
          </button>
        )}
        {onScan && (
          <HoverLabel label={t('scanPage')} position={row2TipPos}>
            <button
              type="button"
              aria-label={t('scanPage')}
              className="pn-image-toolbar-btn"
              onPointerDown={keepEditorFocus}
              onMouseDown={keepEditorFocus}
              onClick={(e) => { e.preventDefault(); e.stopPropagation(); onScan(); }}
            >
              <Scan aria-hidden="true" />
              <span className="pn-image-toolbar-btn-text">{t('scan')}</span>
            </button>
          </HoverLabel>
        )}
        <div className="pn-image-toolbar-divider" />
        <IconButton
          label={t('image.viewAria')}
          position={row2TipPos}
          onPointerDown={keepEditorFocus}
          onMouseDown={keepEditorFocus}
          onClick={(e) => { e.preventDefault(); e.stopPropagation(); onView(); }}
        >
          <ArrowsOutSimple />
        </IconButton>
        {onDownload && (
          <IconButton
            label={t('image.downloadAria')}
            position={row2TipPos}
            onPointerDown={keepEditorFocus}
            onMouseDown={keepEditorFocus}
            onClick={(e) => { e.preventDefault(); e.stopPropagation(); onDownload(); }}
          >
            <Download />
          </IconButton>
        )}
        <div className="pn-image-toolbar-divider" />
        <span onPointerDown={keepEditorFocus} onMouseDown={keepEditorFocus} className="inline-flex">
          <DeleteButton label={t('image.deleteAria')} position={row2TipPos} onConfirm={onDelete} />
        </span>
      </div>
    </div>,
    portalHost,
  );
}
