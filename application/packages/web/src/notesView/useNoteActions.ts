import { setLocked, setPinProtected, duplicateNote, createNote, setArchived, updateNoteFrom, trashNote, permanentlyDelete, undoNoteSplit, setStarred } from '../notesRepo';
import { gateUntilUnlock, clearNoteRelock } from '../pin';
import type { LocalNote } from '../db';
import { openPluginSheet } from '../plugins/pluginDoors';
import { inSection } from '../sectionLock';
import { canSplitNote } from '../notesViewUtils';
import type { SizeToast } from './shellTypes';
import { useRef, useEffect, useState, type RefObject } from 'react';
import { prepareBurnPayload } from '../burnShare';
import { resolveNoteBackgroundColor } from '../itemStyles';
import { readNoteFont } from '../noteFont';
import type { EditorHandle } from '../Editor';
import type { TFunction } from 'i18next';
import type { useShellState, useSettingsState } from './useShellState';

/**
 * Handlers for one note: read-only, PIN protection, duplicate, translate, split and its undo, star, archive and burn share.
 */
export function useNoteActions(args: {
  shell: ReturnType<typeof useShellState>;
  settingsBag: ReturnType<typeof useSettingsState>;
  refresh: () => Promise<LocalNote[]>;
  scheduleSync: () => void;
  isNoteLocked: (n: LocalNote) => boolean;
  editorRef: RefObject<EditorHandle | null>;
  withFreshestBody: (n: LocalNote) => LocalNote;
  liveNotes: LocalNote[];
  isEditorStale: (noteId: string) => boolean;
  t: TFunction<"notes", undefined>;
  applyTaskRewrite: (n: LocalNote, rewrite: (id: string, body: string, isGated: (n: LocalNote) => boolean) => Promise<string | null>) => Promise<void>;
  askOrArchive: (count: number, run: () => Promise<void>) => void;
  displayNotes: LocalNote[];
  closedScopeRef: RefObject<string | null>;
  listScope: string;
  selectedIds: Set<string>;
  selectionAllArchived: boolean;
  handleBulkArchive: () => Promise<void>;
  handleBulkDuplicate: () => Promise<void>;
}) {
  const {
    shell, settingsBag, refresh, scheduleSync, isNoteLocked, editorRef, withFreshestBody, liveNotes, isEditorStale, t,
    applyTaskRewrite, askOrArchive, displayNotes, closedScopeRef, listScope, selectedIds, selectionAllArchived,
    handleBulkArchive, handleBulkDuplicate,
  } = args;
  const {
    setPinUnlockVersion, gateCopy, setSelectedId, selectedId, flashToast, sizeToastShown, showSizeToast, setBurnError,
    setBurnTarget,
  } = shell;
  const { notes, protectedViews, userSettings } = settingsBag;
  /** Pro: toggle lock on a note. Caller checks isPro first. */
  async function handleSetLocked(id: string, locked: boolean) {
    await setLocked(id, locked);
    await refresh();
    scheduleSync();
  }

  /** Pro: toggle PIN-protect on a note. Caller checks isPro first. */
  async function handleSetPinProtected(id: string, pinProtected: boolean) {
    if (pinProtected) gateUntilUnlock(id); else clearNoteRelock(id);
    setPinUnlockVersion((v) => v + 1);
    await setPinProtected(id, pinProtected);
    await refresh();
    scheduleSync();
  }

  /** Duplicate a note: same body/tags/star, new id, "(copy)" suffix. */
  async function handleDuplicate(id: string) {
    const source = notes.find((n) => n.id === id);
    const copy = await duplicateNote(id);
    if (!copy) return;
    if (source && isNoteLocked(source)) gateCopy(copy.id);
    await refresh();
    setSelectedId(copy.id);
    scheduleSync();
  }

  /**
   * Translate notes on one note: the sheet reads its freshest Markdown and
   * saves the translation as a new note in the same folder, with the same
   * tags (a journal entry's translation is a note: the day keeps one entry),
   * under a title no other note has, and in the archive when the note is.
   * A translation is not writing done here: no day ledger, no count, no
   * place. One that leaves a protected section for one that is not carries
   * the PIN flag, and is gated while its note is, as Duplicate's copy
   * (beta #239 item 12). The note itself never changes (D15).
   * Spec: docs/internal/plans/plugins.md (section 6.5)
   */
  function openTranslate(n: LocalNote) {
    if (n.id === selectedId) editorRef.current?.flushPendingSave();
    openPluginSheet({
      kind: 'translate',
      noteId: n.id,
      title: n.title,
      body: withFreshestBody(n).body,
      save: async (title, body) => {
        const type = n.type === 'task' ? 'task' : 'note';
        const created = await createNote(title && freeTitle(title), body, n.tags, false, type, n.folderId ?? null, { counted: false });
        if (inSection(n, protectedViews) && !inSection({ type }, protectedViews)) {
          await setPinProtected(created.id, true);
          if (isNoteLocked(n)) gateCopy(created.id);
        }
        if (n.archived === 1) await setArchived(created.id, true);
        await refresh();
        setSelectedId(created.id);
        scheduleSync();
      },
    });
  }

  /** `base`, or `base 2`, `base 3` and on: a title no live note has. */
  function freeTitle(base: string): string {
    const taken = new Set(liveNotes.map((x) => x.title));
    let title = base;
    for (let i = 2; taken.has(title); i++) title = `${base} ${i}`;
    return title;
  }

  /**
   * "Split note": the part of the open note from the split point down
   * (splitIndex in noteSplit.ts) becomes a new note in the same folder, with
   * the same tags, and the old note ends with a note-link to it. The old note
   * takes its new body as one step of its editor's history; the toast's Undo
   * puts the whole body back and deletes the new note. A read-only or
   * PIN-protected note, or one the editor cannot divide, is left alone.
   * Spec: docs/internal/specs/note-size-limit.md
   */
  async function handleSplitNote(n: LocalNote) {
    if (!canSplitNote(n) || n.id !== selectedId || isEditorStale(n.id)) return;
    const ed = editorRef.current;
    ed?.flushPendingSave();
    const parts = ed?.splitParts();
    if (!ed || !parts || !parts.tail.trim()) {
      flashToast(t('split.cannot'));
      return;
    }
    const original = withFreshestBody(n).body;
    // The closing hashes come off with trims, not a lazy group: `(.+?)\s*#*\s*$`
    // was cubic on a heading line ending in spaces (5,000 took 24 s).
    const heading = /^ {0,3}#{1,6}\s+(.*)$/.exec(parts.tail.split('\n', 1)[0] ?? '')?.[1]?.trimEnd().replace(/#+$/, '').trimEnd();
    const base = (heading || t('split.continuedTitle', { title: n.title || t('common:state.untitled') })).replace(/[[\]|]/g, '');
    const title = freeTitle(base);
    const created = await createNote(title, parts.tail, n.tags, false, 'note', n.folderId ?? null);
    // Match the editor's serialization: a trailing newline would look like
    // an edit on its next flush and prevent an otherwise unchanged Undo.
    const head = `${parts.head.trimEnd()}\n\n${t('split.continuedIn', { link: `[[${title}]]` })}`;
    let written = false;
    await applyTaskRewrite(n, async (id, body) => {
      const ok = await updateNoteFrom(id, (current) => (current.body === body ? { body: head } : null));
      written = !!ok;
      return ok ? head : null;
    });
    if (!written) {
      await trashNote(created.id);
      await permanentlyDelete(created.id);
      await refresh();
      flashToast(t('split.cannot'));
      return;
    }
    sizeToastShown.current.add(n.id);
    await refresh();
    scheduleSync();
    showSizeToast({ kind: 'split', noteId: n.id, newId: created.id, title, head, tail: parts.tail, original, newUpdatedAt: created.updatedAt });
  }

  /** Undo only an unchanged split; editor buffers count as changes too. */
  async function undoSplit(toast: Extract<SizeToast, { kind: 'split' }>) {
    editorRef.current?.flushPendingSave();
    const n = notes.find((x) => x.id === toast.noteId);
    const child = notes.find((x) => x.id === toast.newId);
    if (!n || !child || isEditorStale(n.id) || isEditorStale(child.id) ||
      withFreshestBody(n).body !== toast.head || withFreshestBody(child).body !== toast.tail) return;
    await applyTaskRewrite(n, async () => (await undoNoteSplit(toast)) ? toast.original : null);
    await refresh();
    scheduleSync();
  }

  /** Toggle the starred flag on a note. */
  async function handleToggleStar(id: string, starred: boolean) {
    await setStarred(id, starred);
    await refresh();
    scheduleSync();
  }

  /** Archive or unarchive a note. Archiving the open note closes it, as a
   *  trash does, once the note has left the list (below). */
  async function handleToggleArchive(id: string, archived: boolean) {
    const run = async () => {
      if (archived && selectedId === id) archiveMoveOn.current = id;
      await setArchived(id, archived);
      await refresh();
      scheduleSync();
    };
    if (archived) askOrArchive(1, run);
    else await run();
  }
  // The open note was archived: once the refresh shows it archived, close it
  // if this list no longer holds it, and the pane stays empty (#823). A list
  // that shows archived items (the Archive view, All with archived shown)
  // keeps it open.
  const archiveMoveOn = useRef<string | null>(null);
  useEffect(() => {
    const pending = archiveMoveOn.current;
    if (!pending) return;
    const n = notes.find((x) => x.id === pending);
    if (n && n.archived !== 1) return;
    archiveMoveOn.current = null;
    if (selectedId !== pending || displayNotes.some((x) => x.id === pending)) return;
    closedScopeRef.current = listScope;
    setSelectedId(null);
  }, [notes, displayNotes, selectedId, listScope]);

  /** The selection's Archive: a selection that is all archived unarchives
   *  at once, anything else archives every item and asks first (#713). */
  function requestBulkArchive() {
    if (selectedIds.size === 0 || selectionAllArchived) void handleBulkArchive();
    else askOrArchive(selectedIds.size, handleBulkArchive);
  }

  /** The selection's Duplicate asks first when it would copy more than one
   *  item, since a wrong tap makes copies nobody can tell apart (#805). One
   *  item copies at once, as the note's own Duplicate does. */
  const [duplicatePending, setDuplicatePending] = useState<number | null>(null);
  function requestBulkDuplicate() {
    if (selectedIds.size > 1) setDuplicatePending(selectedIds.size);
    else void handleBulkDuplicate();
  }

  /** Open the Share & Burn After Reading modal, which creates the link. */
  function handleBurnShare(n: LocalNote) {
    // What travels is decided in one place, so the "..." menu can dim the
    // Burn button on exactly the notes this refuses. Spec: packages/web/src/burnShare.ts.
    const payload = prepareBurnPayload(n);
    if (!payload) {
      setBurnError(t('burn.mediaOnly'));
      setTimeout(() => setBurnError(null), 5000);
      return;
    }
    const color = resolveNoteBackgroundColor(n, userSettings.itemStyles, userSettings.tintNotes, userSettings.noteColorStyle);
    const font = readNoteFont(n.trackers);
    setBurnTarget({ title: n.title, color, font, ...payload });
  }
  return {
    handleSetLocked, handleSetPinProtected, handleDuplicate, openTranslate, handleSplitNote, undoSplit, handleToggleStar,
    handleToggleArchive, requestBulkArchive, duplicatePending, setDuplicatePending, requestBulkDuplicate, handleBurnShare,
  };
}
