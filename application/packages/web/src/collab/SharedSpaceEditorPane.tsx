/**
 * Canonical PrivacyNotes editor host for Shared Spaces, mounting real item
 * editors, ShareMenu, NoteOptionsMenu, and WordCount against an isolated
 * Y.Doc with zero private-vault store access.
 */

import { Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { Editor as TipTapEditor } from '@tiptap/react';
import Collaboration from '@tiptap/extension-collaboration';
import CollaborationCaret from '@tiptap/extension-collaboration-caret';
import { CHUNKED_UPLOAD_THRESHOLD } from '../attachmentStore';
import type { SharedBlobTransport } from './sharedChunkedBlob';
import type { LocalNote } from '../db';
import type { FolderDef } from '../folders';
import type { SharedMediaHost } from '../image/sharedMediaBridge';
import { Editor, type EditorHandle } from '../Editor';
import { ConnectionsPill } from '../ConnectionsPill';
import { buildLinkIndex } from '../connectionsIndex';
import { TagInput, type TagInputHandle } from '../TagInput';
import { WordCount } from '../WordCount';
import type { SelectionCounts } from '../wordCountUtils';
import { DrawingItem } from '../drawing/DrawingItem';
import { lazyPart } from '../chunkLoad';
import { DETAIL_COLUMN, detailColumn } from '../detailPane';
import { isVaultItemType } from '../vaultExpiry';
import type { ContactEdit } from '../useNoteEditing';
import { parseNoteLinkTarget } from '../noteLinks';
import { setWikiLinkNavigator } from '../NoteLink';
import { setWikiLinkNoteContext, setWikiLinkNoteTitles, type NoteTitleEntry } from '../NoteLinkSuggestion';
import { deriveExcerpt, entryDayOf, noteLinkName, type JournalDays } from '../notesViewUtils';
import { applyScheduleEdit, SCHEDULE_KEYS } from '../schedule';
import { isTemplateTargetType, readTemplateMeta } from '../templates/templateMeta';
import type { useSharedTemplates } from './useSharedTemplates';
import { NoteOptionsMenu, type NoteOptionsView } from '../NoteOptionsMenu';
import { ShareMenu } from '../notesView/ShareMenu';
import { HoverLabel } from '../HoverLabel';
import { bindingKeyText, keyText } from '../shortcutMatch';
import { NOTE_FONT_KEY, readHeadingSizes, readNoteFont, serializeNoteFont } from '../noteFont';
import { setNoteSpellcheck, useNoteFullWidth, useNoteSpellcheckOff, useTheme } from '../theme';
import { textDirection } from '../textDirection';
import { syncTitleFade } from '../notesView/noteEditorPane/paneHeader';
import type { ConvertTarget } from '../noteTypes';
import {
  ArrowCounterClockwise,
  ArrowLeft,
  ArrowRight,
  CaretDown,
  DotsThreeOutlineVertical,
  DownloadSimple,
  FileArrowUp,
  Folder,
  FrameCorners,
  Hash,
  MarkdownLogo,
  PencilSimpleSlash,
  Trash,
  X,
} from '../icons';
import { Button, RowChip } from '../ui';
import { HeaderDivider } from '../notesView/NoteQuickActions';
import {
  ContentWidthButton,
  HEADER_BTN,
  HEADER_BTN_ACTIVE,
  HEADER_BTN_BASE,
  HEADER_BTN_COMPACT_BASE,
  HEADER_BTN_NARROW,
  HEADER_BTN_REST,
  HEADER_ICON,
  ZEN_BTN_ON,
  ZEN_BTN_REST,
} from '../notesView/noteEditorPane/headerButtons';
import { MAC_DRAG_PROPS } from '../macTitlebar';
import { TITLE_MAX_LENGTH } from '../useNoteEditing';
import { saveBlob, saveFailureText } from '../saveFile';
import { getSharedBlob, putSharedBlob } from './collabStore';
import type { EncryptedYjsSession } from './encryptedYjsSession';
import {
  bodyFragmentName,
  isMarkdownSharedKind,
  openSharedFile,
  readSharedFields,
} from './sharedSpaceModel';
import { noteTypeToSharedKind } from './sharedSpaceAdapter';
import {
  deleteCheckedSharedXmlTasks,
  sharedXmlTaskStats,
  uncheckAllSharedXmlTasks,
} from './sharedTaskDoc';
import { useSharedFileUpload, type UploadSharedBlob } from './useSharedItemActions';
import type { useSharedExports } from './useSharedExports';
import './collabCarets.css';

const EMPTY_DISMISSED: readonly string[] = [];
const EMPTY_STYLES = {};
const NOOP = () => {};
const NEVER_LOCKED = () => false;
const SHARED_MEANING_DOOR = { pro: false, onOpen: NOOP };

const VaultItemLazy = lazyPart(() => import('../VaultItem').then((m) => m.VaultItem));
const TemplateEditorBanner = lazyPart(() => import('../templates/TemplateEditorBanner').then(m => m.TemplateEditorBanner));
const ContactItemLazy = lazyPart(() => import('../ContactItem').then((m) => m.ContactItem));
const BookmarkItemLazy = lazyPart(() => import('../BookmarkItem').then((m) => m.BookmarkItem));
const CanvasItemLazy = lazyPart(() => import('../canvas/CanvasItem').then((m) => m.CanvasItem));
const DoodleItemLazy = lazyPart(() => import('../doodle/DoodleItem').then((m) => m.DoodleItem));

function SharedFileBody({
  sharedMedia,
  session,
  note,
  readOnly,
  blobTransport,
  onUploadBlob,
  onDownloadBlob,
  onDeleteBlob,
}: {
  sharedMedia?: SharedMediaHost;
  session: EncryptedYjsSession;
  note: LocalNote;
  readOnly: boolean;
  blobTransport?: SharedBlobTransport;
  onUploadBlob?: UploadSharedBlob;
  onDownloadBlob?: (blobId: string) => Promise<Uint8Array | null>;
  onDeleteBlob?: (blobId: string) => Promise<void>;
}) {
  const { t } = useTranslation(['collab', 'shell', 'media']);
  const [fields, setFields] = useState<Record<string, string>>(() => readSharedFields(session.doc, note.id));
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [statusNote, setStatusNote] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const map = session.doc.getMap<unknown>('fields');
    const sync = () => setFields(readSharedFields(session.doc, note.id));
    sync();
    map.observe(sync);
    return () => {
      map.unobserve(sync);
    };
  }, [session, note.id]);

  useEffect(() => {
    let active = true;
    let url: string | null = null;
    const blobId = fields.blobId;
    const fileKeyB64 = fields.fileKeyB64;
    const mime = fields.mime || 'application/octet-stream';
    if (!blobId || !fileKeyB64 || !mime.startsWith('image/')) {
      setPreviewUrl(null);
      return;
    }
    void (async () => {
      if (fields.format === '2') {
        setPreviewUrl(null);
        const result = await sharedMedia?.readBlob(blobId).catch(() => null);
        if (active && result) {
          url = URL.createObjectURL(new Blob([result.bytes as BlobPart], { type: mime }));
          setPreviewUrl(url);
        }
        return;
      }
      let ct = await getSharedBlob(blobId);
      if (!ct && onDownloadBlob) {
        ct = await onDownloadBlob(blobId).catch(() => null);
        if (ct && ct.length <= CHUNKED_UPLOAD_THRESHOLD) await putSharedBlob(session.spaceId, blobId, ct);
      }
      if (!ct || !active) return;
      try {
        const plain = openSharedFile(ct, fileKeyB64);
        url = URL.createObjectURL(new Blob([new Uint8Array(plain)], { type: mime }));
        if (active) setPreviewUrl(url);
      } catch {
        if (active) setPreviewUrl(null);
      }
    })();
    return () => {
      active = false;
      if (url) URL.revokeObjectURL(url);
    };
  }, [fields.blobId, fields.fileKeyB64, fields.format, fields.mime, sharedMedia, onDownloadBlob, session.spaceId]);

  const uploadFiles = useSharedFileUpload(session, onUploadBlob, onDeleteBlob, note.id, readOnly, blobTransport);
  const handleUpload = async (file: File) => {
    setBusy(true);
    setStatusNote(null);
    try {
      const saved = await uploadFiles([file], null, (err) => {
        setStatusNote(err instanceof Error ? err.message : t('errors.actionFailed'));
      });
      if (saved) setStatusNote(t('editor.fileSealed', { size: file.size.toLocaleString() }));
    } finally {
      setBusy(false);
    }
  };

  const handleDownload = async () => {
    if (!fields.blobId || !fields.fileKeyB64) return;
    setBusy(true);
    setStatusNote(null);
    try {
      const filename = fields.fileName || note.title || 'shared-file';
      if (fields.format === '2') {
        const saved = await sharedMedia?.saveToDisk?.(fields.blobId, filename);
        if (!saved) setStatusNote(t('editor.blobUnavailable'));
        else if (!saved.ok && saved.reason === 'failed') setStatusNote(saveFailureText(saved, t('media:attachment.downloadFailed')));
        return;
      }
      let ct = await getSharedBlob(fields.blobId);
      if (!ct && onDownloadBlob) {
        ct = await onDownloadBlob(fields.blobId);
        if (ct && ct.length <= CHUNKED_UPLOAD_THRESHOLD) await putSharedBlob(session.spaceId, fields.blobId, ct);
      }
      if (!ct) {
        setStatusNote(t('editor.blobUnavailable'));
        return;
      }
      const plain = openSharedFile(ct, fields.fileKeyB64);
      const blob = new Blob([new Uint8Array(plain)], { type: fields.mime || 'application/octet-stream' });
      const saved = await saveBlob(blob, filename);
      if (!saved.ok && saved.reason === 'failed') setStatusNote(saveFailureText(saved, t('media:attachment.downloadFailed')));
    } catch (err) {
      setStatusNote(err instanceof Error ? err.message : t('errors.actionFailed'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex-1 overflow-y-auto p-4 sm:p-6">
      <div className={`${DETAIL_COLUMN} space-y-4 rounded-xl border border-divider bg-surface-0 p-5`}>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0">
            <div dir="auto" className="truncate text-title font-semibold text-pn">{fields.fileName || note.title}</div>
            <div className="text-meta text-pn-muted">
              {fields.size ? t('editor.fileSizeBytes', { size: Number(fields.size).toLocaleString() }) : t('editor.perFileKeyHint')}
            </div>
          </div>
          <div className="flex items-center gap-2">
            <input
              ref={fileRef}
              type="file"
              className="hidden"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) void handleUpload(f);
                e.target.value = '';
              }}
            />
            {!readOnly && (
              <Button variant="primary" icon={<FileArrowUp aria-hidden="true" />} disabled={busy} onClick={() => fileRef.current?.click()}>
                {fields.blobId ? t('editor.replaceFile') : t('editor.attachFile')}
              </Button>
            )}
            {fields.blobId && (
              <Button variant="secondary" icon={<DownloadSimple aria-hidden="true" />} disabled={busy} onClick={() => void handleDownload()}>
                {t('editor.downloadFile')}
              </Button>
            )}
          </div>
        </div>
        {previewUrl && (
          <img
            src={previewUrl}
            alt={fields.fileName || t('editor.imagePreviewAlt')}
            className="max-h-80 rounded-lg border border-divider bg-surface-1 object-contain"
          />
        )}
        {statusNote && <p className="text-help text-pn-muted">{statusNote}</p>}
      </div>
    </div>
  );
}

