import { useEffect, useLayoutEffect, useRef, useState, type Dispatch, type MutableRefObject, type SetStateAction } from 'react';
import type { TFunction } from 'i18next';
import { canonical } from '../trackerTypes';
import { createNote } from '../notesRepo';
import { parseMarkdownFile } from '../import/markdownFile';
import type { LocalNote } from '../db';
import type { View } from '../views';
import type { OpenedMarkdownFile, OpenedMarkdownDir } from '../markdownFolder/types';
import { onFileExitBlocked, unwrittenFile } from '../markdownFolder/fileExit';
import { findDraft, trashAfterSave } from '../markdownFolder/fileDraft';
import { useTagIndex } from '../markdownFolder/useTagIndex';
import { usePendingFileOpens } from '../markdownFolder/usePendingFileOpens';
import { beginFolderRead, isMissingFile, openFailedText, type OpenedFileRef } from '../markdownFolder/fileAccess';
import { useFolderRestore } from '../markdownFolder/useFolderRestore';
import { useFolderRefresh } from '../markdownFolder/useFolderRefresh';

/**
 * The Markdown pillar's state and actions: the open folder and file, the rail
 * filters, saving files into the encrypted notes, and moving files to the
 * folder's `.trash/`. The panes stay static imports of NotesView (see there).
 */
