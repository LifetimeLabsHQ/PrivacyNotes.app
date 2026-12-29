import type { Node as ProseMirrorNode } from '@tiptap/pm/model';
import type { Editor as TipTapEditor } from '@tiptap/core';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { formatFileSize } from '../attachmentValidation';
import { isBlobDamaged } from '../blobDamaged';
import { useContextMenu } from '../ContextMenu';
import type { ContextMenuItem } from '../ContextMenu';
import { cleanFileName, escapeMarkdownText, joinFileName, splitFileName, subscribeToAttachmentNames } from '../fileNames';
import { intlLocale } from '../languages';
import { formatBytes } from '../formatBytes';
import { TextAlignLeft, TextT } from '../icons';
import { parseSharedMediaRef, isMail, isPdf, isPictureMime, isRichDoc, isText, openMediaViewerInDoc } from '../mediaRefs';
import { mediaWipeSignal, useMediaRevision } from '../mediaWipe';
import { mimeToLabel } from '../notesViewUtils';
import { pluginsShown } from '../onDeviceAi';
import { openPdfEditor } from '../pdf/pdfEditorBridge';
import { insertTextAfter } from '../plugins/insertText';
import { dropJob, useJobs } from '../plugins/jobs';
import { canAddText, cleanupShown, cleanupSubjects, editorNote, openPluginSheet, useEditorNote, voiceShown } from '../plugins/pluginDoors';
import type { AudioAttrs, CleanupRequest } from '../plugins/pluginDoors';
import { planIsPro } from '../plugins/pluginState';
import type { SaveResult } from '../saveFile';
import { Callout, FeedbackButton } from '../ui/feedback';
import { useNearScreen } from '../useNearScreen';
import { useBlobQuotaBlocked } from '../usePendingUploads';
import { renderAttachmentChip, useFitsRow } from './chipParts';
import { BUTTON_CONTENT, showsFileCard } from './FilePreview';
import { cachedPdfCover, claimPendingRename, FILE_URI_PREFIX, readAttachmentData, saveStoredAttachment, loadAttachmentData, loadAttachmentHead, loadAttachmentUrl, loadPdfCover, onVideoWipe, readAttachmentUrl, readError, subscribeToRenameRequests } from './store';
import type { AttachmentOptions, PdfCoverImage } from './store';
import { storeAttachment, storeAttachmentFile, trackAttachment, uniqueNodePosition } from './upload';
import { useAttachmentPlayback } from './useAttachmentPlayback';

/** The narrowest the chip menu draws (ContextMenu's floor), so a menu opened
 *  from the chip's end lines its end edge up with the button. */
const MENU_MIN_WIDTH_PX = 160;
/** How long Undo stays after Remove noise swapped a recording; the note's history keeps the original after that. */
const CLEAN_UNDO_MS = 10_000;

function uniqueRecording(doc: ProseMirrorNode, src: string): ProseMirrorNode | undefined {
  let recording: ProseMirrorNode | undefined;
  let copies = 0;
  doc.descendants((child) => {
    if (child.type.name === 'attachment' && child.attrs.src === src) {
      recording = child;
      copies++;
    }
  });
  return copies === 1 ? recording : undefined;
}

function cleanupSubject(editor: TipTapEditor, uuid: string, current: ProseMirrorNode): CleanupRequest['subject'] {
  const subject = { uuid, occurrence: new WeakMap([[editor, current]]), canRemount: false };
  const src = current.attrs.src;
  if (uniqueRecording(editor.state.doc, src) === current) {
    // A copy can become unique by deletion. Only the original leaving with its editor can rebind.
    const pending = new WeakRef(subject);
    editor.once('destroy', () => {
      const job = pending.deref();
      const last = job && uniqueRecording(editor.state.doc, src);
      if (job && last && job.occurrence.get(editor) === last) job.canRemount = true;
    });
  }
  return subject;
}

// ------------------------------------------------------------------
// React NodeView - renders attachment chip with download
// ------------------------------------------------------------------

type AttachmentNodeViewProps = {
  node: { attrs: { src: string; filename: string; filesize: string; mimetype: string } };
  selected: boolean;
  deleteNode: () => void;
  updateAttributes: (attrs: Record<string, unknown>) => void;
  editor: TipTapEditor;
  /** Document position of this chip, or undefined once the node is gone. */
  getPos: () => number | undefined;
  extension: { options: AttachmentOptions };
};

