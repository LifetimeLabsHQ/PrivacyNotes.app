import Dexie from 'dexie';
import { createElement, type ReactNode } from 'react';
import { db, type AttachmentTextRow, type LocalNote } from '../db';
import { attachmentLinks } from '../fileNames';
import { parseSizeToBytes } from '../formatBytes';
import i18n, { activeLocale } from '../i18n';
import { onLocalDataKeyCleared, onLocalDataKeyReplaced } from '../localKey';
import { sealedWritesOn } from '../localSeal';
import { onLockWipe } from '../lockWipe';
import { IMAGE_REF_RE, extractAttachmentIds, isPdf } from '../mediaRefs';
import { MARKDOWN_NOTE_TYPES } from '../noteTypes';
import { memoryLooksLow } from '../plugins/jobs';
import { indexedBodyText } from '../search';
import { extractPositiveSearchText, matchesQuery } from '../searchQuery';
import { badgedSnippet, bodySnippet, highlightedSnippet, type BodySnippet } from '../searchSnippets';
import { inSection } from '../sectionLock';
import { foldForMatch, parseSearchQuery, queryMatchesFields } from '../textMatch';
import { Badge } from '../ui';
import type { View } from '../views';
import { attachmentChanges, attachmentGate, attachmentIndexOn } from './attachmentSearch';
import { hasAdvancedQuerySyntax } from './lazySearch';

/**
 * Search inside files, loaded only while the device switch is on. The sealed
 * cache holds each file's text by blob; memory matches it with the list's fold
 * and matchers and joins a blob to the notes whose bodies name it now. A lock,
 * sign-out, key change or switch-off empties it and stops the PDF reader.
 */

type Source = AttachmentTextRow['source'];
type Page = { page: number; text: string };
type Entry = { source: Source; filename: string; text: string; pages?: Page[]; folded: string };
export type AttachmentHit = { blobId: string; source: Source; filename: string; page?: number; snippet: BodySnippet };
type Scope = { isGated?: (n: LocalNote) => boolean; folderPaths?: ReadonlyMap<string, string> };

const entries = new Map<string, Entry>();
/** Blobs the PDF reader passed over this session: too large or no text layer. */
const passed = new Set<string>();
/** Blobs looked up in the sealed cache this session with no row there. */
const unkept = new Set<string>();
let gateKey: string | null = null;
let generation = 0;
let version = 0;
let queued: (() => Promise<number>) | null = null;
let indexer: AbortController | null = null;
let reader: typeof import('./pdfTextLayer') | null = null;
const missing = new Set<string>();
let files = 0;
export const cacheVersion = () => files;
export const indexVersion = () => version;

/** Settings' line under the switch: the PDF read in progress, or how many files the last read left searchable. */
export type FileReadStatus = { reading: true; done: number; total: number } | { reading: false; files: number };
let status: FileReadStatus | null = null;
export const fileReadStatus = (): FileReadStatus | null => status;
function setStatus(next: FileReadStatus): void {
  status = next;
  attachmentChanges.notify();
}

// A PDF can arrive in another tab without a note edit. Retry misses only after a cache write.
Dexie.on('storagemutated', (parts) => {
  if (!Object.keys(parts).some((key) => key.startsWith(`idb://${db.name}/attachmentCache/`))) return;
  files += 1;
  if (!missing.size && !indexer) return;
  missing.clear();
  version += 1;
  attachmentChanges.notify();
});
let memo: { key: unknown[]; notes: LocalNote[]; query: string; targets: Map<string, string> } | null = null;
let lines: ReadonlyMap<string, ReactNode> | undefined;

/** Empties the index and the list lines and stops the PDF reader (its abort); the sealed cache stays. */
export function clearAttachmentTextMemory(): void {
  generation += 1;
  version += 1;
  entries.clear();
  passed.clear();
  unkept.clear();
  gateKey = null;
  status = null;
  memo = null;
  lines = undefined;
  missing.clear();
  queued = null;
  indexer?.abort();
  indexer = null;
  attachmentChanges.notify();
}
onLockWipe(clearAttachmentTextMemory);
onLocalDataKeyCleared(clearAttachmentTextMemory);

