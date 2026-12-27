import { commitShare, shareSources, type ShareSource } from '../shareReceipts';
import { normalizeTag, listNotes, updateNoteFrom, createNote, getNote } from '../notesRepo';
import { toLocalIso, estimateBlobBytes } from '../notesViewUtils';
import { newJournalTitle } from '../newItem';
import { checkInEntry } from '../checkIn';
import { useShareInbox, type ShareOrg, type ShareApproval, type SharedItem } from '../useShareInbox';
import { hasLiveSignIn, isLivePhrase } from '../liveSignIn';
import { duplicateBookmarkId, buildLinkKeyMap, buildLinkBody, parseLinkBody, updateLinkBody } from '../linkBody';
import { readClipPictures, clipLabels, resultText } from '../clipMessages';
import { clipTrackers } from '../clipLink';
import { appendTaskToListOrQuickTasks } from '../tasks';
import { formatSharedTaskLine } from '../tasks/bodyEdits';
import { currentImageOptions } from '../imageProcessing';
import { storePictureWithOutcome } from '../EncryptedImage';
import { IMAGE_REF_PREFIX } from '../mediaRefs';
import { PRO_BASE_STORAGE_BYTES } from '../pricing';
import { uploadFailure } from '../uploadFailure';
import { validateAttachment, formatFileSize } from '../attachmentValidation';
import { proUnlocked } from '../demo';
import { attachmentLine } from '../fileNames';
import type { TaskPort } from './useStandalone';
import { detectPlatform } from '../devices';
import type { UserSettings } from '../userSettings';
import type { LocalNote } from '../db';
import type { Authed } from './shellTypes';
import type { useClipper } from './useClipper';
import type { TFunction } from 'i18next';
import type { RefObject } from 'react';
import type { ImageStore } from '../imageStore';
import type { AttachmentStore } from '../attachmentStore';
import type { useFilesUpload } from './useFilesUpload';
import type { useNoteLists } from './useNoteLists';
import type { useShellState } from './useShellState';
import type { useStorageQuota } from './useStorageUsage';

export type ShareAsk = { items: SharedItem[]; resolve: (choice: ShareApproval) => void };

