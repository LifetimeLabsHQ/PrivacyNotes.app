import { normalizeTag, listNotes, updateNoteFrom, createNote, updateNote, getNote } from '../notesRepo';
import { toLocalIso, journalTitle, estimateBlobBytes } from '../notesViewUtils';
import { checkInEntry } from '../checkIn';
import { activeLocale } from '../languages';
import { useShareInbox, type ShareOrg } from '../useShareInbox';
import { hasLiveSignIn, isLivePhrase } from '../liveSignIn';
import { duplicateBookmarkId, buildLinkKeyMap, buildLinkBody, updateLinkBody } from '../linkBody';
import { readClipPictures, clipLabels, resultText } from '../clipMessages';
import { clipTrackers } from '../clipLink';
import { formatSharedTaskLine, appendTaskToListOrQuickTasks } from '../tasks';
import { currentImageOptions } from '../imageProcessing';
import { storePictureWithOutcome } from '../EncryptedImage';
import { IMAGE_REF_PREFIX } from '../mediaRefs';
import { PRO_BASE_STORAGE_BYTES } from '../pricing';
import { validateAttachment, formatFileSize } from '../attachmentValidation';
import { proUnlocked } from '../demo';
import { attachmentLine } from '../fileNames';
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
import type { useShellState } from './useShellState';
import type { useStorageQuota } from './useStorageUsage';

/**
 * What other apps share into the phone app: the handlers that turn a shared link, text, photo or file into an
 * item. Every write checks canWrite() first, so nothing lands after a sign-out or under another account.
 * Moved out of NotesView.tsx as one unbroken run of statements; NotesView calls it where the run was, so hook and effect order hold.
 */
