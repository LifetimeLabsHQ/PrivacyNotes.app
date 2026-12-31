/**
 * Unified Y.Doc model for shared items, drawings, canvas, folders, and
 * per-file keys. Individual fields use separate Y.Map keys (`${itemId}:${key}`)
 * so concurrent edits merge without clobbering.
 */

import * as Y from 'yjs';
import { base64ToBytes, bytesToBase64, decryptBlob, encryptBlob, HEX32_KEY } from '@notes/shared';
import { generateSpaceKey } from '@notes/shared/collab';
import { clipGraphemes } from '../clipText';
import { isDemoMode } from '../demo';
import { FILE_SIZE_LIMIT_WHOLE } from '../attachmentLimits';
import { isUuid } from '../uuid';
import i18n from '../i18n';
import { isSpaceSection, parseHiddenSpaceSections, SPACE_SECTIONS, type SpaceSection } from '../spaces';
import type { View } from '../views';
import { readDefaultTemplateId, validateDefaultTemplates, writeDefaultTemplateId, type DefaultTemplatesSetting } from '../templates/defaultTemplates';
import { TEMPLATE_TARGET_TYPES } from '../templates/templateMeta';
import {
  cleanSharedMediaEntry,
  collectXmlBlobIds,
  cloneXmlFragmentNodes,
  parseSharedDefaultTemplates,
  sanitizeSharedBody,
  sanitizeSharedField,
  sanitizeSharedFolderId,
  sanitizeSharedItemMeta,
  sanitizeSharedTrackers,
} from './sharedBoundary';

export { collectXmlBlobIds };

export type SharedMediaEntry = { fileKeyB64: string; mime: string; fileName: string; size: number; format?: 1 | 2 };

export function readSharedMediaEntry(doc: Y.Doc, blobId: string): SharedMediaEntry | null {
  if (!isUuid(blobId)) return null;
  const entry = cleanSharedMediaEntry(doc.getMap<SharedMediaEntry>('media').get(blobId));
  if (entry) return entry;
  for (const item of doc.getMap<SharedItemMeta>('items').values()) {
    if (!item || item.deleted || item.kind !== 'file') continue;
    const fields = readSharedFields(doc, item.id);
    if (fields.blobId !== blobId) continue;
    return cleanSharedMediaEntry({
      fileKeyB64: fields.fileKeyB64 ?? '', mime: fields.mime ?? 'application/octet-stream',
      fileName: fields.fileName ?? item.title, size: Number(fields.size), format: fields.format === '2' ? 2 : undefined,
    });
  }
  return null;
}

export function writeSharedMediaEntry(doc: Y.Doc, blobId: string, entry: SharedMediaEntry): void {
  doc.getMap<SharedMediaEntry>('media').set(blobId, entry);
}

export function deleteSharedMediaEntry(doc: Y.Doc, blobId: string): void {
  doc.getMap('media').delete(blobId);
}

// Pictures placed from Files keep using the original key after replacement or permanent deletion.
export function preserveSharedFileKey(doc: Y.Doc, blobId: string): void {
  if (doc.getMap('media').has(blobId) || countSharedBlobRefs(doc, blobId) < 2) return;
  const entry = readSharedMediaEntry(doc, blobId);
  if (entry) writeSharedMediaEntry(doc, blobId, entry);
}

export type SharedItemKind =
  | 'template'
  | 'note'
  | 'task'
  | 'login'
  | 'card'
  | 'wifi'
  | 'identity'
  | 'persona'
  | 'custom'
  | 'ssh'
  | 'ssh-key'
  | 'contact'
  | 'link'
  | 'event'
  | 'journal'
  | 'drawing'
  | 'canvas'
  | 'doodle'
  | 'file';

export interface SharedFolder {
  id: string;
  name: string;
  parentId: string | null;
}

export interface SharedItemMeta {
  id: string;
  kind: SharedItemKind;
  title: string;
  folderId: string | null;
  tags: string[];
  createdAt?: number;
  updatedAt: number;
  trackers?: Record<string, unknown>;
  starred?: boolean;
  locked?: boolean;
  trashed?: boolean;
  trashedAt?: number;
  deleted?: boolean;
}

export interface SharedStroke {
  id: string;
  color: string;
  width: number;
  points: [number, number][];
}

