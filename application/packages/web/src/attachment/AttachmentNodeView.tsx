import type { Editor as TipTapEditor } from '@tiptap/core';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { formatFileSize } from '../attachmentValidation';
import { isBlobDamaged } from '../blobDamaged';
import { useContextMenu } from '../ContextMenu';
import type { ContextMenuItem } from '../ContextMenu';
import { cleanFileName, escapeMarkdownText, joinFileName, splitFileName, subscribeToAttachmentNames } from '../fileNames';
import { formatBytes } from '../formatBytes';
import { TextAlignLeft, TextT } from '../icons';
import { isMail, isPdf, isPictureMime, isText, openMediaViewerInDoc } from '../mediaRefs';
import { mimeToLabel } from '../notesViewUtils';
import { pluginsShown } from '../onDeviceAi';
import { openPdfEditor } from '../pdf/pdfEditorBridge';
import { insertTextAfter } from '../plugins/insertText';
import { dropJob, useJobs } from '../plugins/jobs';
import { canAddText, cleanupShown, cleanupSubjects, editorNote, openPluginSheet, voiceShown } from '../plugins/pluginDoors';
import type { AudioAttrs } from '../plugins/pluginDoors';
import { planIsPro } from '../plugins/pluginState';
import type { SaveResult } from '../saveFile';
import { Callout, FeedbackButton } from '../ui/feedback';
import { useNearScreen } from '../useNearScreen';
import { useBlobQuotaBlocked } from '../usePendingUploads';
import { renderAttachmentChip, useFitsRow } from './chipParts';
import { BUTTON_CONTENT, showsFileCard } from './FilePreview';
import { cachedPdfCover, claimPendingRename, FILE_URI_PREFIX, getAttachmentStore, loadAttachmentData, loadAttachmentHead, loadAttachmentUrl, loadPdfCover, readAttachmentUrl, readError, resolveDuration, subscribeToRenameRequests } from './store';
import type { AttachmentOptions, PdfCoverImage } from './store';
import { storeAttachment, storeAttachmentFile } from './upload';

/** The narrowest the chip menu draws (ContextMenu's floor), so a menu opened
 *  from the chip's end lines its end edge up with the button. */
