import { useMediaRevision } from '../mediaWipe';
import type React from 'react';
import { Suspense, lazy, memo, useCallback, useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type PointerEvent as ReactPointerEvent } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import type { Node as ProseMirrorNode } from '@tiptap/pm/model';
import type { EditorView } from '@tiptap/pm/view';
import { NodeViewWrapper } from '@tiptap/react';
import { ContextMenu, isTouchContextMenu, useContextMenu } from '../ContextMenu';
import { loadAttachmentData } from '../EncryptedAttachment';
import { isBlobDamaged } from '../blobDamaged';
import { detectPlatform, isOpenLinkModifier } from '../devices';
import { openLinkHref } from '../editorLinks';
import i18n from '../i18n';
import { ArrowsOutSimple, Image as ImageGlyph, LinkSimple, Scan, Subtitles, TextAlignLeft, TextT, iconCopy, iconDownload, iconExternal } from '../icons';
import { currentImageOptions } from '../imageProcessing';
import type { ImageToolbarAlign } from '../imageToolbarPlacement';
import { IMAGE_WIDTH_MAX, clampImageWidth } from '../imageWidth';
import { allowedImageSource } from '../markdownFolder/assetSource';
import { getActiveSharedMedia } from './sharedMediaBridge';
import { openMediaViewerInDoc, sharedPictureSource, isSharedMediaRef } from '../mediaRefs';
import { clampCoverY } from '../noteCover';
import { pluginsShown } from '../onDeviceAi';
import { insertTextAfter, type TextTarget } from '../plugins/insertText';
import { canAddText, editorNote, openPluginSheet } from '../plugins/pluginDoors';
import { planIsPro } from '../plugins/pluginState';
import { isSameOriginPath } from '../sameOriginPath';
import { saveBlob, saveFailureText, type SaveResult } from '../saveFile';
import { suppressSoftKeyboard } from '../softKeyboard';
import { readLinkModifier } from '../theme';
import { CoverFrame } from './CoverFrame';
import { ImageCaption, ImageToolbar } from './ImageToolbar';
import { makePictureCover, removeCover, repositionCover } from './cover';
import { openCoverMenu } from './coverMenu';
import { copyPictureToClipboard, fetchLocalPicture } from './htmlPaste';
import { renderImageFrameOverlays, renderImageLoadStatus } from './imageFrameParts';
import { IMAGE_URI_PREFIX, isBlobRef, blobSource, cachedSourceUrl, fetchSourceUrl, getImageStore, inOwnStorage, normalizeCaptionAlign, pendingRetryIds, safeImageLinkHref, saveStoredImage, type CaptionAlign } from './store';
import { pictureSession, plaintextViews, storePicture } from './upload';

const ScanEditor = lazy(() => import('../scan/ScanEditor').then((m) => ({ default: m.ScanEditor })));

type ImageNodeViewProps = {
  node: {
    attrs: {
      src: string;
      alt: string;
      title: string;
      captionAlign?: string | null;
      width: number | null;
      textAlign?: string | null;
      linkHref?: string | null;
      linkTitle?: string | null;
      cover?: number | null;
    };
  };
  selected: boolean;
  editor: {
    isEditable: boolean;
    on: (event: 'update', listener: () => void) => void;
    off: (event: 'update', listener: () => void) => void;
    storage: unknown;
    commands: { setNodeSelection: (pos: number) => boolean } & TextTarget['commands'];
    view: { focus: () => void; dom: HTMLElement };
    state: { doc: ProseMirrorNode };
    schema: { nodes: Record<string, unknown> };
  };
  /** Document position of this image, or undefined once the node is gone. */
  getPos: () => number | undefined;
  extension?: { options?: { onEditLink?: () => void; plaintextOnly?: boolean; sharedMedia?: boolean } };
  updateAttributes: (attrs: Record<string, unknown>) => void;
  deleteNode: () => void;
};

async function pictureResponse(url: string) {
  const response = await fetch(url);
  if (!response.ok) throw new Error('Picture unavailable');
  return response;
}

/**
 * Memoized so keystrokes in adjacent paragraphs trigger no re-render: React
 * reconciliation on every TipTap transaction mutates the DOM and resets the iOS
 * keyboard's composition state (breaking double-tap-space-for-period).
 */