export interface SharedCanvasCard {
  id: string;
  x: number;
  y: number;
  text: string;
  color: string;
}

const MARKDOWN_SHARED_KINDS: ReadonlySet<SharedItemKind> = new Set([
  'template',
  'note',
  'task',
  'event',
  'journal',
]);

export function isMarkdownSharedKind(kind: SharedItemKind): boolean {
  return MARKDOWN_SHARED_KINDS.has(kind);
}

export function bodyFragmentName(itemId: string): string {
  return `body:${itemId}`;
}

function strokesArrayName(itemId: string): string {
  return `strokes:${itemId}`;
}

function canvasMapName(itemId: string): string {
  return `canvas:${itemId}`;
}

function fieldEntryKey(itemId: string, key: string): string {
  return `${itemId}:${key}`;
}

export function readSharedSpaceName(doc: Y.Doc): string | null {
  const name = doc.getMap<string>('spaceMeta').get('name');
  return typeof name === 'string' && name.trim() ? name : null;
}

export function writeSharedSpaceName(doc: Y.Doc, name: string): void {
  const clean = name.trim();
  if (clean) doc.getMap<string>('spaceMeta').set('name', clean);
}

export function readSharedSpaceIcon(doc: Y.Doc): string | null {
  const icon = doc.getMap<string>('spaceMeta').get('icon');
  return typeof icon === 'string' && icon.trim() ? icon.trim() : null;
}

export function writeSharedSpaceIcon(doc: Y.Doc, icon: string | null): void {
  const clean = icon?.trim() ?? '';
  if (!clean || clean.length > 64 || clean.startsWith('pn:img/')) {
    doc.getMap<string>('spaceMeta').set('icon', '');
    return;
  }
  doc.getMap<string>('spaceMeta').set('icon', clean);
}

/** Sections hidden by the Shared Space Owner (UI visibility only; data stays intact). */
export function readSharedHiddenSections(doc: Y.Doc): SpaceSection[] {
  const raw = doc.getMap<string>('spaceMeta').get('hiddenSections');
  return parseHiddenSpaceSections(raw);
}

export type SharedLandingView = 'home' | SpaceSection;

/** Persist hidden Shared Space sections in `spaceMeta`. Refuses hiding all sections. */
export function writeSharedHiddenSections(doc: Y.Doc, hidden: readonly SpaceSection[]): boolean {
  const clean = SPACE_SECTIONS.filter((s) => hidden.includes(s));
  if (clean.length >= SPACE_SECTIONS.length) return false;
  doc.transact(() => {
    const meta = doc.getMap<string>('spaceMeta');
    meta.set('hiddenSections', clean.join(','));
    const curDefault = meta.get('defaultView');
    if (curDefault && isSpaceSection(curDefault) && clean.includes(curDefault)) {
      meta.set('defaultView', 'home');
    }
  });
  return true;
}

/** Toggle one Shared Space section in `spaceMeta`. Refuses hiding the last remaining section. */
export function toggleSharedHiddenSection(doc: Y.Doc, section: SpaceSection, visible: boolean): boolean {
  const current = readSharedHiddenSections(doc);
  const next = visible
    ? current.filter((s) => s !== section)
    : current.includes(section) ? current : [...current, section];
  return writeSharedHiddenSections(doc, next);
}

/** Default landing view when opening a Shared Space, clamped to currently allowed views. */
export function readSharedDefaultView(doc: Y.Doc, allowedViews?: ReadonlySet<View>): SharedLandingView {
  const raw = doc.getMap<string>('spaceMeta').get('defaultView');
  const candidate: SharedLandingView = raw === 'home' || isSpaceSection(raw) ? raw : 'home';
  if (!allowedViews) return candidate;
  if (allowedViews.has(candidate)) return candidate;
  if (allowedViews.has('home')) return 'home';
  return SPACE_SECTIONS.find((s) => allowedViews.has(s)) ?? 'home';
}

/** Set the owner-chosen default landing view in `spaceMeta`. */
export function writeSharedDefaultView(doc: Y.Doc, view: SharedLandingView): boolean {
  if (view !== 'home' && !isSpaceSection(view)) return false;
  if (view !== 'home' && readSharedHiddenSections(doc).includes(view)) return false;
  doc.getMap<string>('spaceMeta').set('defaultView', view);
  return true;
}

