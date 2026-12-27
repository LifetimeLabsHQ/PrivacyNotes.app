import type { SpaceId } from './spaceIds';
import { shareKey, type SharedTask, type ShareTaskOption, type ShareDestination } from './tasks/shareTask';
/**
 * Items other apps shared in, drained from the inbox the share extension (a
 * separate process, no key) fills. Runs only in the unlocked shell, so
 * nothing is saved before sign-in; a failed item stays for the next drain.
 */
import { useEffect, useRef } from 'react';
import { CATALOG_CLEAR_PENDING, resetShareCatalog } from './shareCatalog';
export { publishShareCatalog, publishShareLimit, retryShareCatalogClear, watchShareCatalogClear } from './shareCatalog';
import { detectPlatform } from './devices';
import { normalizeUrl } from './linkBody';
import { isSupportedImage } from './imageProcessing';
import { isDemoMode } from './demo';
import { writeClipPictures } from './clipMessages';
import {
  clearShareInboxPendingMark,
  hasLiveSignIn,
  hasShareInboxClearPending,
  markShareInboxClearPending,
  signInStamp,
  signedOutSince,
} from './liveSignIn';
import { committedShares, forgetShare, reservedShares } from './shareReceipts';
import { readSharePayload } from './sharePayload';
import type { LaterFile } from './notesView/useFilesUpload';

export type ShareTarget = 'bookmark' | 'clip' | 'note' | 'task' | 'journal' | 'files';

export interface SharedItem {
  id: string;
  kind: 'url' | 'text' | 'file' | 'oversize' | 'unreadable';
  created: number;
  skippedName?: string;
  skippedUnreadable?: boolean;
  journalDay?: string;
  url?: string;
  title?: string;
  text?: string;
  /** On a fallback text item the address already occupies text. */
  annotation?: string;
  name?: string;
  mime?: string;
  size?: number;
  revision?: string;
  /** Destination chosen in the share sheet (Bookmark, Clip, Note, Task, Journal, Files). */
  target?: ShareTarget;
  /** Shared batch id grouping multiple files from one share into one note or journal entry. */
  group?: string;
  /** A legacy queue entry may have only taskListId. */
  taskDestination?: ShareDestination;
  taskListId?: string;
  /** Chosen folder id (Pro-gated; ignored on free accounts or unknown folders). */
  folderId?: string;
  /** Chosen tags to apply on save. */
  tags?: string[];
  /** Whether a shared URL clipped as a page should include images. */
  clipPictures?: boolean;
}

export function isShareNotice(item: SharedItem): boolean {
  return item.kind === 'oversize' || item.kind === 'unreadable';
}

interface ShareChoice {
  target: ShareTarget;
  title?: string;
  text?: string;
  taskListId?: string | null;
  taskDestination?: ShareDestination;
  folderId?: string | null;
  tags?: string[];
  clipPictures?: boolean;
}

export type ShareApproval =
  | 'save'
  | 'discard'
  | 'later'
  | { action: 'save'; asNote: { title: string; text: string } }
  | { action: 'save'; choice: ShareChoice };

export interface ShareOrg {
  folderId?: string;
  tags?: string[];
}

export interface ShareCatalogPayload {
  foldersUnlocked: boolean;
  taskLists: ShareTaskOption[];
  folders: { id: string; name: string; spaceId?: SpaceId }[];
  tags: string[];
  clipPictures?: boolean;
}

type ShareFile = { id: string; name: string; mime: string; size: number };

export type ShareStep =
  | { kind: 'bookmark'; id: string; url: string; title: string; text?: string; folderId?: string; tags?: string[] }
  | { kind: 'clip'; id: string; url: string; title: string; text?: string; clipPictures?: boolean; folderId?: string; tags?: string[] }
  | { kind: 'note'; id: string; title?: string; text: string; url?: string; folderId?: string; tags?: string[] }
  | ({ kind: 'task'; id: string } & SharedTask)
  | { kind: 'journal'; journalDay?: string; id: string; url?: string; title?: string; text?: string; tags?: string[] }
  | { kind: 'photoNote'; title: string; text: string; files: ShareFile[]; folderId?: string; tags?: string[] }
  | { kind: 'photoJournal'; journalDay?: string; text: string; files: ShareFile[]; tags?: string[] }
  | { kind: 'fileNote'; title: string; text: string; files: ShareFile[]; folderId?: string; tags?: string[] }
  | { kind: 'files'; files: ShareFile[]; folderId?: string; tags?: string[] };