const MENU_MIN_WIDTH_PX = 160;
/** How long Undo stays after Remove noise swapped a recording; the note's history keeps the original after that. */
const CLEAN_UNDO_MS = 10_000;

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
  const [playing, setPlaying] = useState(false);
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
  // Playback position and length, both in seconds. `duration` stays 0 until
  // a real length is known, which is what disables the slider - see
  // resolveDuration for why a recording does not report one at first.
  const [position, setPosition] = useState(0);
  const [duration, setDuration] = useState(0);
  const [formatUnsupported, setFormatUnsupported] = useState(false);
  const [thumbnailUrl, setThumbnailUrl] = useState<string | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const audioUrlRef = useRef<string | null>(null);
  // One load at a time, and none that outlives the chip: a second tap on
  // Play while the file was still on its way started a second player over
  // the first (Pause then stopped only one), and leaving the note during
  // the load started a player nothing could reach.
  const loadingRef = useRef(false);
  const mountedRef = useRef(true);

  const uuid = src?.startsWith(FILE_URI_PREFIX)
    ? src.slice(FILE_URI_PREFIX.length)
    : null;

  // Amber "on this device only" chip while the blob cannot fit the
  // storage quota (backlog #143) - clears itself once space frees and
  // the retry sweep uploads it.
  const localOnly = useBlobQuotaBlocked(uuid);

  const isAudio = mimetype?.startsWith('audio/') ?? false;
  const isImage = mimetype?.startsWith('image/') ?? false;
  // What the shared viewer can open. A HEIC stored before the upload pipeline
  // re-encoded pictures keeps its thumbnail attempt but opens nothing.
  const isPicture = Boolean(uuid) && isPictureMime(mimetype || '');
  const isPdfFile = Boolean(uuid) && isPdf(mimetype || '', filename || '');
  const isMailFile = Boolean(uuid) && isMail(mimetype || '', filename || '');
  const isTextFile = Boolean(uuid) && isText(mimetype || '', filename || '');
  const viewable = isPicture || isPdfFile || isMailFile || isTextFile;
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
    if (typeof pos === 'number') openMediaViewerInDoc(editor.state.doc, pos, pdfEditRef.current ?? undefined);
  }, [editor, getPos]);
  const pdfEditRef = useRef<(() => void) | null>(null);

  // A PDF's tile shows its first page, drawn once the chip comes near the
  // screen, so a note of many PDFs reads only the ones somebody scrolls to.
  const tileRef = useRef<HTMLDivElement>(null);
  const [pdfCover, setPdfCover] = useState<PdfCoverImage | null>(() =>
    isPdfFile && uuid ? cachedPdfCover(uuid) : null,
  );
  // Reset cover & page count when Replace/Undo swaps this chip to a new PDF uuid.
  useEffect(() => {
    setPdfCover(isPdfFile && uuid ? cachedPdfCover(uuid) : null);
  }, [isPdfFile, uuid]);
  // On the file card too: the card's preview draws the same cover (one
  // shared draw), and the meta line takes its page count.
  const pdfNear = useNearScreen(tileRef, isPdfFile && !pdfCover);
  useEffect(() => {
    if (!pdfNear || !uuid || pdfCover) return;
    let alive = true;
    // A PDF that cannot be drawn keeps the file glyph.
    loadPdfCover(uuid).then((cover) => { if (alive) setPdfCover(cover); }, () => {});
    return () => { alive = false; };
  }, [pdfNear, uuid, pdfCover]);

  const menu = useContextMenu();
  const toolRowRef = useRef<HTMLDivElement>(null);

  // Load thumbnail for image attachments. The URL belongs to the shared
  // cache, which the Files grid and the viewer read too, so it outlives this
  // chip and is not revoked here.
  useEffect(() => {
    if (!isImage || !uuid) return;
    let cancelled = false;
    void readAttachmentUrl(uuid).then((url) => {
      if (!cancelled && url) setThumbnailUrl(url);
    }, (err: unknown) => {
      if (!cancelled && isBlobDamaged(err)) setDamaged(true);
    });
    return () => { cancelled = true; };
  }, [isImage, uuid]);

  // Stop audio and free its blob URL on unmount (e.g. navigating to another note)
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (audioRef.current) {
        audioRef.current.pause();
        audioRef.current.src = '';
        audioRef.current = null;
      }
      if (audioUrlRef.current) {
        URL.revokeObjectURL(audioUrlRef.current);
        audioUrlRef.current = null;
      }
    };
  }, []);

  // Pause audio when app is backgrounded (home button, browser minimized)
  useEffect(() => {
    const onVisibilityChange = () => {
      if (document.hidden && audioRef.current && playing) {
        audioRef.current.pause();
        setPlaying(false);
      }
    };
    document.addEventListener('visibilitychange', onVisibilityChange);
    return () => document.removeEventListener('visibilitychange', onVisibilityChange);
  }, [playing]);

  const fetchBlobUrl = useCallback(async (): Promise<string | null> => {
    if (!uuid) return null;
    const store = getAttachmentStore();
    if (!store) return null;
    const attachment = await store.getAttachment(uuid);
    if (!attachment) return null;
    const mime = attachment.meta.mime || 'application/octet-stream';
    const blob = new Blob([attachment.data as BlobPart], { type: mime });
    return URL.createObjectURL(blob);
  }, [uuid]);

  const handleDownload = useCallback(async () => {
    if (!uuid || downloading) return;
    setDownloading(true);
    setError(null);
    try {
      const store = getAttachmentStore();
      if (!store) { setError(t('attachment.fileNotFound')); return; }
      let saved: SaveResult | null;
      try {
        saved = await store.saveAttachmentToDisk(uuid, filename || 'download');
      } catch (err) {
        if (isBlobDamaged(err)) throw err;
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
      if (isBlobDamaged(err)) setDamaged(true);
      else setError(err instanceof Error ? err.message : t('attachment.downloadFailed'));
    } finally {
      setDownloading(false);
    }
  }, [uuid, filename, downloading, t]);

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
    const store = getAttachmentStore();
    if (!uuid || !store) return;
    try {
      const attachment = await store.getAttachment(uuid);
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

  const handlePlayPause = useCallback(async () => {
    if (playing && audioRef.current) {
      audioRef.current.pause();
      setPlaying(false);
      return;
    }
    if (audioRef.current && audioUrlRef.current) {
      void audioRef.current.play();
      setPlaying(true);
      return;
    }
    if (loadingRef.current) return;
    loadingRef.current = true;
    setError(null);
    try {
      // A read that failed says so in words (fig 9), as Download does; a player that fails says it below.
      const url = await fetchBlobUrl().catch((err: unknown) => { throw isBlobDamaged(err) ? err : new Error(readError(err)); });
      if (!url) { setMissingRemote(true); return; }
      // The chip is gone (the note was left while the file loaded): the
      // unmount cleanup ran before there was a player to stop.
      if (!mountedRef.current) { URL.revokeObjectURL(url); return; }
      setMissingRemote(false);
      audioUrlRef.current = url;
      const audio = document.createElement('audio');
      audio.preload = 'auto';
      audioRef.current = audio;
      audio.onended = () => { setPlaying(false); setPosition(0); };
      // A recording's own header can understate its length - a three-second
      // one made here reported 1.52 - and the browser only corrects that as
      // it plays. Take every correction, and never let the thumb sit past
      // the end of its own track.
      audio.ondurationchange = () => {
        if (Number.isFinite(audio.duration) && audio.duration > 0) setDuration(audio.duration);
      };
      audio.ontimeupdate = () => {
        setPosition(audio.currentTime);
        setDuration((known) => (audio.currentTime > known ? audio.currentTime : known));
      };
      await new Promise<void>((resolve, reject) => {
        audio.oncanplaythrough = () => resolve();
        audio.onerror = () => reject(new Error('format'));
        audio.src = url;
        audio.load();
      });
      const known = await resolveDuration(audio);
      setDuration(known);
      await audio.play();
      setPlaying(true);
    } catch (err) {
      const msg = err instanceof Error ? err.message : '';
      if (isBlobDamaged(err)) setDamaged(true);
      else if (msg === 'format') { setFormatUnsupported(true); setError(null); }
      else { setError(msg || t('attachment.playbackFailed')); }
      setPlaying(false);
    } finally {
      loadingRef.current = false;
    }
  }, [playing, mimetype, fetchBlobUrl, t]);

  const sizeStr = filesize || '';
  // The type, then a PDF's page count once its first page is drawn, then the size.
  const metaStr = [
    mimeToLabel(isPdfFile ? 'application/pdf' : isMailFile ? 'message/rfc822' : mimetype || ''),
    pdfCover ? t('viewer.pageCount', { count: pdfCover.pages }) : '',
    sizeStr,
  ].filter(Boolean).join(' · ');
  const playable = isAudio && !formatUnsupported;
  // The tile opens the viewer, and the rest of the chip stays the editor's to
  // select, drag and delete. On the file card the picture above is the trigger.
  const tileOpens = viewable && !showPreview;

  // A plugin's text has a place only where the note can be edited and has
  // paragraphs (`canAddText`); `editable` is tracked, so the rows follow it.
  const addHere = editable && canAddText(editor);
  const addText = addHere
    ? {
        insert: (text: string) => {
          const pos = getPos();
          if (typeof pos !== 'number') throw new Error('gone');
          insertTextAfter(editor, pos, text);
        },
      }
    : {};
  const [pdfUndo, setPdfUndo] = useState<AudioAttrs | null>(null);
  useEffect(() => {
    if (!pdfUndo) return;
    const timer = setTimeout(() => setPdfUndo(null), CLEAN_UNDO_MS);
    return () => clearTimeout(timer);
  }, [pdfUndo]);
  const undoPdfEdit = () => {
    if (!pdfUndo) return;
    if (editable) updateAttributes(pdfUndo);
    setPdfUndo(null);
  };

  // Edit PDF (Pro): opens the lazy Edit PDF modal (organize, split, compress,
  // merge, export to images). Replace swaps the chip in place with 10s Undo;
  // Save copy inserts the new PDF right below this chip when editable.
  const pdfEdit = isPdfFile && uuid
    ? () => openPdfEditor({
        kind: 'edit',
        uuid,
        filename: filename || 'document.pdf',
        editable,
        load: async () => (await loadAttachmentData(uuid))?.data ?? null,
        ...(editable
          ? {
              onReplace: async (file: File) => {
                const stored = await storeAttachmentFile(file);
                if (!stored) return { ok: false as const, error: t('pdfEdit.saveFailed') };
                const before: AudioAttrs = { src, filename, filesize, mimetype };
                updateAttributes(stored.attrs);
                setPdfUndo(before);
                stored.uploaded.catch(() => {
                  try {
                    updateAttributes(before);
                  } catch {
                    // The chip is gone; the note keeps what it saved.
                  }
                });
                return { ok: true as const };
              },
              onSaveCopy: async (file: File) => {
                const stored = await storeAttachment(file);
                if (!stored) return { ok: false as const, error: t('pdfEdit.saveFailed') };
                const pos = getPos();
                const attachmentNode = editor.state.schema.nodes['attachment'];
                if (typeof pos !== 'number' || !attachmentNode || !editor.view.editable || editor.view.isDestroyed) {
                  stored.uploaded.catch(() => {});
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
                stored.uploaded.catch(() => {
                  if (editor.view.isDestroyed) return;
                  const { doc, tr } = editor.view.state;
                  let found = false;
                  doc.descendants((n, p) => {
                    if (found) return false;
                    if (n.type.name === 'attachment' && n.attrs.src === attachmentSrc) {
                      tr.delete(p, p + n.nodeSize);
                      found = true;
                      return false;
                    }
                  });
                  if (found) editor.view.dispatch(tr);
                });
                return { ok: true as const };
              },
              onInsertImages: async (files: File[]) => {
                const { triggerImageUpload } = await import('../EncryptedImage');
                let pos = getPos();
                if (typeof pos !== 'number' || !editor.view.editable || editor.view.isDestroyed) {
                  return { ok: false as const, error: t('pdfEdit.saveFailed') };
                }
                const current = editor.view.state.doc.nodeAt(pos);
                let insertPos = pos + (current?.nodeSize ?? 1);
                for (const file of files) {
                  if (editor.view.isDestroyed || !editor.view.editable) break;
                  const placed = await triggerImageUpload(file, editor.view, Math.min(insertPos, editor.view.state.doc.content.size));
                  if (placed) insertPos = Math.min(insertPos + 1, editor.view.state.doc.content.size);
                }
                return { ok: true as const };
              },
            }
          : {}),
      })
    : null;
  pdfEditRef.current = pdfEdit;

  // Text in pictures on a PDF: the sheet reads its text layer, and OCR only
  // the pages without one.
  const pdfText = isPdfFile && uuid && pluginsShown()
    ? (primary: 'copy' | 'add') => openPluginSheet({
        kind: 'ocr',
        source: 'pdf',
        primary,
        noteId: editorNote(editor),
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
  const plainTextAction = isTextFile && uuid
    ? async (mode: 'copy' | 'add') => {
        setError(null);
        try {
          const { decodeTextBytes, TEXT_INSERT_MAX_BYTES, TEXT_VIEW_MAX_BYTES } = await import('../textDecode');
          const cap = mode === 'add' ? TEXT_INSERT_MAX_BYTES : TEXT_VIEW_MAX_BYTES;
          const head = await loadAttachmentHead(uuid, cap);
          if (!head) { setMissingRemote(true); return; }
          setMissingRemote(false);
          setDamaged(false);
          const decoded = decodeTextBytes(head.data, head.totalBytes, cap);
          if (decoded.binary) { setError(t('textView.binary')); return; }
          if (!decoded.text.trim()) { setError(t('textView.empty')); return; }
          if (mode === 'copy') {
            await navigator.clipboard.writeText(decoded.text);
            setTextNotice(t('textView.copied'));
            return;
          }
          const pos = getPos();
          if (typeof pos !== 'number' || !editor.isEditable) return;
          insertTextAfter(editor, pos, decoded.text);
          if (decoded.truncated) {
            setTextNotice(t('textView.addedTruncated', {
              shown: formatBytes(decoded.shownBytes),
              total: formatBytes(decoded.totalBytes),
            }));
          }
        } catch (err) {
          if (isBlobDamaged(err)) setDamaged(true);
          else setError(readError(err));
        }
      }
    : null;
  // Voice to text on a recording or an imported audio file (free, D25; not
  // in iOS browsers, D24).
  const audioText = isAudio && uuid && voiceShown()
    ? () => openPluginSheet({
        kind: 'voice',
        noteId: editorNote(editor),
        load: async () => (await loadAttachmentData(uuid))?.data ?? null,
        mimetype: mimetype || '',
        ...addText,
      })
    : null;
  // Remove noise (Pro): one tap cleans the recording and swaps it in, with
  // Undo; no sheet and no preview (SE3). The job outlives the chip, so a
  // chip that mounts again takes a result that ended while it was gone.
  const cleanJob = useJobs().find((j) => j.pluginId === 'cleanup' && uuid !== null && cleanupSubjects.get(j.id) === uuid);
  const [cleanUndo, setCleanUndo] = useState<AudioAttrs | null>(null);
  // A swap of the file stops the player first: it holds the old file's address.
  const resetPlayer = () => {
    audioRef.current?.pause();
    audioRef.current = null;
    if (audioUrlRef.current) URL.revokeObjectURL(audioUrlRef.current);
    audioUrlRef.current = null;
    setPlaying(false);
    setPosition(0);
    setDuration(0);
  };
  const cleanStarted = useRef<{ at: number; done: number } | null>(null);
  const audioClean = isAudio && uuid && editable && !cleanJob && cleanupShown()
    ? () => openPluginSheet({
        kind: 'cleanup',
        noteId: editorNote(editor),
        subject: uuid,
        filename: filename || 'recording.m4a',
        load: async () => (await loadAttachmentData(uuid))?.data ?? null,
        store: storeAttachmentFile,
      })
    : null;
  useEffect(() => {
    if (!cleanJob || cleanJob.status !== 'done' || !editable) return;
    const { attrs, uploaded } = cleanJob.result as { attrs: AudioAttrs; uploaded: Promise<void> };
    const before = { src, filename, filesize, mimetype };
    dropJob(cleanJob.id);
    cleanupSubjects.delete(cleanJob.id);
    cleanStarted.current = null;
    resetPlayer();
    updateAttributes(attrs);
    setCleanUndo(before);
    // A cleaned file that never reaches the server must not stay in the note.
    uploaded.catch(() => {
      try {
        updateAttributes(before);
      } catch {
        // The chip is gone; the note keeps what it saved.
      }
    });
    // The result once, when it arrives.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cleanJob?.status, editable]);
  useEffect(() => {
    if (!cleanUndo) return;
    const timer = setTimeout(() => setCleanUndo(null), CLEAN_UNDO_MS);
    return () => clearTimeout(timer);
  }, [cleanUndo]);
  const undoClean = () => {
    if (!cleanUndo) return;
    resetPlayer();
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


  const primaryDownload = !viewable && !playable;
  const proMark = !planIsPro();
  const cleaning = !!cleanJob && (cleanJob.status === 'waiting' || cleanJob.status === 'running');
  const toolSignature = [viewable, pdfEdit, hasTextTool, primaryDownload, audioText, audioClean, cleaning, editable].map((v) => (v ? 1 : 0)).join('');
  const labelCount = [viewable, pdfEdit, hasTextTool, primaryDownload, audioText, cleaning || audioClean].filter(Boolean).length;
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
    formatUnsupported,
    thumbnailUrl,
    isImage,
    isPicture,
    isPdfFile,
    isMailFile,
    isTextFile,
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