export function readSharedDefaultTemplates(doc: Y.Doc): DefaultTemplatesSetting {
  return parseSharedDefaultTemplates(doc.getMap<string>('spaceMeta').get('defaultTemplates'));
}

export function writeSharedDefaultTemplates(doc: Y.Doc, next: DefaultTemplatesSetting): void {
  const valid = validateDefaultTemplates(next);
  doc.getMap<string>('spaceMeta').set('defaultTemplates', Object.keys(valid).length ? JSON.stringify(valid) : '');
}

export function listSharedItems(doc: Y.Doc): SharedItemMeta[] {
  const map = doc.getMap<SharedItemMeta>('items');
  const out: SharedItemMeta[] = [];
  map.forEach((item) => {
    if (item && !item.deleted && !item.trashed) out.push(item);
  });
  return out.sort((a, b) => b.updatedAt - a.updatedAt);
}

export function listSharedTrashedItems(doc: Y.Doc): SharedItemMeta[] {
  const map = doc.getMap<SharedItemMeta>('items');
  const out: SharedItemMeta[] = [];
  map.forEach((item) => {
    if (item && !item.deleted && item.trashed) out.push(item);
  });
  return out.sort((a, b) => (b.trashedAt ?? b.updatedAt) - (a.trashedAt ?? a.updatedAt));
}

export function listSharedFolders(doc: Y.Doc): SharedFolder[] {
  const map = doc.getMap<SharedFolder>('folders');
  const out: SharedFolder[] = [];
  map.forEach((f) => {
    if (f) out.push(f);
  });
  return out.sort((a, b) => a.name.localeCompare(b.name));
}

export function createSharedFolder(doc: Y.Doc, name: string, parentId: string | null = null): SharedFolder {
  const folder: SharedFolder = {
    id: crypto.randomUUID(),
    name: name.trim() || i18n.t('collab:model.untitledFolder'),
    parentId: sanitizeSharedFolderId(doc, parentId),
  };
  doc.getMap<SharedFolder>('folders').set(folder.id, folder);
  return folder;
}

export function renameSharedFolder(doc: Y.Doc, folderId: string, name: string): void {
  const map = doc.getMap<SharedFolder>('folders');
  const prev = map.get(folderId);
  if (!prev) return;
  const clean = name.trim();
  if (!clean) return;
  map.set(folderId, { ...prev, name: clean });
}

export function deleteSharedFolder(doc: Y.Doc, folderId: string, withSubfolders = false): void {
  doc.transact(() => {
    const foldersMap = doc.getMap<SharedFolder>('folders');
    const prev = foldersMap.get(folderId);
    const parentFallback = prev?.parentId ?? null;
    const removed = new Set<string>([folderId]);
    if (withSubfolders) {
      let grew = true;
      while (grew) {
        grew = false;
        foldersMap.forEach((child, key) => {
          if (child?.parentId && removed.has(child.parentId) && !removed.has(key)) {
            removed.add(key);
            grew = true;
          }
        });
      }
    }
    for (const id of removed) foldersMap.delete(id);
    if (!withSubfolders) {
      foldersMap.forEach((child, key) => {
        if (child && child.parentId === folderId) {
          foldersMap.set(key, { ...child, parentId: parentFallback });
        }
      });
    }
    const items = doc.getMap<SharedItemMeta>('items');
    items.forEach((item, key) => {
      if (item && item.folderId && removed.has(item.folderId)) {
        items.set(key, { ...item, folderId: parentFallback, updatedAt: Date.now() });
      }
    });
  });
}

export function renameSharedTag(doc: Y.Doc, oldTag: string, nextTag: string): void {
  const clean = nextTag.trim();
  if (!clean || clean === oldTag) return;
  const now = Date.now();
  doc.transact(() => {
    const items = doc.getMap<SharedItemMeta>('items');
    items.forEach((item, key) => {
      if (!item || item.deleted || !Array.isArray(item.tags) || !item.tags.includes(oldTag)) return;
      const merged = Array.from(new Set(item.tags.map((tg) => (tg === oldTag ? clean : tg))));
      items.set(key, { ...item, tags: merged, updatedAt: now });
    });
  });
}

