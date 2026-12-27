/**
 * The web clipper inside the app: Save as note on a bookmark, and the Clip page window of
 * the + menu. It holds the running clips (one per bookmark), finds the note each bookmark was
 * clipped into, and writes the note (or the bookmark, when the page cannot be clipped).
 */
import { useCallback, useMemo, useState } from 'react';
import type { SupabaseClient } from '@notes/shared';
import i18n from '../i18n';
import type { LocalNote } from '../db';
import { buildClipNoteMap, clipTrackers } from '../clipLink';
import { buildLinkBody, buildLinkKeyMap, linkDedupeKey, parseLinkBody } from '../linkBody';
import { createNote } from '../notesRepo';
import type { ClipErrorReason } from '../clipDownload';
import { useDownloadToken } from '../sessionToken';
import type { ClipDraft, SavedClip } from '../clipPage';
import { clipLabels, noticeFor, readClipPictures, resultText, type ClipJob, type ClipNotice } from '../clipMessages';

export type { ClipJob, ClipNotice } from '../clipMessages';

export function useClipper({
  pubkey,
  imageStoreRef,
  supabase,
  notes,
  refresh,
  runSync,
  folderForNew,
  flashToast,
  revealNote,
}: {
  pubkey: string;
  imageStoreRef: React.RefObject<import('../imageStore').ImageStore | null>;
  supabase: SupabaseClient;
  /** Every note that is not deleted, trashed ones included. */
  notes: readonly LocalNote[];
  refresh: () => Promise<unknown>;
  runSync: () => Promise<void>;
  /** The folder a new item goes into: the open space's, or none. */
  folderForNew: () => string | null | false;
  flashToast: (message: string) => void;
  revealNote: (note: LocalNote) => void;
}) {
  const [jobs, setJobs] = useState<Record<string, ClipJob>>({});
  const [notices, setNotices] = useState<Record<string, ClipNotice>>({});
  const [clipWindow, setClipWindow] = useState<{ url: string; onCreated?: (id: string) => void } | null>(null);

  const clipNotes = useMemo(() => buildClipNoteMap(notes), [notes]);
  const clipNoteFor = useCallback(
    (bookmark: LocalNote): LocalNote | undefined => {
      const { url } = parseLinkBody(bookmark.body);
      return url ? clipNotes.get(linkDedupeKey(url)) : undefined;
    },
    [clipNotes],
  );

  /** The note an address was clipped into, when there is one. */
  const clipNoteForUrl = useCallback(
    (url: string): LocalNote | undefined => clipNotes.get(linkDedupeKey(url)),
    [clipNotes],
  );

  const token = useDownloadToken(supabase, pubkey);
  const ownerFor = useCallback((open?: () => boolean) => ({
    pubkey, current: () => token.current() && open?.() !== false,
  }), [pubkey, token]);

  /** The bookmark for `url`, made when none is saved, as New Bookmark makes one. */
  const ensureBookmark = useCallback(async (url: string, open: () => boolean) => {
    const owner = ownerFor(open);
    const keys = buildLinkKeyMap(notes.filter((n) => n.trashed !== 1));
    if (!owner.current() || keys.has(linkDedupeKey(url))) return;
    try {
      const folderId = folderForNew();
      if (folderId === false) throw new Error(i18n.t('shell:markdown.saveFailed'));
      return await createNote('', buildLinkBody(url), [], false, 'link', folderId, { owner });
    } catch (error) {
      if (owner.current()) throw error;
    }
  }, [notes, folderForNew, ownerFor]);

  /** Write the clipped note for the bookmark at `url`, then say how it went. */
  const writeNote = useCallback(async (url: string, saved: SavedClip, open?: () => boolean): Promise<LocalNote> => {
    const owner = ownerFor(open);
    token.signal?.throwIfAborted();
    if (!owner.current()) throw new Error('cancelled');
    const folderId = folderForNew();
    if (folderId === false) throw new Error(i18n.t('shell:markdown.saveFailed'));
    const note = await createNote(saved.title, saved.body, [], false, 'note', folderId, { trackers: clipTrackers(url), owner });
    if (!owner.current()) return note;
    await refresh();
    if (!owner.current()) return note;
    void runSync();
    flashToast(resultText(saved));
    return note;
  }, [folderForNew, refresh, runSync, flashToast, token, ownerFor]);

  const setJob = (id: string, job: ClipJob | null) =>
    setJobs((all) => {
      const next = { ...all };
      if (job) next[id] = job;
      else delete next[id];
      return next;
    });

  /** Save as note on a bookmark: the main text, with its pictures unless
   *  the person switched them off. The bookmark is the fallback: when the
   *  page cannot be clipped, it stays as it is and its pane says why. */
  const saveBookmarkAsNote = useCallback(async (bookmark: LocalNote) => {
    const { url } = parseLinkBody(bookmark.body);
    if (!url || jobs[bookmark.id] || !token.current()) return;
    const origin = imageStoreRef.current;
    setNotices((all) => {
      const next = { ...all };
      delete next[bookmark.id];
      return next;
    });
    setJob(bookmark.id, { step: 'page', done: 0, total: 0 });
    try {
      const clip = await import('../clipPage');
      const source = await clip.downloadPage(url, token);
      if (!token.current()) return;
      const found = await clip.clipOf(source, 'main');
      if (!found || !(await clip.clipFitsNote(found))) {
        const notice = { text: i18n.t(found ? 'shell:clipper.tooLong' : 'shell:clipper.noMainText') };
        setNotices((all) => ({ ...all, [bookmark.id]: notice }));
        flashToast(notice.text);
        return;
      }
      const progress = (done: number, total: number) => setJob(bookmark.id, { step: 'pictures', done, total });
      const draft: ClipDraft = await clip.downloadPictures(found, source, token, progress, readClipPictures());
      if (!token.current()) return;
      const saved = await clip.finishClip(draft, clipLabels(), progress, undefined, token.current, origin);
      await writeNote(url, saved);
      // No window asked first: the pane says what the window would have.
      const { isShortText } = await import('@notes/clipper');
      if (isShortText(found.markdown)) {
        setNotices((all) => ({ ...all, [bookmark.id]: { text: i18n.t('shell:clipper.shortTextSaved') } }));
      }
    } catch (err) {
      if (!token.current()) return;
      const reason = (err as { reason?: ClipErrorReason }).reason ?? 'failed';
      const notice = noticeFor(reason);
      setNotices((all) => ({ ...all, [bookmark.id]: notice }));
      // The menu path has no pane open to show the line, so it is said here too.
      flashToast(notice.text);
    } finally {
      setJob(bookmark.id, null);
    }
  }, [jobs, token, writeNote, flashToast, imageStoreRef]);

  /** The window saved a clip: only the note, which names its page in
   *  `clipSource`; a second bookmark item would double every clip. */
  const saveFromWindow = useCallback(async (url: string, saved: SavedClip, open: () => boolean): Promise<void> => {
    const note = await writeNote(url, saved, open);
    if (!open() || !token.current()) return;
    if (clipWindow?.onCreated) clipWindow.onCreated(note.id);
    else revealNote(note);
  }, [writeNote, revealNote, token, clipWindow]);

  /** The page could not be clipped: the bookmark is kept as the fallback. */
  const keepBookmark = useCallback(async (url: string, open: () => boolean): Promise<void> => {
    const bookmark = await ensureBookmark(url, open);
    if (!open() || !token.current()) return;
    await refresh();
    if (!open() || !token.current()) return;
    if (bookmark) clipWindow?.onCreated?.(bookmark.id);
    void runSync();
  }, [ensureBookmark, refresh, runSync, token, clipWindow]);

  return {
    jobs,
    notices,
    clipNoteFor,
    clipNoteForUrl,
    saveBookmarkAsNote,
    windowOpen: clipWindow !== null,
    imageStoreRef,
    windowUrl: clipWindow?.url ?? '',
    onCreated: clipWindow?.onCreated,
    openClipWindow: (url = '', onCreated?: (id: string) => void) => setClipWindow({ url, onCreated }),
    closeClipWindow: () => setClipWindow(null),
    saveFromWindow,
    keepBookmark,
    token,
  };
}