/** The notes view's gate moved: whatever memory holds goes at once, a search typed or not. */
export function syncAttachmentGate(gatedIdsKey: string, protectedIds = ''): void {
  const key = gatedIdsKey + '\0' + protectedIds;
  if (key !== gateKey) clearAttachmentTextMemory();
  gateKey = key;
}
onLocalDataKeyReplaced(clearAttachmentTextMemory);

/** Only a markdown note, never a Vault item, a PIN note (open window or not), a protected section or the trash. */
export function attachmentEligible(n: LocalNote | undefined, views: readonly View[] | null): n is LocalNote {
  return !!n && views !== null && MARKDOWN_NOTE_TYPES.includes(n.type) && n.pinProtected !== 1 && !inSection(n, views) && n.trashed !== 1 && n.deleted !== 1;
}

/** Every stored file and picture a body names now. */
function blobIdsOf(body: string): Set<string> {
  const ids = extractAttachmentIds(body);
  IMAGE_REF_RE.lastIndex = 0;
  for (let m = IMAGE_REF_RE.exec(body); m; m = IMAGE_REF_RE.exec(body)) ids.add(m[1]!);
  return ids;
}

function remember(row: AttachmentTextRow): void {
  entries.set(row.blobId, { source: row.source, filename: row.filename, text: row.text, pages: row.pages, folded: foldForMatch(row.text) });
  unkept.delete(row.blobId);
  version += 1;
  if (status && !status.reading) status = { reading: false, files: entries.size };
}

const open = () => false;

/**
 * Reads into memory the sealed rows of the files the eligible, ungated notes
 * of `sources` name now, and no other: a gated note's files stay sealed. Each
 * blob is looked up once a session (again after a wipe). True when it added a row.
 */
export async function loadAttachmentText(sources: readonly LocalNote[] = [], isGated: (n: LocalNote) => boolean = open): Promise<boolean> {
  if (!attachmentIndexOn()) return false;
  const own = generation;
  const views = attachmentGate.views;
  const want = new Set<string>();
  for (const n of sources) {
    if (!attachmentEligible(n, views) || isGated(n)) continue;
    for (const id of blobIdsOf(n.body)) if (!entries.has(id) && !unkept.has(id)) want.add(id);
  }
  if (want.size === 0) return false;
  const ids = [...want];
  try {
    const rows = await db.attachmentTextCache.bulkGet(ids);
    if (own !== generation) return false;
    rows.forEach((row, i) => (row ? remember(row) : unkept.add(ids[i]!)));
    const loaded = rows.some(Boolean);
    if (loaded) attachmentChanges.notify();
    return loaded;
  } catch {
    return false;
  }
}

/**
 * Keeps a file's text for the note it was read in, checked again against
 * the live note: the switch on, not the demo, an eligible note whose body
 * names the blob. A request with no note (a Vault item's Files, the viewer)
 * keeps nothing. True when it was kept.
 */
export async function persistAttachmentText(e: { noteId?: string; blobId?: string; filename?: string; source: Source; text: string; pages?: Page[] }, signal?: AbortSignal): Promise<boolean> {
  const { noteId, blobId } = e;
  if (!noteId || !blobId || !e.text.trim() || !attachmentIndexOn()) return false;
  const own = generation;
  const current = () => own === generation && !signal?.aborted && attachmentIndexOn() && sealedWritesOn();
  if (!current()) return false;
  try {
    const row = await db.transaction('rw', db.notes, db.attachmentTextCache, async (tx) => {
      if (!current()) return;
      const n = await db.notes.get(noteId);
      if (!current() || !attachmentEligible(n, attachmentGate.views) || !blobIdsOf(n.body).has(blobId)) return;
      const entry: AttachmentTextRow = { blobId, text: e.text, ...(e.pages?.length ? { pages: e.pages } : {}), source: e.source, filename: e.filename ?? '', updatedAt: Date.now() };
      await db.attachmentTextCache.put(entry);
      if (!current()) tx.abort();
      return entry;
    });
    if (!row || !current()) return false;
    remember(row);
    attachmentChanges.notify();
    return true;
  } catch {
    return false;
  }
}