export function deleteSharedTag(doc: Y.Doc, tag: string): void {
  const now = Date.now();
  doc.transact(() => {
    const items = doc.getMap<SharedItemMeta>('items');
    items.forEach((item, key) => {
      if (!item || item.deleted || !Array.isArray(item.tags) || !item.tags.includes(tag)) return;
      items.set(key, { ...item, tags: item.tags.filter((tg) => tg !== tag), updatedAt: now });
    });
  });
}

export function createSharedItem(
  doc: Y.Doc,
  params: {
    id?: string;
    kind: SharedItemKind;
    title: string;
    allowEmptyTitle?: boolean;
    tags?: string[];
    createdAt?: number;
    folderId?: string | null;
    fields?: Record<string, string>;
    body?: string;
    trackers?: Record<string, unknown>;
  },
): SharedItemMeta {
  const now = params.createdAt ?? Date.now();
  const cleanTrackers = sanitizeSharedTrackers(params.trackers);
  const cleanFolderId = sanitizeSharedFolderId(doc, params.folderId ?? null);
  const trimmedTitle = params.title.trim();
  const item: SharedItemMeta = {
    id: params.id ?? crypto.randomUUID(),
    kind: params.kind,
    title: params.allowEmptyTitle ? trimmedTitle : (trimmedTitle || defaultSharedTitle(params.kind)),
    folderId: cleanFolderId,
    tags: params.tags ?? [],
    createdAt: now,
    updatedAt: now,
    ...(cleanTrackers ? { trackers: cleanTrackers } : {}),
  };
  const cleanBody = params.body !== undefined ? sanitizeSharedBody(doc, params.kind, params.body).body : undefined;
  doc.transact(() => {
    doc.getMap<SharedItemMeta>('items').set(item.id, item);
    if (cleanBody !== undefined) {
      doc.getMap<string>('bodies').set(item.id, cleanBody);
    }
    if (params.fields) {
      const fieldsMap = doc.getMap<unknown>('fields');
      for (const [k, v] of Object.entries(params.fields)) {
        const cleanVal = sanitizeSharedField(doc, k, v);
        if (cleanVal !== null) fieldsMap.set(fieldEntryKey(item.id, k), cleanVal);
      }
    }
  });
  return item;
}

export function updateSharedItemMeta(
  doc: Y.Doc,
  itemId: string,
  patch: Partial<Pick<SharedItemMeta, 'kind' | 'title' | 'folderId' | 'tags' | 'trackers' | 'starred' | 'locked' | 'trashed' | 'trashedAt'>>,
): void {
  const items = doc.getMap<SharedItemMeta>('items');
  const prev = items.get(itemId);
  if (!prev || prev.deleted) return;
  const merged: SharedItemMeta = { ...prev, ...patch, updatedAt: Date.now() };
  const { item: safe } = sanitizeSharedItemMeta(doc, merged);
  items.set(itemId, safe);
}

export function readSharedBody(doc: Y.Doc, itemId: string): string | undefined {
  const v = doc.getMap<string>('bodies').get(itemId);
  return typeof v === 'string' ? v : undefined;
}

export function writeSharedBody(doc: Y.Doc, itemId: string, body: string, touchUpdatedAt = true): void {
  const existing = doc.getMap<SharedItemMeta>('items').get(itemId);
  const cleanBody = sanitizeSharedBody(doc, existing?.kind, body).body;
  doc.transact(() => {
    doc.getMap<string>('bodies').set(itemId, cleanBody);
    if (touchUpdatedAt) {
      const items = doc.getMap<SharedItemMeta>('items');
      const prev = items.get(itemId);
      if (prev && !prev.deleted) items.set(itemId, { ...prev, updatedAt: Date.now() });
    }
  });
}

/** Soft-delete a shared item into this Shared Space's Trash (recoverable). */
export function trashSharedItem(doc: Y.Doc, itemId: string): void {
  const items = doc.getMap<SharedItemMeta>('items');
  const prev = items.get(itemId);
  if (!prev || prev.deleted || prev.trashed) return;
  const now = Date.now();
  const { item: safe } = sanitizeSharedItemMeta(doc, { ...prev, trashed: true, trashedAt: now, updatedAt: now });
  doc.transact(() => {
    if (prev.kind === 'template') {
      const defaults = readSharedDefaultTemplates(doc);
      let next = defaults;
      for (const type of TEMPLATE_TARGET_TYPES) {
        if (readDefaultTemplateId(next, type) === itemId) next = writeDefaultTemplateId(next, type, null);
      }
      if (next !== defaults) writeSharedDefaultTemplates(doc, next);
    }
    items.set(itemId, safe);
  });
}