/** Whether a waiting share item is an image the note image pipeline can embed. */
export function isSharedImage(item: SharedItem): boolean {
  return item.kind === 'file' && isSupportedImage({ type: item.mime ?? '', name: item.name ?? '' });
}

/** Whether a shared file was classified as an image by the OS share sheet
 *  (including formats such as AVIF/HEIC that the image pipeline may refuse). */
function isImageFileItem(item: SharedItem): boolean {
  return isSharedImage(item) || (item.kind === 'file' && /^image\//i.test(item.mime ?? ''));
}

/** A text that is nothing but one valid web address, which people share as text. */
export function loneWebUrl(text: string): string | null {
  const t = text.trim();
  return /^https?:\/\/\S+$/i.test(t) ? normalizeUrl(t) : null;
}

const LAST_TASK_LIST_KEY = 'privacynotes.share.lastTaskList';

export function readLastShareTaskList(): string | null {
  try {
    const raw = localStorage.getItem(LAST_TASK_LIST_KEY)?.trim() ?? '';
    return raw || null;
  } catch {
    return null;
  }
}

export function writeLastShareTaskList(id: string | null): void {
  try {
    if (id && id.trim()) localStorage.setItem(LAST_TASK_LIST_KEY, id.trim());
    else localStorage.removeItem(LAST_TASK_LIST_KEY);
  } catch {
    // Storage disabled.
  }
}

/** What to create, in the order the items were shared, with grouped photo/file
 *  notes and file uploads combined cleanly. Pure, for the tests. */
export function planShares(items: SharedItem[]): ShareStep[] {
  const steps: ShareStep[] = [];
  const uploads = new Map<string, Extract<ShareStep, { kind: 'files' }>>();
  const photoNotes = new Map<string, Extract<ShareStep, { kind: 'photoNote' }>>();
  const photoJournals = new Map<string, Extract<ShareStep, { kind: 'photoJournal' }>>();
  const fileNotes = new Map<string, Extract<ShareStep, { kind: 'fileNote' }>>();

  for (const raw of items) {
    // The native reader preserves a long address as text. Only promote it
    // back to a link when the same check as a pasted address accepts it.
    const url = raw.kind === 'text' && (raw.annotation || raw.target === 'clip') ? loneWebUrl(raw.text ?? '') : null;
    const item: SharedItem = url
      ? { ...raw, kind: 'url', url, text: raw.annotation }
      : raw.annotation ? { ...raw, text: [raw.text, raw.annotation].join('\n\n') } : raw;
    const org: ShareOrg = {
      ...(item.folderId !== undefined ? { folderId: item.folderId } : {}),
      ...(item.tags ? { tags: item.tags } : {}),
    };

    if (item.kind === 'url' && item.url) {
      if (item.target === 'clip') {
        steps.push({
          kind: 'clip',
          id: item.id,
          url: item.url,
          title: item.title ?? '',
          ...(item.text ? { text: item.text } : {}),
          ...(typeof item.clipPictures === 'boolean' ? { clipPictures: item.clipPictures } : {}),
          ...org,
        });
      } else if (item.target === 'task') {
        steps.push({
          kind: 'task',
          id: item.id,
          url: item.url,
          ...(item.title ? { title: item.title } : {}),
          ...(item.text ? { text: item.text } : {}),
          ...(item.taskListId ? { taskListId: item.taskListId } : {}),
          ...(item.taskDestination && { taskDestination: item.taskDestination, ...org }),
        });
      } else if (item.target === 'journal') {
        steps.push({
          kind: 'journal',
          ...(item.journalDay ? { journalDay: item.journalDay } : {}),
          id: item.id,
          url: item.url,
          ...(item.title ? { title: item.title } : {}),
          ...(item.text ? { text: item.text } : {}),
          ...(item.tags ? { tags: item.tags } : {}),
        });
      } else if (item.target === 'note') {
        steps.push({
          kind: 'note',
          id: item.id,
          ...(item.title ? { title: item.title } : {}),
          text: item.text ?? '',
          url: item.url,
          ...org,
        });
      } else {
        steps.push({
          kind: 'bookmark',
          id: item.id,
          url: item.url,
          title: item.title ?? '',
          ...(item.text ? { text: item.text } : {}),
          ...org,
        });
      }
    } else if (item.kind === 'text' && item.target === 'note' && item.text === '' && item.title) {
      steps.push({ kind: 'note', id: item.id, title: item.title, text: '', ...org });
    } else if (item.kind === 'text' && item.text) {
      const url = loneWebUrl(item.text);
      if (item.target === 'task') {
        steps.push({
          kind: 'task',
          id: item.id,
          ...(url ? { url } : { text: item.text }),
          ...(item.title ? { title: item.title } : {}),
          ...(item.taskListId ? { taskListId: item.taskListId } : {}),
          ...(item.taskDestination && { taskDestination: item.taskDestination, ...org }),
        });
      } else if (item.target === 'journal') {
        steps.push({
          kind: 'journal',
          ...(item.journalDay ? { journalDay: item.journalDay } : {}),
          id: item.id,
          ...(url ? { url } : { text: item.text }),
          ...(item.title ? { title: item.title } : {}),
          ...(item.tags ? { tags: item.tags } : {}),
        });
      } else if (item.target === 'note') {
        steps.push({
          kind: 'note',
          id: item.id,
          ...(item.title ? { title: item.title } : {}),
          text: item.text,
          ...org,
        });
      } else if (url) {
        steps.push({
          kind: 'bookmark',
          id: item.id,
          url,
          title: item.title ?? '',
          ...org,
        });
      } else {
        steps.push({
          kind: 'note',
          id: item.id,
          ...(item.title ? { title: item.title } : {}),
          text: item.text,
          ...org,
        });
      }
    } else if (item.kind === 'file' && item.target === 'note') {
      const key = item.group ?? item.id;
      const entry: ShareFile = { id: item.id, name: item.name ?? 'file', mime: item.mime ?? '', size: item.size ?? 0 };
      if (isImageFileItem(item) && !fileNotes.has(key)) {
        let step = photoNotes.get(key);
        if (!step) {
          step = { kind: 'photoNote', title: item.title ?? '', text: item.text ?? '', files: [], ...org };
          photoNotes.set(key, step);
          steps.push(step);
        } else {
          if (!step.title && item.title) step.title = item.title;
          if (!step.text && item.text) step.text = item.text;
          if (!step.folderId && item.folderId) step.folderId = item.folderId;
          if (!step.tags?.length && item.tags?.length) step.tags = item.tags;
        }
        step.files.push(entry);
      } else {
        // Non-image file (or mixed batch with a non-image) saved as a Note with attachment link(s).
        let step = fileNotes.get(key);
        const existingPhotos = photoNotes.get(key);
        if (!step && existingPhotos) {
          // Promote a mixed batch (image + non-image sharing a group) to fileNote so all files attach cleanly.
          const idx = steps.indexOf(existingPhotos);
          step = {
            kind: 'fileNote',
            title: existingPhotos.title,
            text: existingPhotos.text,
            files: [...existingPhotos.files],
            ...(existingPhotos.folderId ? { folderId: existingPhotos.folderId } : {}),
            ...(existingPhotos.tags?.length ? { tags: existingPhotos.tags } : {}),
          };
          photoNotes.delete(key);
          fileNotes.set(key, step);
          if (idx >= 0) steps[idx] = step;
          else steps.push(step);
        } else if (!step) {
          step = { kind: 'fileNote', title: item.title ?? '', text: item.text ?? '', files: [], ...org };
          fileNotes.set(key, step);
          steps.push(step);
        } else {
          if (!step.title && item.title) step.title = item.title;
          if (!step.text && item.text) step.text = item.text;
          if (!step.folderId && item.folderId) step.folderId = item.folderId;
          if (!step.tags?.length && item.tags?.length) step.tags = item.tags;
        }
        step.files.push(entry);
      }
    } else if (item.kind === 'file' && item.target === 'journal' && isImageFileItem(item)) {
      const key = item.group ?? item.id;
      let step = photoJournals.get(key);
      if (!step) {
        step = {
          kind: 'photoJournal',
          ...(item.journalDay ? { journalDay: item.journalDay } : {}),
          text: item.text ?? '',
          files: [],
          ...(item.tags ? { tags: item.tags } : {}),
        };
        photoJournals.set(key, step);
        steps.push(step);
      } else {
        if (!step.text && item.text) step.text = item.text;
        if (!step.tags?.length && item.tags?.length) step.tags = item.tags;
      }
      step.files.push({ id: item.id, name: item.name ?? 'file', mime: item.mime ?? '', size: item.size ?? 0 });
    } else if (item.kind === 'file') {
      const key = JSON.stringify([item.target, item.group, item.folderId, item.tags]);
      let filesStep = uploads.get(key);
      if (!filesStep) {
        filesStep = { kind: 'files', files: [], ...org };
        uploads.set(key, filesStep);
        steps.push(filesStep);
      }
      filesStep.files.push({ id: item.id, name: item.name ?? 'file', mime: item.mime ?? '', size: item.size ?? 0 });
    }
  }
  return steps;
}

export interface ShareHandlers {
  /** Saves a bookmark, or finds the one already saved. Returns its id, or null if aborted. */
  addBookmark: (url: string, title: string, opts?: ShareOrg & { text?: string }) => Promise<string | null>;
  /** Clips a web page into a full note, falling back to a bookmark when clipping fails. */
  addClip?: (url: string, title: string, opts?: ShareOrg & { text?: string; clipPictures?: boolean }) => Promise<string | null>;
  /** Saves a note and returns its id, or null if aborted. */
  addNote: (text: string, opts?: ShareOrg & { title?: string; url?: string }) => Promise<string | null>;
  /** Appends a task item to the chosen task list (or Quick Tasks fallback). */
  addTask?: (input: SharedTask) => Promise<string | null>;
  /** Appends text/link to the selected journal day (creating it when missing). */
  addJournal?: (input: { journalDay?: string; url?: string; title?: string; text?: string; tags?: string[] }) => Promise<string | null>;
  /** Saves shared photo(s) as an encrypted note with inline images. */
  addPhotoNote: (
    title: string,
    text: string,
    files: LaterFile[],
    opts?: ShareOrg,
  ) => Promise<{ noteId: string | null; handled: LaterFile[] }>;
  /** Appends shared photo(s) + optional caption to the selected journal day. */
  addPhotoJournal?: (
    text: string,
    files: LaterFile[],
    opts?: { journalDay?: string; tags?: string[] },
  ) => Promise<{ noteId: string | null; handled: LaterFile[] }>;
  /** Uploads non-image (or mixed) files and embeds their attachment links inside a new note. */
  addFileNote?: (
    title: string,
    text: string,
    files: LaterFile[],
    opts?: ShareOrg,
  ) => Promise<{ noteId: string | null; handled: LaterFile[] }>;
  /** Stores files through the Files upload path, which shows its own progress. */
  addFiles: (files: LaterFile[], opts?: ShareOrg) => Promise<LaterFile[]>;
  /** Shows the item made last, once the whole inbox is in. */
  reveal: (id: string) => void;
  /** False until the shell's first sync has run. */
  ready: boolean;
  /** Identity and phrase scope (`${pubkey}:${phrase}`). */
  scopeKey?: string;
  shareAccount?: string;
  /** Asks the person about the waiting items before anything is saved (Android). */
  approve?: (items: SharedItem[]) => Promise<ShareApproval>;
}

/** Module scope, so the drain of a remount (after the app lock, say) waits
 *  for one still running from before; two would save the same item twice. */
let queue: Promise<void> = Promise.resolve();
/** The items the person answered "later" for, in this run of the app. */
const deferred = new Set<string>();
// If the device cannot rewrite an item (for example, a full disk), a
// remount can still offer the approved fields for that waiting ID.
const retries = new Map<string, SharedItem>();
let inboxGen = 0;
const activeDrains = new Set<() => void>();

/**
 * Empties the phone share inbox, removes ShareLimit, ShareCatalog, and
 * ShareLastPick beside it, and resets in-memory state so items or metadata
 * from a departing account cannot stay on disk or drain into the next vault.
 */
export async function clearShareInbox(): Promise<boolean> {
  if (isDemoMode()) return true;
  const catalogWrite = resetShareCatalog();
  writeLastShareTaskList(null);
  deferred.clear();
  retries.clear();
  ++inboxGen;
  for (const abort of activeDrains) abort();
  activeDrains.clear();
  const platform = detectPlatform();
  if (platform !== 'ios' && platform !== 'android') {
    clearShareInboxPendingMark();
    return true;
  }
  markShareInboxClearPending();
  try {
    const { invoke } = await import('@tauri-apps/api/core');
    if (platform === 'ios') await catalogWrite;
    await invoke('share_inbox_clear');
    if (platform === 'ios') {
      try { localStorage.removeItem(CATALOG_CLEAR_PENDING); } catch { /* retry on boot */ }
    }
    clearShareInboxPendingMark();
    return true;
  } catch (err) {
    console.warn('[shareInbox] clear failed:', err);
    markShareInboxClearPending();
    return false;
  }
}

function applyApprovalChoice(items: SharedItem[], choice: ShareChoice): SharedItem[] {
  const group = items[0]?.id ?? 'group';
  const tags = choice.tags?.length ? choice.tags : undefined;
  const folderId = choice.target !== 'task' && choice.target !== 'journal' && choice.folderId ? choice.folderId : undefined;
  const taskListId = choice.target === 'task' && choice.taskListId ? choice.taskListId : undefined;
  const title = choice.title?.trim() || undefined;
  const text = choice.text?.trim() || undefined;
  const clipPictures = choice.target === 'clip' && typeof choice.clipPictures === 'boolean' ? choice.clipPictures : undefined;

  return items.map((original) => {
    const it = { ...original };
    // A retry can clear optional fields or change destination. Keep the
    // address or the shared text, but take organizer fields from this Save.
    if (it.target) {
      delete it.group;
      delete it.taskListId;
      delete it.taskDestination;
      delete it.folderId;
      delete it.tags;
      delete it.clipPictures;
      delete it.title;
      delete it.annotation;
      if (it.kind !== 'text') delete it.text;
    }
    if (choice.target === 'task' && choice.taskDestination && it.kind !== 'file') {
      const link = it.kind === 'text' && loneWebUrl(it.text ?? '');
      const payload = link ? { kind: 'url' as const, url: link } : {};
      return { ...it, ...payload, target: 'task', taskDestination: choice.taskDestination,
        title: choice.title, text: choice.text === undefined ? (link ? undefined : original.text) : choice.text || undefined,
        ...(choice.folderId && { folderId: choice.folderId }), ...(tags && { tags }) };
    }
    if ((it.kind === 'text' && choice.target !== 'note') || choice.title === '') delete it.title;
    if (it.kind === 'url' && choice.target === 'task') delete it.text;
    if (it.kind === 'file') {
      return {
        ...it,
        target: choice.target,
        ...(choice.target === 'note' || choice.target === 'journal' ? { group } : {}),
        ...(choice.target === 'note' && title ? { title } : {}),
        ...((choice.target === 'note' || choice.target === 'journal') && text ? { text } : {}),
        ...(folderId ? { folderId } : {}),
        ...(tags ? { tags } : {}),
        ...(choice.target === 'files' && choice.folderId === null ? { folderId: '' } : {}),
        ...(choice.target === 'files' && choice.tags?.length === 0 ? { tags: [] } : {}),
      };
    }
    if (it.kind === 'url') {
      return {
        ...it,
        target: choice.target,
        ...(title !== undefined ? { title } : {}),
        ...(text !== undefined ? { text } : {}),
        ...(clipPictures !== undefined ? { clipPictures } : {}),
        ...(taskListId ? { taskListId } : {}),
        ...(folderId ? { folderId } : {}),
        ...(choice.target !== 'task' && tags ? { tags } : {}),
      };
    }
    // Text item (possibly a lone URL).
    const lone = it.text ? loneWebUrl(it.text) : null;
    if (lone && (choice.target === 'clip' || choice.target === 'bookmark' || choice.target === 'task')) {
      return {
        ...it,
        kind: 'url',
        url: lone,
        target: choice.target,
        title: title ?? it.title,
        text: text ?? undefined,
        ...(clipPictures !== undefined ? { clipPictures } : {}),
        ...(taskListId ? { taskListId } : {}),
        ...(folderId ? { folderId } : {}),
        ...(choice.target !== 'task' && tags ? { tags } : {}),
      };
    }
    return {
      ...it,
      target: choice.target,
      ...(title !== undefined ? { title } : {}),
      text: choice.text?.trim() ?? it.text,
      ...(taskListId ? { taskListId } : {}),
      ...(folderId ? { folderId } : {}),
      ...(choice.target !== 'task' && tags ? { tags } : {}),
    };
  });
}

type HandlerFactory = (stillLive: () => boolean, sourceId?: string, acknowledge?: () => Promise<void>) => ShareHandlers;

export async function drainOnce(
  live: () => boolean,
  handlers: HandlerFactory,
  gone?: Promise<void>,
) {
  if (hasShareInboxClearPending()) {
    await clearShareInbox();
    return;
  }
  const gen = inboxGen;
  const drainStamp = signInStamp();
  const stillLive = () => live() && gen === inboxGen && !signedOutSince(drainStamp);
  if (!stillLive()) return;
  const { invoke } = await import('@tauri-apps/api/core');
  const { approve, shareAccount } = handlers(stillLive);
  const reserved = new Set([...reservedShares].filter((source) => source.account === shareAccount).map((source) => source.id));
  // Directory order can split a group. Finish listing metadata before any
  // approval or removal. Payloads stay on disk until a handler asks for one.
  const pending: SharedItem[] = [];
  const committed = new Set<string>();
  let continuation = false;
  while (stillLive()) {
    const page: SharedItem[] | { items: SharedItem[]; more: boolean } =
      await invoke('share_inbox_list', { continuation });
    if (!stillLive()) return;
    const items = (Array.isArray(page) ? page : page.items).filter((item) => !reserved.has(item.id));
    if (shareAccount && items.length) {
      const receipts = await committedShares(shareAccount, items.map((item) => item.id));
      items.forEach((item, index) => { if (receipts[index]) committed.add(item.id); });
    }
    for (const item of items) pending.push(item);
    if (Array.isArray(page) || !page.more) break;
    continuation = true;
  }
  if (!stillLive() || !pending.length) return;
  if (continuation) pending.sort((a, b) => a.created - b.created || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  // A saved Android approval describes only its original batch. A new
  // share must never inherit that batch's destination, title or caption.
  const batches = new Map<string | undefined, SharedItem[]>();
  for (const original of pending) {
    if (!stillLive()) return;
    if (committed.has(original.id)) {
      await acknowledge(original.id, shareAccount).catch(() => {});
      continue;
    }
    const item = retries.get(original.id) ?? original;
    const key = approve && item.target ? item.group ?? item.id : undefined;
    const batch = batches.get(key);
    if (batch) batch.push(original);
    else batches.set(key, [original]);
  }
  for (const waiting of batches.values()) {
    if (!stillLive()) return;
    await drainBatch(waiting, stillLive, handlers, gone, approve);
  }
}

async function acknowledge(id: string, account?: string) {
  const { invoke } = await import('@tauri-apps/api/core');
  await invoke('share_inbox_remove', { id });
  retries.delete(id);
  if (account) await forgetShare({ id, account });
}

async function drainBatch(
  waiting: SharedItem[],
  stillLive: () => boolean,
  handlers: HandlerFactory,
  gone: Promise<void> | undefined,
  approve: ShareHandlers['approve'],
) {
  const gen = inboxGen;
  const { invoke } = await import('@tauri-apps/api/core');
  if (!stillLive()) return;
  const account = handlers(stillLive).shareAccount;
  const items = waiting.map((item) => retries.get(item.id) ?? item);
  let plannedItems = items;
  if (approve) {
    if (items.every((it) => deferred.has(it.id))) return;
    let cancelDrain!: () => void;
    const cleared = new Promise<'gone'>((resolve) => {
      cancelDrain = () => resolve('gone');
    });
    activeDrains.add(cancelDrain);
    let choice: ShareApproval | 'gone';
    try {
      choice = await Promise.race([
        approve(items),
        cleared,
        ...(gone ? [gone.then(() => 'gone' as const)] : []),
      ]);
    } finally {
      activeDrains.delete(cancelDrain);
    }
    if (choice === 'gone' || !stillLive()) return;
    if (choice === 'later') {
      for (const it of items) deferred.add(it.id);
      return;
    }
    for (const it of items) deferred.delete(it.id);
    if (choice === 'discard') {
      for (const it of items) {
        if (gen !== inboxGen) return;
        await acknowledge(it.id, account).catch(() => {});
      }
      return;
    }
    for (const it of items) {
      if (!stillLive()) return;
      if (isShareNotice(it)) await acknowledge(it.id, account).catch(() => {});
    }
    if (typeof choice === 'object' && choice.action === 'save') {
      if ('choice' in choice) {
        if (choice.choice.target === 'task') {
          writeLastShareTaskList(choice.choice.taskDestination ? shareKey(choice.choice) : choice.choice.taskListId ?? null);
        }
        plannedItems = applyApprovalChoice(waiting.filter((it) => !isShareNotice(it)), choice.choice);
      } else {
        const group = items[0]?.id ?? 'note';
        plannedItems = items.map((it) =>
          isSharedImage(it)
            ? {
                ...it,
                target: 'note' as const,
                group,
                title: choice.asNote.title || undefined,
                text: choice.asNote.text || undefined,
              }
            : it,
        );
      }
    }
    if (typeof choice === 'object' && choice.action === 'save') {
      for (const item of plannedItems) {
        if (!stillLive()) return;
        const { id, target, title, text, group, taskListId, taskDestination, folderId, tags, clipPictures } = item;
        if (!target) continue;
        retries.set(id, item);
        try {
          await invoke('share_inbox_approve', {
            id, approval: { target, title, text, group, taskListId, taskDestination, folderId, tags, clipPictures, link: item.kind === 'url' },
          });
          retries.delete(id);
        } catch {
          // Still try adoption. A successful save removes the original too.
        }
      }
    }
  }

  const attempted = new Set<string>();
  const removeOnce = async (id: string) => {
    if (gen !== inboxGen || attempted.has(id)) return;
    attempted.add(id);
    await acknowledge(id, account);
  };
  const revisions = new Map(plannedItems.map((item) => [item.id, item.revision]));
  const makeLater = (list: ShareFile[]): LaterFile[] =>
    list.map((f) => ({
      source: account ? { id: f.id, account, acknowledge: () => removeOnce(f.id) } : undefined,
      name: f.name,
      size: f.size,
      read: async (active) => {
        const live = () => stillLive() && (!active || active());
        return readSharePayload(f, revisions.get(f.id), live);
      },
      discard: async () => {
        if (gen !== inboxGen) return;
        await acknowledge(f.id, account);
      },
    }));

  const orgOf = (s: { folderId?: string; tags?: string[] }): ShareOrg | undefined =>
    s.folderId !== undefined || s.tags
      ? { ...(s.folderId !== undefined ? { folderId: s.folderId } : {}), ...(s.tags ? { tags: s.tags } : {}) }
      : undefined;

  let last: string | null = null;
  for (const step of planShares(plannedItems)) {
    if (!stillLive()) return;
    try {
      const h = 'id' in step ? handlers(stillLive, step.id, () => removeOnce(step.id)) : handlers(stillLive);
      let ids: string[];
      if (step.kind === 'bookmark') {
        const opts = orgOf(step) || step.text ? { ...orgOf(step), ...(step.text ? { text: step.text } : {}) } : undefined;
        const saved = opts ? await h.addBookmark(step.url, step.title, opts) : await h.addBookmark(step.url, step.title);
        if (saved === null) {
          if (!stillLive()) return;
          ids = [];
        } else {
          last = saved;
          ids = [step.id];
        }
      } else if (step.kind === 'clip') {
        const opts = orgOf(step) || step.text || typeof step.clipPictures === 'boolean'
          ? {
              ...orgOf(step),
              ...(step.text ? { text: step.text } : {}),
              ...(typeof step.clipPictures === 'boolean' ? { clipPictures: step.clipPictures } : {}),
            }
          : undefined;
        const saved = h.addClip
          ? await h.addClip(step.url, step.title, opts)
          : await h.addBookmark(step.url, step.title, opts);
        if (saved === null) {
          if (!stillLive()) return;
          ids = [];
        } else {
          if (typeof step.clipPictures === 'boolean') writeClipPictures(step.clipPictures);
          last = saved;
          ids = [step.id];
        }
      } else if (step.kind === 'note') {
        const opts = orgOf(step) || step.title || step.url
          ? { ...orgOf(step), ...(step.title ? { title: step.title } : {}), ...(step.url ? { url: step.url } : {}) }
          : undefined;
        const saved = opts ? await h.addNote(step.text, opts) : await h.addNote(step.text);
        if (saved === null) {
          if (!stillLive()) return;
          ids = [];
        } else {
          last = saved;
          ids = [step.id];
        }
      } else if (step.kind === 'task') {
        const saved = h.addTask
          ? await h.addTask({
              ...(step.url ? { url: step.url } : {}),
              ...(step.title ? { title: step.title } : {}),
              ...(step.text ? { text: step.text } : {}),
              ...(step.taskListId ? { taskListId: step.taskListId } : {}),
              ...(step.taskDestination && { taskDestination: step.taskDestination, ...orgOf(step) }),
            })
          : await h.addNote(step.text ?? step.title ?? step.url ?? '');
        if (saved === null) {
          if (!stillLive()) return;
          ids = [];
        } else {
          last = saved;
          ids = [step.id];
        }
      } else if (step.kind === 'journal') {
        const saved = h.addJournal
          ? await h.addJournal({
              ...(step.journalDay ? { journalDay: step.journalDay } : {}),
              ...(step.url ? { url: step.url } : {}),
              ...(step.title ? { title: step.title } : {}),
              ...(step.text ? { text: step.text } : {}),
              ...(step.tags?.length ? { tags: step.tags } : {}),
            })
          : await h.addNote(step.text ?? step.title ?? step.url ?? '');
        if (saved === null) {
          if (!stillLive()) return;
          ids = [];
        } else {
          last = saved;
          ids = [step.id];
        }
      } else if (step.kind === 'photoNote') {
        const later = makeLater(step.files);
        const opts = orgOf(step);
        const res = opts
          ? await h.addPhotoNote(step.title, step.text, later, opts)
          : await h.addPhotoNote(step.title, step.text, later);
        if (res.noteId) last = res.noteId;
        const done = new Set(res.handled);
        ids = step.files.filter((_, i) => done.has(later[i]!)).map((f) => f.id);
        if (ids.length === 0 && !stillLive()) return;
      } else if (step.kind === 'photoJournal') {
        const later = makeLater(step.files);
        const res = h.addPhotoJournal
          ? await h.addPhotoJournal(step.text, later, step.journalDay || step.tags?.length
              ? { ...(step.journalDay ? { journalDay: step.journalDay } : {}), ...(step.tags?.length ? { tags: step.tags } : {}) }
              : undefined)
          : await h.addPhotoNote('', step.text, later);
        if (res.noteId) last = res.noteId;
        const done = new Set(res.handled);
        ids = step.files.filter((_, i) => done.has(later[i]!)).map((f) => f.id);
        if (ids.length === 0 && !stillLive()) return;
      } else if (step.kind === 'fileNote') {
        const later = makeLater(step.files);
        const opts = orgOf(step);
        if (h.addFileNote) {
          const res = await h.addFileNote(step.title, step.text, later, opts);
          if (res.noteId) last = res.noteId;
          const done = new Set(res.handled);
          ids = step.files.filter((_, i) => done.has(later[i]!)).map((f) => f.id);
          if (ids.length === 0 && !stillLive()) return;
        } else {
          const done = new Set(opts ? await h.addFiles(later, opts) : await h.addFiles(later));
          ids = step.files.filter((_, i) => done.has(later[i]!)).map((f) => f.id);
          if (ids.length === 0 && !stillLive()) return;
        }
      } else {
        const later = makeLater(step.files);
        const opts = orgOf(step);
        const done = new Set(opts ? await h.addFiles(later, opts) : await h.addFiles(later));
        ids = step.files.filter((_, i) => done.has(later[i]!)).map((f) => f.id);
        if (ids.length === 0 && !stillLive()) return;
      }
      if (gen === inboxGen) {
        for (const id of ids) {
          if (gen !== inboxGen) return;
          await removeOnce(id).catch(() => {});
        }
      }
    } catch (err) {
      console.warn('[shareInbox] item kept for the next drain:', err);
    }
  }
  if (last && stillLive()) handlers(stillLive).reveal(last);
}

export function useShareInbox(handlers: ShareHandlers | HandlerFactory) {
  const ref = useRef(handlers);
  ref.current = handlers;

  const current = typeof handlers === 'function' ? handlers(() => false) : handlers;
  const { ready, scopeKey } = current;
  useEffect(() => {
    const platform = detectPlatform();
    if (!ready || isDemoMode() || (platform !== 'ios' && platform !== 'android')) return;
    let live = true;
    let drainWaiting = false;
    const mountStamp = signInStamp();
    let leave!: () => void;
    const gone = new Promise<void>((resolve) => { leave = resolve; });

    function drain() {
      if (!live || drainWaiting) return;
      drainWaiting = true;
      queue = queue
        .then(() => {
          drainWaiting = false;
          if (!live) return;
          return drainOnce(
            () => live && hasLiveSignIn() && !signedOutSince(mountStamp),
            (stillLive, id, ack) => (typeof ref.current === 'function' ? ref.current(stillLive, id, ack) : ref.current),
            gone,
          );
        })
        .catch((err) => {
          drainWaiting = false;
          console.warn('[shareInbox] drain failed:', err);
        });
    }

    function onVisible() {
      if (document.visibilityState === 'visible') drain();
    }

    drain();
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('pn-share-inbox', drain);
    return () => {
      live = false;
      leave();
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('pn-share-inbox', drain);
    };
  }, [ready, scopeKey]);
}