export const EncryptedImageView = memo(function EncryptedImageView({
  node,
  selected,
  editor,
  getPos,
  extension,
  updateAttributes,
  deleteNode,
}: ImageNodeViewProps) {
  const { t } = useTranslation('media');
  const { alt, title, captionAlign: rawCaptionAlign, width, textAlign, linkHref, linkTitle } = node.attrs;
  const src = typeof node.attrs.src === 'string' ? node.attrs.src : '';
  const caption = typeof title === 'string' ? title : '';
  const captionAlign = normalizeCaptionAlign(rawCaptionAlign);
  const safeHref = safeImageLinkHref(linkHref);
  const hoverTitle = typeof linkTitle === 'string' && linkTitle ? linkTitle : undefined;
  // The note's cover: the marked picture that is the note's first node
  // (image/cover.ts keeps the mark off every other one).
  const coverY = getPos() === 0 ? clampCoverY(node.attrs.cover) : null;
  const isCover = coverY !== null;
  const plaintextOnly = !!extension?.options?.plaintextOnly;
  const blob = blobSource(src);
  const sharedMedia = !!extension?.options?.sharedMedia;
  const blocked = sharedMedia ? !sharedPictureSource(src) : isSharedMediaRef(src) || (isBlobRef(src) && (plaintextOnly || !blob));
  const source = blocked || plaintextOnly ? null : blob;
  // What Download can save: a stored picture, or one the app ships, which a
  // starter note names by its path. Any other address is never fetched, so
  // it has no Download. The viewer follows the same rule (`canSaveMedia`).
  const canSave = source !== null || isSameOriginPath(src);
  // One key per blob, whichever store holds it: the retry set below is shared.
  const imageId = source ? `${source.store}:${source.uuid}` : null;
  const revision = useMediaRevision();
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

  useLayoutEffect(() => {
    // ProseMirror can reuse the view for a different picture on undo.
    setError(null);
    setDamaged(false);
    setOwnMiss(null);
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
      setObjectUrl(!blocked && allowedImageSource(src) ? src : null);
      setLoading(false);
      return;
    }

    setObjectUrl(null);
    if (sharedMedia ? !getActiveSharedMedia() : source.store === 'img' && !getImageStore()) {
      setError(t('image.storeUnavailable'));
      setLoading(false);
      return;
    }

    // Retry with backoff: the image may still be uploading from
    // another device (note body syncs before blob upload completes).
    // Try 4 times: 0s, 2s, 5s, 10s.
    const RETRY_DELAYS = [0, 2000, 5000, 10000];

    setLoading(true);
    void (async () => {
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
            setOwnMiss(!sharedMedia && inOwnStorage() ? 'unreachable' : null);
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
        setOwnMiss(!sharedMedia && inOwnStorage() ? 'notUploaded' : null);
        setLoading(false);
        pendingRetryIds.add(imageId);
      }
    })();

    return () => { cancelled = true; };
  }, [src, imageId, cachedUrl, revision, blocked]);

  // Re-attempt download when a sync completes: the uploading device's
  // background upload may have finished by now. The listener is installed
  // whenever the image has nothing to show, and the pending set is read when
  // the event fires, because the ladder above adds this id only after its last
  // attempt and React watches no dependency that changes then.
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
      setOwnMiss(!sharedMedia && inOwnStorage() ? 'notUploaded' : null);
      pendingRetryIds.add(imageId);
    } catch (err) {
      if (isBlobDamaged(err)) setDamaged(true);
      else {
        console.warn('[EncryptedImage] retry failed:', err);
        setError(t('image.loadFailed'));
        setOwnMiss(!sharedMedia && inOwnStorage() ? 'unreachable' : null);
      }
    } finally {
      setLoading(false);
    }
  }, [src, imageId, t]);

  const handleResize = useCallback((w: number) => {
    if (!editor.isEditable) return;
    updateAttributes({ width: w });
  }, [editor, updateAttributes]);

  const handleAlign = useCallback((next: ImageToolbarAlign) => {
    if (!editor.isEditable) return;
    updateAttributes({ textAlign: next === 'left' ? null : next });
  }, [editor, updateAttributes]);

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
  const drag = useRef<{ x: number; px: number; column: number; factor: number; max: number; start: number } | null>(null);
  const handleResizeStart = useCallback((e: ReactPointerEvent<HTMLButtonElement>) => {
    if (!editor.isEditable) return;
    if (e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    const box = frameRef.current ?? wrapperRef.current;
    const column = wrapperRef.current?.getBoundingClientRect().width;
    if (!box || !column) return;
    const boxRect = box.getBoundingClientRect();
    const handleRect = e.currentTarget.getBoundingClientRect();
    const onRight = handleRect.left + handleRect.width / 2 > boxRect.left + boxRect.width / 2;
    const configured = clampImageWidth(node.attrs.width) ?? IMAGE_WIDTH_MAX;
    // A small screenshot or a tall image clamped by max-height renders narrower
    // than its max-width percentage; start from the rendered fraction so
    // dragging left shrinks immediately instead of crossing a dead zone.
    const renderedPct = (boxRect.width / column) * 100;
    const start = clampImageWidth(Math.min(configured, renderedPct)) ?? configured;
    // A picture never grows past its own pixels, so the readout stops where
    // the picture does instead of counting on to 100% (#1289).
    const natural = box.querySelector('img')?.naturalWidth ?? 0;
    const max = natural > 0 ? Math.max(start, clampImageWidth((natural / column) * 100) ?? IMAGE_WIDTH_MAX) : IMAGE_WIDTH_MAX;
    drag.current = {
      x: e.clientX,
      px: (start / 100) * column,
      column,
      factor: (onRight ? 1 : -1) * (node.attrs.textAlign === 'center' ? 2 : 1),
      max,
      start,
    };
    e.currentTarget.setPointerCapture(e.pointerId);
    setDragWidth(start);
  }, [editor, node.attrs.width, node.attrs.textAlign]);
  const handleResizeMove = useCallback((e: ReactPointerEvent<HTMLButtonElement>) => {
    if (!editor.isEditable) return;
    const d = drag.current;
    if (!d) return;
    const px = d.px + (e.clientX - d.x) * d.factor;
    const w = clampImageWidth((px / d.column) * 100);
    setDragWidth(w === null ? null : Math.min(w, d.max));
  }, [editor]);
  const handleResizeEnd = useCallback((e: ReactPointerEvent<HTMLButtonElement>) => {
    if (!editor.isEditable) return;
    const d = drag.current;
    if (!d) return;
    drag.current = null;
    // A press with no move writes nothing, so it never turns the automatic
    // size into a chosen one.
    if (e.type === 'pointerup' && dragWidth !== null && dragWidth !== d.start && dragWidth !== node.attrs.width) {
      updateAttributes({ width: dragWidth });
    }
    setDragWidth(null);
  }, [editor, dragWidth, node.attrs.width, updateAttributes]);

  const handleDownload = useCallback(async () => {
    if (!canSave) return;
    let saved: SaveResult | null;
    if (!source) {
      // A picture the app ships keeps its file name.
      const file = await fetchLocalPicture(src);
      if (!file) return;
      saved = await saveBlob(file, file.name);
    } else if (source.store === 'file' || source.store === 'sfile') {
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
    if (!editor.isEditable) return;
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
    if (typeof pos === 'number') openMediaViewerInDoc(editor.state.doc, pos, undefined, editorNote(editor), plaintextOnly, sharedMedia);
  }, [editor, getPos, plaintextOnly, sharedMedia]);

  // Text in pictures: the sheet reads the picture's decrypted bytes, and
  // "Add text to note" puts the text below it.
  const handleText = useCallback((primary: 'copy' | 'add') => {
    if (!objectUrl) return;
    const url = objectUrl;
    openPluginSheet({
      kind: 'ocr',
      source: 'picture',
      primary,
      noteId: editorNote(editor),
      blobId: source?.uuid,
      filename: typeof alt === 'string' ? alt : '',
      load: async () => new Uint8Array(await (await pictureResponse(url)).arrayBuffer()),
      // A note that cannot be edited has no place for the text: it would show and never be saved.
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
  }, [objectUrl, editor, getPos, source?.uuid, alt]);

  // Scan a page from a picture already in the note: the flat page takes the
  // picture's place, with its size, side and caption (#1302). A Markdown
  // folder note cannot store the page.
  const [scan, setScan] = useState<{ file: File; current: () => boolean } | null>(null);
  const [editable, setEditable] = useState(editor.isEditable);
  useEffect(() => {
    const sync = () => {
      setEditable(editor.isEditable);
      if (editor.isEditable) return;
      drag.current = null;
      setDragWidth(null);
      setScan(null);
      setEditingCaption(false);
      setToolbarFocused(false);
    };
    sync();
    editor.on('update', sync);
    return () => { editor.off('update', sync); };
  }, [editor]);
  const canScan = !sharedMedia && pluginsShown() && editable && !isCover && !plaintextViews.has(editor.view as unknown as EditorView);
  const handleScan = useCallback(() => {
    if (!editor.isEditable || !objectUrl) return;
    const current = pictureSession(editor.view as EditorView);
    void pictureResponse(objectUrl)
      .then((r) => r.blob())
      .then((blob) => {
        if (current() && editor.isEditable) setScan({ file: new File([blob], alt || 'scan', { type: blob.type }), current });
      }).catch(() => {});
  }, [editor, objectUrl, alt]);

  const handleDelete = useCallback(() => {
    if (!editor.isEditable) return;
    deleteNode();
  }, [editor, deleteNode]);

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
  // its Save image as names the file after that URL. The rows run the
  // picture bar's own handlers. Shift + right click and a browser keep the
  // browser menu.
  const menu = useContextMenu();
  const pmView = editor.view as unknown as EditorView;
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
      ...(editor.isEditable && !isCover && typeof pos === 'number' && editor.state.doc.resolve(pos).depth === 0
        ? [{ label: t('cover.use'), icon: <ImageGlyph size={14} />, onSelect: () => { makePictureCover(pmView, pos); } }]
        : []),
      ...(!sharedMedia && pluginsShown() ? textRows() : []),
      ...(canScan ? [{ label: t('scanPage'), icon: <Scan size={14} />, onSelect: handleScan }] : []),
      ...(canSave ? [{ label: t('image.downloadAria'), icon: iconDownload(), onSelect: () => { void handleDownload(); } }] : []),
    ]);
  };

  // Own the tap on the image instead of leaving it to ProseMirror: a tap on a
  // contenteditable=false child sends the caret to the nearest text, so an image
  // with a paragraph under it selected nothing. The node selection is what copy,
  // cut and drag read; under a mouse the tap also focuses .ProseMirror (click
  // runs after mouseup, so it wins). Under a finger or pen it takes no focus and
  // sets `tapped`, which the bar hangs on, so the keyboard stays down.
  const handleSelect = useCallback((e: React.MouseEvent) => {
    // A linked image opens its URL on Cmd/Ctrl+click while editing so plain
    // click still selects the photo and reveals the toolbar. In a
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

  // The bar belongs to the tapped image and stays until a press or keystroke
  // elsewhere closes it (capture phase: the toolbar buttons stop bubbling). The
  // editor selection is no anchor: on some Android builds the input method moves
  // the caret into the text beside the image and the bar would vanish. Track
  // editor focus so the portaled toolbar matches `.ProseMirror:not(:focus-within)`
  // (hidden on an unfocused initial selection, open while the width field has focus).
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
      const inFrame = (isCover ? wrapperRef : frameRef).current?.contains(target);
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
  }, [tapped, isCover]);

  // Width style - percentage of container; the handle's width while it drags.
  const widthPercent = dragWidth ?? clampImageWidth(width) ?? IMAGE_WIDTH_MAX;
  const hasCaptionBox = Boolean(objectUrl && !error && (caption || (editingCaption && editable)));

  // Mirror the rendered photo frame's actual width into `--pn-frame-w` only
  // when a caption (or its editor) is visible, so wide/tall-clamped photos
  // keep captions edge-matched while small photos can breathe up to 360px
  // without trapping text in a narrow column.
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

  // Alignment moves the photo frame (and caption shell) via auto margins; at
  // 100% there is no slack, so it reads as a no-op on L.
  // rtl-ok: textAlign is the persisted physical value from ALIGNMENT_VALUES
  // (editorAlignment.ts) - swapping these to logical margins is exactly the
  // open decision rtl-handoff.md section 3d flags as unresolved (does
  // textAlign:'left' mean "left" or "start"?), not a mechanical rename.
  const alignStyle: CSSProperties | null =
    textAlign === 'center' ? { marginLeft: 'auto', marginRight: 'auto' } // rtl-ok: see above
    : textAlign === 'right' ? { marginLeft: 'auto', marginRight: '0' } // rtl-ok: see above
    : textAlign === 'left' ? { marginLeft: '0', marginRight: 'auto' } // rtl-ok: explicit left overrides RTL right start
    : null;

  const showToolbar = Boolean(
    objectUrl &&
    !error &&
    editable &&
    (tapped || toolbarFocused || (selected && editorFocused)),
  );
  const portalHost = showToolbar
    ? (editor?.view?.dom?.closest<HTMLElement>('[data-pn-editor-root]') ?? document.body)
    : null;
  const toolbarLayoutKey = `${widthPercent}|${textAlign ?? ''}|${caption}|${editingCaption ? 1 : 0}`;

  // The cover draws as a banner over the top of the note, with tools of its
  // own: no size, no side, no caption, and no drag out of first place.
  if (isCover) {
    return (
      <NodeViewWrapper className="pn-image-node pn-image-cover">
        <figure ref={wrapperRef} className="pn-image-container">
          {renderImageLoadStatus({ t, loading, damaged, error, ownMiss, handleRetry })}
          {objectUrl && !error && (
            <CoverFrame
              url={objectUrl}
              alt={alt || ''}
              y={coverY}
              editable={editable}
              // Not the selection a note opens with: see the bar's own rule below.
              active={tapped || (selected && editorFocused)}
              onSelect={handleSelect}
              onPressStart={handlePointerDown}
              onMouseDown={handleMouseDown}
              onContextMenu={handleContextMenu}
              onReposition={(next) => { repositionCover(pmView, next); }}
              onChange={(anchor) => openCoverMenu(pmView, anchor)}
              onRemove={() => { removeCover(pmView); }}
            />
          )}
          <ContextMenu state={menu.state} onClose={menu.close} />
        </figure>
      </NodeViewWrapper>
    );
  }

  return (
    <NodeViewWrapper
      className={`pn-image-node ${selected || tapped ? 'ProseMirror-selectednode' : ''}${tapped ? ' pn-image-tapped' : ''}${toolbarFocused ? ' pn-image-toolbar-focus' : ''}${caption || editingCaption ? ' pn-image-has-caption' : ''}`}
      // `draggable: true` on the node spec is not enough for a React node view:
      // TipTap starts a drag only from an element carrying data-drag-handle. The
      // inner <img> keeps draggable={false} so the browser's own image drag (the
      // blob URL, not the node) does not pre-empt it.
      data-drag-handle
    >
      <figure
        ref={wrapperRef}
        className={`pn-image-container${dragWidth !== null || clampImageWidth(width) !== null ? ' pn-image-sized' : ''}`}
        style={{ '--pn-img-w': `${widthPercent}%` } as CSSProperties}
      >
        {renderImageLoadStatus({ t, loading, damaged, error, ownMiss, handleRetry })}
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
            {renderImageFrameOverlays({
              t,
              editor,
              safeHref,
              textAlign,
              selected,
              tapped,
              dragWidth,
              handleResizeStart,
              handleResizeMove,
              handleResizeEnd,
            })}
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
            onText={!sharedMedia && pluginsShown() ? openTextMenu : null}
            onScan={canScan ? handleScan : null}
            onToolbarFocusChange={handleToolbarFocusChange}
            onRestoreEditorFocus={handleRestoreEditorFocus}
          />
        )}
        <ContextMenu state={menu.state} onClose={menu.close} />
        {editable && scan && createPortal(
          <Suspense fallback={null}>
            <ScanEditor
              file={scan.file}
              withTextOffer={false}
              replace
              onRetake={() => {}}
              onClose={() => setScan(null)}
              onDone={async (result) => {
                const { current } = scan;
                if (!current() || !editor.isEditable) return;
                const stored = result.kind === 'picture' ? await storePicture(result.file, currentImageOptions(), undefined, false, current) : null;
                if (!editor.isEditable || !current()) return;
                setScan(null);
                if (stored && !pmView.isDestroyed && typeof getPos() === 'number') updateAttributes({ src: `${IMAGE_URI_PREFIX}${stored.uuid}` });
              }}
            />
          </Suspense>,
          document.body,
        )}
        {objectUrl && !error && (
          <ImageCaption
            caption={caption}
            captionAlign={captionAlign}
            alignStyle={alignStyle}
            editing={editingCaption && editable}
            editable={editable}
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
  prev.editor === next.editor &&
  prev.node.attrs.src === next.node.attrs.src &&
  prev.node.attrs.alt === next.node.attrs.alt &&
  prev.node.attrs.title === next.node.attrs.title &&
  prev.node.attrs.captionAlign === next.node.attrs.captionAlign &&
  prev.node.attrs.width === next.node.attrs.width &&
  prev.node.attrs.textAlign === next.node.attrs.textAlign &&
  prev.node.attrs.linkHref === next.node.attrs.linkHref &&
  prev.node.attrs.linkTitle === next.node.attrs.linkTitle &&
  prev.node.attrs.cover === next.node.attrs.cover &&
  prev.selected === next.selected,
);
