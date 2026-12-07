/**
 * Custom TipTap Image extension for encrypted images.
 *
 * Built from scratch on @tiptap/core (the stock image extension is not used), with:
 * - A React nodeView that resolves `pn:img/<uuid>` URIs by fetching
 *   encrypted blobs from Supabase Storage, decrypting, and rendering. A
 *   `pn:file/<uuid>` source is a picture placed from the Files pillar: it
 *   points at that upload's attachment blob instead of storing a copy.
 * - Paste/drop/upload interception that processes images client-side
 *   (resize, WebP encode, EXIF strip) then encrypts + uploads.
 *
 * Markdown roundtrip is handled by this file's own storage.markdown
 * serializer (see addStorage) - it outputs `![alt](pn:img/<uuid>){width=N}`
 * which markdown-it parses back into an <img> tag on load, with a custom
 * core rule recovering the width suffix.
 */

import { useState, useEffect, useLayoutEffect, useRef, useCallback, memo, type CSSProperties, type PointerEvent as ReactPointerEvent, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import { estimateBlobBytes } from './notesViewUtils';
import { useTranslation } from 'react-i18next';
import { Node, mergeAttributes } from '@tiptap/core';
import { ReactNodeViewRenderer, NodeViewWrapper } from '@tiptap/react';
import { NodeSelection, Plugin, PluginKey, type Selection, type Transaction } from '@tiptap/pm/state';
import type { EditorView } from '@tiptap/pm/view';
import type { Node as ProseMirrorNode, Slice } from '@tiptap/pm/model';
import { Decoration, DecorationSet } from '@tiptap/pm/view';
import { ArrowsOutSimple, Check, Copy, Download, LinkSimple, Notches, Subtitles, TextAlignCenter, TextAlignLeft, TextAlignRight, TextT, X, iconCopy, iconDownload, iconExternal } from './icons';
import { isImeComposing } from './imeComposing';
import { isMac, isOpenLinkModifier } from './devices';
import { openLinkHref } from './editorLinks';
import { keyText } from './shortcutMatch';
import { readLinkModifier } from './theme';
import { pluginsShown } from './onDeviceAi';
import { canAddText, editorNote, openPluginSheet } from './plugins/pluginDoors';
import { planIsPro } from './plugins/pluginState';
import { insertTextAfter, type TextTarget } from './plugins/insertText';
import { ContextMenu, isTouchContextMenu, useContextMenu } from './ContextMenu';
import { detectPlatform } from './devices';
import { DeleteButton, IconButton } from './ui';
import { IMAGE_WIDTH_MAX, IMAGE_WIDTH_MIN, clampImageWidth } from './imageWidth';
import { computeImageToolbarPlacement, effectiveImageAlign, type ImageToolbarAlign } from './imageToolbarPlacement';
import { editorViewportInfo } from './TableControls';
import { TextField } from './ui/fields';
import { HoverLabel } from './HoverLabel';
import { IMAGE_FIT_PX, currentImageOptions, processImage, shouldSuggestPhotoLocation, type ImageOptions } from './imageProcessing';
import { attachmentIdForUrl, cachedAttachmentUrl, loadAttachmentData, readAttachmentUrl } from './EncryptedAttachment';
import { PRO_BASE_STORAGE_BYTES } from './pricing';
import { isBlobDamaged } from './blobDamaged';
import { Callout, FeedbackButton } from './ui/feedback';
import { FILE_REF_PREFIX, openMediaViewerInDoc, type MediaRef } from './mediaRefs';
import { validateAttachment } from './attachmentValidation';
import { suppressSoftKeyboard } from './softKeyboard';
import type { ImageStore } from './imageStore';
import { saveBlob, saveFailureText, type SaveResult } from './saveFile';
import i18n from './i18n';
import { drawablePicture } from './avifDisplay';
import { IMAGE_FORMAT_MIME, sniffImageFormat } from './imageMetadata';
import { intlLocale } from './languages';
import { isSameOriginPath } from './sameOriginPath';
import { allowedImageSource } from './markdownFolder/assetSource';
import { isGenericClipboardImageName, nextPastedImageName, splitFileName } from './fileNames';

/** Prefix for our custom image URIs. */
const IMAGE_URI_PREFIX = 'pn:img/';

/**
 * Where the `pn:img/<uuid>` ref rides in the DOM, since `src` is overwritten
 * with a placeholder on render. The clipboard is a DOM round-trip, so this
 * is what makes copy and paste of an image inside a note work at all.
 */
const IMAGE_REF_ATTR = 'data-pn-src';

/**
 * In-memory blob URL cache - survives component remounts so images
 * don't flash through a "Loading..." state on every TipTap re-render
 * (e.g. checkbox toggles). Entries persist for the session; URLs are
 * only revoked when the cache is explicitly cleared.
 */
const blobUrlCache = new Map<string, string>();

/**
 * IDs of images that exhausted their initial retry window but may
 * appear on the server later (the uploading device's background
 * upload was slow). Components watching these IDs re-attempt a
 * download on the next `privacynotes:sync-complete` event.
 */
const pendingRetryIds = new Set<string>();

/** A source that names one of our encrypted blobs, as opposed to a path. */
function isBlobRef(src: string): boolean {
  return src.startsWith(IMAGE_URI_PREFIX) || src.startsWith(FILE_REF_PREFIX);
}

/**
 * Which store a picture's bytes live in. `img` is the picture store; `file`
 * is an upload's attachment blob, which a picture placed from Files points at
 * so the one upload is stored once however many notes show it.
 */
type BlobSource = { store: 'img' | 'file'; uuid: string };

function blobSource(src: string): BlobSource | null {
  if (src.startsWith(IMAGE_URI_PREFIX)) return { store: 'img', uuid: src.slice(IMAGE_URI_PREFIX.length) };
  if (src.startsWith(FILE_REF_PREFIX)) return { store: 'file', uuid: src.slice(FILE_REF_PREFIX.length) };
  return null;
}

function cachedSourceUrl(source: BlobSource | null): string | null {
  if (!source) return null;
  return source.store === 'img'
    ? (blobUrlCache.get(source.uuid) ?? null)
    : cachedAttachmentUrl(source.uuid);
}

/**
 * An object URL for a stored picture, typed from its bytes because the store
 * keeps no type: an untyped one is a text file to the webview's own "Save
 * image as", which then offers it as `<uuid>.txt` (#719).
 */
function pictureObjectUrl(drawable: { bytes: Uint8Array; mime?: string }): string {
  const type = drawable.mime ?? IMAGE_FORMAT_MIME[sniffImageFormat(drawable.bytes)];
  return URL.createObjectURL(new Blob([drawable.bytes as BlobPart], type ? { type } : {}));
}

/**
 * Read a picture's bytes into a cached object URL. Null means "not here and
 * not on the server yet", which the node view retries; a throw is an error,
 * and a BlobDamagedError is bytes that arrived and do not open.
 */
async function fetchSourceUrl(source: BlobSource): Promise<string | null> {
  if (source.store === 'file') return readAttachmentUrl(source.uuid);
  const store = getImageStore();
  if (!store) throw new Error(i18n.t('media:image.storeUnavailable'));
  const bytes = await store.getImage(source.uuid);
  if (!bytes) return null;
  const drawable = await drawablePicture(bytes);
  const existing = blobUrlCache.get(source.uuid);
  if (existing) return existing;
  const url = pictureObjectUrl(drawable);
  blobUrlCache.set(source.uuid, url);
  return url;
}

// ------------------------------------------------------------------
// React NodeView - renders encrypted images with loading/error states
// ------------------------------------------------------------------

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
 * Allowlist a link target attached to an image (#970): http(s), mailto, tel,
 * fragment, or relative path (for Markdown folder notes). Rejects javascript:,
 * data:, vbscript:, file:, and any other scheme.
 */
function safeImageLinkHref(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const trimmed = raw.replace(/[\u0000-\u001f\u007f]+/g, '').trim();
  if (!trimmed) return null;
  const probe = trimmed.replace(/\s/g, '');
  if (/^(?:https?|mailto|tel):/i.test(probe) || probe.startsWith('#')) return trimmed;
  if (/^[a-z][a-z0-9+.-]*:/i.test(probe)) return null;
  return trimmed;
}

type CaptionAlign = 'left' | 'center' | 'right';

function normalizeCaptionAlign(raw: unknown): CaptionAlign {
  return raw === 'center' || raw === 'right' ? raw : 'left';
}

type ImageNodeViewProps = {
  node: {
    attrs: {
      src: string;
      alt: string;
      title: string;
      captionAlign?: string | null;
      width: number;
      textAlign?: string | null;
      linkHref?: string | null;
      linkTitle?: string | null;
    };
  };
  selected: boolean;
  editor: {
    isEditable: boolean;
    storage: unknown;
    commands: { setNodeSelection: (pos: number) => boolean } & TextTarget['commands'];
    view: { focus: () => void; dom: HTMLElement };
    state: { doc: ProseMirrorNode };
    schema: { nodes: Record<string, unknown> };
  };
  /** Document position of this image, or undefined once the node is gone. */
  getPos: () => number | undefined;
  extension?: { options?: { onEditLink?: () => void } };
  updateAttributes: (attrs: Record<string, unknown>) => void;
  deleteNode: () => void;
};

/**
 * The percent field after the presets: it shows the width (live while the
 * corner handle drags) and takes a typed one on Enter or when focus leaves.
 * Escape puts the shown width back. Spec: docs/internal/design/patterns/151-160.md
 * section 160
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
const keepEditorFocus = (e: { preventDefault: () => void; stopPropagation: () => void }) => {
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
 * Inline caption display and editor below the image frame (GitHub #969).
 *
 * Takes zero space when no caption is set and the editor is closed. Defaults to
 * left-aligned text; while editing, shows an auto-growing textarea with a
 * right-side X clear button and a slim footer bar with Left / Center / Right
 * alignment toggles. Enter saves; Escape cancels (restoring both text and
 * alignment); blur commits.
 */
function ImageCaption({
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
 * tall photos) a selected image. Portaled into `[data-pn-editor-root]` so it is
 * never clipped by `.pn-image-frame`, narrow columns, callouts, or `.ProseMirror`
 * overflow, while still sliding cleanly under sticky editor chrome (`z-index: 9`).
 *
 * Row 1: size presets (XS/S/M/L), exact percent field, and L/C/R alignment (#1159).
 * Row 2: copy, link, caption, OCR text, view, download, and in-place armed delete.
 */
function ImageToolbar({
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

/**
 * Memoized so that keystrokes in adjacent paragraphs don't trigger a
 * re-render. Without this, React reconciliation on every TipTap
 * transaction causes a DOM mutation that resets the iOS keyboard's
 * composition state - breaking double-tap-space-for-period and other
 * input-method features.
 */
const EncryptedImageView = memo(function EncryptedImageView({
  node,
  selected,
  editor,
  getPos,
  extension,
  updateAttributes,
  deleteNode,
}: ImageNodeViewProps) {
  const { t } = useTranslation('media');
  const { src, alt, title, captionAlign: rawCaptionAlign, width, textAlign, linkHref, linkTitle } = node.attrs;
  const caption = typeof title === 'string' ? title : '';
  const captionAlign = normalizeCaptionAlign(rawCaptionAlign);
  const safeHref = safeImageLinkHref(linkHref);
  const hoverTitle = typeof linkTitle === 'string' && linkTitle ? linkTitle : undefined;
  const source = blobSource(src);
  // What Download can save: a stored picture, or one the app ships, which a
  // starter note names by its path. Any other address is never fetched, so
  // it has no Download. The viewer follows the same rule (`canSaveMedia`).
  const canSave = source !== null || isSameOriginPath(src);
  // One key per blob, whichever store holds it: the retry set below is shared.
  const imageId = source ? `${source.store}:${source.uuid}` : null;
  const cachedUrl = cachedSourceUrl(source);
  const [objectUrl, setObjectUrl] = useState<string | null>(cachedUrl);
  const [error, setError] = useState<string | null>(null);
  // The blob arrived but does not open (a wrong key, damaged bytes). Nothing
  // retries it on its own and nothing is deleted; Try again reads it once
  // more. See blobDamaged.ts.
  const [damaged, setDamaged] = useState(false);
  // Why a picture of an account in its own storage does not open (fig 9).
  const [ownMiss, setOwnMiss] = useState<'unreachable' | 'notUploaded' | null>(null);
  // A failed native save can leave an empty or partial file, so the message
  // stays until a save succeeds; a dismissed dialog changes nothing.
  const [saveFailed, setSaveFailed] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [copyFailed, setCopyFailed] = useState(false);
  const [loading, setLoading] = useState(!cachedUrl);
  const [editingCaption, setEditingCaption] = useState(false);
  // True once a person taps this image, and what the size/download/delete bar
  // hangs on. It separates an image someone chose from the one ProseMirror
  // seeds a note with when that note opens on an image.
  const [tapped, setTapped] = useState(false);
  const [editorFocused, setEditorFocused] = useState(false);
  const [toolbarFocused, setToolbarFocused] = useState(false);
  // Was the press that is running right now made by a finger or a pen?
  // The question is whether THIS press can raise the on-screen keyboard, and
  // that is a property of the press, not of the machine. A media query answers
  // the wrong question: an Android phone with a stylus or a paired mouse
  // reports a hover-capable pointer and still has an on-screen keyboard, so it
  // took the desktop branch below and lost its selection to the keyboard.
  const softPress = useRef(false);
  const wrapperRef = useRef<HTMLElement>(null);
  const frameRef = useRef<HTMLDivElement>(null);
  const toolbarRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    // ProseMirror can hand this view another picture (an undo that brings a
    // deleted one back reuses the view), so a cached picture is shown here
    // too, not only at mount.
    if (cachedUrl) {
      setObjectUrl(cachedUrl);
      setLoading(false);
      return;
    }

    let cancelled = false;

    if (!source || !imageId) {
      // A desktop asset address that note text spelled loads a file from
      // disk, a network path included (beta issue 86): shown only when the
      // Markdown folder resolver made it.
      setObjectUrl(allowedImageSource(src) ? src : null);
      setLoading(false);
      return;
    }

    if (source.store === 'img' && !getImageStore()) {
      setError(t('image.storeUnavailable'));
      setLoading(false);
      return;
    }

    // Retry with backoff: the image may still be uploading from
    // another device (note body syncs before blob upload completes).
    // Try 4 times: 0s, 2s, 5s, 10s. GitHub #48.
    const RETRY_DELAYS = [0, 2000, 5000, 10000];

    void (async () => {
      setOwnMiss(null);
      for (let attempt = 0; attempt < RETRY_DELAYS.length; attempt++) {
        if (cancelled) return;
        if (attempt > 0) {
          await new Promise((r) => setTimeout(r, RETRY_DELAYS[attempt]));
          if (cancelled) return;
        }

        try {
          const url = await fetchSourceUrl(source);
          if (cancelled) return;
          if (url) {
            setObjectUrl(url);
            setLoading(false);
            pendingRetryIds.delete(imageId);
            return;
          }
          // null - not on the server yet, retry if attempts remain
        } catch (err) {
          if (cancelled) return;
          // Bytes that do not open will not open on the next attempt either.
          if (isBlobDamaged(err)) {
            setDamaged(true);
            setLoading(false);
            return;
          }
          // On last attempt, surface a friendly message (never raw IndexedDB/network jargon)
          if (attempt === RETRY_DELAYS.length - 1) {
            console.warn('[EncryptedImage] load failed:', err);
            setError(t('image.loadFailed'));
            setOwnMiss(inOwnStorage() ? 'unreachable' : null);
            setLoading(false);
            pendingRetryIds.add(imageId);
            return;
          }
          // Otherwise retry
        }
      }
      // Exhausted initial retries - register for sync-triggered retry
      // so the image gets another chance when the uploading device's
      // background upload finishes and a subsequent sync completes.
      if (!cancelled) {
        setError(t('image.notFound'));
        setOwnMiss(inOwnStorage() ? 'notUploaded' : null);
        setLoading(false);
        pendingRetryIds.add(imageId);
      }
    })();

    return () => { cancelled = true; };
  }, [src, imageId, cachedUrl]);

  // Re-attempt download when a sync completes - the uploading device's
  // background upload may have finished by now. The listener is installed
  // whenever the image has nothing to show, and the pending set is read when
  // the event fires: the ladder above adds this id only after its last
  // attempt, and React watches no dependency that changes at that moment, so
  // a listener gated at mount would never exist for the image that needs it.
  // GitHub #134.
  useEffect(() => {
    if (!source || !imageId || objectUrl) return;

    const onSyncComplete = async () => {
      if (!pendingRetryIds.has(imageId)) return;
      try {
        const url = await fetchSourceUrl(source);
        if (!url) return;
        setObjectUrl(url);
        setError(null);
        setLoading(false);
        pendingRetryIds.delete(imageId);
      } catch (err) {
        // Bytes that do not open leave the sync retry for Try again;
        // anything else stays in error state and tries again next sync.
        if (!isBlobDamaged(err)) return;
        pendingRetryIds.delete(imageId);
        setError(null);
        setDamaged(true);
      }
    };

    window.addEventListener('privacynotes:sync-complete', onSyncComplete);
    return () => window.removeEventListener('privacynotes:sync-complete', onSyncComplete);
  }, [imageId, objectUrl]);

  // One read per click. A picture that is still not there, or a request that
  // fails, falls back to the state the first read would have shown.
  const handleRetry = useCallback(async () => {
    if (!source || !imageId) return;
    setDamaged(false);
    // The last read's line goes while this one runs, or it would show beside the loading line or a damaged one.
    setError(null);
    setOwnMiss(null);
    setLoading(true);
    try {
      const url = await fetchSourceUrl(source);
      if (url) {
        setObjectUrl(url);
        setError(null);
        return;
      }
      setError(t('image.notFound'));
      setOwnMiss(inOwnStorage() ? 'notUploaded' : null);
      pendingRetryIds.add(imageId);
    } catch (err) {
      if (isBlobDamaged(err)) setDamaged(true);
      else {
        console.warn('[EncryptedImage] retry failed:', err);
        setError(t('image.loadFailed'));
        setOwnMiss(inOwnStorage() ? 'unreachable' : null);
      }
    } finally {
      setLoading(false);
    }
  }, [src, imageId, t]);

  const handleResize = useCallback((w: number) => {
    updateAttributes({ width: w });
  }, [updateAttributes]);

  const handleAlign = useCallback((next: ImageToolbarAlign) => {
    updateAttributes({ textAlign: next === 'left' ? null : next });
  }, [updateAttributes]);

  const handleToolbarFocusChange = useCallback((focused: boolean, nextTarget?: EventTarget | null) => {
    setToolbarFocused(focused);
    if (!focused) {
      const target = nextTarget instanceof globalThis.Node ? nextTarget : document.activeElement;
      setEditorFocused(Boolean(target && editor.view.dom.contains(target)));
    }
  }, [editor]);

  const handleRestoreEditorFocus = useCallback(() => {
    if (!tapped) editor.view.focus();
  }, [editor, tapped]);

  // The corner handle. The width follows the pointer as a percent of the
  // column and is written once, on release; until then only this view
  // redraws. The edge across from the handle stays put, and a centered
  // picture grows on both sides, so it moves twice as far.
  const [dragWidth, setDragWidth] = useState<number | null>(null);
  const drag = useRef<{ x: number; px: number; column: number; factor: number } | null>(null);
  const handleResizeStart = useCallback((e: ReactPointerEvent<HTMLButtonElement>) => {
    if (e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    const box = frameRef.current ?? wrapperRef.current;
    const column = wrapperRef.current?.getBoundingClientRect().width;
    if (!box || !column) return;
    const boxRect = box.getBoundingClientRect();
    const handleRect = e.currentTarget.getBoundingClientRect();
    const onRight = handleRect.left + handleRect.width / 2 > boxRect.left + boxRect.width / 2;
    const start = clampImageWidth(node.attrs.width) ?? IMAGE_WIDTH_MAX;
    drag.current = {
      x: e.clientX,
      px: (start / 100) * column,
      column,
      factor: (onRight ? 1 : -1) * (node.attrs.textAlign === 'center' ? 2 : 1),
    };
    e.currentTarget.setPointerCapture(e.pointerId);
    setDragWidth(start);
  }, [node.attrs.width, node.attrs.textAlign]);
  const handleResizeMove = useCallback((e: ReactPointerEvent<HTMLButtonElement>) => {
    const d = drag.current;
    if (!d) return;
    const px = d.px + (e.clientX - d.x) * d.factor;
    setDragWidth(clampImageWidth((px / d.column) * 100));
  }, []);
  const handleResizeEnd = useCallback((e: ReactPointerEvent<HTMLButtonElement>) => {
    if (!drag.current) return;
    drag.current = null;
    if (e.type === 'pointerup' && dragWidth !== null && dragWidth !== node.attrs.width) {
      updateAttributes({ width: dragWidth });
    }
    setDragWidth(null);
  }, [dragWidth, node.attrs.width, updateAttributes]);

  const handleDownload = useCallback(async () => {
    if (!canSave) return;
    let saved: SaveResult | null;
    if (!source) {
      // A picture the app ships keeps its file name.
      const file = await fetchLocalPicture(src);
      if (!file) return;
      saved = await saveBlob(file, file.name);
    } else if (source.store === 'file') {
      // The upload keeps its own name and type; the alt text may be empty.
      const att = await loadAttachmentData(source.uuid);
      if (!att) return;
      saved = await saveBlob(new Blob([att.data as BlobPart], { type: att.meta.mime }), att.meta.name || alt || 'image');
    } else {
      saved = await saveStoredImage(source.uuid, alt);
    }
    if (saved?.ok) setSaveFailed(null);
    else if (saved?.reason === 'failed') setSaveFailed(saveFailureText(saved, t('media:viewer.saveFailed')));
  }, [src, alt]);

  // The clipboard write starts inside the click, which WebKit requires.
  const handleCopy = useCallback(() => {
    if (!objectUrl) return;
    void copyPictureToClipboard(src, objectUrl, alt, caption, safeHref ?? undefined, hoverTitle, captionAlign).then((ok) => {
      setCopyFailed(!ok);
      if (!ok) return;
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    });
  }, [src, objectUrl, alt, caption, safeHref, hoverTitle, captionAlign]);

  const onEditLink = extension?.options?.onEditLink;
  const handleEditLink = useCallback(() => {
    if (!editor.isEditable || !onEditLink) return;
    const pos = getPos();
    if (typeof pos === 'number') editor.commands.setNodeSelection(pos);
    onEditLink();
  }, [editor, getPos, onEditLink]);

  const handleStartCaption = useCallback(() => {
    if (!editor.isEditable) return;
    const pos = getPos();
    if (typeof pos === 'number') editor.commands.setNodeSelection(pos);
    setEditingCaption(true);
  }, [editor, getPos]);

  const handleSaveCaption = useCallback((next: string | null, nextAlign: CaptionAlign, close: boolean) => {
    const cur = caption || null;
    const nextStoredAlign = next && nextAlign !== 'left' ? nextAlign : null;
    const curStoredAlign = rawCaptionAlign === 'center' || rawCaptionAlign === 'right' ? rawCaptionAlign : null;
    if (next !== cur || nextStoredAlign !== curStoredAlign) {
      updateAttributes({ title: next, captionAlign: nextStoredAlign });
    }
    if (close) {
      setEditingCaption(false);
      requestAnimationFrame(() => {
        if (!tapped && document.activeElement === document.body) editor.view.focus();
      });
    }
  }, [caption, rawCaptionAlign, updateAttributes, editor, tapped]);

  const handleCancelCaption = useCallback(() => {
    setEditingCaption(false);
    requestAnimationFrame(() => {
      if (!tapped && document.activeElement === document.body) editor.view.focus();
    });
  }, [editor, tapped]);

  const handleView = useCallback(() => {
    const pos = getPos();
    if (typeof pos === 'number') openMediaViewerInDoc(editor.state.doc, pos);
  }, [editor, getPos]);

  // Text in pictures: the sheet reads the picture's decrypted bytes, and
  // "Add text to note" puts the text below it. Spec: docs/internal/plans/plugins.md (section 6.4)
  const handleText = useCallback((primary: 'copy' | 'add') => {
    if (!objectUrl) return;
    const url = objectUrl;
    openPluginSheet({
      kind: 'ocr',
      source: 'picture',
      primary,
      noteId: editorNote(editor),
      load: async () => new Uint8Array(await (await fetch(url)).arrayBuffer()),
      // A note that cannot be edited has no place for the text: it would show and never be saved (beta #240 item 3).
      ...(canAddText(editor)
        ? {
            insert: (text: string) => {
              const pos = getPos();
              if (typeof pos !== 'number') throw new Error('gone');
              insertTextAfter(editor, pos, text);
            },
          }
        : {}),
    });
  }, [objectUrl, editor, getPos]);

  const handleDelete = useCallback(() => {
    deleteNode();
  }, [deleteNode]);

  // The picture bar's Text button: the two rows of the right-click menu, below it.
  const textRows = () => [
    { label: t('copyText'), icon: <TextT size={14} />, pro: !planIsPro(), onSelect: () => handleText('copy') },
    ...(canAddText(editor) ? [{ label: t('addText'), icon: <TextAlignLeft size={14} />, pro: !planIsPro(), onSelect: () => handleText('add') }] : []),
  ];
  const openTextMenu = (anchor: HTMLElement) => {
    const r = anchor.getBoundingClientRect();
    menu.open({ clientX: r.left, clientY: r.bottom + 4, preventDefault: () => {}, stopPropagation: () => {} }, textRows());
  };

  // In the desktop app a right click on a picture opens this menu, not the
  // webview's. The webview's Copy image puts the picture's object URL in the
  // copied HTML, which Word and other office apps paste as a blank box, and
  // its Save image as names the file after that URL (#719). The rows run the
  // picture bar's own handlers. Shift + right click and a browser keep the
  // browser menu. Spec: docs/internal/issues/archive/0488.md (Decisions)
  const menu = useContextMenu();
  const handleContextMenu = (e: React.MouseEvent<HTMLImageElement>) => {
    if (detectPlatform() !== 'desktop' || e.shiftKey || isTouchContextMenu(e)) return;
    const pos = getPos();
    // Selected, so the bar shows and a failed copy or save can say so.
    if (editor.isEditable && typeof pos === 'number') editor.commands.setNodeSelection(pos);
    menu.open(e, [
      ...(safeHref ? [{ label: i18n.t('editor:link.menuOpen'), icon: iconExternal(), onSelect: () => openLinkHref(editor, safeHref) }] : []),
      ...(editor.isEditable && onEditLink ? [{ label: safeHref ? i18n.t('editor:link.menuEdit') : i18n.t('editor:toolbar.addLink'), icon: <LinkSimple size={14} />, onSelect: handleEditLink }] : []),
      { label: t('image.copyAria'), icon: iconCopy(), onSelect: handleCopy },
      ...(editor.isEditable ? [{ label: caption ? t('image.captionEditAria') : t('image.captionAddAria'), icon: <Subtitles size={14} />, onSelect: handleStartCaption }] : []),
      { label: t('image.viewAria'), icon: <ArrowsOutSimple size={14} />, onSelect: handleView },
      ...(pluginsShown() ? textRows() : []),
      ...(canSave ? [{ label: t('image.downloadAria'), icon: iconDownload(), onSelect: () => { void handleDownload(); } }] : []),
    ]);
  };

  // Own the tap on the image instead of leaving it to ProseMirror.
  //
  // A tap answers two questions at once. The node selection is the one the
  // rest of the editor reads, for copy, cut and drag. Under a mouse it also
  // needs focus inside .ProseMirror, because a note that opens on an image is
  // given that selection before anyone touches anything, and an unfocused
  // editor must show no editing affordance (see index.css). A tap on a
  // contenteditable=false child delivers neither: the caret goes to the
  // nearest text, so an image with a paragraph under it selected nothing,
  // while the last image in a note - with no text to snap to - worked.
  //
  // `tapped` is the second, and it is what the size/download/delete bar hangs
  // on. Under a finger or a pen no focus is taken at all: focus is what
  // attaches the keyboard, and the keyboard puts the caret back in the
  // nearest text. It also means resizing a picture does not drag the keyboard
  // onto the screen.
  //
  // Under a mouse this is belt to ProseMirror's braces: a click fires after
  // mouseup, so this runs last and wins even when the browser re-normalizes
  // the selection behind us. Setting the same NodeSelection twice is a no-op,
  // so mouse behavior is unchanged.
  // Fix: GitHub #240 (image options do not appear on Android)
  const handleSelect = useCallback((e: React.MouseEvent) => {
    // A linked image opens its URL on Cmd/Ctrl+click while editing so plain
    // click still selects the photo and reveals the toolbar (#970). In a
    // read-only note, plain click follows the link unless "Open links with
    // Cmd/Ctrl-click" is on, matching text links.
    if (safeHref && (isOpenLinkModifier(e.nativeEvent) || (!editor.isEditable && !readLinkModifier()))) {
      e.preventDefault();
      e.stopPropagation();
      openLinkHref(editor, safeHref);
      return;
    }
    // A note nobody can edit has no caret for a click to place and no bar to
    // show, so the click is free to open the picture.
    if (!editor.isEditable) {
      handleView();
      return;
    }
    const pos = getPos();
    if (typeof pos !== 'number') return;
    if (softPress.current) setTapped(true);
    editor.commands.setNodeSelection(pos);
    // Focus only where focus is harmless. On Android the keyboard attaches to
    // the editor and puts the caret in the nearest text, which turns this node
    // selection into a text selection. The bar needs neither that selection
    // nor the editor's focus: `tapped` carries both, and index.css reads it to
    // tell an image a person chose from the one the initial selection landed
    // on.
    if (!softPress.current) {
      editor.view.focus();
      setEditorFocused(true);
    }
  }, [editor, getPos, handleView, safeHref]);

  // Arm the keyboard suppression as the press starts, while there is still
  // time for it to count. Skipping focus below is not enough once the editor
  // already holds it: on Android the tap itself re-raises the keyboard, and
  // the keyboard takes the caret with it. See softKeyboard.ts.
  const handlePointerDown = useCallback((e: React.PointerEvent) => {
    softPress.current = e.pointerType !== 'mouse';
    if (softPress.current) suppressSoftKeyboard(editor.view.dom);
  }, [editor]);

  // Focus is the default action of mousedown, and under a finger it is what
  // raises the keyboard and lets the input method rewrite the selection.
  // Refusing it here keeps the keyboard down for a gesture that only resizes
  // or deletes a picture. The click still fires, and scrolling is unaffected
  // because the browser decides that from touch-action before this runs.
  const handleMouseDown = useCallback((e: React.MouseEvent) => {
    if (softPress.current) e.preventDefault();
  }, []);

  // The bar belongs to the image a person tapped, and it stays until they
  // touch something else.
  //
  // The editor selection is the wrong thing to hang it on. A selection inside
  // a contenteditable belongs to the platform's input method, and on some
  // Android builds that method puts the caret back in the text beside the
  // image within a frame or two of the tap. That is #240: the bar flashes and
  // goes, and only on an image with text under it, because text is what a
  // caret can be moved into.
  //
  // Nothing the bar offers needs that selection: resize, download and delete
  // all act on this node's own position. So the tap holds it open and an
  // ordinary press or keystroke somewhere else closes it, both read in the
  // capture phase, because the toolbar's own buttons stop the press from
  // bubbling any further.
  // Track editor focus while this image is selected so the portaled toolbar
  // matches `.ProseMirror:not(:focus-within)` (stays hidden when a note opens
  // with an initial NodeSelection on an unfocused editor, and stays open when
  // focus moves into the portaled width field).
  useEffect(() => {
    if (!selected && !tapped) {
      setEditorFocused(false);
      setToolbarFocused(false);
      return;
    }
    const dom = editor?.view?.dom;
    if (!dom) {
      setEditorFocused(selected);
      return;
    }
    const syncFocus = (next?: EventTarget | null) => {
      const active = next instanceof globalThis.Node ? next : document.activeElement;
      setEditorFocused(Boolean(active && dom.contains(active)));
    };
    syncFocus();
    const onFocusIn = (e: FocusEvent) => syncFocus(e.target);
    const onFocusOut = (e: FocusEvent) => {
      const next = e.relatedTarget instanceof globalThis.Node ? e.relatedTarget : null;
      if (next && (dom.contains(next) || toolbarRef.current?.contains(next))) return;
      setEditorFocused(false);
    };
    dom.addEventListener('focusin', onFocusIn);
    dom.addEventListener('focusout', onFocusOut);
    return () => {
      dom.removeEventListener('focusin', onFocusIn);
      dom.removeEventListener('focusout', onFocusOut);
    };
  }, [selected, tapped, editor]);

  useEffect(() => {
    if (!tapped) return;
    const close = (e: Event) => {
      // `globalThis` qualified because `Node` in this file is TipTap's.
      const target = e.target instanceof globalThis.Node ? e.target : null;
      const inFrame = frameRef.current?.contains(target);
      const inCaption = wrapperRef.current?.querySelector('[data-caption-shell]')?.contains(target);
      const inToolbar = toolbarRef.current?.contains(target);
      if (!target || (!inFrame && !inCaption && !inToolbar)) {
        setTapped(false);
        // An Escape that closes the bar is the bar's, as a menu's is: it must
        // not also close the note through the app's Escape cascade.
        if (e instanceof KeyboardEvent && e.key === 'Escape') {
          e.preventDefault();
          e.stopPropagation();
        }
      }
    };
    document.addEventListener('pointerdown', close, true);
    document.addEventListener('keydown', close, true);
    return () => {
      document.removeEventListener('pointerdown', close, true);
      document.removeEventListener('keydown', close, true);
    };
  }, [tapped]);

  // Width style - percentage of container; the handle's width while it drags.
  const widthPercent = dragWidth ?? clampImageWidth(width) ?? IMAGE_WIDTH_MAX;
  const hasCaptionBox = Boolean(objectUrl && !error && (caption || (editingCaption && editor.isEditable)));

  // Mirror the rendered photo frame's actual width into `--pn-frame-w` only
  // when a caption (or its editor) is visible, so wide/tall-clamped photos
  // keep captions edge-matched while small photos can breathe up to 360px
  // without trapping text in a narrow column (#969).
  useEffect(() => {
    const container = wrapperRef.current;
    const frame = frameRef.current;
    if (!container || !frame || !hasCaptionBox) {
      container?.style.removeProperty('--pn-frame-w');
      return;
    }
    const sync = () => {
      const w = frame.getBoundingClientRect().width;
      if (w > 0) container.style.setProperty('--pn-frame-w', `${Math.round(w)}px`);
    };
    sync();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(sync);
    ro.observe(frame);
    return () => { ro.disconnect(); };
  }, [hasCaptionBox, objectUrl, widthPercent]);

  // Alignment moves the photo frame (and caption shell) via auto margins, the
  // same way an aligned list item does (ui-patterns.md section 65). At 100%
  // there is no slack to move into, which is why alignment reads as a no-op on L.
  // rtl-ok: textAlign is the persisted physical value from ALIGNMENT_VALUES
  // (editorAlignment.ts) - swapping these to logical margins is exactly the
  // open decision rtl-handoff.md section 3d flags as unresolved (does
  // textAlign:'left' mean "left" or "start"?), not a mechanical rename.
  const alignStyle: CSSProperties | null =
    textAlign === 'center' ? { marginLeft: 'auto', marginRight: 'auto' } // rtl-ok: see above
    : textAlign === 'right' ? { marginLeft: 'auto', marginRight: '0' } // rtl-ok: see above
    : null;

  const showToolbar = Boolean(
    objectUrl &&
    !error &&
    editor.isEditable &&
    (tapped || toolbarFocused || (selected && editorFocused)),
  );
  const portalHost = showToolbar
    ? (editor?.view?.dom?.closest<HTMLElement>('[data-pn-editor-root]') ?? document.body)
    : null;
  const toolbarLayoutKey = `${widthPercent}|${textAlign ?? ''}|${caption}|${editingCaption ? 1 : 0}`;

  return (
    <NodeViewWrapper
      className={`pn-image-node ${selected || tapped ? 'ProseMirror-selectednode' : ''}${tapped ? ' pn-image-tapped' : ''}${toolbarFocused ? ' pn-image-toolbar-focus' : ''}${caption || editingCaption ? ' pn-image-has-caption' : ''}`}
      // `draggable: true` on the node spec is necessary but NOT sufficient for
      // a React node view: TipTap only starts a drag from an element carrying
      // data-drag-handle, and without one the spec flag does nothing at all.
      // That is why images could never be moved within a note despite being
      // declared draggable. The inner <img> keeps draggable={false} so the
      // browser's own image drag (which drags the blob URL, not the node) does
      // not pre-empt this one.
      data-drag-handle
    >
      <figure
        ref={wrapperRef}
        className="pn-image-container"
        style={{ '--pn-img-w': `${widthPercent}%` } as CSSProperties}
      >
        {loading && (
          <div className="flex items-center justify-center bg-track rounded-md p-8 text-pn-muted text-body">
            {t('image.loading')}
          </div>
        )}
        {damaged && (
          <Callout
            tone="danger"
            action={
              <FeedbackButton
                action="retry"
                onPointerDown={(e) => { e.preventDefault(); e.stopPropagation(); }}
                onMouseDown={(e) => { e.preventDefault(); e.stopPropagation(); }}
                onClick={(e) => { e.preventDefault(); e.stopPropagation(); void handleRetry(); }}
              >
                {t('auth:signIn.tryAgain')}
              </FeedbackButton>
            }
          >
            {t('attachment.damaged')}
          </Callout>
        )}
        {error && ownMiss === 'unreachable' ? (
          // Fig 9: the storage the account's files are in did not answer. A
          // retry, no alarm: the picture is waiting, not lost.
          <Callout
            tone="warning"
            title={t('ownStorage:app.pictureUnreachable')}
            action={
              <FeedbackButton
                action="retry"
                onPointerDown={(e) => { e.preventDefault(); e.stopPropagation(); }}
                onMouseDown={(e) => { e.preventDefault(); e.stopPropagation(); }}
                onClick={(e) => { e.preventDefault(); e.stopPropagation(); void handleRetry(); }}
              >
                {t('auth:signIn.tryAgain')}
              </FeedbackButton>
            }
          >
            {t('ownStorage:app.pictureNotHere')}
          </Callout>
        ) : error && ownMiss === 'notUploaded' ? (
          // Fig 9: not in the storage yet; the device it was added on sends it. A full plan is not the reason here.
          <Callout title={t('attachment.notUploaded')}>{t('ownStorage:app.pictureNotUploaded')}</Callout>
        ) : error && (
          <Callout
            tone="danger"
            action={
              <FeedbackButton
                action="retry"
                onPointerDown={(e) => { e.preventDefault(); e.stopPropagation(); }}
                onMouseDown={(e) => { e.preventDefault(); e.stopPropagation(); }}
                onClick={(e) => { e.preventDefault(); e.stopPropagation(); void handleRetry(); }}
              >
                {t('auth:signIn.tryAgain')}
              </FeedbackButton>
            }
          >
            {error}
          </Callout>
        )}
        {objectUrl && !error && (
          <div
            ref={frameRef}
            className={`pn-image-frame${dragWidth !== null ? ' pn-image-resizing' : ''}`}
            style={{ maxWidth: `${widthPercent}%`, ...alignStyle }}
            data-link-href={safeHref ?? undefined}
            data-title={safeHref ? hoverTitle : undefined}
          >
            <img
              src={objectUrl}
              alt={alt || ''}
              // Matches .pn-image-frame's 8px radius so the selection outline
              // follows every corner cleanly without peeking past the image.
              className="rounded-lg"
              draggable={false}
              // Click, not pointerdown: a drag of the image never produces one,
              // so grabbing the node to move it does not also select it.
              onClick={handleSelect}
              onPointerDown={handlePointerDown}
              onMouseDown={handleMouseDown}
              onContextMenu={handleContextMenu}
            />
            {safeHref && (
              <div
                className={`pn-image-link-badge-wrap${textAlign === 'right' ? ' pn-image-link-badge-right' : ''}`}
                contentEditable={false}
                suppressContentEditableWarning
              >
                <HoverLabel
                  label={t('editor:link.menuOpen')}
                  keys={isMac() ? '⌘-click' : 'Ctrl-click'}
                  position={(textAlign === 'right') !== (document.documentElement.dir === 'rtl') ? 'start' : 'end'}
                >
                  <button
                    type="button"
                    tabIndex={-1}
                    aria-label={t('editor:link.menuOpen')}
                    className="pn-image-link-badge"
                    onPointerDown={keepEditorFocus}
                    onMouseDown={(e) => { e.preventDefault(); e.stopPropagation(); }}
                    onClick={(e) => {
                      e.preventDefault();
                      e.stopPropagation();
                      openLinkHref(editor, safeHref);
                    }}
                  >
                    <LinkSimple size={13} aria-hidden="true" />
                  </button>
                </HoverLabel>
              </div>
            )}
            {(selected || tapped) && editor.isEditable && (
              <>
                {/* A button so ProseMirror leaves its events alone (TipTap's
                    NodeView.stopEvent); out of the Tab order, since the percent
                    field does the same job from the keyboard. */}
                <div className={`pn-image-resize${textAlign === 'right' ? ' pn-image-resize-left' : ''}`}>
                  {/* The tip sits beside the handle on the picture's side, so it
                      stays inside the picture's box; hidden while it drags. */}
                  <HoverLabel
                    label={t('image.resizeHint')}
                    position={(textAlign === 'right') !== (document.documentElement.dir === 'rtl') ? 'end' : 'start'}
                    disabled={dragWidth !== null}
                  >
                    <button
                      type="button"
                      tabIndex={-1}
                      aria-label={t('image.resizeHint')}
                      className="pn-resize-plate pn-image-resize-button"
                      onPointerDown={handleResizeStart}
                      onPointerMove={handleResizeMove}
                      onPointerUp={handleResizeEnd}
                      onPointerCancel={handleResizeEnd}
                      onMouseDown={(e) => { e.preventDefault(); e.stopPropagation(); }}
                      onDragStart={(e) => e.preventDefault()}
                    >
                      <Notches />
                    </button>
                  </HoverLabel>
                </div>
                {dragWidth !== null && (
                  <span className={`pn-image-resize-value${textAlign === 'right' ? ' pn-image-resize-left' : ''}`}>
                    {(dragWidth / 100).toLocaleString(intlLocale(), { style: 'percent' })}
                  </span>
                )}
              </>
            )}
          </div>
        )}
        {showToolbar && portalHost && (
          <ImageToolbar
            toolbarRef={toolbarRef}
            frameRef={frameRef}
            wrapperRef={wrapperRef}
            portalHost={portalHost}
            width={widthPercent}
            textAlign={textAlign}
            layoutKey={toolbarLayoutKey}
            onResize={handleResize}
            onAlign={handleAlign}
            onCopy={handleCopy}
            copied={copied}
            hasLink={Boolean(safeHref)}
            onLink={onEditLink ? handleEditLink : null}
            hasCaption={Boolean(caption)}
            editingCaption={editingCaption}
            onCaption={handleStartCaption}
            onView={handleView}
            onDownload={canSave ? handleDownload : null}
            onDelete={handleDelete}
            onText={pluginsShown() ? openTextMenu : null}
            onToolbarFocusChange={handleToolbarFocusChange}
            onRestoreEditorFocus={handleRestoreEditorFocus}
          />
        )}
        <ContextMenu state={menu.state} onClose={menu.close} />
        {objectUrl && !error && (
          <ImageCaption
            caption={caption}
            captionAlign={captionAlign}
            alignStyle={alignStyle}
            editing={editingCaption && editor.isEditable}
            editable={editor.isEditable}
            widthPercent={widthPercent}
            onStartEdit={handleStartCaption}
            onSave={handleSaveCaption}
            onCancel={handleCancelCaption}
          />
        )}
        {(selected || tapped) && saveFailed && (
          <p className="mt-1 text-small text-danger">{saveFailed}</p>
        )}
        {(selected || tapped) && copyFailed && (
          <p className="mt-1 text-small text-danger">{t('image.copyFailed')}</p>
        )}
      </figure>
    </NodeViewWrapper>
  );
}, (prev, next) =>
  prev.node.attrs.src === next.node.attrs.src &&
  prev.node.attrs.alt === next.node.attrs.alt &&
  prev.node.attrs.title === next.node.attrs.title &&
  prev.node.attrs.captionAlign === next.node.attrs.captionAlign &&
  prev.node.attrs.width === next.node.attrs.width &&
  prev.node.attrs.textAlign === next.node.attrs.textAlign &&
  prev.node.attrs.linkHref === next.node.attrs.linkHref &&
  prev.node.attrs.linkTitle === next.node.attrs.linkTitle &&
  prev.selected === next.selected,
);

// ------------------------------------------------------------------
// Global image store registry - set by NotesView when auth is ready
// ------------------------------------------------------------------

let _imageStore: ImageStore | null = null;

export function setImageStore(store: ImageStore | null) {
  _imageStore = store;
}

function getImageStore(): ImageStore | null {
  return _imageStore;
}

/** Whether this account's files are in its own storage, as this device knows now (fig 9). */
function inOwnStorage(): boolean {
  return getImageStore()?.inOwnStorageNow() ?? false;
}

/**
 * Save a stored picture under its alt text, or its id when it has none. The
 * upload pipeline stores WebP, so a name without an extension gets that one.
 * Null when the picture cannot be read.
 */
export async function saveStoredImage(uuid: string, alt: string): Promise<SaveResult | null> {
  const store = getImageStore();
  if (!store) return null;
  const bytes = await store.getImage(uuid);
  if (!bytes) return null;
  const name = alt || uuid || 'image';
  const ext = name.includes('.') ? '' : '.webp';
  return saveBlob(new Blob([bytes as BlobPart]), `${name}${ext}`);
}

/**
 * The decrypted bytes of a stored picture, for a writer that embeds them
 * rather than draws them (the vCard export). Null when the store is not
 * ready or the blob is not there.
 */
export async function loadStoredImageBytes(uuid: string): Promise<Uint8Array | null> {
  const store = getImageStore();
  if (!store) return null;
  try {
    return await store.getImage(uuid);
  } catch {
    return null;
  }
}

/**
 * Load an encrypted image by uuid to a cached object URL, for read-only
 * thumbnails outside the editor (e.g. the Files grid). Reuses the same
 * decrypt + blob-URL cache as the editor node view. Returns null if the
 * store isn't ready or the blob isn't available yet.
 */
export async function loadEncryptedImageUrl(uuid: string): Promise<string | null> {
  return readEncryptedImageUrl(uuid).catch(() => null);
}

/** As loadEncryptedImageUrl, except that a read that failed throws: the viewer tells a storage that did not answer from a picture not there (fig 9). */
export async function readEncryptedImageUrl(uuid: string): Promise<string | null> {
  const cached = blobUrlCache.get(uuid);
  if (cached) return cached;
  const store = getImageStore();
  if (!store) return null;
  const blob = await store.getImage(uuid);
  if (!blob) return null;
  const drawable = await drawablePicture(blob);
  const existing = blobUrlCache.get(uuid);
  if (existing) return existing;
  const url = pictureObjectUrl(drawable);
  blobUrlCache.set(uuid, url);
  return url;
}

// ------------------------------------------------------------------
// Image upload handler - called on paste/drop/toolbar
// ------------------------------------------------------------------

export type ImageUploadContext = {
  imageStore: ImageStore;
  /** Picks the per-file tier cap for a picture stored as it arrived. */
  isPro: boolean;
  /** Called when an image upload would exceed the storage quota. */
  onQuotaExceeded?: () => void;
  /** Returns current quota usage + limits. Null if not available yet. */
  getQuota?: () => { usedBytes: number; maxBytes: number } | null;
  /** Called with a user-visible error message when upload fails. */
  onError?: (msg: string) => void;
  /** Called with a user-visible notice that is not an error. */
  onNotice?: (msg: string) => void;
};

let _uploadContext: ImageUploadContext | null = null;

export function setImageUploadContext(ctx: ImageUploadContext | null) {
  _uploadContext = ctx;
}

// ------------------------------------------------------------------
// Upload placeholder management via ProseMirror decorations
// ------------------------------------------------------------------

let _placeholderId = 0;

/** Dispatch a meta action to add/remove upload placeholders. */
function addPlaceholder(view: EditorView, pos: number, fileName: string): string {
  const id = `upload-${++_placeholderId}`;
  const tr = view.state.tr;
  tr.setMeta(imageUploadPluginKey, { type: 'add', id, pos, fileName });
  view.dispatch(tr);
  return id;
}

function removePlaceholder(view: EditorView, id: string) {
  const tr = view.state.tr;
  tr.setMeta(imageUploadPluginKey, { type: 'remove', id });
  view.dispatch(tr);
}

/** Find the current document position of a placeholder decoration. */
function findPlaceholderPos(view: EditorView, id: string): number | null {
  const decos = imageUploadPluginKey.getState(view.state) as DecorationSet | undefined;
  if (!decos) return null;
  const found = decos.find(undefined, undefined, (spec) => spec.id === id);
  return found.length > 0 ? found[0]!.from : null;
}

/**
 * The picture pipeline with no document around it: the switches, the two
 * quota gates, the per-file cap, the encryption and the store, with the
 * stored blob's identity handed back instead of placed anywhere. Every
 * door shares it, so a contact photo obeys the same rules a pasted
 * picture does and reports its errors through the same toast.
 *
 * `onAccepted` runs once the gates pass and before the decode, which is
 * where the editor draws its placeholder. The caller cleans that up
 * whatever this returns.
 */
export async function storePicture(
  file: File,
  opts: ImageOptions,
  onAccepted?: () => void,
): Promise<{ uuid: string; name: string; bytes: number } | null> {
  const out = await storePictureWithOutcome(file, opts, onAccepted);
  return 'uuid' in out ? out : null;
}

/**
 * Runs the picture pipeline and surfaces the same quota/error toasts as
 * `storePicture`, while returning the outcome so callers (like the phone share
 * inbox) can tell a permanent refusal (too large, unreadable) from a failure
 * that can pass (storage full, auth tearing down).
 */
export async function storePictureWithOutcome(
  file: File,
  opts: ImageOptions,
  onAccepted?: () => void,
  reserved = 0,
): Promise<PipelineOutcome> {
  const out = await runPicturePipeline(file, opts, onAccepted, reserved);
  if ('uuid' in out) return out;
  if (out.failure === 'storage') _uploadContext?.onQuotaExceeded?.();
  else if (out.message) {
    console.error('[image]', out.message);
    _uploadContext?.onError?.(out.message);
  }
  return out;
}

/**
 * The same pipeline for a clipped page's pictures, which report their own
 * outcome: no toast, and the reason a picture was not stored comes back. A
 * stranger's picture is always decoded and drawn again, whatever the space
 * saver says, so bytes that only claim to be a picture are refused.
 * `reserved` is what this clip stored already: an upload counts against the
 * quota only once it reaches the server, so the gate adds it here.
 */
export async function storePictureQuietly(
  file: File,
  reserved: number,
): Promise<{ uuid: string; stored: number; bytes?: number; mimeType?: string } | { failure: 'storage' | 'failed' }> {
  const opts = currentImageOptions();
  const out = await runPicturePipeline(file, { ...opts, fitBox: opts.fitBox ?? IMAGE_FIT_PX, redraw: true }, undefined, reserved);
  return 'uuid' in out
    ? { uuid: out.uuid, stored: estimateBlobBytes(out.bytes), bytes: out.bytes, mimeType: out.mime }
    : { failure: out.failure };
}

type PipelineOutcome =
  | { uuid: string; name: string; bytes: number; mime: string }
  | { failure: 'storage' | 'failed'; message?: string; refused?: boolean };

async function runPicturePipeline(file: File, opts: ImageOptions, onAccepted?: () => void, reserved = 0): Promise<PipelineOutcome> {
  if (!_uploadContext) {
    console.error('[image] No upload context - auth not ready?');
    return { failure: 'failed' };
  }

  // Pre-flight quota check.
  const q0 = _uploadContext.getQuota?.();
  if (q0 && q0.usedBytes + reserved >= q0.maxBytes) return { failure: 'storage' };

  // The per-file tier cap applies only to a picture stored as it arrived:
  // a space-saved image is a few hundred kilobytes whatever came in, and
  // the module's own ceiling guards that path.
  if (opts.fitBox === null) {
    const maxBytes = _uploadContext.getQuota?.()?.maxBytes ?? 0;
    const v = validateAttachment(file, _uploadContext.isPro, maxBytes > PRO_BASE_STORAGE_BYTES);
    if (!v.ok) return { failure: 'failed', message: v.error, refused: true };
  }

  onAccepted?.();

  const result = await processImage(file, opts);
  if (!result.ok) return { failure: 'failed', message: result.error, refused: true };

  // Quota gate with the INCOMING file counted, using the exact bytes about
  // to be stored (shrunk, stripped or kept, whichever the switches chose)
  // so a large paste into a nearly-full account is refused here instead
  // of by the server after a wasted upload. The early gate above only
  // catches accounts already at 100%.
  const q1 = _uploadContext.getQuota?.();
  if (q1 && q1.usedBytes + reserved + estimateBlobBytes(result.image.data.length) > q1.maxBytes) return { failure: 'storage' };

  try {
    const uuid = await _uploadContext.imageStore.uploadImage(result.image.data);
    return { uuid, name: result.image.name, bytes: result.image.data.length, mime: result.image.mime };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (msg.includes('Quota exceeded')) return { failure: 'storage' };
    return { failure: 'failed', message: i18n.t('media:attachment.uploadFailed', { message: msg }) };
  }
}

const photoGpsHandlers = new WeakMap<EditorView, (gps: { lat: number; lng: number }) => void>();

/** Register a per-editor callback invoked when an uploaded photo carries EXIF GPS (read on-device before stripping). */
export function registerPhotoGpsHandler(
  view: EditorView,
  handler: ((gps: { lat: number; lng: number }) => void) | null,
): void {
  if (handler) photoGpsHandlers.set(view, handler);
  else photoGpsHandlers.delete(view);
}

async function handleImageUpload(
  file: File,
  view: EditorView,
  pos: number,
): Promise<string | null> {
  // A Markdown folder note keeps its pictures as files beside it, never in
  // the encrypted store. The guard sits on the upload itself, so every door
  // into it is covered. Spec: docs/internal/specs/paste-pictures.md (section 3.3)
  if (plaintextViews.has(view)) return null;
  // Read EXIF GPS on-device BEFORE processImage strips metadata, when the
  // user's "Suggest note location from photos" setting is enabled.
  let detectedGps: { lat: number; lng: number } | null = null;
  if (shouldSuggestPhotoLocation() && photoGpsHandlers.has(view)) {
    try {
      const [{ extractExifGps }, buf] = await Promise.all([
        import('./exifGps'),
        file.arrayBuffer(),
      ]);
      detectedGps = extractExifGps(new Uint8Array(buf));
    } catch {
      detectedGps = null;
    }
  }
  // The placeholder tells the user something is happening while the
  // picture is decoded and encrypted, so it is drawn from inside the
  // pipeline and taken down again however the pipeline ends.
  let placeholderId = '';
  const stored = await storePicture(file, currentImageOptions(), () => {
    placeholderId = addPlaceholder(view, pos, file.name);
  });
  const placeholderPos = placeholderId ? findPlaceholderPos(view, placeholderId) : null;
  if (placeholderId) removePlaceholder(view, placeholderId);
  if (!stored) return null;
  const src = `${IMAGE_URI_PREFIX}${stored.uuid}`;
  const placed = placeImage(view, src, stored.name, placeholderPos ?? view.state.selection.to);
  if (placed && detectedGps && !view.isDestroyed) {
    photoGpsHandlers.get(view)?.(detectedGps);
  }
  return placed ? src : null;
}

/**
 * Put a picture node at `targetPos`, by the rules every picture insert uses:
 * an empty paragraph is replaced rather than left above it, a table cell
 * keeps the picture inside the cell, and anywhere else it goes after the
 * current block. Says whether it placed one.
 */
function placeImage(view: EditorView, src: string, alt: string, targetPos: number): boolean {
  // An upload ends after an await, by which time the note may have turned
  // read-only or closed. Nothing is placed then; a picture stored for it is
  // named by no note, and the orphan reconcile (imageGC.ts) reclaims it.
  if (!view.editable || view.isDestroyed) return false;
  const { schema, doc } = view.state;
  const imageNode = schema.nodes['image'];
  if (!imageNode) return false;
  const node = imageNode.create({ src, alt });

  const $pos = doc.resolve(Math.min(targetPos, doc.content.size));

  // If the cursor is inside an empty paragraph, replace it with the
  // image so we don't leave a stray blank line above.
  const parentNode = $pos.parent;
  if (
    parentNode.type.name === 'paragraph' &&
    parentNode.content.size === 0 &&
    $pos.depth > 0
  ) {
    const start = $pos.before($pos.depth);
    const end = $pos.after($pos.depth);
    const tr = view.state.tr.replaceWith(start, end, node);
    view.dispatch(tr.scrollIntoView());
  } else if (
    parentNode.type.name === 'tableCell' ||
    parentNode.type.name === 'tableHeader'
  ) {
    // A block node (e.g. an existing image) is selected directly inside a
    // table cell, so $pos.parent is the cell itself. $pos.after($pos.depth)
    // would resolve to a position *after the cell*, where a block node is
    // illegal - ProseMirror then fabricates stray cells/rows/tables to fit
    // it. Insert the new image as a sibling inside the same cell instead. (#146)
    const insertAt = $pos.nodeAfter ? $pos.pos + $pos.nodeAfter.nodeSize : $pos.pos;
    const tr = view.state.tr.insert(insertAt, node);
    view.dispatch(tr.scrollIntoView());
  } else {
    // Insert after the current block.
    const insertAfter = $pos.depth > 0 ? $pos.after($pos.depth) : $pos.pos;
    const tr = view.state.tr.insert(insertAfter, node);
    view.dispatch(tr.scrollIntoView());
  }
  return true;
}

/**
 * Show a picture that is already stored, at the caret. Nothing is uploaded:
 * the note points at the same blob the Files pillar holds, and the garbage
 * collector keeps a blob while any note still names it (imageGC.ts,
 * findRefsInOtherNotes). Issue #330.
 */
export function insertPictureRef(view: EditorView, ref: MediaRef): void {
  placeImage(view, ref.src, ref.name, view.state.selection.to);
  view.focus();
}

/**
 * Public entry point for the toolbar file picker. Same pipeline as
 * paste/drop - process, encrypt, upload, insert. Gives the placed picture's
 * `src`, or null when none was placed.
 */
export async function triggerImageUpload(
  file: File,
  view: EditorView,
  pos: number,
): Promise<string | null> {
  return handleImageUpload(file, view, pos);
}

// ------------------------------------------------------------------
// Helpers
// ------------------------------------------------------------------

/** Image extensions for fallback detection when file.type is empty (mobile). */
const IMAGE_EXTENSIONS = new Set([
  'jpg', 'jpeg', 'png', 'webp', 'gif', 'bmp', 'tiff', 'tif', 'heic', 'heif',
]);

/**
 * Check if a File looks like an image. On mobile browsers, file.type is
 * often empty even for photos picked from the gallery - fall back to
 * extension check.
 */
function looksLikeImage(file: File): boolean {
  if (file.type.startsWith('image/')) return true;
  if (!file.type && file.name) {
    const ext = file.name.split('.').pop()?.toLowerCase() ?? '';
    return IMAGE_EXTENSIONS.has(ext);
  }
  return false;
}

// ------------------------------------------------------------------
// Pictures inside pasted HTML
// ------------------------------------------------------------------
//
// A paste or a drop of HTML runs `sanitizePastedHtml` first. A picture whose
// bytes are already on the device (`data:`, `blob:`) or, in the Apple apps,
// in the web archive Safari put on the pasteboard, becomes a pending picture:
// the tag points at `pn:pending/<id>` and its real source waits here. As soon
// as the slice is in the document, `appendTransaction` swaps each pending node
// for an upload placeholder at the same place, so no save ever sees one, and
// the plugin view fills each placeholder. Every other foreign picture is
// removed and counted, and the reader gets one notice per paste.
//
// `https:` pictures are never fetched: the page policy (`connect-src`) keeps
// the page on our own hosts, and that wall is the point.
// Spec: docs/internal/specs/paste-pictures.md (section 3)

const PENDING_PREFIX = 'pn:pending/';

/** Pictures above this count in one paste are left out. */
const MAX_PICTURES_PER_PASTE = 30;

/** The Apple apps can read Safari's web archive from the pasteboard. */
const READS_WEB_ARCHIVE = __PN_BUILD_PLATFORM__ === 'darwin' || __PN_BUILD_PLATFORM__ === 'ios';

/** What one paste brought in: pictures still on their way, and pictures left out. */
type PasteReport = { open: number; leftOut: number; settled: boolean };

type PendingSource = {
  src: string;
  alt: string;
  /** Every address in the tag's `srcset`: Safari's archive holds the one it loaded. */
  srcset: string[];
  viaArchive: boolean;
  report: PasteReport;
};

const pendingSources = new Map<string, PendingSource>();
/** The report of the last HTML the editor sanitized, until a handler settles it. */
let lastReport: PasteReport | null = null;

/**
 * The stored picture an object URL of this tab shows, as a `pn:img/` or
 * `pn:file/` ref, or null. The browser's "Copy image" names that URL in the
 * clipboard HTML, and this turns it back into the picture we already hold
 * instead of a second copy. Spec: docs/internal/specs/picture-copy-reuse.md
 */
function refForObjectUrl(url: string): string | null {
  if (!url.startsWith('blob:')) return null;
  for (const [uuid, cached] of blobUrlCache) if (cached === url) return `${IMAGE_URI_PREFIX}${uuid}`;
  const file = attachmentIdForUrl(url);
  return file ? `${FILE_REF_PREFIX}${file}` : null;
}

/**
 * Whether a right click inside this selection keeps the browser's own menu:
 * a selected picture does, so "Copy image" and "Save image" stay where the
 * platform puts them. One click selects a picture whole, so without this the
 * next right click lands inside a selection and gets the text menu (#488).
 */
export function isPictureSelection(sel: Selection): boolean {
  return sel instanceof NodeSelection && sel.node.type.name === 'image';
}

/** The `<img>` our Copy image writes beside the PNG. `data-pn-src` is what a
 *  paste in this app recognises (`htmlBeatsFiles`) and the sanitizer keeps, so
 *  the paste reuses the stored picture. `src` is the PNG itself as a `data:`
 *  URL: Word and other office apps paste the HTML before the PNG, and an
 *  object URL only this page can read pasted there as a blank box (#719). */
export function pictureClipboardHtml(
  ref: string,
  src: string,
  alt: string,
  caption?: string,
  linkHref?: string,
  linkTitle?: string,
  captionAlign?: CaptionAlign,
): string {
  const img = document.createElement('img');
  img.setAttribute('src', src);
  img.setAttribute(IMAGE_REF_ATTR, ref);
  if (alt) img.setAttribute('alt', alt);
  if (caption) img.setAttribute('data-caption', caption);
  if (caption && (captionAlign === 'center' || captionAlign === 'right')) {
    img.setAttribute('data-caption-align', captionAlign);
  }
  if (linkHref) img.setAttribute('data-link-href', linkHref);
  if (linkHref && linkTitle) img.setAttribute('data-link-title', linkTitle);
  return img.outerHTML;
}

/** The picture as PNG, the one picture type every clipboard accepts. */
async function pictureAsPng(url: string): Promise<Blob> {
  const img = new Image();
  img.src = url;
  await img.decode();
  const canvas = document.createElement('canvas');
  canvas.width = img.naturalWidth;
  canvas.height = img.naturalHeight;
  canvas.getContext('2d')!.drawImage(img, 0, 0);
  return new Promise((resolve, reject) => {
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('png encode failed'))), 'image/png');
  });
}

/**
 * Puts a shown picture on the clipboard: a PNG for other apps and the HTML of
 * `pictureClipboardHtml` for this one. The PNG goes in as a promise, so the
 * write starts inside the click while the picture is still being encoded.
 * Resolves false when the platform has no picture clipboard or refuses it.
 */
export async function copyPictureToClipboard(
  ref: string,
  url: string,
  alt: string,
  caption?: string,
  linkHref?: string,
  linkTitle?: string,
  captionAlign?: CaptionAlign,
): Promise<boolean> {
  if (typeof ClipboardItem === 'undefined' || !navigator.clipboard?.write) return false;
  const png = pictureAsPng(url);
  const html = png.then((blob) => new Promise<Blob>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(new Blob([pictureClipboardHtml(ref, String(reader.result), alt, caption, linkHref, linkTitle, captionAlign)], { type: 'text/html' }));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  }));
  try {
    await navigator.clipboard.write([new ClipboardItem({ 'image/png': png, 'text/html': html })]);
    return true;
  } catch {
    return false;
  }
}