/** The first page (or text) of these blobs that holds the words, as a snippet. */
function firstSnippet(blobIds: readonly string[], words: string): AttachmentHit | null {
  for (const blobId of blobIds) {
    const e = entries.get(blobId)!;
    for (const p of e.pages ?? [{ page: 0, text: e.text }]) {
      const snippet = bodySnippet(p.text, words);
      if (snippet) return { blobId, source: e.source, filename: e.filename, ...(e.pages ? { page: p.page } : {}), snippet };
    }
  }
  return null;
}

/**
 * The notes of `pool` found by the text of the files they name now: every
 * word of a plain query in the title, the body or those files, at least one
 * in a file; a structured query reads the files as part of the body. A gated
 * or ineligible note is never read, and nothing is found with no notes view.
 */
export function attachmentHits(query: string, pool: readonly LocalNote[], scope: Scope = {}): Map<string, AttachmentHit> {
  const hits = new Map<string, AttachmentHit>();
  const views = attachmentGate.views;
  if (!attachmentIndexOn() || entries.size === 0 || views === null || !query.trim()) return hits;
  const advanced = hasAdvancedQuerySyntax(query);
  const words = advanced ? extractPositiveSearchText(query) : query;
  const terms = parseSearchQuery(words);
  if (terms.length === 0) return hits;
  const found = new Set<string>();
  for (const [id, e] of entries) if (terms.some((t) => e.folded.includes(t.folded))) found.add(id);
  if (found.size === 0) return hits;
  const fields = advanced ? null : queryMatchesFields(query);
  for (const n of pool) {
    if (!attachmentEligible(n, views) || scope.isGated?.(n)) continue;
    const mine = [...blobIdsOf(n.body)].filter((id) => entries.has(id));
    if (!mine.some((id) => found.has(id))) continue;
    const texts = mine.map((id) => entries.get(id)!.text);
    // A file's words count as body words only: never as its note's tags, links or tasks.
    const ok = fields
      ? fields([n.title, indexedBodyText(n), ...texts])
      : matchesQuery(query, n, { folderPaths: scope.folderPaths, isGated: scope.isGated, extraBodyText: texts.join('\n\n') });
    const hit = ok ? firstSnippet(mine.filter((id) => found.has(id)), words) : null;
    if (hit) hits.set(n.id, hit);
  }
  return hits;
}

/** The source a hit names: "PDF · p. 3", "OCR · receipt.png", "Transcript · call.m4a". */
export function hitLabel(hit: AttachmentHit): string {
  if (hit.source === 'pdf') return i18n.t('notes:search.files.pdfPage', { page: hit.page || 1 });
  if (hit.source === 'voice') return i18n.t('notes:search.files.transcript', { name: hit.filename });
  return hit.filename ? i18n.t('notes:search.files.ocr', { name: hit.filename }) : i18n.t('notes:search.files.ocrPicture');
}

function lineFor(hit: AttachmentHit): ReactNode {
  return badgedSnippet(createElement(Badge, null, createElement('bdi', { className: 'pn-preview-badge-text' }, hitLabel(hit))), highlightedSnippet(hit.snippet));
}

/**
 * The cached PDFs of eligible, ungated notes whose text is not kept yet, read
 * one at a time from this device's copy and kept sealed. Stops on a low memory
 * device and on any wipe. Returns how many files it kept.
 */