/** Restore a soft-deleted shared item from Trash back to live items. */
export function restoreSharedItem(doc: Y.Doc, itemId: string): void {
  const items = doc.getMap<SharedItemMeta>('items');
  const prev = items.get(itemId);
  if (!prev || prev.deleted || !prev.trashed) return;
  const { trashed: _t, trashedAt: _ta, ...rest } = prev;
  const { item: safe } = sanitizeSharedItemMeta(doc, { ...rest, updatedAt: Date.now() });
  items.set(itemId, safe);
}

/** Permanently delete a shared item and scrub its Y.Doc payloads. */
export function deleteSharedItem(doc: Y.Doc, itemId: string): void {
  const items = doc.getMap<SharedItemMeta>('items');
  const prev = items.get(itemId);
  if (!prev) return;
  doc.transact(() => {
    const { trashed: _t, trashedAt: _ta, ...rest } = prev;
    if (prev.kind === 'file') {
      const id = readSharedFields(doc, itemId).blobId;
      if (id) preserveSharedFileKey(doc, id);
    }
    items.set(itemId, { ...rest, deleted: true, updatedAt: Date.now() });
    doc.getMap<string>('bodies').delete(itemId);
    const frag = doc.getXmlFragment(bodyFragmentName(itemId));
    if (frag.length > 0) frag.delete(0, frag.length);
    const strokes = doc.getArray<SharedStroke>(strokesArrayName(itemId));
    if (strokes.length > 0) strokes.delete(0, strokes.length);
    const canvas = doc.getMap<SharedCanvasCard>(canvasMapName(itemId));
    canvas.forEach((_v, k) => canvas.delete(k));
    const fields = doc.getMap<unknown>('fields');
    const prefix = `${itemId}:`;
    const delKeys: string[] = [];
    fields.forEach((_v, k) => {
      if (k === itemId || k.startsWith(prefix)) delKeys.push(k);
    });
    for (const k of delKeys) fields.delete(k);
  });
}

export function sharedItemBlobIds(doc: Y.Doc, item: SharedItemMeta): Set<string> {
  if (isMarkdownSharedKind(item.kind)) return collectXmlBlobIds(doc.getXmlFragment(bodyFragmentName(item.id)));
  const id = item.kind === 'file' && readSharedFields(doc, item.id).blobId;
  return new Set(id ? [id] : []);
}

/** Count how many non-deleted shared items (live or trashed) still reference a file blobId. */
export function countSharedBlobRefs(doc: Y.Doc, blobId: string): number {
  let refs = 0;
  doc.getMap<SharedItemMeta>('items').forEach((item) => {
    if (item && !item.deleted && sharedItemBlobIds(doc, item).has(blobId)) refs++;
  });
  return refs;
}

/** Permanently purge every item in Shared Space Trash and return any orphaned blobIds. */
export function emptySharedTrash(doc: Y.Doc): { deletedIds: string[]; orphanedBlobIds: string[] } {
  const trashed = listSharedTrashedItems(doc);
  if (trashed.length === 0) return { deletedIds: [], orphanedBlobIds: [] };
  const candidateBlobs = new Set<string>();
  for (const item of trashed) {
    for (const id of sharedItemBlobIds(doc, item)) candidateBlobs.add(id);
  }
  doc.transact(() => {
    for (const item of trashed) deleteSharedItem(doc, item.id);
  });
  const orphanedBlobIds = [...candidateBlobs].filter((bid) => countSharedBlobRefs(doc, bid) === 0);
  return { deletedIds: trashed.map((i) => i.id), orphanedBlobIds };
}