/**
 * Elements that still put something on the page with no text of their own.
 * An ancestor holding one of these is NOT empty once an image leaves it -
 * `<br>` above all, which is how a deliberately blank line arrives.
 */
const CONTENT_TAGS = 'br,hr,img,svg,video,audio,iframe,input,table';

/** True when nothing visible is left in `el` after an image was removed from it. */
function isEmptyAfterStrip(el: Element): boolean {
  return el.textContent.trim() === '' && el.querySelector(CONTENT_TAGS) === null;
}

/** Remove a picture and every wrapper it leaves empty (#204). */
function removeWithEmptyWrappers(img: Element, body: HTMLElement): void {
  let parent = img.parentElement;
  img.remove();
  while (parent && parent !== body && isEmptyAfterStrip(parent)) {
    const next: HTMLElement | null = parent.parentElement;
    parent.remove();
    parent = next;
  }
}

/** Wrappers a picture may be lifted out of. A table cell, a list item or a
 *  quote is structure: lifting through one would move the picture out of it. */
const DISPOSABLE_WRAPPERS = new Set(['P', 'A', 'SPAN', 'DIV', 'FIGURE', 'PICTURE', 'CENTER', 'FONT', 'B', 'I', 'U', 'EM', 'STRONG']);

/** Lift a picture out of wrappers that hold nothing else, so taking it out of
 *  the document later leaves no empty paragraph behind (#204). */