export function EncryptedAttachmentView({
  node,
  selected,
  deleteNode,
  updateAttributes,
  editor,
  getPos,
  extension,
}: AttachmentNodeViewProps) {
  const { t } = useTranslation('media');
  const { src, filename, filesize, mimetype } = node.attrs;
  const [downloading, setDownloading] = useState(false);
  const [downloadProgress, setDownloadProgress] = useState<number>();
  const download = useRef<AbortController | null>(null);
  const [error, setError] = useState<string | null>(null);
  // The blob is referenced by the note but absent from the server: it
  // never uploaded from its origin device (usually a full vault there).
  // Rendered as an amber explanation, not a red error (backlog #151).
  const [missingRemote, setMissingRemote] = useState(false);
  // The blob arrived but does not open (a wrong key, damaged bytes). Shown
  // with a Try again; nothing is deleted for it. See blobDamaged.ts.
  const [damaged, setDamaged] = useState(false);
  const markDamaged = useCallback(() => setDamaged(true), []);
  const [copied, setCopied] = useState(false);
  /**
   * Whether this note can be edited, tracked rather than read once.
   * `readOnly` toggles WITHOUT remounting the editor - it is keyed by note
   * id - and `editor.isEditable` is a plain getter, so a chip that read it
   * at render time went on offering Rename and Delete on a locked note.
   * Neither would have saved: the debounced write refuses a read-only note,
   * so the buttons removed a chip on screen and lost the change on the next
   * load. `setEditable` emits an update, which is what this listens for.
   */
  const [editable, setEditable] = useState(editor.isEditable);
  const [allowRename, setAllowRename] = useState(Boolean(extension.options.allowRename));
  useEffect(() => {
    const sync = () => {
      setEditable(editor.isEditable);
      setAllowRename(Boolean(extension.options.allowRename));
    };
    sync();
    editor.on('update', sync);
    return () => { editor.off('update', sync); };
  }, [editor, extension]);
  const canRename = editable || allowRename;
  const [renaming, setRenaming] = useState(false);
  const [renameValue, setRenameValue] = useState('');
  const [thumbnailUrl, setThumbnailUrl] = useState<string | null>(null);
  const mountedRef = useRef(true);

  const sharedMedia = !!extension.options.sharedMedia;
  const uuid = sharedMedia
    ? (typeof src === 'string' && parseSharedMediaRef(src)?.kind === 'sfile' ? src : null)
    : (typeof src === 'string' && src.startsWith(FILE_URI_PREFIX) && !src.startsWith('pn:file/pn:') ? src.slice(FILE_URI_PREFIX.length) : null);

  // Amber "on this device only" chip while the blob cannot fit the
  // storage quota (backlog #143) - clears itself once space frees and
  // the retry sweep uploads it.
  const localOnly = useBlobQuotaBlocked(sharedMedia ? null : uuid);

  const isAudio = mimetype?.startsWith('audio/') ?? false;
  const isVideo = mimetype?.startsWith('video/')
    || ((!mimetype || mimetype === 'application/octet-stream') && /\.(mp4|mov|mkv|webm|avi|m4v)$/i.test(filename));
  const isImage = mimetype?.startsWith('image/') ?? false;
  // What the shared viewer can open. A HEIC stored before the upload pipeline
  // re-encoded pictures keeps its thumbnail attempt but opens nothing.
  const isPicture = Boolean(uuid) && isPictureMime(mimetype || '');
  const isPdfFile = Boolean(uuid) && isPdf(mimetype || '', filename || '');
  const isMailFile = Boolean(uuid) && isMail(mimetype || '', filename || '');
  const isTextFile = Boolean(uuid) && isText(mimetype || '', filename || '');
  const isRichDocFile = Boolean(uuid) && isRichDoc(mimetype || '', filename || '');
  const viewable = isPicture || isPdfFile || isMailFile || isTextFile || isRichDocFile;
  // A Files note that holds one file shows that file, not only its name, and
  // reads as a list once it holds a second. The count follows every edit, so
  // a file dropped into the note turns the card back into a row at once.
  const fileNote = extension.options.filePreview;
  const [cardNote, setCardNote] = useState(() => showsFileCard(fileNote, editor.state.doc));
  useEffect(() => {
    if (!fileNote) return;
    const sync = () => setCardNote(showsFileCard(fileNote, editor.state.doc));
    sync();
    editor.on('update', sync);
    return () => { editor.off('update', sync); };
  }, [editor, fileNote]);
  const showPreview = viewable && cardNote;

  const openViewer = useCallback(() => {
    const pos = getPos();
    if (typeof pos === 'number') openMediaViewerInDoc(editor.state.doc, pos, pdfEditRef.current ?? undefined, editorNote(editor), false, sharedMedia);
  }, [editor, getPos, sharedMedia]);
  const pdfEditRef = useRef<(() => void) | null>(null);

  // A PDF's tile shows its first page, drawn once the chip comes near the
  // screen, so a note of many PDFs reads only the ones somebody scrolls to.
  const mediaRevision = useMediaRevision();
  const tileRef = useRef<HTMLDivElement>(null);
  const [pdfCover, setPdfCover] = useState<PdfCoverImage | null>(() =>
    isPdfFile && uuid ? cachedPdfCover(uuid) : null,
  );
  // Reset cover & page count when Replace/Undo swaps this chip to a new PDF uuid.
  useEffect(() => {
    setPdfCover(isPdfFile && uuid ? cachedPdfCover(uuid) : null);
  }, [isPdfFile, uuid, mediaRevision]);
  // On the file card too: the card's preview draws the same cover (one
  // shared draw), and the meta line takes its page count.
  const pdfNear = useNearScreen(tileRef, isPdfFile && !pdfCover);
  useEffect(() => {
    if (!pdfNear || !uuid || pdfCover) return;
    let alive = true;
    // A PDF that cannot be drawn keeps the file glyph.
    loadPdfCover(uuid).then((cover) => { if (alive) setPdfCover(cover); }, () => {});
    return () => { alive = false; };
  }, [pdfNear, uuid, pdfCover, mediaRevision]);

  const menu = useContextMenu();
  const toolRowRef = useRef<HTMLDivElement>(null);

  // Load thumbnail for image attachments. The URL belongs to the shared
  // cache, which the Files grid and the viewer read too, so it outlives this
  // chip and is not revoked here.
  useEffect(() => {
    setThumbnailUrl(null);
    if (!isImage || !uuid) return;
    let cancelled = false;
    void readAttachmentUrl(uuid).then((url) => {
      if (!cancelled && url) setThumbnailUrl(url);
    }, (err: unknown) => {
      if (!cancelled && isBlobDamaged(err)) setDamaged(true);
    });
    return () => { cancelled = true; };
  }, [isImage, uuid, mediaRevision]);

  useEffect(() => {
    mountedRef.current = true;
    return () => { mountedRef.current = false; };
  }, []);

  const {
    playing,
    position,
    setPosition,
    duration,
    audioRef,
    formatUnsupported,
    setFormatUnsupported,
    openVideo,
    setOpenVideo,
    resetPlayer,
    pauseOnBackground,
    mountVideo,
    handlePlayPause,
  } = useAttachmentPlayback({
    uuid,
    mountedRef,
    playbackFailedMessage: t('attachment.playbackFailed'),
    setError,
    setMissingRemote,
    setDamaged,
  });

  useEffect(() => {
    const unsubscribe = isAudio ? onVideoWipe(resetPlayer) : undefined;
    return () => {
      unsubscribe?.();
      resetPlayer();
    };
  }, [isAudio, uuid, resetPlayer]);

  // Pause audio when app is backgrounded (home button, browser minimized).
  useEffect(() => {
    document.addEventListener('visibilitychange', pauseOnBackground);
    return () => document.removeEventListener('visibilitychange', pauseOnBackground);
  }, [pauseOnBackground]);

  const handleDownload = useCallback(async () => {
    if (!uuid) return;
    if (download.current) {
      download.current.abort();
      setDownloadProgress(undefined);
      return;
    }
    const controller = new AbortController();
    download.current = controller;
    setDownloading(true);
    setError(null);
    try {
      let saved: SaveResult | null;
      try {
        saved = await saveStoredAttachment(uuid, filename || 'download', {
          signal: controller.signal,
          onProgress: fraction => { if (!controller.signal.aborted) setDownloadProgress(fraction); },
        });
      } catch (err) {
        if (controller.signal.aborted || isBlobDamaged(err)) throw err;
        setError(readError(err));
        return;
      }
      // Not cached and not on the server: the blob never uploaded from
      // its origin device. Explain instead of "File not found" (#151).
      if (!saved) { setMissingRemote(true); return; }
      setMissingRemote(false);
      setDamaged(false);
      // The catch below turns the reason into the message; a dismissed dialog
      // is not a failure.
      if (!saved.ok && saved.reason === 'failed') throw saved.error;
    } catch (err) {
      if (controller.signal.aborted) setError(t('attachment.downloadStopped'));
      else if (isBlobDamaged(err)) setDamaged(true);
      else setError(err instanceof Error ? err.message : t('attachment.downloadFailed'));
    } finally {
      download.current = null;
      setDownloadProgress(undefined);
      setDownloading(false);
    }
  }, [uuid, filename, t]);

  const handleCopy = useCallback(() => {
    // Copy the markdown link so it can be pasted into another note. The name
    // is escaped the way the serializer escapes it, so a name holding a
    // bracket or an asterisk pastes back as itself rather than as emphasis.
    const name = escapeMarkdownText(filename || 'Attachment');
    const size = filesize || '';
    const mime = mimetype || '';
    const md = `[${name}|${size}|${mime}](${src})`;
    void navigator.clipboard.writeText(md).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    });
  }, [src, filename, filesize, mimetype]);

  // Try again on a damaged file: one read per click. A file that opens clears
  // the state (a picture draws its thumbnail); one that is gone or cannot be
  // reached takes the path a Download would have taken.
  const handleRetry = useCallback(async () => {
    if (!uuid) return;
    try {
      const attachment = await readAttachmentData(uuid);
      setDamaged(false);
      if (!attachment) { setMissingRemote(true); return; }
      setMissingRemote(false);
      if (isImage) setThumbnailUrl(await loadAttachmentUrl(uuid));
    } catch (err) {
      if (isBlobDamaged(err)) return;
      setDamaged(false);
      setError(readError(err));
    }
  }, [uuid, isImage, t]);

  // ---- Rename ----

  const currentName = filename || t('attachment.fallbackName');
  const { ext: nameExt } = splitFileName(currentName);

  const startRename = useCallback(() => {
    if (!canRename) return;
    if (renaming) return;
    setRenameValue(splitFileName(filename || t('attachment.fallbackName')).base);
    setRenaming(true);
  }, [canRename, renaming, filename, t]);

  const cancelRename = useCallback(() => {
    setRenaming(false);
  }, []);

  // A note locked while the field is open drops the field with it, rather
  // than leaving a control the save path would refuse.
  useEffect(() => {
    if (!canRename) setRenaming(false);
  }, [canRename]);

  const commitRename = useCallback(() => {
    setRenaming(false);
    const before = filename || '';
    const { ext } = splitFileName(before);
    const base = cleanFileName(renameValue, '');
    // Nothing but dots and spaces is a cancel, not a request for a file
    // called `.` - and it covers the empty field too.
    if (!/[^.]/.test(base)) return;
    const next = joinFileName(base, ext);
    if (next === before) return;
    updateAttributes({ filename: next });
    extension.options.onRename?.(next);
  }, [filename, renameValue, updateAttributes, extension]);

  // The Files pillar's Rename row lands here. A request made while this chip
  // was already on screen arrives through the listener; one made as the note
  // opened is waiting to be claimed, because this node view did not exist
  // when it was sent.
  useEffect(() => {
    if (claimPendingRename(uuid)) startRename();
    return subscribeToRenameRequests((requested) => {
      if (requested === uuid) {
        claimPendingRename(uuid);
        startRename();
      }
    });
  }, [uuid, startRename]);

  // A single-file item's title commit names its file (fileNameForTitle).
  // The title is set already, so onRename is not called back.
  useEffect(() => subscribeToAttachmentNames((requested, name) => {
    if (requested === uuid && editable) updateAttributes({ filename: name });
  }), [uuid, editable, updateAttributes]);

  const sizeStr = filesize || '';
  // The type, then a PDF's page count once its first page is drawn, then the size.
  const metaStr = [
    mimeToLabel(isPdfFile ? 'application/pdf' : isMailFile ? 'message/rfc822' : isRichDocFile ? (mimetype || 'application/rtf') : mimetype || ''),
    pdfCover ? t('viewer.pageCount', { count: pdfCover.pages }) : '',
    sizeStr,
  ].filter(Boolean).join(' · ');
  const playable = isAudio && !formatUnsupported;
  // The tile opens the viewer, and the rest of the chip stays the editor's to
  // select, drag and delete. On the file card the picture above is the trigger.
  const tileOpens = viewable && !showPreview;

  // A plugin's text has a place only where the note can be edited and has
  // paragraphs (`canAddText`); `editable` is tracked, so the rows follow it.
  const noteId = useEditorNote(editor);
  const addHere = editable && canAddText(editor);
  const addText = addHere
    ? {
        insert: (text: string) => {
          const pos = getPos();
          if (typeof pos !== 'number' || !isCurrent(node.attrs)) throw new Error('gone');
          insertTextAfter(editor, pos, text);
        },
      }
    : {};
  const revision = useRef(0);
  function isCurrent(expected: AudioAttrs) {
    if (!mountedRef.current || editor.isDestroyed || !editor.isEditable || editorNote(editor) !== noteId) return false;
    const pos = getPos();
    const current = typeof pos === 'number' ? editor.state.doc.nodeAt(pos) : null;
    return current?.type.name === 'attachment' && current.attrs.src === expected.src
      && current.attrs.filename === expected.filename && current.attrs.filesize === expected.filesize
      && current.attrs.mimetype === expected.mimetype;
  }

  function replaceFile(
    attrs: AudioAttrs, uploaded: Promise<void>, setUndo: (undo: AudioAttrs | null) => void,
  ) {
    const before = { src, filename, filesize, mimetype };
    void uploaded.catch(() => {});
    if (!isCurrent(before)) return false;
    updateAttributes(attrs);
    if (!isCurrent(attrs)) return false;
    const token = ++revision.current;
    setUndo(before);
    // Retryable bytes stay local. A permanent refusal belongs only to this exact swap.
    void uploaded.catch((error: unknown) => {
      if ((error as { refusedForGood?: boolean } | null)?.refusedForGood !== true || token !== revision.current) return;
      try {
        if (!isCurrent(attrs)) return;
        updateAttributes(before);
        setUndo(null);
      } catch {
        // A detached node view can no longer resolve its position.
      }
    });
    return true;
  }

  const [pdfUndo, setPdfUndo] = useState<AudioAttrs | null>(null);
  useEffect(() => {
    if (!pdfUndo) return;
    const timer = setTimeout(() => setPdfUndo(null), CLEAN_UNDO_MS);
    return () => clearTimeout(timer);
  }, [pdfUndo]);
  const undoPdfEdit = () => {
    if (!pdfUndo) return;
    revision.current++;
    if (editable) updateAttributes(pdfUndo);
    setPdfUndo(null);
  };

  const insertedPages = useRef(new WeakMap<File, ProseMirrorNode>());
  const pdfEdit = !sharedMedia && isPdfFile && uuid
    ? () => {
      const session = mediaWipeSignal();
      openPdfEditor({
        kind: 'edit',
        uuid,
        filename: filename || 'document.pdf',
        editable,
        load: async () => (await loadAttachmentData(uuid))?.data ?? null,
        ...(editable
          ? {
              onReplace: async (file: File) => {
                if (session.aborted) return { ok: false as const, error: '' };
                const started = revision.current;
                const stored = await storeAttachmentFile(file, session);
                if (!stored || session.aborted) return { ok: false as const, error: session.aborted ? '' : t('pdfEdit.saveFailed') };
                if (started !== revision.current || !replaceFile(stored.attrs, stored.uploaded, setPdfUndo)) {
                  void stored.uploaded.catch(() => {});
                  return { ok: false as const, error: t('pdfEdit.saveFailed') };
                }
                return { ok: true as const };
              },
              onSaveCopy: async (file: File, saveInFiles) => {
                if (session.aborted) return { ok: false as const, error: '' };
                if (!isCurrent(node.attrs)) return saveInFiles?.(file) ?? { ok: false as const, error: t('pdfEdit.saveFailed') };
                const stored = await storeAttachment(file, { signal: session });
                if (!stored) return { ok: false as const, error: t('pdfEdit.saveFailed') };
                void stored.uploaded.catch(() => {});
                if (session.aborted) return { ok: false as const, error: '' };
                if (!isCurrent(node.attrs)) return saveInFiles?.(file) ?? { ok: false as const, error: t('pdfEdit.saveFailed') };
                const pos = getPos();
                const attachmentNode = editor.state.schema.nodes['attachment'];
                if (typeof pos !== 'number' || !attachmentNode || !editor.view.editable || editor.view.isDestroyed) {
                  return { ok: false as const, error: t('pdfEdit.saveFailed') };
                }
                const current = editor.state.doc.nodeAt(pos);
                const insertPos = pos + (current?.nodeSize ?? 1);
                const attachmentSrc = `${FILE_URI_PREFIX}${stored.uuid}`;
                const nextNode = attachmentNode.create({
                  src: attachmentSrc,
                  filename: stored.meta.name,
                  filesize: formatFileSize(stored.meta.size),
                  mimetype: stored.meta.mime,
                });
                editor.view.dispatch(editor.state.tr.insert(insertPos, nextNode).scrollIntoView());
                return trackAttachment(editor.view, nextNode, stored.uploaded)
                  ? { ok: true as const }
                  : { ok: false as const, error: t('pdfEdit.saveFailed') };
              },
              onInsertImages: async (files: File[]) => {
                const { triggerImageUpload } = await import('../EncryptedImage');
                let count = 0;
                let last: ProseMirrorNode | undefined;
                const target = () => {
                  if (session.aborted || !isCurrent(node.attrs)) return undefined;
                  const pos = last ? uniqueNodePosition(editor.state.doc, last) : getPos();
                  return pos === undefined ? undefined : pos + (last?.nodeSize ?? 1);
                };
                for (const file of files) {
                  const pos = target();
                  if (pos === undefined) break;
                  const previous = insertedPages.current.get(file);
                  if (previous && uniqueNodePosition(editor.state.doc, previous) !== undefined) {
                    last = previous;
                    count++;
                    continue;
                  }
                  const placed = await triggerImageUpload(file, editor.view, pos, {
                    signal: session,
                    position: target,
                    placed: (page) => insertedPages.current.set(file, page),
                  });
                  const page = insertedPages.current.get(file);
                  if (session.aborted || !placed || !page || !isCurrent(node.attrs) || uniqueNodePosition(editor.state.doc, page) === undefined) break;
                  last = page;
                  count++;
                }
                return count > 0 && count === files.length
                  ? { ok: true as const, count }
                  : { ok: false as const, count, error: t('pdfEdit.saveFailed') };
              },
            }
          : {}),
      });
    }
    : null;
  pdfEditRef.current = pdfEdit;

  // Text in pictures on a PDF: the sheet reads its text layer, and OCR only
  // the pages without one.
  const pdfText = !sharedMedia && isPdfFile && uuid && pluginsShown()
    ? (primary: 'copy' | 'add') => openPluginSheet({
        kind: 'ocr',
        source: 'pdf',
        primary,
        noteId: editorNote(editor),
        blobId: uuid,
        filename: filename || '',
        load: async () => (await loadAttachmentData(uuid))?.data ?? null,
        ...addText,
      })
    : null;
  // Plain-text files already hold text: copy or insert straight into the note
  // without needing OCR or downloading first (#1119).
  const [textNotice, setTextNotice] = useState<string | null>(null);
  useEffect(() => {
    if (!textNotice) return;
    const timer = setTimeout(() => setTextNotice(null), 3000);
    return () => clearTimeout(timer);
  }, [textNotice]);
  const plainTextAction = (isTextFile || isRichDocFile) && uuid
    ? async (mode: 'copy' | 'add') => {
        setError(null);
        try {
          let extractedText = '';
          let truncated = false;
          let shownBytes: number | undefined;
          let totalBytes = 0;
          if (isRichDocFile) {
            const {
              DOC_INSERT_MAX_CHARS,
              DOC_VIEW_MAX_BYTES,
              DOC_VIEW_MAX_CHARS,
              RTF_READ_MAX_BYTES,
              extractDocumentText,
              looksLikeRtf,
            } = await import('../docExtract');
            const cap = looksLikeRtf(mimetype || '', filename || '') ? RTF_READ_MAX_BYTES : DOC_VIEW_MAX_BYTES + 1;
            const head = await loadAttachmentHead(uuid, cap);
            if (!head) { setMissingRemote(true); return; }
            setMissingRemote(false);
            setDamaged(false);
            const maxChars = mode === 'add' ? DOC_INSERT_MAX_CHARS : DOC_VIEW_MAX_CHARS;
            const res = await extractDocumentText(head.data, filename || head.meta.name || '', head.totalBytes, maxChars);
            if (res.kind === 'encrypted') { setError(t('textView.encrypted')); return; }
            if (res.kind === 'tooLarge') { setError(t('attachment.previewTooLarge')); return; }
            if (res.kind === 'unsupported') { setError(t('textView.failed')); return; }
            extractedText = res.text;
            truncated = res.truncated;
            totalBytes = res.totalBytes;
          } else {
            const { decodeTextBytes, TEXT_INSERT_MAX_BYTES, TEXT_VIEW_MAX_BYTES } = await import('../textDecode');
            const cap = mode === 'add' ? TEXT_INSERT_MAX_BYTES : TEXT_VIEW_MAX_BYTES;
            const head = await loadAttachmentHead(uuid, cap);
            if (!head) { setMissingRemote(true); return; }
            setMissingRemote(false);
            setDamaged(false);
            const decoded = decodeTextBytes(head.data, head.totalBytes, cap);
            if (decoded.binary) { setError(t('textView.binary')); return; }
            extractedText = decoded.text;
            truncated = decoded.truncated;
            shownBytes = decoded.shownBytes;
            totalBytes = decoded.totalBytes;
          }
          if (!extractedText.trim()) { setError(t('textView.empty')); return; }
          if (mode === 'copy') {
            await navigator.clipboard.writeText(extractedText);
            if (truncated) {
              let length = 0;
              for (const _char of extractedText) length++;
              setTextNotice(t('textView.copiedTruncated', { shown: length.toLocaleString(intlLocale()) }));
            } else {
              setTextNotice(t('textView.copied'));
            }
            return;
          }
          const pos = getPos();
          if (typeof pos !== 'number' || !isCurrent(node.attrs)) return;
          insertTextAfter(editor, pos, extractedText);
          if (truncated) {
            setTextNotice(
              shownBytes !== undefined
                ? t('textView.addedTruncated', {
                    shown: formatBytes(shownBytes),
                    total: formatBytes(totalBytes),
                  })
                : t('textView.addedTruncatedDoc'),
            );
          }
        } catch (err) {
          if (isBlobDamaged(err)) setDamaged(true);
          else setError(readError(err));
        }
      }
    : null;
  // Voice to text on a recording or an imported audio file (free, D25; not
  // in iOS browsers, D24).
  const audioText = !sharedMedia && isAudio && uuid && voiceShown()
    ? () => openPluginSheet({
        kind: 'voice',
        noteId: editorNote(editor),
        blobId: uuid,
        filename: filename || 'recording.m4a',
        load: async () => (await loadAttachmentData(uuid))?.data ?? null,
        mimetype: mimetype || '',
        ...addText,
      })
    : null;
  // Remove noise (Pro): one tap cleans the recording and swaps it in, with
  // Undo; no sheet and no preview (SE3). The job outlives the chip, so a
  // chip that mounts again takes a result that ended while it was gone.
  function recording() {
    if (!uuid || editor.isDestroyed) return null;
    const at = getPos();
    if (at === undefined) return null;
    const current = editor.state.doc.nodeAt(at);
    if (current?.type.name !== 'attachment' || current.attrs.src !== src) return null;
    return current;
  }
  function ownsCleanup(id: string) {
    const subject = cleanupSubjects.get(id);
    if (!subject || subject.uuid !== uuid) return false;
    const live = recording();
    if (!live) return false;
    const pinned = subject.occurrence.get(editor);
    return pinned
      ? live === pinned && uniqueNodePosition(editor.state.doc, live) !== undefined
      : subject.canRemount && uniqueRecording(editor.state.doc, src) === live;
  }
  const cleanJob = useJobs().find((j) => j.pluginId === 'cleanup' && j.noteId === noteId
    && isAudio && uuid && ownsCleanup(j.id));
  const [cleanUndo, setCleanUndo] = useState<AudioAttrs | null>(null);
  const cleanStarted = useRef<{ at: number; done: number } | null>(null);
  const audioClean = !sharedMedia && isAudio && uuid && editable && !cleanJob && cleanupShown()
    ? () => {
      const live = recording();
      if (!live || !isCurrent(node.attrs)) return;
      openPluginSheet({
        kind: 'cleanup',
        noteId,
        subject: cleanupSubject(editor, uuid, live),
        filename: filename || 'recording.m4a',
        load: async () => (await loadAttachmentData(uuid))?.data ?? null,
        store: storeAttachmentFile,
      });
    }
    : null;
  useEffect(() => {
    if (!cleanJob || !uuid || !ownsCleanup(cleanJob.id)) return;
    const subject = cleanupSubjects.get(cleanJob.id);
    if (subject?.canRemount && !subject.occurrence.has(editor)) {
      const live = recording();
      if (!live) return;
      // A filtered write must leave the result available on a different mount.
      if (cleanJob.status === 'done' && editable) subject.occurrence.set(editor, live);
      else cleanupSubjects.set(cleanJob.id, cleanupSubject(editor, uuid, live));
    }
    if (cleanJob.status !== 'done' || !editable) return;
    const { attrs, uploaded } = cleanJob.result as { attrs: AudioAttrs; uploaded: Promise<void> };
    if (!replaceFile(attrs, uploaded, setCleanUndo)) return;
    dropJob(cleanJob.id);
    cleanupSubjects.delete(cleanJob.id);
    cleanStarted.current = null;
    resetPlayer();
    // The result once, when it arrives.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cleanJob?.id, cleanJob?.status, editable]);
  useEffect(() => {
    if (!cleanUndo) return;
    const timer = setTimeout(() => setCleanUndo(null), CLEAN_UNDO_MS);
    return () => clearTimeout(timer);
  }, [cleanUndo]);
  const undoClean = () => {
    if (!cleanUndo) return;
    resetPlayer();
    revision.current++;
    if (editable) updateAttributes(cleanUndo);
    setCleanUndo(null);
  };
  const cleanProgress = cleanJob?.status === 'running' ? cleanJob.progress : undefined;
  if (cleanProgress && cleanStarted.current === null) cleanStarted.current = { at: performance.now(), done: cleanProgress.done };
  const cleanStart = cleanStarted.current;
  const cleanLeft = cleanProgress && cleanStart && cleanProgress.done > cleanStart.done
    ? (((performance.now() - cleanStart.at) / (cleanProgress.done - cleanStart.done)) * (cleanProgress.total - cleanProgress.done)) / 1000
    : null;
  // A failed run says why under the chip; a running one shows in its button.
  const cleanNotice = cleanJob && cleanJob.status === 'error' ? (
      <Callout
        tone="danger"
        action={
          <FeedbackButton
            action="done"
            onMouseDown={(e) => { e.preventDefault(); e.stopPropagation(); }}
            onClick={(e) => {
              e.stopPropagation();
              dropJob(cleanJob.id);
              cleanupSubjects.delete(cleanJob.id);
              cleanStarted.current = null;
            }}
            className={BUTTON_CONTENT}
          />
        }
      >
        {t(cleanJob.error === 'audio-format' ? 'audioFormat' : cleanJob.error === 'worker-died' ? 'lowMemory' : 'cleanFailed')}
      </Callout>
  ) : null;
  // Text in pictures has its own labelled button (owner, 2026-11-18): in the
  // menu nobody found it. Plain-text files share the same Copy / Add menu,
  // free and without plugins (#1119).
  const hasTextTool = Boolean(pdfText || plainTextAction);
  const openTextMenu = (e: React.MouseEvent<HTMLButtonElement>) => {
    if (pdfText) {
      const items: ContextMenuItem[] = [{ label: t('copyText'), icon: <TextT size={14} />, pro: !planIsPro(), onSelect: () => pdfText('copy') }];
      if (addHere) items.push({ label: t('addText'), icon: <TextAlignLeft size={14} />, pro: !planIsPro(), onSelect: () => pdfText('add') });
      openBelow(e, items);
      return;
    }
    if (!plainTextAction) return;
    if (!addHere) {
      void plainTextAction('copy');
      return;
    }
    openBelow(e, [
      { label: t('copyText'), icon: <TextT size={14} />, onSelect: () => { void plainTextAction('copy'); } },
      { label: t('addText'), icon: <TextAlignLeft size={14} />, onSelect: () => { void plainTextAction('add'); } },
    ]);
  };
  function openBelow(e: React.MouseEvent<HTMLButtonElement>, items: ContextMenuItem[]) {
    const r = e.currentTarget.getBoundingClientRect();
    const rtl = document.documentElement.dir === 'rtl';
    menu.open(
      {
        clientX: rtl ? r.left : r.right - MENU_MIN_WIDTH_PX,
        clientY: r.bottom + 4,
        preventDefault: () => {},
        stopPropagation: () => {},
      },
      items,
    );
  }

  const video = isVideo && uuid && !formatUnsupported ? {
    open: openVideo === uuid,
    mount: mountVideo,
    reject: () => { setOpenVideo(null); setFormatUnsupported(true); },
    toggle: () => { setError(null); setOpenVideo(openVideo === uuid ? null : uuid); },
  } : null;
  const primaryDownload = !viewable && !playable;
  const proMark = !planIsPro();
  const cleaning = !!cleanJob && (cleanJob.status === 'waiting' || cleanJob.status === 'running');
  const toolSignature = [viewable, pdfEdit, hasTextTool, video, video?.open, primaryDownload, audioText, audioClean, cleaning, editable].map((v) => (v ? 1 : 0)).join('');
  const labelCount = [viewable, pdfEdit, hasTextTool, video, primaryDownload, audioText, cleaning || audioClean].filter(Boolean).length;
  const dropped = useFitsRow(toolRowRef, toolSignature, labelCount);
  return renderAttachmentChip({
    t,
    editor,
    deleteNode,
    selected,
    uuid,
    filename,
    mimetype,
    editable,
    canRename,
    downloading,
    downloadProgress,
    error,
    localOnly,
    missingRemote,
    damaged,
    markDamaged,
    copied,
    playing,
    renaming,
    renameValue,
    setRenameValue,
    nameExt,
    startRename,
    commitRename,
    cancelRename,
    position,
    setPosition,
    duration,
    audioRef,
    formatUnsupported: formatUnsupported ? t(isVideo ? 'attachment.cantPlayVideo' : 'attachment.cantPlay') : null,
    video,
    thumbnailUrl,
    isImage,
    isPicture,
    isPdfFile,
    isMailFile,
    isTextFile,
    isRichDocFile,
    viewable,
    showPreview,
    tileOpens,
    playable,
    metaStr,
    pdfCover,
    tileRef,
    toolRowRef,
    openViewer,
    handleDownload,
    handleCopy,
    handleRetry,
    handlePlayPause,
    pdfEdit,
    pdfText,
    hasTextTool,
    openTextMenu,
    audioText,
    audioClean,
    primaryDownload,
    proMark,
    cleaning,
    labelCount,
    dropped,
    cleanJob,
    cleanStarted,
    cleanProgress,
    cleanLeft,
    cleanNotice,
    textNotice,
    cleanUndo,
    undoClean,
    pdfUndo,
    undoPdfEdit,
    menu,
  });
}