/** Deep-clone a shared item strictly inside this Shared Space, boundary-sanitized. */
export function duplicateSharedItem(doc: Y.Doc, sourceId: string): SharedItemMeta | null {
  const src = doc.getMap<SharedItemMeta>('items').get(sourceId);
  if (!src || src.deleted) return null;
  const now = Date.now();
  const newId = crypto.randomUUID();
  const baseTitle = src.title.trim() || defaultSharedTitle(src.kind);
  const copyTitle = `${baseTitle} (${i18n.t('common:actions.copy').toLowerCase()})`;
  const { item: safe } = sanitizeSharedItemMeta(doc, {
    id: newId,
    kind: src.kind,
    title: copyTitle,
    folderId: src.folderId,
    tags: [...src.tags],
    createdAt: now,
    updatedAt: now,
    ...(src.trackers ? { trackers: { ...src.trackers } } : {}),
  });
  doc.transact(() => {
    doc.getMap<SharedItemMeta>('items').set(newId, safe);
    const rawBody = readSharedBody(doc, sourceId);
    if (rawBody !== undefined) {
      doc.getMap<string>('bodies').set(newId, sanitizeSharedBody(doc, safe.kind, rawBody).body);
    }
    const srcFrag = doc.getXmlFragment(bodyFragmentName(sourceId));
    if (srcFrag.length > 0) {
      cloneXmlFragmentNodes(srcFrag, doc.getXmlFragment(bodyFragmentName(newId)));
    }
    const srcStrokes = doc.getArray<SharedStroke>(strokesArrayName(sourceId));
    if (srcStrokes.length > 0) {
      doc.getArray<SharedStroke>(strokesArrayName(newId)).push(srcStrokes.toArray());
    }
    const srcCanvas = doc.getMap<SharedCanvasCard>(canvasMapName(sourceId));
    if (srcCanvas.size > 0) {
      const dstCanvas = doc.getMap<SharedCanvasCard>(canvasMapName(newId));
      srcCanvas.forEach((v, k) => dstCanvas.set(k, v));
    }
    const srcFields = readSharedFields(doc, sourceId);
    const fieldsMap = doc.getMap<unknown>('fields');
    for (const [k, v] of Object.entries(srcFields)) {
      const cleanVal = sanitizeSharedField(doc, k, v);
      if (cleanVal !== null) fieldsMap.set(fieldEntryKey(newId, k), cleanVal);
    }
  });
  return safe;
}

export function readSharedFields(doc: Y.Doc, itemId: string): Record<string, string> {
  const fieldsMap = doc.getMap<unknown>('fields');
  const out: Record<string, string> = {};
  // Read legacy whole-record entries first if present in an older cached doc.
  const legacy = fieldsMap.get(itemId);
  if (legacy && typeof legacy === 'object' && !Array.isArray(legacy)) {
    for (const [k, v] of Object.entries(legacy as Record<string, unknown>)) {
      if (typeof v === 'string') out[k] = v;
    }
  }
  const prefix = `${itemId}:`;
  fieldsMap.forEach((value, mapKey) => {
    if (mapKey.startsWith(prefix) && typeof value === 'string') {
      out[mapKey.slice(prefix.length)] = value;
    }
  });
  return out;
}

/** Write one field entry independently so concurrent edits to other fields or metadata never clobber. */
export function writeSharedField(doc: Y.Doc, itemId: string, key: string, value: string): void {
  const cleanVal = sanitizeSharedField(doc, key, value);
  if (cleanVal === null) return;
  doc.getMap<unknown>('fields').set(fieldEntryKey(itemId, key), cleanVal);
}

export function listSharedStrokes(doc: Y.Doc, itemId: string): SharedStroke[] {
  return doc.getArray<SharedStroke>(strokesArrayName(itemId)).toArray();
}

export function appendSharedStroke(doc: Y.Doc, itemId: string, stroke: SharedStroke): void {
  doc.getArray<SharedStroke>(strokesArrayName(itemId)).push([stroke]);
}

export function clearSharedStrokes(doc: Y.Doc, itemId: string): void {
  const arr = doc.getArray<SharedStroke>(strokesArrayName(itemId));
  if (arr.length > 0) arr.delete(0, arr.length);
}

export function listSharedCanvasCards(doc: Y.Doc, itemId: string): SharedCanvasCard[] {
  const out: SharedCanvasCard[] = [];
  doc.getMap<SharedCanvasCard>(canvasMapName(itemId)).forEach((c) => {
    if (c) out.push(c);
  });
  return out;
}