function hoistOutOfEmptyWrappers(img: Element, body: HTMLElement): void {
  let parent = img.parentElement;
  while (parent && parent !== body && DISPOSABLE_WRAPPERS.has(parent.tagName) && parent.textContent.trim() === '' && parent.querySelectorAll(CONTENT_TAGS).length === 1) {
    parent.replaceWith(img);
    parent = img.parentElement;
  }
}

/** A 1 by 1 tag is a tracking pixel, not a picture anybody saw. */
function isTrackingPixel(img: Element): boolean {
  return img.getAttribute('width') === '1' || img.getAttribute('height') === '1'
    || img.getAttribute('width') === '0' || img.getAttribute('height') === '0';
}

function srcsetUrls(img: Element, base: string): string[] {
  const set = img.getAttribute('srcset');
  if (!set) return [];
  return set.split(',').flatMap((part) => {
    const url = part.trim().split(/\s+/)[0];
    if (!url) return [];
    try { return [new URL(url, base).href]; } catch { return []; }
  });
}

type SanitizeOptions = {
  /** This editor may store pictures in the encrypted store. False in a
   *  Markdown folder note, where every foreign picture is removed. */
  store?: boolean;
  /** Keep the report of this call for the paste handlers. */
  report?: boolean;
  /** Take `https:` pictures from Safari's web archive. Defaults to the build. */
  archive?: boolean;
  /** Our own object URL to its ref. Tests pass a fake. */
  lookup?: (url: string) => string | null;
};