export function SharedSpaceEditorPane({
  session,
  sharedMedia,
  templates,
  journalDays,
  onSetJournalDate,
  note,
  allNotes,
  notesById,
  folders,
  tagCounts,
  bookmarkKeys,
  isTrash = false,
  readOnly,
  zenMode = false,
  onExitZen,
  history,
  showHistory = true,
  user,
  onlinePeers = [],
  exportsApi,
  onBack,
  onSelectNote,
  onTitleChange,
  onTagsChange,
  onTrackersPatch,
  onToggleStar,
  onToggleLocked,
  onConvertType,
  onDuplicate,
  onCopyNoteLink,
  onOpenFolderPicker,
  onBodySave,
  onVaultSave,
  onContactSave,
  onPreviewChange,
  onSelectTag,
  onTrash,
  onRestore,
  onDeleteForever,
  blobTransport,
  onUploadBlob,
  onDownloadBlob,
  onDeleteBlob,
}: {
  session: EncryptedYjsSession;
  sharedMedia?: SharedMediaHost;
  templates?: ReturnType<ReturnType<typeof useSharedTemplates>['editorProps']>;
  journalDays?: JournalDays;
  onSetJournalDate?: (id: string, day: string) => void;
  note: LocalNote;
  allNotes: readonly LocalNote[];
  notesById: ReadonlyMap<string, LocalNote>;
  folders: readonly FolderDef[];
  tagCounts: { tags: [string, number][]; untagged: number };
  bookmarkKeys: Map<string, string>;
  isTrash?: boolean;
  readOnly: boolean;
  zenMode?: boolean;
  onExitZen?: () => void;
  history?: { canGoBack: boolean; canGoForward: boolean; step: (direction: 1 | -1) => void };
  showHistory?: boolean;
  user: { name: string; color: string };
  onlinePeers?: readonly { clientId: number; name: string; color: string }[];
  exportsApi: ReturnType<typeof useSharedExports>;
  onBack?: () => void;
  onSelectNote: (id: string) => void;
  onTitleChange: (id: string, title: string) => void;
  onTagsChange: (id: string, tags: string[]) => void;
  onTrackersPatch: (id: string, patch: Record<string, unknown>) => void;
  onToggleStar: (id: string, starred: boolean) => void;
  onToggleLocked: (id: string, locked: boolean) => void;
  onConvertType: (id: string, target: ConvertTarget) => void;
  onDuplicate: (id: string) => void;
  onCopyNoteLink: (note: LocalNote) => void;
  onOpenFolderPicker: (id: string) => void;
  onBodySave: (id: string, body: string) => void;
  onVaultSave: (id: string, body: string, trackers?: Record<string, unknown>) => Promise<boolean>;
  onContactSave: (id: string, build: ContactEdit) => Promise<boolean>;
  onPreviewChange: (id: string, markdown: string) => void;
  onSelectTag: (tag: string) => void;
  onTrash: () => void;
  onRestore: () => void;
  onDeleteForever: () => void;
  blobTransport?: SharedBlobTransport;
  onUploadBlob?: UploadSharedBlob;
  onDownloadBlob?: (blobId: string) => Promise<Uint8Array | null>;
  onDeleteBlob?: (blobId: string) => Promise<void>;
}) {
  const { t } = useTranslation(['collab', 'common', 'notes', 'shell', 'importExport']);
  const { theme, contentWidth, cycleContentWidth, spellcheck } = useTheme();
  const noteFullWidth = useNoteFullWidth(note.id);
  const noteSpellOff = useNoteSpellcheckOff(note.id);

  const [draftName, setDraftName] = useState('');
  const [titleFocused, setTitleFocused] = useState(false);
  const titleInputRef = useRef<HTMLTextAreaElement | null>(null);
  useLayoutEffect(() => {
    const field = titleInputRef.current;
    if (!field) return;
    const sync = () => syncTitleFade(field, !titleFocused);
    sync();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(sync);
    ro.observe(field);
    return () => ro.disconnect();
  }, [note.title, titleFocused, note.id]);
  const [editorState, setEditorState] = useState<{ noteId: string; editor: TipTapEditor } | null>(null);
  const editorInstance = editorState?.noteId === note.id ? editorState.editor : null;
  const [toolbarVisible, setToolbarVisible] = useState(true);
  const [tagRowToggled, setTagRowToggled] = useState(false);
  const [pendingTagFocus, setPendingTagFocus] = useState(false);
  const [showShareMenu, setShowShareMenu] = useState(false);
  const [showNoteOptions, setShowNoteOptions] = useState(false);
  const [optionsStartView, setOptionsStartView] = useState<NoteOptionsView>('main');
  const [selectionCounts, setSelectionCounts] = useState<SelectionCounts | null>(null);
  const localEditorRef = useRef<EditorHandle | null>(null);
  const editorRef = templates?.editorRef ?? localEditorRef;
  const tagInputRef = useRef<TagInputHandle | null>(null);
  const noteOptionsButtonRef = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    setDraftName('');
    setTagRowToggled(false);
    setShowShareMenu(false);
    setShowNoteOptions(false);
    setSelectionCounts(null);
  }, [note.id]);

  // Scope `[[` note-link autocomplete and clicks strictly to this Shared Space.
  const sharedNoteTitles = useMemo<NoteTitleEntry[]>(
    () => allNotes.map((n) => ({ id: n.id, title: n.title, type: n.type, archived: n.archived === 1 })),
    [allNotes],
  );
  const sharedLinkIndex = useMemo(
    () => buildLinkIndex(allNotes, {
      nameOf: (n) => noteLinkName(n, false),
      isSource: (n) => n.type !== 'drawing' && n.type !== 'canvas' && n.type !== 'doodle' && n.type !== 'file',
    }),
    [allNotes],
  );
  const currentNoteEntry = useMemo<NoteTitleEntry>(
    () => ({ id: note.id, title: note.title, type: note.type, archived: note.archived === 1 }),
    [note.id, note.title, note.type, note.archived],
  );
  useEffect(() => {
    if (!editorInstance) return;
    setWikiLinkNoteTitles(editorInstance, sharedNoteTitles);
    setWikiLinkNoteContext(editorInstance, currentNoteEntry);
    setWikiLinkNavigator(editorInstance, (target) => {
      const { note: targetTitle } = parseNoteLinkTarget(target);
      if (!targetTitle) return;
      const needle = targetTitle.trim().toLowerCase();
      const hit = sharedNoteTitles.find((entry) => entry.title.trim().toLowerCase() === needle);
      if (hit) onSelectNote(hit.id);
    });
  }, [editorInstance, sharedNoteTitles, currentNoteEntry, onSelectNote]);

  const sharedKind = noteTypeToSharedKind(note.type);
  const isRichText = isMarkdownSharedKind(sharedKind);
  const isVault = isVaultItemType(note.type);
  const isCanvasFamily = note.type === 'drawing' || note.type === 'canvas' || note.type === 'doodle';
  const column = !isRichText && !isCanvasFamily ? detailColumn(note.type) : 'pn-content-col';
  const itemLocked = note.locked === 1 && !readOnly;
  const effectiveReadOnly = readOnly || isTrash || note.locked === 1;
  const insert = !effectiveReadOnly && isTemplateTargetType(note.type) ? templates : undefined;
  const noteFont = readNoteFont(note.trackers as Record<string, unknown> | undefined);
  const activeFolder = note.folderId ? folders.find((f) => f.id === note.folderId)?.name ?? null : null;
  const hasTagOrFolder = note.tags.length > 0 || activeFolder !== null;
  const tagRowShown = note.type !== 'file' && (hasTagOrFolder || tagRowToggled);
  const canToggleTagRow = note.type !== 'file' && !isTrash;
  const linkLabel = noteLinkName(note, false);

  const openAndFocusTags = useCallback(() => {
    setTagRowToggled(true);
    setPendingTagFocus(true);
  }, []);

  useEffect(() => {
    if (!pendingTagFocus || !tagRowShown) return;
    setPendingTagFocus(false);
    tagInputRef.current?.focus();
  }, [pendingTagFocus, tagRowShown]);

  const taskStats = isRichText && !effectiveReadOnly
    ? sharedXmlTaskStats(session.doc, note.id)
    : { total: 0, checked: 0, unsorted: false };

  // Memoize Yjs Collaboration extensions per note so Editor mounts once per note id.
  const userRef = useRef(user);
  userRef.current = user;
  const collabBinding = useMemo(() => {
    if (!isRichText) return undefined;
    return {
      extensions: [
        Collaboration.configure({
          document: session.doc,
          field: bodyFragmentName(note.id),
        }),
        CollaborationCaret.configure({
          provider: session,
          user: userRef.current,
        }),
      ],
    };
  }, [isRichText, session, note.id]);

  const widthNextLabel =
    contentWidth === 'default'
      ? t('notes:editor.widthWide')
      : contentWidth === 'wide'
        ? t('notes:editor.widthFull')
        : t('notes:editor.widthDefault');

  const folderChip = !isTrash && (activeFolder || !effectiveReadOnly) ? (
    effectiveReadOnly ? (
      <RowChip icon={<Folder className="shrink-0 text-label" />} empty={!activeFolder}>
        {activeFolder ?? t('shell:folders.chipUnfiled')}
      </RowChip>
    ) : (
      <HoverLabel label={t('shell:contextMenu.moveToFolder')} position="below" className="inline-flex shrink-0">
        <RowChip
          icon={<Folder className="shrink-0 text-label" />}
          empty={!activeFolder}
          onClick={() => onOpenFolderPicker(note.id)}
          label={t('shell:contextMenu.moveToFolder')}
          trailing={<CaretDown size={9} className="shrink-0 opacity-70" aria-hidden="true" />}
        >
          {activeFolder ?? t('shell:folders.chipUnfiled')}
        </RowChip>
      </HoverLabel>
    )
  ) : null;

  const tagInput = tagRowShown && (
    <TagInput
      ref={tagInputRef}
      key={`tags-${note.id}`}
      tags={note.tags}
      allTags={tagCounts.tags}
      leading={folderChip}
      onChange={(tags) => onTagsChange(note.id, tags)}
      onSelectTag={onSelectTag}
      readOnly={effectiveReadOnly}
    />
  );

  return (
    <div
      data-note-full-width={noteFullWidth ? '' : undefined}
      className="flex min-h-0 min-w-0 flex-1 flex-col bg-surface-2"
    >
      {/* Matches NoteEditorPane's h-14 borderless title header */}
      <div
        {...MAC_DRAG_PROPS}
        data-pn-editor-header
        className="pn-mac-editor-head flex justify-center min-h-11 sm:min-h-14 py-1.5 [@media(hover:none)]:py-0 sm:py-0 md:h-14 border-b border-divider shrink-0 select-none"
      >
        <div className={`flex items-center gap-0.5 px-2 sm:px-6 min-w-0 ${column}`}>
          {onBack && !zenMode && (
            <button
              type="button"
              onClick={onBack}
              aria-label={t('notes:editor.backToList')}
              className={`md:hidden ${HEADER_BTN} -ms-1`}
            >
              <ArrowLeft size={HEADER_ICON} aria-hidden="true" />
            </button>
          )}
          {showHistory && history && !zenMode && (
            <div className="hidden md:flex shrink-0 items-center md:-ms-2">
              {([-1, 1] as const).map((direction) => {
                const command = direction === -1 ? 'historyBack' : 'historyForward';
                const enabled = direction === -1 ? history.canGoBack : history.canGoForward;
                const label = t(`common:palette.commands.${command}`);
                return (
                  <HoverLabel key={command} label={label} keys={keyText(command)} position="below-start">
                    <button
                      type="button"
                      aria-label={label}
                      aria-disabled={!enabled}
                      onClick={() => { if (enabled) history.step(direction); }}
                      className={`${HEADER_BTN_NARROW} aria-disabled:opacity-30`}
                    >
                      {direction === -1
                        ? <ArrowLeft size={HEADER_ICON} className="rtl:-scale-x-100" aria-hidden="true" />
                        : <ArrowRight size={HEADER_ICON} className="rtl:-scale-x-100" aria-hidden="true" />}
                    </button>
                  </HoverLabel>
                );
              })}
              <HeaderDivider className="ms-1 me-0.5" />
            </div>
          )}
          <div className="flex min-w-0 flex-1 me-1.5">
            <textarea
              ref={titleInputRef}
              dir="auto"
              data-title-dir={textDirection(note.title) ?? undefined}
              aria-label={t('editor.itemTitleAria')}
              value={note.title}
              placeholder={draftName || t('common:state.untitled')}
              maxLength={TITLE_MAX_LENGTH}
              rows={1}
              wrap="off"
              disabled={effectiveReadOnly}
              readOnly={effectiveReadOnly}
              onFocus={() => setTitleFocused(true)}
              onBlur={(e) => {
                e.currentTarget.scrollLeft = 0;
                setTitleFocused(false);
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.metaKey && !e.ctrlKey) {
                  e.preventDefault();
                  return;
                }
                if (e.key === 'Tab' && !e.shiftKey && canToggleTagRow) {
                  e.preventDefault();
                  if (tagInputRef.current) tagInputRef.current.focus();
                  else openAndFocusTags();
                }
              }}
              onChange={(e) => onTitleChange(note.id, e.target.value.replace(/\n/g, ''))}
              className={`pn-note-title flex-1 min-w-0 bg-transparent text-heading sm:text-display lg:text-display-2 font-semibold tracking-tight focus:outline-none placeholder:text-pn-muted placeholder:font-normal disabled:opacity-60 resize-none overflow-x-auto overflow-y-hidden leading-tight whitespace-nowrap [scrollbar-width:none] [&::-webkit-scrollbar]:hidden${effectiveReadOnly ? ' select-none' : ''}`}
            />
          </div>

          {onlinePeers.length > 0 && !isTrash && (
            <span
              className="hidden sm:inline-flex shrink-0 items-center -space-x-1 me-1"
              aria-label={t('workspace.activeCollaboratorsAria')}
            >
              {onlinePeers.slice(0, 3).map((peer) => (
                <HoverLabel key={peer.clientId} label={peer.name} position="below">
                  <span
                    className="inline-flex h-5 w-5 items-center justify-center rounded-full text-meta font-semibold text-white ring-1 ring-surface-2"
                    style={{ backgroundColor: peer.color }}
                  >
                    {peer.name.slice(0, 1).toUpperCase()}
                  </span>
                </HoverLabel>
              ))}
            </span>
          )}

          {canToggleTagRow && !zenMode && (
            <HoverLabel label={t('shell:tagsRail.tags')} keys={bindingKeyText({ key: 'Tab' })} position="below">
              <button
                type="button"
                tabIndex={-1}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => {
                  if (tagRowShown && !hasTagOrFolder) setTagRowToggled(false);
                  else openAndFocusTags();
                }}
                aria-label={t('shell:tagsRail.tags')}
                aria-pressed={tagRowShown}
                className={`${HEADER_BTN_COMPACT_BASE} ${tagRowShown ? HEADER_BTN_ACTIVE : HEADER_BTN_REST}`}
              >
                <Hash size={HEADER_ICON} aria-hidden="true" />
              </button>
            </HoverLabel>
          )}

          {isTrash ? (
            <>
              {!readOnly && (
                <>
                  <HoverLabel label={t('shell:contextMenu.restore')} position="below">
                    <button
                      type="button"
                      onClick={onRestore}
                      aria-label={t('shell:contextMenu.restore')}
                      className="ms-1 inline-flex items-center gap-1.5 rounded-md px-2.5 py-2 text-body font-medium text-success hover:bg-pn/5 transition shrink-0"
                    >
                      <ArrowCounterClockwise aria-hidden="true" />
                      <span className="hidden sm:inline">{t('shell:contextMenu.restore')}</span>
                    </button>
                  </HoverLabel>
                  <HoverLabel label={t('shell:contextMenu.deleteForever')} position="below">
                    <button
                      type="button"
                      onClick={onDeleteForever}
                      aria-label={t('shell:contextMenu.deleteForever')}
                      className="ms-1 inline-flex items-center gap-1.5 rounded-md px-2.5 py-2 text-body font-medium text-danger hover:bg-pn/5 transition shrink-0"
                    >
                      <Trash aria-hidden="true" />
                      <span className="hidden sm:inline">{t('shell:contextMenu.deleteForever')}</span>
                    </button>
                  </HoverLabel>
                </>
              )}
            </>
          ) : (
            <>
              {!zenMode && (
                <ShareMenu
                  open={showShareMenu}
                  onClose={() => setShowShareMenu(false)}
                  onToggle={() => { setShowNoteOptions(false); setShowShareMenu((v) => !v); }}
                  triggerHidden={false}
                  fallbackAnchorRef={noteOptionsButtonRef}
                  selected={note}
                  exportSingleMarkdown={exportsApi.exportSingleMarkdown}
                  exportSingleHtml={exportsApi.exportSingleHtml}
                  exportSingleImage={exportsApi.exportSingleImage}
                  exportSingleDocx={exportsApi.exportSingleDocx}
                  exportSingleXlsx={exportsApi.exportSingleXlsx}
                  exportSingleCsv={exportsApi.exportSingleCsv}
                  printNote={exportsApi.printNote}
                  exportDrawing={exportsApi.exportDrawing}
                  exportCanvas={exportsApi.exportCanvas}
                  exportDoodle={exportsApi.exportDoodle}
                  isDark={theme === 'dark'}
                  onCopyNoteLink={linkLabel ? onCopyNoteLink : null}
                />
              )}

              {isRichText && (zenMode ? (
                <ContentWidthButton contentWidth={contentWidth} onCycle={cycleContentWidth} />
              ) : (
                <HoverLabel label={widthNextLabel} position="below-end">
                  <button
                    type="button"
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={cycleContentWidth}
                    aria-label={widthNextLabel}
                    aria-pressed={contentWidth !== 'default' || noteFullWidth}
                    className={`${HEADER_BTN_COMPACT_BASE} ${contentWidth !== 'default' || noteFullWidth ? HEADER_BTN_ACTIVE : HEADER_BTN_REST}`}
                  >
                    <FrameCorners size={HEADER_ICON} aria-hidden="true" />
                  </button>
                </HoverLabel>
              ))}

              {isRichText && !effectiveReadOnly && (
                <HoverLabel label={toolbarVisible ? t('notes:editor.hideToolbar') : t('notes:editor.showToolbar')} position="below-end">
                  <button
                    type="button"
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => setToolbarVisible((v) => !v)}
                    aria-label={toolbarVisible ? t('notes:editor.hideToolbar') : t('notes:editor.showToolbar')}
                    aria-pressed={toolbarVisible}
                    className={zenMode ? (toolbarVisible ? ZEN_BTN_ON : ZEN_BTN_REST) : `${HEADER_BTN_COMPACT_BASE} ${toolbarVisible ? HEADER_BTN_ACTIVE : HEADER_BTN_REST}`}
                  >
                    <MarkdownLogo size={20} aria-hidden="true" />
                  </button>
                </HoverLabel>
              )}
            </>
          )}

          <div className="relative shrink-0">
            <HoverLabel label={t('shell:noteOptionsMenu.noteOptions')} position="below-end">
              <button
                ref={noteOptionsButtonRef}
                type="button"
                onClick={() => {
                  setShowShareMenu(false);
                  setOptionsStartView('main');
                  setShowNoteOptions((v) => !v);
                }}
                aria-label={t('shell:noteOptionsMenu.noteOptions')}
                aria-expanded={showNoteOptions}
                className={zenMode ? (showNoteOptions ? ZEN_BTN_ON : ZEN_BTN_REST) : `${HEADER_BTN_BASE} w-8 -me-1 sm:me-0 ${showNoteOptions ? HEADER_BTN_ACTIVE : HEADER_BTN_REST}`}
              >
                <DotsThreeOutlineVertical size={HEADER_ICON} aria-hidden="true" />
              </button>
            </HoverLabel>
            {showNoteOptions && (
              <NoteOptionsMenu
                shared
                allowFullWidth={isRichText}
                coverEditor={isRichText && !effectiveReadOnly && editorInstance ? editorInstance.view : undefined}
                note={note}
                isPro={true}
                onClose={() => setShowNoteOptions(false)}
                anchorRef={noteOptionsButtonRef}
                initialView={optionsStartView}
                isTrash={isTrash}
                onRestore={!readOnly ? onRestore : undefined}
                onDeleteForever={!readOnly ? onDeleteForever : undefined}
                onToggleStar={!readOnly && !isTrash ? () => onToggleStar(note.id, note.starred !== 1) : undefined}
                onDuplicate={!readOnly && !isTrash ? () => onDuplicate(note.id) : undefined}
                onSaveAsTemplate={insert?.onSaveAsTemplate}
                onSetJournalDate={!effectiveReadOnly && note.type === 'journal' && onSetJournalDate
                  ? day => onSetJournalDate(note.id, day) : undefined}
                journalDays={journalDays}
                schedule={!effectiveReadOnly && note.type === 'journal' ? {
                  occurrence: null,
                  onEdit: edit => {
                    const next = applyScheduleEdit(note.trackers, 'journal', entryDayOf(note), edit);
                    onTrackersPatch(note.id, Object.fromEntries(SCHEDULE_KEYS.map(key => [key, next[key]])));
                  },
                } : undefined}
                onTrash={!readOnly && !isTrash ? onTrash : undefined}
                onSetLocked={!readOnly && !isTrash ? (locked) => onToggleLocked(note.id, locked) : () => {}}
                onSetPinProtected={() => {}}
                onRequestRemoveProtection={() => {}}
                onOpenUpgrade={() => {}}
                onSetPin={() => {}}
                onMoveToFolder={!readOnly && !isTrash ? () => onOpenFolderPicker(note.id) : undefined}
                onConvertType={!effectiveReadOnly && isTemplateTargetType(note.type) ? (target) => onConvertType(note.id, target) : undefined}
                noteFont={isRichText ? noteFont : undefined}
                onSetNoteFont={
                  isRichText && !effectiveReadOnly
                    ? (font) => onTrackersPatch(note.id, { [NOTE_FONT_KEY]: serializeNoteFont(font) })
                    : undefined
                }
                spellcheck={
                  isRichText && !effectiveReadOnly && spellcheck
                    ? { on: !noteSpellOff, onToggle: () => setNoteSpellcheck(note.id, noteSpellOff) }
                    : undefined
                }
                onFindReplace={isRichText && !effectiveReadOnly ? () => editorRef.current?.toggleReplace() : undefined}
                onUncheckAllTasks={
                  isRichText && !effectiveReadOnly && taskStats.total > 1 && taskStats.checked > 0
                    ? () => uncheckAllSharedXmlTasks(session.doc, note.id)
                    : undefined
                }
                onDeleteCheckedTasks={
                  isRichText && !effectiveReadOnly && taskStats.checked > 0
                    ? () => deleteCheckedSharedXmlTasks(session.doc, note.id)
                    : undefined
                }
              />
            )}
          </div>
          {zenMode && onExitZen && (
            <HoverLabel label={t('notes:zen.exitHover')} keys={keyText('escape')} position="below-end">
              <button
                type="button"
                onClick={onExitZen}
                aria-label={t('notes:zen.exitHover')}
                className="ms-1 shrink-0 inline-flex items-center justify-center gap-1.5 h-8 w-8 sm:w-auto sm:px-3 rounded-md border border-divider bg-surface-2 text-body font-medium text-pn-soft hover:text-accent hover:border-accent/50 transition"
              >
                <X aria-hidden="true" />
                <span className="hidden sm:inline">{t('notes:zen.exit')}</span>
              </button>
            </HoverLabel>
          )}
        </div>
      </div>

      {/* Subtle Read-only bar when item is marked read-only (matching Private Spaces) */}
      {itemLocked && !isTrash && (
        <div className="shrink-0 border-b border-divider bg-surface-1/70">
          <div className={`flex items-center justify-between gap-2 px-4 py-1.5 sm:px-6 text-small text-pn-muted ${column}`}>
            <span className="inline-flex items-center gap-1.5">
              <PencilSimpleSlash size={14} className="shrink-0 text-accent" aria-hidden="true" />
              <span>{t('notes:noteRow.readOnly')}</span>
            </span>
            <button
              type="button"
              onClick={() => onToggleLocked(note.id, false)}
              className="font-medium text-accent hover:underline"
            >
              {t('common:actions.turnOff', { defaultValue: 'Turn off' })}
            </button>
          </div>
        </div>
      )}

      {/* Body mounted via PrivacyNotes' real item editors */}
      {isRichText ? (
        <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
          <div className="flex min-h-0 flex-1 flex-col overflow-y-auto overflow-x-hidden">
            {note.type === 'template' && templates && !effectiveReadOnly && (
              <Suspense fallback={null}>
                <TemplateEditorBanner
                  noteId={note.id}
                  meta={readTemplateMeta(note.trackers)}
                  isDefaultForType={templates.isDefaultForType}
                  onChangeMeta={templates.onChangeMeta}
                  onToggleDefault={templates.onToggleDefault}
                  onOpenTemplates={templates.onOpenTemplates}
                  onUseTemplate={templates.onUseTemplate}
                  onInsertBodyToken={token => editorRef.current?.insertPlainText(token)}
                />
              </Suspense>
            )}
            <div className="pn-content-col flex min-h-full flex-col px-4 pt-2 sm:px-6">
              {tagInput}
              <div className="pn-collab-editor flex min-h-0 flex-1 flex-col">
                <Editor
                  ref={editorRef}
                  key={note.id}
                  value=""
                  onChange={(md) => onPreviewChange(note.id, md)}
                  onSelectionChange={setSelectionCounts}
                  readOnly={effectiveReadOnly}
                  noSpellcheck={noteSpellOff}
                  toolbarVisible={toolbarVisible && !effectiveReadOnly}
                  isPro={true}
                  hideEncryptedMedia={!sharedMedia}
                  sharedMedia={sharedMedia}
                  noteTitle={note.title}
                  noteFont={noteFont}
                  headingSizes={readHeadingSizes(note.trackers)}
                  onInsertTemplate={insert?.onOpenInsertPicker}
                  templateCandidates={insert?.candidates}
                  onPickSlashTemplate={insert?.onPickSlashTemplate}
                  onSetNoteFont={
                    !effectiveReadOnly
                      ? (font) => onTrackersPatch(note.id, { [NOTE_FONT_KEY]: serializeNoteFont(font) })
                      : undefined
                  }
                  allTags={tagCounts.tags}
                  onSelectTag={onSelectTag}
                  connections={(open, onOpenChange) => (
                    <ConnectionsPill
                      note={note} notes={allNotes} index={sharedLinkIndex} relatedIndexVersion={0}
                      linkSuggestions={false} dismissedSuggestions={EMPTY_DISMISSED} liveBody={note.body}
                      onHideSuggestions={NOOP} onDismissSuggestion={NOOP} onRestoreSuggestion={NOOP}
                      meaningDoor={SHARED_MEANING_DOOR} itemStyles={EMPTY_STYLES} folders={folders}
                      isPro={true} isNoteLocked={NEVER_LOCKED} onOpen={(target) => onSelectNote(target.id)}
                      open={open} onOpenChange={onOpenChange}
                    />
                  )}
                  onReady={editor => {
                    setEditorState({ noteId: note.id, editor });
                    if (effectiveReadOnly || !templates?.hasPendingInit) return;
                    void import('../templates/editorTemplateInsert').then(({ insertTemplateMarkdownInEditor }) => {
                      if (!session.canEdit() || editor.isDestroyed || !editor.isEditable || editorRef.current?.getEditor() !== editor) return;
                      const markdown = templates.consumePendingInit(note.id);
                      if (markdown && !session.doc.getXmlFragment(bodyFragmentName(note.id)).length) {
                        insertTemplateMarkdownInEditor(editor, markdown);
                      }
                    });
                  }}
                  collab={collabBinding}
                />
              </div>
            </div>
          </div>
          {!zenMode && (
            <div className="shrink-0 border-t border-divider/60 bg-surface-2 px-4 py-1.5 sm:px-6">
              <div className="pn-content-col flex items-center justify-between gap-2">
                <WordCount key={note.id} body={note.body} selection={selectionCounts} />
              </div>
            </div>
          )}
        </div>
      ) : isCanvasFamily ? (
        <div className="flex min-h-0 flex-1 flex-col">
          {tagInput && <div className="pn-content-col px-4 pt-2 sm:px-6">{tagInput}</div>}
          {note.type === 'drawing' ? (
            <DrawingItem key={note.id} note={note} shared={true} readOnly={effectiveReadOnly} onBodyChange={onBodySave} />
          ) : note.type === 'canvas' ? (
            <Suspense fallback={null}>
              <CanvasItemLazy
                key={note.id} note={note} shared={true} readOnly={effectiveReadOnly}
                onBodyChange={onBodySave}
                lookupNote={(rawTitle) => {
                  const needle = parseNoteLinkTarget(rawTitle.trim()).note.trim().toLowerCase();
                  if (!needle) return null;
                  const hit = allNotes.find((n) => noteLinkName(n, false).trim().toLowerCase() === needle);
                  return hit ? { id: hit.id, title: noteLinkName(hit, false), excerpt: deriveExcerpt(hit, false), locked: false } : null;
                }}
                isProtected={false}
              />
            </Suspense>
          ) : (
            <Suspense fallback={null}>
              <DoodleItemLazy key={note.id} note={note} shared={true} readOnly={effectiveReadOnly} onBodyChange={onBodySave} />
            </Suspense>
          )}
        </div>
      ) : note.type === 'file' ? (
        <SharedFileBody
          session={session} note={note} readOnly={effectiveReadOnly} blobTransport={blobTransport}
          sharedMedia={sharedMedia} onUploadBlob={onUploadBlob} onDownloadBlob={onDownloadBlob} onDeleteBlob={onDeleteBlob}
        />
      ) : (
        <div className="flex-1 overflow-y-auto px-4 py-2 sm:px-6">
          <div className={`${DETAIL_COLUMN} flex min-h-full flex-col`}>
            {tagInput}
            <Suspense fallback={null}>
              {isVault ? (
                <VaultItemLazy
                  key={note.id} note={note} isTrash={isTrash} shared={true} isPro={true}
                  onTitleChange={onTitleChange} onSave={(id, body, trackers) => onVaultSave(id, body, trackers)}
                  onPinProtectedChange={NOOP} onOpenUpgrade={NOOP} onDraftName={setDraftName}
                />
              ) : note.type === 'contact' ? (
                <ContactItemLazy
                  key={note.id} note={note} isTrash={isTrash} shared={true} readNote={(id) => notesById.get(id)}
                  onDraftName={setDraftName} onBodyChange={(id, build) => onContactSave(id, build)} onPinProtectedChange={NOOP}
                />
              ) : (
                <BookmarkItemLazy
                  key={note.id} note={note} bookmarkKeys={bookmarkKeys} isTrash={isTrash} shared={true}
                  onBodyChange={onBodySave} onPinProtectedChange={NOOP}
                />
              )}
            </Suspense>
          </div>
        </div>
      )}
    </div>
  );
}