// Every write checks canWrite() so nothing lands under another account.
export function useShareInboxHandlers(props: Pick<ReturnType<typeof useShellState>,
  'flashToast' | 'setSelectedFolder' | 'setSelectedTag' | 'setView'
> & Pick<ReturnType<typeof useNoteLists>, 'spaceScope'> &
Pick<ReturnType<typeof useStorageQuota>, 'refreshStorage' | 'viewQuota'> & {
  taskPort: TaskPort;
  setShareAsk: (request: ShareAsk) => void;
  foldersUnlocked: boolean;
  userSettings: UserSettings;
  spaceFolderForNew: () => string | null | false;
  isNoteLocked: (n: LocalNote) => boolean;
  refresh: () => Promise<LocalNote[]>;
  runSync: () => Promise<void>;
  auth: Authed;
  clipper: ReturnType<typeof useClipper>;
  t: TFunction<"notes", undefined>;
  imageStoreRef: RefObject<ImageStore | null>;
  attachmentStoreRef: RefObject<AttachmentStore | null>;
  handleAttachFromFiles: ReturnType<typeof useFilesUpload>['handleAttachFromFiles'];
  firstSyncDone: boolean;
  revealNote: (match: LocalNote, opts?: { openBookmark?: boolean; }) => void;
  selectBookmarkForEdit: (id: string) => Promise<void>;
}) {
  const {
    taskPort, foldersUnlocked, userSettings, spaceFolderForNew, refresh, runSync, auth, clipper, t,
    flashToast, setShareAsk, setSelectedFolder, setSelectedTag, setView, refreshStorage, viewQuota, spaceScope,
    imageStoreRef, attachmentStoreRef, handleAttachFromFiles, firstSyncDone, revealNote, selectBookmarkForEdit,
  } = props;
  const resolveShareFolder = (folderId?: string): string | null | false => {
    if (folderId && foldersUnlocked && userSettings.folders.some((f) => f.id === folderId)) {
      return folderId;
    }
    return spaceFolderForNew();
  };

  const resolveShareTags = (tags?: string[]): string[] => {
    if (!tags?.length) return [];
    const seen = new Set<string>();
    const out: string[] = [];
    for (const raw of tags) {
      const cleaned = normalizeTag(raw);
      if (cleaned && !seen.has(cleaned)) {
        seen.add(cleaned);
        out.push(cleaned);
        if (out.length >= 20) break;
      }
    }
    return out;
  };

  const refreshAfterSave = async (canWrite: () => boolean) => {
    if (!canWrite()) return;
    await refresh().catch(() => {});
    if (canWrite()) void runSync();
  };

  const appendToJournal = async (
    chunk: string,
    tags: string[],
    canWrite: () => boolean,
    sources: ShareSource[],
    day = toLocalIso(new Date()),
    photos?: { lines: string[]; pending: ShareSource[] },
  ): Promise<string | null> => {
    const clean = chunk.trim();
    if (!clean || !canWrite()) return null;
    const fresh = await listNotes();
    if (!canWrite()) return null;
    const active = fresh.filter((n) => n.trashed === 0 && n.archived !== 1 && !props.isNoteLocked(n) && (!spaceScope || spaceScope(n)));
    const existing = checkInEntry(active, day);
    const id = await commitShare(sources, async (destination) => {
      if (!canWrite()) return null;
      if (destination && photos) {
        if (!photos.lines.length) return destination;
        const written = await updateNoteFrom(destination, (current) => {
          if (!canWrite() || current.deleted || current.trashed || current.archived || current.locked
            || current.type !== 'journal' || props.isNoteLocked(current) || (spaceScope && !spaceScope(current))) return null;
          return { body: [current.body.trimEnd(), ...photos.lines].filter(Boolean).join('\n\n') };
        });
        return written ? destination : null;
      }
      if (existing && existing.locked !== 1) {
        const written = await updateNoteFrom(existing.id, (current) => {
          if (!canWrite() || current.archived === 1 || current.locked === 1 || props.isNoteLocked(current)
            || (spaceScope && !spaceScope(current)) || !checkInEntry([current], day)) return null;
          const body = [current.body.trimEnd(), clean].filter(Boolean).join('\n\n');
          return { body, ...(tags.length ? { tags: [...new Set([...(current.tags ?? []), ...tags])] } : {}) };
        });
        if (written) return existing.id;
      }
      if (!canWrite()) return null;
      const folderId = spaceFolderForNew();
      if (folderId === false) return null;
      const date = new Date(`${day}T12:00:00`);
      return (await createNote(newJournalTitle(date, userSettings), clean, tags, false, 'journal', folderId,
        { counted: false, trackers: { journalDate: day } })).id;
    }, photos?.pending);
    if (id) await refreshAfterSave(canWrite);
    return id;
  };

  // What other apps shared into the phone app through the share sheet.
  useShareInbox((stillLive, sourceId, acknowledge) => {
    const canWrite = () => stillLive() && hasLiveSignIn() && isLivePhrase(auth.phrase);
    let warned = false;
    const warnOnce = (message: string) => {
      if (!warned) flashToast(message);
      warned = true;
    };
    const sources = sourceId ? [{ id: sourceId, account: auth.pubkey, acknowledge }] : [];
    const save = async (write: () => Promise<string | null>) => {
      const id = await commitShare(sources, () => canWrite() ? write() : Promise.resolve(null));
      if (id) await refreshAfterSave(canWrite);
      return id;
    };
    const addBookmark = async (url: string, title: string, org?: ShareOrg & { text?: string }, fallback = false) => {
      if (!canWrite()) return null;
      // Match fresh, ungated bookmarks only.
      const existing = duplicateBookmarkId(buildLinkKeyMap((await listNotes()).filter((n) => !props.isNoteLocked(n))), url);
      if (!canWrite()) return null;
      const caption = org?.text?.trim();
      if (existing && !caption) return existing;
      const id = await save(async () => {
        if (existing && caption) {
          let kept = false;
          const written = await updateNoteFrom(existing, (current) => {
            if (!canWrite() || current.deleted || props.isNoteLocked(current) ||
              duplicateBookmarkId(buildLinkKeyMap([current]), url) !== existing) return null;
            const notes = parseLinkBody(current.body).notes ?? '';
            // A retry can follow a successful write if the refresh failed.
            if (notes === caption || notes.endsWith(`\n\n${caption}`)) {
              kept = true;
              return null;
            }
            if (current.locked) return null;
            return { body: updateLinkBody(current.body, { notes: notes ? `${notes}\n\n${caption}` : caption }) };
          });
          return written || kept ? existing : null;
        }
        const folderId = resolveShareFolder(org?.folderId);
        if (folderId === false) return null;
        const base = buildLinkBody(url);
        const body = caption ? updateLinkBody(base, { notes: caption }) : base;
        return (await createNote(title, body, resolveShareTags(org?.tags), false,
          'link', folderId, { counted: false })).id;
      });
      if (fallback && id && canWrite()) flashToast(t('shell:shareInbox.clipFallbackToast'));
      return id;
    };
    return {
      shareAccount: auth.pubkey,
      addBookmark,
      addClip: async (url, title, org) => {
        if (!canWrite()) return null;
        let saved;
        try {
          const clip = await import('../clipPage');
          if (!canWrite()) return null;
          const source = await clip.downloadPage(url, clipper.token);
          if (!canWrite()) return null;
          const found = await clip.clipOf(source, 'main');
          if (!found || !(await clip.clipFitsNote(found))) throw new Error('clip_unavailable');
          const includePictures = org?.clipPictures ?? readClipPictures();
          const draft = await clip.downloadPictures(found, source, clipper.token, undefined, includePictures);
          if (!canWrite()) return null;
          saved = await clip.finishClip(draft, clipLabels());
        } catch {
          return addBookmark(url, title, org, true);
        }
        if (!canWrite()) return null;
        const prefix = org?.text?.trim();
        const body = prefix ? `${prefix}\n\n${saved.body}` : saved.body;
        const folderId = resolveShareFolder(org?.folderId);
        if (folderId === false) return null;
        const id = await save(async () => (await createNote(title.trim() || saved.title, body, resolveShareTags(org?.tags),
          false, 'note', folderId, { counted: false, trackers: clipTrackers(url) })).id);
        if (id && canWrite()) flashToast(resultText(saved));
        return id;
      },
      addNote: async (text, org) => {
        if (!canWrite()) return null;
        const trimmedTitle = org?.title?.trim() ?? '';
        const trimmedText = text.trim();
        const urlPart = org?.url ? (trimmedTitle ? `[${trimmedTitle.replace(/[\\[\]]/g, '\\$&')}](${org.url})` : org.url) : '';
        const body = urlPart && trimmedText ? `${urlPart}\n\n${trimmedText}` : (trimmedText || urlPart);
        const folderId = resolveShareFolder(org?.folderId);
        if (folderId === false) return null;
        return save(async () => (await createNote(trimmedTitle, body, resolveShareTags(org?.tags), false,
          'note', folderId, { counted: false })).id);
      },
      addTask: async (input) => {
        if (!canWrite() || !sources[0]) return null;
        if (!input.taskDestination || !taskPort) {
          const line = formatSharedTaskLine(input);
          if (!line) return null;
          const fresh = await listNotes();
          if (!canWrite()) return null;
          const active = fresh.filter((n) => n.trashed === 0 && n.archived !== 1 && (!spaceScope || spaceScope(n)));
          return save(() => appendTaskToListOrQuickTasks(line, input.taskListId, active, props.isNoteLocked, spaceFolderForNew));
        }
        const pending = (e?: unknown) => {
          if (!canWrite()) return;
          const quota = e && typeof e === 'object' && 'reason' in e && e.reason === 'quota';
          warnOnce(t(quota ? 'shell:standalone.shareCapacity' : 'shell:standalone.pendingShare'));
        };
        try {
          const { adoptTaskShare } = await import('../tasks/adoptTaskShare');
          const id = await adoptTaskShare(taskPort, sources[0], { ...input, tags: resolveShareTags(input.tags) },
            canWrite, t('notes:newMenu.task'));
          if (id) await refreshAfterSave(canWrite);
          else pending();
          return id;
        } catch (err) {
          pending(err);
          return null;
        }
      },
      addJournal: async (input) => {
        if (!canWrite()) return null;
        const parts: string[] = [];
        if (input.url) {
          const safeUrl = input.url.replace(/[()]/g, (ch) => (ch === '(' ? '%28' : '%29'));
          const label = input.title?.trim();
          parts.push(label ? `[${label.replace(/[\\[\]]/g, '\\$&')}](${safeUrl})` : safeUrl);
        }
        if (input.text?.trim()) parts.push(input.text.trim());
        const chunk = parts.join('\n\n');
        return appendToJournal(chunk, resolveShareTags(input.tags), canWrite, sources, input.journalDay);
      },
      addPhotoNote: async (title, text, files, org) => {
        if (!canWrite()) return { noteId: null, handled: [] };
        if (!imageStoreRef.current) throw new Error('no image store');
        const handled: typeof files = [];
        const imageLines: string[] = [];
        let reserved = 0;
        const opts = currentImageOptions();
        for (const source of files) {
          if (!canWrite()) return { noteId: null, handled: [] };
          let file: File;
          try {
            file = await source.read();
          } catch {
            if (!canWrite()) return { noteId: null, handled: [] };
            warnOnce(t('shell:shareInbox.readRetry'));
            continue;
          }
          if (!canWrite()) return { noteId: null, handled: [] };
          const out = await storePictureWithOutcome(file, opts, undefined, reserved);
          if (!canWrite()) return { noteId: null, handled: [] };
          if ('uuid' in out) {
            reserved += estimateBlobBytes(out.bytes);
            handled.push(source);
            const alt = out.name.replace(/[[\]\r\n]/g, '');
            imageLines.push(`![${alt}](${IMAGE_REF_PREFIX}${out.uuid})`);
          } else if (out.refused) {
            handled.push(source);
          }
        }
        if (!canWrite()) return { noteId: null, handled: [] };
        const trimmedTitle = title.trim();
        const trimmedText = text.trim();
        // When every photo is permanently refused, the inbox removes the batch;
        // save any typed title or note text first so user-written copy is kept.
        if (imageLines.length === 0 && (handled.length < files.length || (!trimmedTitle && !trimmedText))) {
          return { noteId: null, handled };
        }
        const parts: string[] = [];
        if (trimmedText) parts.push(trimmedText);
        parts.push(...imageLines);
        const noteTags = org?.tags?.length ? resolveShareTags(org.tags) : [];
        const noteFolder = org?.folderId ? resolveShareFolder(org.folderId) : spaceFolderForNew();
        if (noteFolder === false) return { noteId: null, handled: [] };
        const pending = files.filter((file) => !handled.includes(file));
        const noteId = await commitShare(shareSources(handled), async (destination) => {
          if (!canWrite()) return null;
          if (destination) {
            if (!imageLines.length) return destination;
            const written = await updateNoteFrom(destination, (current) => {
              if (!canWrite() || current.deleted || current.trashed || current.archived || current.locked
                || current.type !== 'note' || props.isNoteLocked(current)) return null;
              return { body: [current.body.trimEnd(), ...imageLines].filter(Boolean).join('\n\n') };
            });
            return written ? destination : null;
          }
          return (await createNote(trimmedTitle, parts.join('\n\n'), noteTags, false, 'note', noteFolder, { counted: false })).id;
        }, shareSources(pending));
        if (!noteId) return { noteId: null, handled: [] };
        await refreshAfterSave(canWrite);
        if (canWrite() && imageLines.length > 0) refreshStorage();
        return { noteId, handled };
      },
      addPhotoJournal: async (text, files, org) => {
        if (!canWrite()) return { noteId: null, handled: [] };
        if (!imageStoreRef.current) throw new Error('no image store');
        const handled: typeof files = [];
        const imageLines: string[] = [];
        let reserved = 0;
        const opts = currentImageOptions();
        for (const source of files) {
          if (!canWrite()) return { noteId: null, handled: [] };
          let file: File;
          try {
            file = await source.read();
          } catch {
            if (!canWrite()) return { noteId: null, handled: [] };
            warnOnce(t('shell:shareInbox.readRetry'));
            continue;
          }
          if (!canWrite()) return { noteId: null, handled: [] };
          const out = await storePictureWithOutcome(file, opts, undefined, reserved);
          if (!canWrite()) return { noteId: null, handled: [] };
          if ('uuid' in out) {
            reserved += estimateBlobBytes(out.bytes);
            handled.push(source);
            const alt = out.name.replace(/[[\]\r\n]/g, '');
            imageLines.push(`![${alt}](${IMAGE_REF_PREFIX}${out.uuid})`);
          } else if (out.refused) {
            handled.push(source);
          }
        }
        if (!canWrite()) return { noteId: null, handled: [] };
        const trimmedText = text.trim();
        if (imageLines.length === 0 && (handled.length < files.length || !trimmedText)) {
          return { noteId: null, handled };
        }
        const parts: string[] = [];
        if (trimmedText) parts.push(trimmedText);
        parts.push(...imageLines);
        const pending = shareSources(files.filter((file) => !handled.includes(file)));
        const noteId = await appendToJournal(parts.join('\n\n'), resolveShareTags(org?.tags), canWrite,
          shareSources(handled), org?.journalDay, { lines: imageLines, pending });
        if (!noteId) return { noteId: null, handled: [] };
        if (imageLines.length > 0 && canWrite()) refreshStorage();
        return { noteId, handled };
      },
      addFileNote: async (title, text, files, org) => {
        if (!canWrite()) return { noteId: null, handled: [] };
        const store = attachmentStoreRef.current;
        if (!store) throw new Error('no attachment store');
        const handled: typeof files = [];
        const lines: string[] = [];
        const names: string[] = [];
        const hasStorageSub = (viewQuota?.maxTotalBytes ?? 0) > PRO_BASE_STORAGE_BYTES;
        const serverUploads: Promise<void>[] = [];
        for (const source of files) {
          if (!canWrite()) return { noteId: null, handled: [] };
          const v = validateAttachment(source, proUnlocked(auth.isPro), hasStorageSub);
          if (!v.ok) {
            if (viewQuota !== null) {
              warnOnce(v.error);
              handled.push(source);
            }
            continue;
          }
          let file: File;
          try {
            file = await source.read();
          } catch {
            if (!canWrite()) return { noteId: null, handled: [] };
            warnOnce(t('shell:shareInbox.readRetry'));
            continue;
          }
          if (!canWrite()) return { noteId: null, handled: [] };
          try {
            const { uuid, meta, uploaded } = await store.uploadAttachment(file);
            handled.push(source);
            names.push(meta.name);
            lines.push(attachmentLine(meta.name, formatFileSize(meta.size), meta.mime, uuid));
            serverUploads.push(uploaded);
            await uploaded.catch(() => {});
          } catch (error) {
            if (canWrite()) warnOnce(store.inOwnStorageNow?.()
              ? uploadFailure(error, true).error
              : t('shell:shareInbox.uploadRetry'));
          }
        }
        if (!canWrite()) return { noteId: null, handled: [] };
        const trimmedTitle = title.trim() || (names.length === 1 ? names[0]! : '');
        const trimmedText = text.trim();
        if (lines.length === 0 && (handled.length < files.length || (!trimmedTitle && !trimmedText))) {
          return { noteId: null, handled };
        }
        const parts: string[] = [];
        if (trimmedText) parts.push(trimmedText);
        parts.push(...lines);
        const folderId = resolveShareFolder(org?.folderId);
        if (folderId === false) return { noteId: null, handled: [] };
        const noteId = await commitShare(shareSources(handled), async () => canWrite()
          ? (await createNote(trimmedTitle, parts.join('\n\n'), resolveShareTags(org?.tags), false,
              'note', folderId, { counted: false })).id
          : null);
        if (!noteId) return { noteId: null, handled: [] };
        await refreshAfterSave(canWrite);
        if (canWrite() && serverUploads.length) refreshStorage();
        return { noteId, handled };
      },
      // The upload answers which files the inbox may let go; a store that is
      // gone (the shell is closing) keeps them all.
      addFiles: async (files, org?: ShareOrg) => {
        if (!canWrite()) return [];
        if (!attachmentStoreRef.current) throw new Error('no attachment store');
        const folderId = org?.folderId ? resolveShareFolder(org.folderId) : org?.folderId;
        if (folderId === false) return [];
        const override = org
          ? {
              ...(folderId !== undefined ? { folderId: folderId || null } : {}),
              ...(org.tags ? { tags: resolveShareTags(org.tags) } : {}),
            }
          : undefined;
        return handleAttachFromFiles(files, canWrite, override);
      },
      ready: firstSyncDone,
      scopeKey: `${auth.pubkey}:${auth.phrase}`,
      // Android requires approval for every incoming share. A typed iOS
      // task also confirms its destination and the literal title/notes split.
      approve: (items) => detectPlatform() !== 'android' && !items.some(i => i.target === 'task')
        ? Promise.resolve('save')
        : new Promise((resolve) => setShareAsk({ items, resolve })),
      reveal: (id) => {
        if (!canWrite()) return;
        void (async () => {
          const note = await getNote(id);
          if (!note || !canWrite()) return;
          // revealNote opens a bookmark's address in the browser, which is the
          // page the user just shared from; show the saved bookmark instead.
          if (note.type !== 'link') return revealNote(note);
          setSelectedFolder(null);
          setSelectedTag(null);
          setView('bookmarks');
          await selectBookmarkForEdit(id);
        })();
      },
    };
  });
}