/**
 * Sort the `<img>` tags of pasted HTML. Ours stay. With `store` on, our own
 * object URL becomes its stored ref (#317), and a picture whose bytes the app
 * can reach without the network becomes a pending picture. Everything else is
 * removed, along with any wrapper it leaves behind empty.
 *
 * Removing the tag alone is not enough, and that is GitHub #204: an image
 * that was the only thing in its block leaves `<p></p>` behind, ProseMirror
 * reads that as an empty paragraph, and ParagraphWithMarkdown then writes it
 * to the note as `&nbsp;`. Web content wraps images in links
 * (`<p><a><img></a></p>`), so the walk goes up through every ancestor the
 * removal empties. Elements carrying `<br>` are left alone, so a blank line
 * the user actually copied is never eaten.
 *
 * Pastes with no image to sort return the original string untouched, which
 * keeps every other paste byte-identical.
 *
 * Spec: GitHub #67, #204, #239; docs/internal/specs/paste-pictures.md (section 3.2)
 */
export function sanitizePastedHtml(html: string, opts: SanitizeOptions = {}): string {
  if (opts.report) {
    // A source still here was never claimed by a placeholder: its paste went
    // another way (an attachment, a refused fit). Drop it, `data:` text and
    // all, so nothing stale can be matched later.
    pendingSources.clear();
    lastReport = null;
  }
  if (!/<img/i.test(html)) return html;
  const lookup = opts.lookup ?? refForObjectUrl;
  const archive = opts.archive ?? READS_WEB_ARCHIVE;
  const doc = new DOMParser().parseFromString(html, 'text/html');
  const report: PasteReport = { open: 0, leftOut: 0, settled: false };
  let changed = false;

  for (const img of Array.from(doc.querySelectorAll('img'))) {
    // Either carrier counts as ours: markdown-it hands us the ref in `src`,
    // while the clipboard carries it in the data attribute renderHTML wrote
    // (its `src` is the placeholder GIF). Fix: GitHub #239
    const ref = img.getAttribute(IMAGE_REF_ATTR) ?? img.getAttribute('src') ?? '';
    if (isBlobRef(ref)) continue;
    // A root-relative path is ours too: the starter notes ship their pictures
    // that way. A copy from a web page never looks like this, because
    // browsers absolutize every src on the way to the clipboard.
    if (ref.startsWith('/') && !ref.startsWith('//')) continue;

    if (opts.store) {
      const own = lookup(ref);
      if (own) {
        img.setAttribute(IMAGE_REF_ATTR, own);
        changed = true;
        continue;
      }
      const local = ref.startsWith('data:') || ref.startsWith('blob:');
      const viaArchive = !local && archive && /^https?:\/\//i.test(ref);
      if ((local || viaArchive) && !isTrackingPixel(img) && report.open < MAX_PICTURES_PER_PASTE) {
        // Unguessable, so a `pn:pending/` written into a body by hand claims nothing.
        const id = crypto.randomUUID();
        pendingSources.set(id, {
          src: ref,
          alt: img.getAttribute('alt') ?? '',
          srcset: viaArchive ? srcsetUrls(img, ref) : [],
          viaArchive,
          report,
        });
        report.open += 1;
        img.setAttribute('src', `${PENDING_PREFIX}${id}`);
        img.removeAttribute('srcset');
        hoistOutOfEmptyWrappers(img, doc.body);
        changed = true;
        continue;
      }
    }

    if (!isTrackingPixel(img)) report.leftOut += 1;
    removeWithEmptyWrappers(img, doc.body);
    changed = true;
  }

  if (opts.report && (report.open > 0 || report.leftOut > 0)) lastReport = report;
  return changed ? doc.body.innerHTML : html;
}