export async function indexLocalPdfs(sources: readonly LocalNote[], isGated: (n: LocalNote) => boolean = open): Promise<number> {
  if (!attachmentIndexOn()) return 0;
  if (indexer) {
    queued = () => indexLocalPdfs(sources, isGated);
    return 0;
  }
  const run = new AbortController();
  indexer = run;
  const own = generation;
  let added = 0;
  try {
    await loadAttachmentText(sources, isGated);
    if (run.signal.aborted) return added;
    const todo: { n: LocalNote; link: ReturnType<typeof attachmentLinks>[number] }[] = [];
    const listed = new Set<string>();
    for (const n of sources) {
      for (const link of attachmentEligible(n, attachmentGate.views) && !isGated(n) ? attachmentLinks(n.body) : []) {
        if (!isPdf(link.mime, link.name) || entries.has(link.uuid) || passed.has(link.uuid) || missing.has(link.uuid) || listed.has(link.uuid)) continue;
        listed.add(link.uuid);
        todo.push({ n, link });
      }
    }
    for (const [done, { n, link }] of todo.entries()) {
      setStatus({ reading: true, done, total: todo.length });
      if (entries.has(link.uuid)) continue;
      reader ??= await import('./pdfTextLayer');
      if (run.signal.aborted) return added;
      if (memoryLooksLow()) return added;
      if (parseSizeToBytes(link.size) > reader.PDF_TEXT_MAX_BYTES) {
        passed.add(link.uuid);
        continue;
      }
      const before = files;
      const read = await reader.readPdfTextLayer(link.uuid, run.signal);
      if (run.signal.aborted || own !== generation) return added;
      if (!read && memoryLooksLow()) return added;
      if (!read) {
        if (before === files) missing.add(link.uuid);
      } else if (read.pages.length === 0) passed.add(link.uuid);
      else if (await persistAttachmentText({ noteId: n.id, blobId: link.uuid, filename: link.name, source: 'pdf', text: read.pages.map((p) => p.text).join('\n\n'), pages: read.pages }, run.signal)) added += 1;
    }
  } catch {
    // Stopped: a lock, a sign-out or a phrase change. The next session reads on.
  } finally {
    if (indexer === run) {
      if (own === generation && !queued) setStatus({ reading: false, files: entries.size });
      indexer = null;
      const next = queued;
      queued = null;
      void next?.();
    }
  }
  return added;
}

/** The word matches with the notes found by their files after them; the same array until an input moves. */
export function mergedFor(lexical: LocalNote[], query: string, pool: readonly LocalNote[], gatedIdsKey: string, on: boolean, folderPaths?: ReadonlyMap<string, string>): LocalNote[] {
  const key = [lexical, query, pool, gatedIdsKey, on, folderPaths, version, attachmentGate.views, activeLocale()];
  if (memo?.key.every((k, i) => k === key[i])) return memo.notes;
  const shut = new Set(gatedIdsKey.split(' '));
  const hits = on ? attachmentHits(query, pool, { isGated: (n) => shut.has(n.id), folderPaths }) : new Map<string, AttachmentHit>();
  lines = hits.size ? new Map([...hits].map(([id, hit]) => [id, lineFor(hit)])) : undefined;
  const seen = new Set(lexical.map((n) => n.id));
  const extra = pool.filter((n) => hits.has(n.id) && !seen.has(n.id));
  const targets = new Map(extra.map((n) => [n.id, hits.get(n.id)!.blobId]));
  memo = { key, query, targets, notes: extra.length ? [...lexical, ...extra] : lexical };
  return memo.notes;
}

/** Only a file-only result should scroll past the note's own word matches. */
export function fileTarget(noteId: string, query: string): string | undefined {
  return memo?.query === query && attachmentIndexOn() ? memo.targets.get(noteId) : undefined;
}

/** A searched row's line for a note its files matched: the source badge and the snippet. */
export const lineOf = (noteId: string): ReactNode => lines?.get(noteId);