export function upsertSharedCanvasCard(doc: Y.Doc, itemId: string, card: SharedCanvasCard): void {
  doc.getMap<SharedCanvasCard>(canvasMapName(itemId)).set(card.id, card);
}

export function deleteSharedCanvasCard(doc: Y.Doc, itemId: string, cardId: string): void {
  doc.getMap<SharedCanvasCard>(canvasMapName(itemId)).delete(cardId);
}

// Only legacy single-buffer uploads need room for the nonce and tag.
export function checkSharedFileSize(size: number): void {
  const limit = isDemoMode() ? FILE_SIZE_LIMIT_WHOLE : FILE_SIZE_LIMIT_WHOLE - 40;
  if (!Number.isSafeInteger(size) || size < 1 || size > limit) {
    throw new Error(i18n.t('collab:editor.fileSizeLimit', {
      max: limit.toLocaleString(),
      defaultValue: 'Choose a file between 1 and {{max}} bytes.',
    }));
  }
}

/** Seal a shared file with its own random 32-byte key so key rotation never re-uploads blobs. */
export function sealSharedFile(plainBytes: Uint8Array): { ciphertext: Uint8Array; fileKeyB64: string } {
  checkSharedFileSize(plainBytes.byteLength);
  const fileKey = generateSpaceKey();
  const ciphertext = encryptBlob(plainBytes, fileKey);
  return { ciphertext, fileKeyB64: bytesToBase64(fileKey) };
}

/** Open a shared file using the per-file random key stored inside its encrypted Y.Doc item. */
export function openSharedFile(ciphertext: Uint8Array, fileKeyB64: string): Uint8Array {
  const fileKey = base64ToBytes(fileKeyB64);
  return decryptBlob(ciphertext, fileKey);
}

/** Explicit plain export of a Shared Space (separate from private backups). */
export function exportSharedSpaceSnapshot(doc: Y.Doc, spaceName: string): string {
  const folders = listSharedFolders(doc);
  const items = listSharedItems(doc).map((item) => {
    const { item: safe } = sanitizeSharedItemMeta(doc, item);
    const rawFields = readSharedFields(doc, item.id);
    const fields: Record<string, string> = {};
    for (const [k, v] of Object.entries(rawFields)) {
      const cleanVal = sanitizeSharedField(doc, k, v);
      if (cleanVal !== null) fields[k] = cleanVal;
    }
    const rawBody = readSharedBody(doc, item.id);
    const cleanBody = rawBody !== undefined ? sanitizeSharedBody(doc, safe.kind, rawBody).body : undefined;
    return {
      ...safe,
      fields,
      ...(cleanBody !== undefined && !isMarkdownSharedKind(safe.kind) ? { body: cleanBody } : {}),
      bodyText: isMarkdownSharedKind(safe.kind) ? doc.getXmlFragment(bodyFragmentName(safe.id)).toString() : undefined,
      strokes: safe.kind === 'drawing' ? listSharedStrokes(doc, safe.id) : undefined,
      canvasCards: safe.kind === 'canvas' ? listSharedCanvasCards(doc, safe.id) : undefined,
    };
  });
  return JSON.stringify(
    {
      exportedAt: new Date().toISOString(),
      spaceName: readSharedSpaceName(doc) ?? spaceName,
      folders,
      items,
    },
    null,
    2,
  );
}

export const SHARED_MEMBER_NAME_MAX = 40;

export function readSharedMemberNames(doc: Y.Doc): Record<string, string> {
  const out: Record<string, string> = {};
  doc.getMap<string>('memberNames').forEach((value, key) => {
    if (!HEX32_KEY.test(key) || typeof value !== 'string') return;
    const clean = clipGraphemes(value.trim(), SHARED_MEMBER_NAME_MAX).trim();
    if (clean) out[key] = clean;
  });
  return out;
}

export function writeSharedMemberName(doc: Y.Doc, deviceId: string, name: string): void {
  if (!HEX32_KEY.test(deviceId)) return;
  const clean = clipGraphemes(name.trim(), SHARED_MEMBER_NAME_MAX).trim();
  const map = doc.getMap<string>('memberNames');
  if (clean) map.set(deviceId, clean);
  else map.delete(deviceId);
}