/** Tell the reader once, when every picture of a paste has settled. */
function settleReport(report: PasteReport): void {
  if (report.settled || report.open > 0) return;
  report.settled = true;
  if (report.leftOut > 0) _uploadContext?.onNotice?.(i18n.t('media:image.picturesLeftOut'));
}

/** The paste went another way (picture files): its HTML pictures are moot. */
function dropLastReport(): void {
  const report = lastReport;
  lastReport = null;
  if (!report) return;
  report.settled = true;
  for (const [id, source] of pendingSources) if (source.report === report) pendingSources.delete(id);
}

/** The HTML path pastes: settle the report now if nothing is still coming. */
function releaseLastReport(): void {
  const report = lastReport;
  lastReport = null;
  if (report) settleReport(report);
}

/**
 * Whether the HTML of a clipboard that also holds picture files should paste
 * instead of the files: it names a picture we already hold (#317), or it
 * carries text, which a picture of the selection would lose.
 */
function htmlBeatsFiles(html: string): boolean {
  const doc = new DOMParser().parseFromString(html, 'text/html');
  const ours = (img: Element) => isBlobRef(img.getAttribute(IMAGE_REF_ATTR) ?? '') || refForObjectUrl(img.getAttribute('src') ?? '');
  if (Array.from(doc.querySelectorAll('img')).some(ours)) return true;
  return doc.body.textContent.trim() !== '';
}