export function useMarkdownPillar({
  view,
  setView,
  openMarkdownView,
  onTransfer,
  notes,
  setNotes,
  setSelectedId,
  t,
  flashToast,
  spaceFolderForNew,
  fileFocusRef,
  notesListCollapsed,
  setSidebarCollapsed,
  setNotesListCollapsed,
}: {
  view: View;
  setView: Dispatch<SetStateAction<View>>;
  /** Switches to the Markdown pillar through the shell's view handler so any
   *  open note (tabbed or not) clears out of the editor pane instead of hiding
   *  the opened file underneath it. */
  openMarkdownView: () => void;
  onTransfer: Parameters<typeof usePendingFileOpens>[2];
  notes: LocalNote[];
  setNotes: Dispatch<SetStateAction<LocalNote[]>>;
  setSelectedId: Dispatch<SetStateAction<string | null>>;
  t: TFunction;
  flashToast: (message: string) => void;
  /** The folder a new item lands in, so a saved file follows the open space. */
  spaceFolderForNew: () => string | null | false;
  fileFocusRef: MutableRefObject<boolean | null>;
  notesListCollapsed: boolean;
  setSidebarCollapsed: Dispatch<SetStateAction<boolean>>;
  setNotesListCollapsed: Dispatch<SetStateAction<boolean>>;
}) {
  /** The Markdown pillar's open file. Lives here rather than inside the pane
   *  because both columns need it: the list column shows its name and tags, the
   *  editor column shows its contents. Session-only and never persisted - it is
   *  a handle on a file the user picked, not app data. */
  const [markdownFile, setMarkdownFile] = useState<OpenedMarkdownFile | null>(null);
  /** The Markdown pillar's open folder and its scanned entries. Session-only
   *  and never persisted: on the web these are handles the browser will not let
   *  us re-acquire without another user gesture, so remembering them across a
   *  reload would promise something we cannot deliver. */
  const [markdownDir, setMarkdownDir] = useState<OpenedMarkdownDir | null>(null);
  /** Rail filters for the Markdown pillar. Both narrow the same list; neither
   *  touches note state, so they live here purely because the rail and the list
   *  are rendered from two different places in this shell. */
  const [markdownDirFilter, setMarkdownDirFilter] = useState<string | null>(null);
  const [markdownTagFilter, setMarkdownTagFilter] = useState<string | null>(null);
  /** The filter the Markdown pane opens with, set by the All list's Markdown
   *  entry and read once when the pane mounts. */
  const [markdownFilterSeed, setMarkdownFilterSeed] = useState('');
  useEffect(() => {
    if (view !== 'markdown') setMarkdownFilterSeed('');
    else {
      const file = unwrittenFile();
      if (file) setMarkdownFile((current) => current ?? file);
    }
  }, [view]);
  useEffect(() => onFileExitBlocked((file) => {
    setMarkdownFile(file);
    openMarkdownView();
  }), [openMarkdownView]);
  /** The Markdown reference card, opened by the `?` on the folder row. */
  const [markdownExplain, setMarkdownExplain] = useState(false);
  const [markdownDelete, setMarkdownDelete] = useState<OpenedMarkdownFile | null>(null);
  type Target = { file?: OpenedFileRef; id?: string | null };
  const confirmation = useRef(0);
  useLayoutEffect(() => () => { confirmation.current++; }, [markdownDir?.ref]);
  const [bulkTrash, setBulkTrash] = useState<{
    ref: OpenedMarkdownDir['ref']; paths: string[]; files: Target[];
  } | null>(null);
  const markdownDeleteMany = bulkTrash?.paths ?? null;
  async function setMarkdownDeleteMany(paths: string[] | null) {
    const request = ++confirmation.current;
    if (!paths || !markdownDir) { setBulkTrash(null); return; }
    const byPath = new Map(markdownDir.entries.map((e) => [e.relPath, e.ref]));
    const files = await Promise.all(paths.map(async (path) => {
      const file = byPath.get(path);
      return { file, id: await file?.trashIdentity?.() };
    }));
    if (request === confirmation.current) setBulkTrash({ ref: markdownDir.ref, paths, files });
  }

  useLayoutEffect(() => {
    const folder = markdownDir?.ref;
    return () => { if (folder) beginFolderRead(folder); };
  }, [markdownDir?.ref, markdownFile?.ref]);

  // A second click can arrive before React publishes the first commit.
  const queue = useRef(Promise.resolve());
  const index = useRef<{ rows: LocalNote[]; saved?: Map<string, LocalNote[]> }>({ rows: notes });
  useLayoutEffect(() => { index.current = { rows: notes }; }, [notes]);

  const active = useRef(0);
  const [question, setQuestion] = useState<{ many: boolean; answer: (yes: boolean) => void } | null>(null);
  const pending = useRef<((yes: boolean) => void) | null>(null);
  useEffect(() => () => {
    active.current++;
    pending.current?.(false);
  }, [view, markdownDir?.ref]);
  function copies(many = false) {
    const session = active.current;
    let permission: boolean | undefined;
    function key(note: Pick<LocalNote, 'title' | 'tags' | 'trackers'> & { type?: string }) {
      return canonical([note.type ?? 'note', note.title, [...new Set(note.tags)].sort(), note.trackers ?? {}]);
    }
    async function copy(filename: string, raw: string, folder: () => string | null | false) {
      const current = index.current;
      const saved = current.saved ?? new Map<string, LocalNote[]>();
      function add(note: LocalNote) {
        const matches = saved.get(note.body);
        if (matches) matches.push(note);
        else saved.set(note.body, [note]);
      }
      if (!current.saved) {
        for (const n of current.rows) if (!n.trashed && !n.deleted) add(n);
        current.saved = saved;
      }
      const parsed = parseMarkdownFile(filename, raw);
      const { title, body, tags, type, trackers } = parsed;
      // Older copies stored the whole file as a plain note, front matter included.
      const legacy = raw !== body && saved.get(raw);
      const id = key(parsed);
      // Unannotated files cannot express trackers added to the saved copy.
      const plain = raw === body && !type && !trackers;
      const existing = saved.get(body)?.find((n) => key(plain && n.trackers ? { ...n, trackers: undefined } : n) === id)
        ?? (legacy ? legacy.find((n) => n.type === 'note') : undefined);
      if (existing) return { note: existing, title, skipped: true };

      if (active.current !== session) return null;
      if (saved.has(body)) {
        permission ??= await new Promise<boolean>((resolve) => {
          pending.current?.(false);
          const answer = (yes: boolean) => {
            if (pending.current !== answer) return;
            pending.current = null;
            setQuestion(null);
            resolve(yes);
          };
          pending.current = answer;
          setQuestion({ many, answer });
        });
        if (!permission || active.current !== session) return null;
      }
      const folderId = folder();
      if (folderId === false) return null;
      const note = await createNote(title, body, tags, false, type ?? 'note', folderId, { counted: false, trackers });
      add(note);
      if (index.current !== current) index.current.rows = [note, ...index.current.rows];
      setNotes((prev) => [note, ...prev]);
      return { note, title, skipped: false };
    }
    return (filename: string, raw: string, folder: () => string | null | false) => {
      const result = queue.current.then(() => copy(filename, raw, folder));
      queue.current = result.then(() => {}, () => {});
      return result;
    };
  }

  async function handleImportMarkdown(filename: string, raw: string) {
    try {
      const result = await copies()(filename, raw, spaceFolderForNew);
      if (!result) return;
      const { note, title, skipped } = result;
      setView('all');
      setSelectedId(note.id);
      flashToast(skipped ? t('shell:markdown.alreadySavedToast', { title }) : t('shell:markdown.importedToast', { title }));
    } catch {
      flashToast(t('shell:vaultItem.saveFailed'));
    }
  }

  function reportBatch(result: { saved: number; skipped: number; failed: string[]; missing: string[] }) {
    const { saved, skipped, missing, failed } = result;
    if (failed.length || missing.length) flashToast(t('shell:markdown.copySummary', {
      saved, skipped, failed: failed.length, missing: missing.length,
    }));
    else flashToast(skipped > 0
      ? t('shell:markdown.importedManySkippedToast', { saved, skipped })
      : t('shell:markdown.importedManyToast', { count: saved }));
  }

  async function handleImportMarkdownMany(paths: string[]) {
    if (!markdownDir) return;
    const byPath = new Map(markdownDir.entries.map((e) => [e.relPath, e.ref]));
    const copy = copies(true);
    const folderId = spaceFolderForNew();
    if (folderId === false) return;
    const result = { saved: 0, skipped: 0, declined: [] as string[], missing: [] as string[], failed: [] as string[] };
    for (const path of paths) {
      const ref = byPath.get(path);
      if (!ref) { result.missing.push(path); continue; }
      let raw: string;
      try {
        const draft = findDraft(ref, markdownDir.ref);
        draft?.pane?.flush();
        raw = draft?.raw ?? await ref.read();
      } catch (err) {
        (isMissingFile(err) ? result.missing : result.failed).push(path);
        continue;
      }
      try {
        const saved = await copy(ref.name, raw, () => folderId);
        if (!saved) { result.declined.push(path); continue; }
        if (saved.skipped) result.skipped++;
        else result.saved++;
      } catch { result.failed.push(path); }
    }
    if (result.declined.length) flashToast(t('shell:markdown.declinedSummary', {
      saved: result.saved, skipped: result.skipped, declined: result.declined.length,
      missing: result.missing.length, failed: result.failed.length,
    }));
    else reportBatch(result);
    return result;
  }

  async function moveToTrash(ref: OpenedMarkdownDir['ref'], files: Target[]) {
    let failed = false;
    for (const { file, id } of files) {
      if (!file) { failed = true; continue; }
      try {
        const original = await trashAfterSave(ref, file, id);
        setMarkdownFile((current) => current && (current.ref === file || current.ref === original) ? null : current);
      } catch {
        failed = true;
      }
    }
    try {
      const next = await ref.scan();
      setMarkdownDir((current) => current?.ref === ref ? { ref, entries: next } : current);
    } catch {
      failed = true;
    }
    if (failed) flashToast(t('shell:markdown.deleteFailed'));
  }

  async function handleMarkdownDeleteMany(paths: string[]) {
    setMarkdownDeleteMany(null);
    if (!bulkTrash || paths !== bulkTrash.paths || bulkTrash.ref !== markdownDir?.ref) {
      flashToast(t('shell:markdown.deleteFailed'));
      return;
    }
    await moveToTrash(bulkTrash.ref, bulkTrash.files);
  }

  async function handleMarkdownDelete(file: OpenedMarkdownFile) {
    setMarkdownDelete(null);
    const folder = file.folder ?? findDraft(file.ref)?.folder;
    if (!markdownDir || (folder ? folder !== markdownDir.ref : !markdownDir.entries.some((e) => e.ref === file.ref))) {
      flashToast(t('shell:markdown.deleteFailed'));
      return;
    }
    await moveToTrash(markdownDir.ref, [{ file: file.ref, id: file.desktopId }]);
  }
  // Tags live inside files, so they need a read of every one - a background
  // pass, deliberately not part of the scan, so the list is usable immediately.
  const markdownTags = useTagIndex(markdownDir?.entries ?? null, markdownDir?.ref);
  // Restored at app start rather than when the pillar is first opened, so the
  // sidebar's file count is there on launch instead of only after a visit.
  const markdownRestore = useFolderRestore(markdownDir, setMarkdownDir, markdownFile !== null);
  // Nothing watches the folder, so this is what notices a file added or removed
  // by Obsidian, git or Finder while the app was in the background. Straight to
  // `setMarkdownDir` and not through the list's `onDir`, which also clears the
  // rail filters: the user did not change folder, and having their subfolder
  // selection dropped by a background refresh would be its own bug.
  useFolderRefresh(markdownDir, setMarkdownDir);
  // A double-click in Finder or Explorer lands here, once auth and the app lock
  // are behind us. Switching through `openMarkdownView` clears any open note
  // (tabbed or not), so the file is shown straight away instead of sitting
  // behind an active tab.
  usePendingFileOpens(
    (file, launched) => {
      setMarkdownFile(file);
      openMarkdownView();
      // Started by the file: the window takes the file window size too. An app
      // that was already open keeps its size; only the panes fold.
      if (launched) void import('../markdownFolder/fileWindow').then((m) => m.enterFileWindow());
      // A file opened from the file manager gets the window to itself, the way
      // a Markdown editor opens one: the sidebar and the list fold away. The
      // list's saved state is kept aside and comes back when the reader leaves
      // the Markdown view; the expand handles bring either one back sooner.
      if (fileFocusRef.current === null) fileFocusRef.current = notesListCollapsed;
      setSidebarCollapsed(true);
      setNotesListCollapsed(true);
    },
    // The window came forward because the user double-clicked something. Saying
    // nothing at that point is indistinguishable from the app ignoring them.
    (err) => flashToast(openFailedText(t, err)),
    onTransfer,
  );

  return {
    markdownFile, setMarkdownFile,
    markdownDir, setMarkdownDir,
    markdownDirFilter, setMarkdownDirFilter,
    markdownTagFilter, setMarkdownTagFilter,
    markdownFilterSeed, setMarkdownFilterSeed,
    markdownExplain, setMarkdownExplain,
    markdownDelete, setMarkdownDelete,
    markdownDeleteMany, setMarkdownDeleteMany,
    handleImportMarkdown, handleImportMarkdownMany,
    handleMarkdownDelete, handleMarkdownDeleteMany,
    markdownTags, markdownRestore, markdownCopyPrompt: question,
  };
}