export function resolveSharedMemberName(
  names: Readonly<Record<string, string>>,
  deviceIds: readonly string[],
  fallbackLabel?: string | null,
  fallbackRole?: string,
): string {
  for (const id of deviceIds) {
    const found = names[id]?.trim();
    if (found) return found;
  }
  const label = fallbackLabel?.trim();
  if (label) return label;
  return fallbackRole ?? '';
}

const PEER_COLORS = ['#2563eb', '#059669', '#d97706', '#7c3aed', '#dc2626', '#0891b2', '#db2777'];

export function peerColorForDevice(deviceId: string): string {
  let hash = 0;
  for (let i = 0; i < deviceId.length; i++) hash = (hash * 31 + deviceId.charCodeAt(i)) >>> 0;
  return PEER_COLORS[hash % PEER_COLORS.length]!;
}

/** Seed sample demo items once when opening the demo Shared Space fresh. */
export function seedDemoSharedSpace(doc: Y.Doc): void {
  if (doc.getMap('items').size > 0) return;
  writeSharedSpaceName(doc, i18n.t('collab:demo.spaceName'));
  const folder = createSharedFolder(doc, i18n.t('collab:demo.folderName'));
  const note = createSharedItem(doc, { kind: 'task', title: i18n.t('collab:demo.groceriesTitle'), folderId: folder.id });
  const frag = doc.getXmlFragment(`body:${note.id}`);
  const taskList = new Y.XmlElement('taskList');
  const seedRows: Array<{ text: string; checked: boolean }> = [
    { text: 'Coffee beans (espresso roast)', checked: true },
    { text: 'Oat milk & eggs', checked: false },
    { text: 'Avocados & sourdough', checked: false },
    { text: 'Olive oil', checked: false },
  ];
  const taskNodes = seedRows.map((row) => {
    const li = new Y.XmlElement('taskItem');
    li.setAttribute('checked', row.checked as unknown as string);
    const p = new Y.XmlElement('paragraph');
    p.insert(0, [new Y.XmlText(row.text)]);
    li.insert(0, [p]);
    return li;
  });
  taskList.insert(0, taskNodes);
  frag.insert(0, [taskList]);
  createSharedItem(doc, {
    kind: 'wifi',
    title: i18n.t('collab:demo.wifiTitle'),
    folderId: folder.id,
    body: JSON.stringify({ ssid: 'HomeFiber-5G', password: 'demo-wifi-pass', security: 'WPA3', hidden: false, notes: '' }),
    fields: { ssid: 'HomeFiber-5G', password: 'demo-wifi-pass', security: 'WPA3' },
  });
  createSharedItem(doc, {
    kind: 'login',
    title: i18n.t('collab:demo.loginTitle'),
    folderId: folder.id,
    body: JSON.stringify({ url: 'https://example.com', username: 'family@example.com', password: 'demo-shared-password', totp: '', notes: '' }),
    fields: { url: 'https://example.com', username: 'family@example.com', password: 'demo-shared-password' },
  });
}

const DEFAULT_TITLE_KEY: Record<SharedItemKind, string> = {
  template: 'notes:templates.untitled',
  note: 'collab:defaultTitle.note',
  task: 'collab:defaultTitle.task',
  login: 'collab:defaultTitle.login',
  card: 'collab:defaultTitle.card',
  wifi: 'importExport:counts.wifi_one',
  identity: 'collab:defaultTitle.identity',
  persona: 'collab:defaultTitle.persona',
  custom: 'shell:vaultItem.badgeCustom',
  ssh: 'shell:vaultItem.badgeSshKey',
  'ssh-key': 'shell:vaultItem.badgeSshKey',
  contact: 'collab:defaultTitle.contact',
  link: 'collab:defaultTitle.link',
  event: 'collab:defaultTitle.event',
  journal: 'collab:defaultTitle.journal',
  drawing: 'collab:defaultTitle.drawing',
  canvas: 'collab:defaultTitle.canvas',
  doodle: 'notes:newMenu.doodle',
  file: 'collab:defaultTitle.file',
};

function defaultSharedTitle(kind: SharedItemKind): string {
  return i18n.t(DEFAULT_TITLE_KEY[kind]);
}