function imageFilesOf(items: DataTransferItemList | undefined): File[] {
  const files: File[] = [];
  for (const item of Array.from(items ?? [])) {
    if (item.type.startsWith('image/')) {
      const file = item.getAsFile();
      if (file) files.push(file);
    }
  }
  return files;
}

/** One picture of Safari's web archive, as the native command returns it. */
type ArchivePicture = { url: string; mime: string; data: string };

async function readPasteboardPictures(): Promise<ArchivePicture[]> {
  try {
    const { invoke } = await import('@tauri-apps/api/core');
    return await invoke<ArchivePicture[]>('pasteboard_pictures');
  } catch {
    return [];
  }
}

function fileName(src: string, mime: string): string {
  const ext = mime.split('/')[1]?.replace('jpeg', 'jpg').replace('svg+xml', 'svg') ?? 'png';
  try {
    const last = new URL(src, location.origin).pathname.split('/').pop() ?? '';
    if (/\.[a-z0-9]{2,5}$/i.test(last)) return decodeURIComponent(last);
  } catch { /* not a URL with a path */ }
  return `pasted-image.${ext}`;
}

/** The bytes of a picture this page can read by itself, or null: a `data:`
 *  or `blob:` one, or a path the app serves, named after its file. */
export async function fetchLocalPicture(src: string): Promise<File | null> {
  if (!allowedImageSource(src)) return null;
  try {
    const res = await fetch(src);
    if (!res.ok) return null;
    const blob = await res.blob();
    if (!blob.type.startsWith('image/')) return null;
    return new File([blob], fileName(src, blob.type), { type: blob.type });
  } catch {
    return null;
  }
}