export function useShareInboxHandlers(args: {
  shell: ReturnType<typeof useShellState>;
  storageQuota: ReturnType<typeof useStorageQuota>;
  foldersUnlocked: boolean;
  userSettings: UserSettings;
  spaceFolderForNew: () => string | null;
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
    shell, storageQuota, foldersUnlocked, userSettings, spaceFolderForNew, isNoteLocked, refresh, runSync, auth, clipper, t,
    imageStoreRef, attachmentStoreRef, handleAttachFromFiles, firstSyncDone, revealNote, selectBookmarkForEdit,
  } = args;
  const { flashToast, setShareAsk, setSelectedFolder, setSelectedTag, setView } = shell;
  const { refreshStorage, viewQuota } = storageQuota;
  const resolveShareFolder = (folderId?: string): string | null => {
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

  const appendToTodayJournal = async (
    chunk: string,
    tags: string[],
    canWrite: () => boolean,
  ): Promise<string | null> => {
    const clean = chunk.trim();
    if (!clean || !canWrite()) return null;
    const today = toLocalIso(new Date());
    const fresh = await listNotes();
    if (!canWrite()) return null;
    const active = fresh.filter((n) => n.trashed === 0 && n.archived !== 1 && !isNoteLocked(n));
    const existing = checkInEntry(active, today);
    if (existing && existing.locked !== 1 && !isNoteLocked(existing)) {
      const written = await updateNoteFrom(existing.id, (current) => {
        if (current.trashed === 1 || current.archived === 1 || current.locked === 1 || isNoteLocked(current)) {
          return null;
        }
        const trimmedBody = current.body.trimEnd();
        const nextBody = trimmedBody ? `${trimmedBody}\n\n${clean}` : clean;
        const mergedTags = tags.length
          ? Array.from(new Set([...(current.tags ?? []), ...tags]))
          : current.tags;
        return { body: nextBody, ...(tags.length ? { tags: mergedTags } : {}) };
      });
      if (written) {
        if (!canWrite()) return existing.id;
        await refresh();
        if (canWrite()) void runSync();
        return existing.id;
      }
    }
    const date = new Date(`${today}T12:00:00`);
    const created = await createNote(
      journalTitle(date, userSettings.journalTitleFormat, userSettings.journalTitleSuffix, activeLocale(), userSettings.journalTitlePattern),
      clean,
      tags,
      false,
      'journal',
      spaceFolderForNew(),
      { counted: false },
    );
    await updateNote(created.id, { trackers: { journalDate: today } }, created.updatedAt);
    if (!canWrite()) return created.id;
    await refresh();
    if (canWrite()) void runSync();
    return created.id;
  };

  // What other apps shared into the phone app through the share sheet (#357, #870, #967).
  useShareInbox((stillLive) => {
    const canWrite = () => stillLive() && hasLiveSignIn() && isLivePhrase(auth.phrase);
    return {
      addBookmark: async (url, title, org) => {
        // Read fresh, not from the last render: one drain can carry the same link
        // twice, and the list on screen has not caught up with the first. A
        // bookmark behind its PIN gate is not matched: opening it would tell the
        // sender's link that a gated bookmark holds the address.
        if (!canWrite()) return null;
        const existing = duplicateBookmarkId(buildLinkKeyMap((await listNotes()).filter((n) => !isNoteLocked(n))), url);
        if (!canWrite()) return null;
        if (existing) return existing;
        const baseBody = buildLinkBody(url);
        const body = org?.text?.trim() ? updateLinkBody(baseBody, { notes: org.text.trim() }) : baseBody;
        const created = await createNote(
          title,
          body,
          resolveShareTags(org?.tags),
          false,
          'link',
          resolveShareFolder(org?.folderId),
          { counted: false },
        );
        if (!canWrite()) return created.id;
        await refresh();
        if (canWrite()) void runSync();
        return created.id;
      },
      addClip: async (url, title, org) => {
        if (!canWrite()) return null;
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
          const saved = await clip.finishClip(draft, clipLabels());
          if (!canWrite()) return null;
          const finalTitle = title.trim() || saved.title;
          const prefix = org?.text?.trim();
          const finalBody = prefix ? `${prefix}\n\n${saved.body}` : saved.body;
          const created = await createNote(
            finalTitle,
            finalBody,
            resolveShareTags(org?.tags),
            false,
            'note',
            resolveShareFolder(org?.folderId),
            { counted: false },
          );
          await updateNote(created.id, { trackers: clipTrackers(url) }, undefined, { edit: false });
          if (!canWrite()) return created.id;
          await refresh();
          if (canWrite()) {
            void runSync();
            flashToast(resultText(saved));
          }
          return created.id;
        } catch {
          if (!canWrite()) return null;
          // Page could not be clipped (offline, paywall, private address, or too large):
          // fall back to saving the bookmark so the shared link is never lost.
          const existing = duplicateBookmarkId(buildLinkKeyMap((await listNotes()).filter((n) => !isNoteLocked(n))), url);
          if (!canWrite()) return null;
          if (existing) return existing;
          const baseBody = buildLinkBody(url);
          const body = org?.text?.trim() ? updateLinkBody(baseBody, { notes: org.text.trim() }) : baseBody;
          const created = await createNote(
            title,
            body,
            resolveShareTags(org?.tags),
            false,
            'link',
            resolveShareFolder(org?.folderId),
            { counted: false },
          );
          if (!canWrite()) return created.id;
          await refresh();
          if (canWrite()) {
            void runSync();
            flashToast(t('shell:shareInbox.clipFallbackToast'));
          }
          return created.id;
        }
      },
      addNote: async (text, org) => {
        if (!canWrite()) return null;
        const trimmedTitle = org?.title?.trim() ?? '';
        const trimmedText = text.trim();
        const urlPart = org?.url ? (trimmedTitle ? `[${trimmedTitle.replace(/[\\[\]]/g, '\\$&')}](${org.url})` : org.url) : '';
        const body = urlPart && trimmedText ? `${urlPart}\n\n${trimmedText}` : (trimmedText || urlPart);
        const created = await createNote(
          trimmedTitle,
          body,
          resolveShareTags(org?.tags),
          false,
          'note',
          resolveShareFolder(org?.folderId),
          { counted: false },
        );
        if (!canWrite()) return created.id;
        await refresh();
        if (canWrite()) void runSync();
        return created.id;
      },
      addTask: async (input) => {
        if (!canWrite()) return null;
        const line = formatSharedTaskLine(input);
        if (!line) return null;
        const fresh = await listNotes();
        if (!canWrite()) return null;
        const active = fresh.filter((n) => n.trashed === 0 && n.archived !== 1);
        const id = await appendTaskToListOrQuickTasks(
          line,
          input.taskListId,
          active,
          isNoteLocked,
          spaceFolderForNew,
        );
        if (!id || !canWrite()) return id;
        await refresh();
        if (canWrite()) void runSync();
        return id;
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
        return appendToTodayJournal(chunk, resolveShareTags(input.tags), canWrite);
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
            continue;
          }
          if (!canWrite()) return { noteId: null, handled: [] };
          const out = await storePictureWithOutcome(file, opts, undefined, reserved);
          if (!canWrite()) return { noteId: null, handled: [] };
          if ('uuid' in out) {
            reserved += estimateBlobBytes(out.bytes);
            handled.push(source);
            const alt = out.name.replace(/[\[\]\r\n]/g, '');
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
        const created = await createNote(
          trimmedTitle,
          parts.join('\n\n'),
          noteTags,
          false,
          'note',
          noteFolder,
          { counted: false },
        );
        if (!canWrite()) return { noteId: created.id, handled };
        await refresh();
        if (canWrite()) {
          void runSync();
          if (imageLines.length > 0) refreshStorage();
        }
        return { noteId: created.id, handled };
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
            continue;
          }
          if (!canWrite()) return { noteId: null, handled: [] };
          const out = await storePictureWithOutcome(file, opts, undefined, reserved);
          if (!canWrite()) return { noteId: null, handled: [] };
          if ('uuid' in out) {
            reserved += estimateBlobBytes(out.bytes);
            handled.push(source);
            const alt = out.name.replace(/[\[\]\r\n]/g, '');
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
        const noteId = await appendToTodayJournal(parts.join('\n\n'), resolveShareTags(org?.tags), canWrite);
        if (noteId && imageLines.length > 0 && canWrite()) refreshStorage();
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
            if (viewQuota !== null) handled.push(source);
            continue;
          }
          let file: File;
          try {
            file = await source.read();
          } catch {
            if (!canWrite()) return { noteId: null, handled: [] };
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
          } catch {
            // Keep in inbox on transient failure.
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
        const created = await createNote(
          trimmedTitle,
          parts.join('\n\n'),
          resolveShareTags(org?.tags),
          false,
          'note',
          resolveShareFolder(org?.folderId),
          { counted: false },
        );
        if (!canWrite()) return { noteId: created.id, handled };
        await refresh();
        if (canWrite()) {
          void runSync();
          if (serverUploads.length > 0) void Promise.allSettled(serverUploads).then(() => { if (canWrite()) refreshStorage(); });
        }
        return { noteId: created.id, handled };
      },
      // The upload answers which files the inbox may let go; a store that is
      // gone (the shell is closing) keeps them all.
      addFiles: async (files, org?: ShareOrg) => {
        if (!canWrite()) return [];
        if (!attachmentStoreRef.current) throw new Error('no attachment store');
        const override = org
          ? {
              ...(org.folderId ? { folderId: resolveShareFolder(org.folderId) } : {}),
              ...(org.tags?.length ? { tags: resolveShareTags(org.tags) } : {}),
            }
          : undefined;
        return handleAttachFromFiles(files, canWrite, override);
      },
      ready: firstSyncDone,
      scopeKey: `${auth.pubkey}:${auth.phrase}`,
      // Android only: any installed app can send a share there with no step by
      // the person, so the drain waits for this question (ShareApprovalModal).
      approve: detectPlatform() === 'android'
        ? (items) => new Promise((resolve) => setShareAsk({ items, resolve }))
        : undefined,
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