function archiveFile(picture: ArchivePicture): File | null {
  if (!picture.mime.startsWith('image/')) return null;
  try {
    const raw = atob(picture.data);
    const bytes = new Uint8Array(raw.length);
    for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
    return new File([bytes], fileName(picture.url, picture.mime), { type: picture.mime });
  } catch {
    return null;
  }
}

/** False for a picture under 2 by 2 pixels: a page that loads its pictures
 *  late puts a 1 by 1 GIF in `src`. Only a small file is decoded here, so a
 *  large one reaches the upload checks before any decoder. A format the
 *  browser cannot draw passes. */
async function bigEnough(file: File): Promise<boolean> {
  if (file.size > 4096) return true;
  try {
    const bitmap = await createImageBitmap(file);
    const ok = bitmap.width >= 2 && bitmap.height >= 2;
    bitmap.close();
    return ok;
  } catch {
    return true;
  }
}

/** Editors that must never store a picture: Markdown folder notes. */
const plaintextViews = new WeakSet<EditorView>();

/** Note title lookup per editor view, used to name pasted clipboard images. */
const viewNoteTitle = new WeakMap<EditorView, () => string>();

/** Names reserved by in-flight pastes in a view before their nodes land in the doc. */
const inFlightImageNames = new WeakMap<EditorView, Set<string>>();

function extFromImageMime(mime: string): string {
  const sub = mime.split('/')[1]?.toLowerCase() ?? '';
  if (!sub) return 'png';
  if (sub === 'jpeg') return 'jpg';
  if (sub === 'svg+xml') return 'svg';
  return sub.replace(/[^a-z0-9]/g, '') || 'png';
}

/**
 * Replace a generic clipboard image name (`image.png`, `blob`, `pasted-image.png`,
 * empty) with `<note_title>_<n>.<ext>`, reserving the number across concurrent
 * pastes in the same view until the node is placed or the upload finishes.
 * Files that already carry a real name keep it unchanged.
 */
function reservePastedImageFile(view: EditorView, file: File): { file: File; release: () => void } {
  if (!isGenericClipboardImageName(file.name)) return { file, release: () => {} };
  const used: string[] = [];
  view.state.doc.descendants((node) => {
    if (node.type.name === 'image' && typeof node.attrs['alt'] === 'string' && node.attrs['alt']) {
      used.push(node.attrs['alt']);
    }
  });
  let pending = inFlightImageNames.get(view);
  if (pending) {
    for (const name of pending) used.push(name);
  }
  const ext = splitFileName(file.name).ext || extFromImageMime(file.type);
  const nextName = nextPastedImageName(viewNoteTitle.get(view)?.() ?? '', ext, used);
  if (!pending) {
    pending = new Set<string>();
    inFlightImageNames.set(view, pending);
  }
  pending.add(nextName);
  const renamed = new File([file], nextName, { type: file.type, lastModified: file.lastModified });
  return {
    file: renamed,
    release: () => {
      pending.delete(nextName);
    },
  };
}

type PendingItem = { id: string; source: PendingSource };

/** Fill the placeholders of one batch, in document order. */
async function resolvePending(view: EditorView, items: PendingItem[]): Promise<void> {
  const archiveItems = items.filter((item) => item.source.viaArchive);
  const archive = archiveItems.length > 0 ? await readPasteboardPictures() : [];

  for (const { id, source } of items) {
    let file: File | null = null;
    if (source.viaArchive) {
      const want = [source.src, ...source.srcset];
      // Only a matching address counts. The archive is the last Safari copy,
      // and a drop carries its own pasteboard, so an order match could place
      // a picture from another copy. WebKit stores one resource per address,
      // so a picture shown twice matches the same entry twice; the upload's
      // content hash then keeps one stored copy.
      const match = archive.find((p) => want.includes(p.url));
      if (match) file = archiveFile(match);
    } else {
      file = await fetchLocalPicture(source.src);
    }

    let counted = true;
    if (file && !(await bigEnough(file))) {
      file = null;
      counted = false;
    }

    let stored: { uuid: string; name: string } | null = null;
    let release = () => {};
    try {
      if (file && !view.isDestroyed && !plaintextViews.has(view)) {
        const named = !source.alt ? reservePastedImageFile(view, file) : { file, release };
        release = named.release;
        stored = await storePicture(named.file, currentImageOptions());
        // storePicture already told the reader why it refused.
        counted = false;
      }
      if (!view.isDestroyed) {
        const pos = findPlaceholderPos(view, id);
        removePlaceholder(view, id);
        if (stored && pos !== null) {
          placeAtPlaceholder(view, `${IMAGE_URI_PREFIX}${stored.uuid}`, source.alt || stored.name, pos);
        }
      }
    } finally {
      release();
    }
    if (!stored && counted) source.report.leftOut += 1;
    source.report.open -= 1;
    settleReport(source.report);
  }
}

/**
 * Put a pasted picture exactly where its pending node was. That position sits
 * between two blocks, inside a table cell or a list item as often as at the
 * top level, so the caret rules of `placeImage` (after the current block)
 * would move it. A position that later edits pushed into text falls back to
 * those rules.
 */
function placeAtPlaceholder(view: EditorView, src: string, alt: string, pos: number): void {
  // Read-only since the paste: see placeImage.
  if (!view.editable) return;
  const { schema, doc } = view.state;
  const imageNode = schema.nodes['image'];
  if (!imageNode) return;
  const at = Math.min(pos, doc.content.size);
  const $pos = doc.resolve(at);
  if ($pos.parent.inlineContent) {
    placeImage(view, src, alt, at);
    return;
  }
  view.dispatch(view.state.tr.insert(at, imageNode.create({ src, alt })));
}

/** True when a transaction inserts content that holds a pending picture. */
function insertsPending(tr: Transaction): boolean {
  if (!tr.docChanged) return false;
  return tr.steps.some((step) => {
    const slice = (step as { slice?: Slice }).slice;
    if (!slice) return false;
    let hit = false;
    slice.content.descendants((node) => {
      if (hit) return false;
      if (node.type.name === 'image' && String(node.attrs['src'] ?? '').startsWith(PENDING_PREFIX)) hit = true;
      return !hit;
    });
    return hit;
  });
}

// ------------------------------------------------------------------
// ProseMirror plugin for paste/drop interception
// ------------------------------------------------------------------

const imageUploadPluginKey = new PluginKey('imageUpload');

type PlaceholderMeta =
  | { type: 'add'; id: string; pos: number; fileName: string }
  | { type: 'addPending'; items: { id: string; pos: number; fileName: string; source: PendingSource }[] }
  | { type: 'remove'; id: string };

function createPlaceholderWidget(fileName: string): HTMLElement {
  const el = document.createElement('div');
  el.className = 'image-upload-placeholder';
  el.setAttribute('style', [
    'display:flex', 'align-items:center', 'gap:8px',
    'padding:12px 16px', 'margin:4px 0',
    'border-radius:8px', 'font-size:14px',
    'background:var(--color-surface-2,#f5f5f5)',
    'color:var(--color-text-secondary,#888)',
    'border:1px dashed var(--color-border,#ddd)',
  ].join(';'));
  // Spinner
  const spinner = document.createElement('div');
  spinner.setAttribute('style', [
    'width:18px', 'height:18px', 'flex-shrink:0',
    'border:2px solid currentColor', 'border-top-color:transparent',
    'border-radius:50%', 'animation:pn-spin 0.8s linear infinite',
  ].join(';'));
  el.appendChild(spinner);
  // Label
  const label = document.createElement('span');
  const name = fileName.length > 30 ? fileName.slice(0, 27) + '...' : fileName;
  label.textContent = i18n.t('media:image.uploading', { name });
  el.appendChild(label);
  return el;
}

function createImageUploadPlugin(plaintextOnly: boolean, getNoteTitle?: () => string) {
  return new Plugin({
    key: imageUploadPluginKey,

    state: {
      init() {
        return DecorationSet.empty;
      },
      apply(tr, decoSet) {
        // Map existing decorations through document changes.
        decoSet = decoSet.map(tr.mapping, tr.doc);
        const meta = tr.getMeta(imageUploadPluginKey) as PlaceholderMeta | undefined;
        if (!meta) return decoSet;
        if (meta.type === 'add') {
          const widget = Decoration.widget(meta.pos, createPlaceholderWidget(meta.fileName), {
            id: meta.id,
            side: 1,
          });
          return decoSet.add(tr.doc, [widget]);
        }
        if (meta.type === 'addPending') {
          return decoSet.add(tr.doc, meta.items.map((item) =>
            Decoration.widget(item.pos, createPlaceholderWidget(item.fileName), {
              id: item.id,
              side: 1,
              pending: item.source,
            })));
        }
        if (meta.type === 'remove') {
          const toRemove = decoSet.find(undefined, undefined, (spec) => spec.id === meta.id);
          if (toRemove.length) return decoSet.remove(toRemove);
        }
        return decoSet;
      },
    },

    // Swap every pending picture a paste or a drop inserted for an upload
    // placeholder at the same place, in the same dispatch, so the view never
    // draws one and no save ever sees one. It keys on the inserted content,
    // not on a paste meta, because a drop runs the same sanitizer.
    appendTransaction(transactions, _oldState, state) {
      if (!transactions.some(insertsPending)) return null;
      const found: { pos: number; node: ProseMirrorNode }[] = [];
      state.doc.descendants((node, pos) => {
        if (node.type.name === 'image' && String(node.attrs['src'] ?? '').startsWith(PENDING_PREFIX)) {
          found.push({ pos, node });
        }
      });
      if (found.length === 0) return null;
      const tr = state.tr;
      const marks: { after: number; pos: number; id: string; source: PendingSource | undefined }[] = [];
      for (let i = found.length - 1; i >= 0; i--) {
        const { pos, node } = found[i]!;
        tr.delete(pos, pos + node.nodeSize);
        const id = String(node.attrs['src']).slice(PENDING_PREFIX.length);
        const source = pendingSources.get(id);
        pendingSources.delete(id);
        marks.push({ after: tr.steps.length, pos, id, source });
      }
      const items: { id: string; pos: number; fileName: string; source: PendingSource }[] = [];
      for (const mark of marks.reverse()) {
        if (!mark.source) continue;
        items.push({
          id: `upload-${++_placeholderId}`,
          pos: tr.mapping.slice(mark.after).map(mark.pos),
          fileName: mark.source.alt || fileName(mark.source.src, 'image/png'),
          source: mark.source,
        });
      }
      if (items.length > 0) tr.setMeta(imageUploadPluginKey, { type: 'addPending', items } satisfies PlaceholderMeta);
      return tr;
    },

    view(editorView) {
      if (plaintextOnly) plaintextViews.add(editorView);
      if (getNoteTitle) viewNoteTitle.set(editorView, getNoteTitle);
      const started = new Set<string>();
      return {
        update(view) {
          const decos = imageUploadPluginKey.getState(view.state) as DecorationSet | undefined;
          const fresh = decos?.find(undefined, undefined, (spec) => !!spec.pending && !started.has(spec.id)) ?? [];
          if (fresh.length === 0) return;
          const items = fresh
            .sort((a, b) => a.from - b.from)
            .map((deco) => ({ id: deco.spec.id as string, source: deco.spec.pending as PendingSource }));
          for (const item of items) started.add(item.id);
          void resolvePending(view, items).finally(() => {
            for (const item of items) started.delete(item.id);
          });
        },
      };
    },

    props: {
      decorations(state) {
        return imageUploadPluginKey.getState(state) as DecorationSet;
      },

      handleDrop(view, event) {
        if (!event.dataTransfer?.files?.length) {
          releaseLastReport();
          return false;
        }
        const files = Array.from(event.dataTransfer.files).filter((f) =>
          looksLikeImage(f),
        );
        if (files.length === 0) return false;
        if (plaintextViews.has(view)) return false;
        dropLastReport();

        event.preventDefault();
        const pos = view.posAtCoords({
          left: event.clientX,
          top: event.clientY,
        });
        const insertPos = pos?.pos ?? view.state.selection.from;

        for (const file of files) {
          void handleImageUpload(file, view, insertPos);
        }
        return true;
      },

      // ProseMirror has already run the sanitizer when this is called, so its
      // report of the HTML pictures is in `lastReport`. Picture files win only
      // when the HTML holds nothing but the picture: Chrome's "Copy image"
      // writes an `<img>` beside the PNG, while an app that adds a picture of
      // the whole selection also writes its text, which a picture would lose.
      handlePaste(view, event) {
        const data = event.clipboardData;
        if (!data) return false;
        const html = data.getData('text/html');
        const files = imageFilesOf(data.items);
        if (files.length > 0 && !(html && htmlBeatsFiles(html)) && !plaintextViews.has(view)) {
          dropLastReport();
          event.preventDefault();
          const pos = view.state.selection.from;
          for (const file of files) {
            const named = reservePastedImageFile(view, file);
            void handleImageUpload(named.file, view, pos).finally(named.release);
          }
          return true;
        }
        releaseLastReport();
        return false;
      },
    },
  });
}

// ------------------------------------------------------------------
// TipTap Extension
// ------------------------------------------------------------------

export const EncryptedImage = Node.create<{ plaintextOnly: boolean; getNoteTitle?: () => string; onEditLink?: () => void }>({
  name: 'image',
  group: 'block',
  atom: true,
  draggable: true,

  addAttributes() {
    return {
      src: {
        default: null,
        // renderHTML below swaps our `pn:img/<uuid>` ref out of `src` for a
        // placeholder, so `src` alone cannot be trusted to round-trip. Read
        // the ref back from the attribute that kept it. Fix: GitHub #239
        parseHTML: (el: HTMLElement) =>
          el.getAttribute(IMAGE_REF_ATTR) || el.getAttribute('src'),
      },
      alt: { default: null },
      title: {
        default: null,
        parseHTML: (el: HTMLElement) => el.getAttribute('data-caption') || el.getAttribute('title') || null,
        renderHTML: (attrs: Record<string, unknown>) =>
          attrs['title'] ? { 'data-caption': String(attrs['title']) } : {},
      },
      captionAlign: {
        default: null,
        parseHTML: (el: HTMLElement) => {
          const v = el.getAttribute('data-caption-align');
          return v === 'center' || v === 'right' ? v : null;
        },
        renderHTML: (attrs: Record<string, unknown>) => {
          const v = attrs['captionAlign'];
          return attrs['title'] && (v === 'center' || v === 'right') ? { 'data-caption-align': v } : {};
        },
      },
      linkHref: {
        default: null,
        parseHTML: (el: HTMLElement) => {
          const direct = el.getAttribute('data-link-href');
          if (direct) return safeImageLinkHref(direct);
          const parentLink = el.parentElement?.tagName === 'A' ? el.parentElement.getAttribute('href') : null;
          return safeImageLinkHref(parentLink);
        },
        renderHTML: (attrs: Record<string, unknown>) => {
          const href = safeImageLinkHref(typeof attrs['linkHref'] === 'string' ? attrs['linkHref'] : null);
          return href ? { 'data-link-href': href } : {};
        },
      },
      linkTitle: {
        default: null,
        parseHTML: (el: HTMLElement) => {
          const direct = el.getAttribute('data-link-title');
          if (direct) return direct;
          const parentLink = el.parentElement?.tagName === 'A' ? el.parentElement : null;
          return parentLink?.getAttribute('data-title') || parentLink?.getAttribute('title') || null;
        },
        renderHTML: (attrs: Record<string, unknown>) =>
          attrs['linkHref'] && attrs['linkTitle'] ? { 'data-link-title': String(attrs['linkTitle']) } : {},
      },
      width: {
        default: 100,
        parseHTML: (el: HTMLElement) => {
          // Parse from data attribute (set by our markdown-it plugin below)
          // or from inline style width percentage.
          const dataW = clampImageWidth(parseInt(el.getAttribute('data-width') ?? '', 10));
          if (dataW !== null) return dataW;
          const match = (el.getAttribute('style') || '').match(/width:\s*(\d+)%/);
          return (match && clampImageWidth(parseInt(match[1]!, 10))) ?? IMAGE_WIDTH_MAX;
        },
        renderHTML: (attrs: Record<string, unknown>) => {
          if (!attrs['width'] || attrs['width'] === 100) return {};
          return { 'data-width': String(attrs['width']) };
        },
      },
    };
  },

  parseHTML() {
    return [{ tag: 'img[src]' }];
  },

  renderHTML({ HTMLAttributes }: { HTMLAttributes: Record<string, string> }) {
    const attrs = mergeAttributes(HTMLAttributes);
    // Emit a transparent placeholder in the DOM so the browser never
    // tries to load the custom pn:img/ or pn:file/ scheme (which CSP blocks).
    // The React NodeView replaces this with the decrypted blob: URL.
    //
    // Keep the real ref in a data attribute on the way out. This is also
    // what the clipboard carries: copying an image serializes the node
    // through here, so with the ref only in `src` the clipboard held a
    // 1x1 GIF, sanitizePastedHtml threw it out as a foreign image, and
    // cut-and-paste inside a note silently did nothing (GitHub #239).
    //
    // The same for a source the picture rule refuses (a desktop asset
    // address that note text spells). The React view draws nothing for it,
    // but this rule also runs where there is no view: ProseMirror redraws
    // every node through it when the editor's content unmounts and its node
    // views are taken away, and it builds the element in the page's own
    // document, where an `<img>` asks for its `src` as soon as it is set.
    // So leaving a note asked for the address the open note had refused.
    // Test: tests/imageRenderRule.test.ts
    if (typeof attrs.src === 'string' && (isBlobRef(attrs.src) || !allowedImageSource(attrs.src))) {
      attrs[IMAGE_REF_ATTR] = attrs.src;
      attrs.src = 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7';
    }
    return ['img', attrs];
  },

  addNodeView() {
    return ReactNodeViewRenderer(EncryptedImageView as never, {
      stopEvent: ({ event }) => {
        const target = event.target as Element | null;
        if (target?.closest?.('[data-caption-editor]')) {
          return !/^(dragover|dragenter|dragleave|drop)$/.test(event.type);
        }
        return false;
      },
    });
  },

  addOptions() {
    // True in a Markdown folder note: no picture from a paste, a drop or the
    // toolbar may go to the encrypted store there.
    return { plaintextOnly: false, getNoteTitle: undefined, onEditLink: undefined };
  },

  addProseMirrorPlugins() {
    return [createImageUploadPlugin(this.options.plaintextOnly, this.options.getNoteTitle)];
  },

  addStorage() {
    return {
      markdown: {
        serialize(
          state: {
            write: (s: string) => void;
            esc: (s: string) => string;
            closeBlock: (n: unknown) => void;
          },
          node: {
            attrs: {
              src: string;
              alt: string;
              title: string;
              captionAlign?: string | null;
              width: number;
              textAlign?: string;
              linkHref?: string | null;
              linkTitle?: string | null;
            };
          },
        ) {
          // A pending picture is a paste on its way to the store, never part
          // of the note. The swap in appendTransaction removes it first; this
          // is the second wall.
          if ((node.attrs.src || '').startsWith(PENDING_PREFIX)) return;
          const alt = state.esc(node.attrs.alt || '');
          const src = state.esc(node.attrs.src || '');
          const cleanTitle = typeof node.attrs.title === 'string'
            ? node.attrs.title.replace(/[\r\n]+/g, ' ').trim()
            : '';
          const title = cleanTitle
            ? ` "${cleanTitle.replace(/[\\"]/g, '\\$&')}"`
            : '';
          // Append a `{width=N align=X}` suffix for anything that is not the
          // default, so size and alignment survive the markdown roundtrip.
          // Markdown-it turns it into <img data-width="N" style="text-align:X">
          // and the two parseHTML rules pick them back off (see the core rule
          // below). Alignment stays IN the markdown rather than taking the
          // raw-HTML escape hatch aligned prose needs: an image is one
          // self-contained token, so there is no inline content to lose, and
          // the export renderer keeps working on plain markdown.
          const attrs: string[] = [];
          if (node.attrs.width && node.attrs.width !== 100) attrs.push(`width=${node.attrs.width}`);
          const align = node.attrs.textAlign;
          if (align && align !== 'left') attrs.push(`align=${align}`);
          const capAlign = node.attrs.captionAlign;
          if (cleanTitle && (capAlign === 'center' || capAlign === 'right')) attrs.push(`caption-align=${capAlign}`);
          const suffix = attrs.length > 0 ? `{${attrs.join(' ')}}` : '';
          const imgMd = `![${alt}](${src}${title})`;
          const href = safeImageLinkHref(node.attrs.linkHref);
          if (href) {
            const cleanLinkTitle = typeof node.attrs.linkTitle === 'string'
              ? node.attrs.linkTitle.replace(/[\r\n]+/g, ' ').trim()
              : '';
            const lTitle = cleanLinkTitle ? ` "${cleanLinkTitle.replace(/[\\"]/g, '\\$&')}"` : '';
            state.write(`[${imgMd}](${href.replace(/[\\()"]/g, '\\$&')}${lTitle})${suffix}`);
          } else {
            state.write(`${imgMd}${suffix}`);
          }
          // closeBlock, NOT a trailing "\n" - see the same call in
          // EncryptedAttachment.tsx for what the bare newline cost. Two images
          // in a row hit it identically: consecutive lines became one paragraph
          // with a <br>, and the ghost <br>-paragraph left between them was two
          // lines of empty space that survived every reload.
          state.closeBlock(node);
        },
        parse: {
          // Register a markdown-it core rule that unwraps linked images
          // `[![alt](src "caption")](href "title")` into `data-link-href` /
          // `data-link-title` on the image token (#970) and extracts the `{...}`
          // attribute block (`width=N`, `align=X`) from the text token
          // immediately following an image token. Both are dropped from text
          // so the braces never show.
          setup(md: {
            core: {
              ruler: {
                push: (
                  name: string,
                  fn: (state: {
                    tokens: Array<{
                      type: string;
                      children: Array<{
                        type: string;
                        content: string;
                        attrGet: (k: string) => string | null;
                        attrSet: (k: string, v: string) => void;
                      }> | null;
                    }>;
                  }) => void,
                ) => void;
              };
            };
          }) {
            const applySuffix = (
              img: { attrSet: (k: string, v: string) => void },
              next: { type: string; content: string } | undefined,
            ) => {
              if (!next || next.type !== 'text') return;
              const block = next.content.match(/^\{([^}]*)\}/);
              if (!block) return;
              const width = block[1]!.match(/\bwidth=(\d+)\b/);
              const align = block[1]!.match(/(?:^|\s)align=(left|center|right|justify)\b/);
              const capAlign = block[1]!.match(/(?:^|\s)caption-align=(left|center|right)\b/);
              if (!width && !align && !capAlign) return;
              if (width) img.attrSet('data-width', width[1]!);
              if (align) img.attrSet('style', `text-align: ${align[1]!}`);
              if (capAlign && (capAlign[1] === 'center' || capAlign[1] === 'right')) {
                img.attrSet('data-caption-align', capAlign[1]);
              }
              next.content = next.content.slice(block[0]!.length);
            };
            md.core.ruler.push('image_attrs', (state) => {
              for (const blockToken of state.tokens) {
                const children = blockToken.children;
                if (!children) continue;
                // Unwrap `[![alt](src)](href "title")` into image attributes.
                for (let i = 0; i < children.length - 2; i++) {
                  const open = children[i]!;
                  const img = children[i + 1]!;
                  const close = children[i + 2]!;
                  if (open.type !== 'link_open' || img.type !== 'image' || close.type !== 'link_close') continue;
                  const href = safeImageLinkHref(open.attrGet('href'));
                  const title = open.attrGet('title');
                  if (href) {
                    img.attrSet('data-link-href', href);
                    if (title) img.attrSet('data-link-title', title);
                  }
                  children.splice(i + 2, 1);
                  children.splice(i, 1);
                }
                for (let i = 0; i < children.length - 1; i++) {
                  const cur = children[i]!;
                  if (cur.type !== 'image') continue;
                  applySuffix(cur, children[i + 1]);
                }
              }
            });
          },
        },
      },
    };
  },
});
