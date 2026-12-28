/**
 * Hard privacy boundary for Family and Team Shared Spaces.
 * Strips private wellness trackers, private folder IDs, PIN flags, private
 * contact photo refs, and foreign Persona IDs while keeping shared metadata.
 */

import * as Y from 'yjs';
import { CLIP_SOURCE_KEY, SCHEDULE_KEYS } from '../schedule';
import { LOCATION_KEY } from '../noteLocation';
import { HEADING_SIZES_KEY, NOTE_FONT_KEY } from '../noteFont';
import { isSpaceSection, parseHiddenSpaceSections } from '../spaces';
export { mergeSharedPwGenPrefs, neutralSharedPwGen } from '../passwordGen';
import type { SharedFolder, SharedItemKind, SharedItemMeta } from './sharedSpaceModel';

/** Legitimate non-wellness keys permitted on Shared Space item `trackers`. */
const ALLOWED_SHARED_TRACKER_KEYS: ReadonlySet<string> = new Set([
  'journalDate',
  'login',
  'card',
  'ssh',
  'identity',
  'wifi',
  'persona',
  'custom',
  'vaultExpiry',
  'vaultExpiryAlerts',
  ...SCHEDULE_KEYS,
  NOTE_FONT_KEY,
  HEADING_SIZES_KEY,
  LOCATION_KEY,
  CLIP_SOURCE_KEY,
]);

/** Keep only allowlisted shared fields inside `trackers`, stripping all private
 *  wellness, health, habit, medication, and private-space bookkeeping keys. */
export function sanitizeSharedTrackers(
  trackers: Record<string, unknown> | undefined,
): Record<string, unknown> | undefined {
  if (!trackers || typeof trackers !== 'object' || Array.isArray(trackers)) return undefined;
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(trackers)) {
    if (ALLOWED_SHARED_TRACKER_KEYS.has(key) && value !== undefined) {
      out[key] = value;
    }
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

export function hasDisallowedSharedTrackers(trackers: Record<string, unknown> | undefined): boolean {
  if (!trackers || typeof trackers !== 'object' || Array.isArray(trackers)) return false;
  return Object.keys(trackers).some((key) => !ALLOWED_SHARED_TRACKER_KEYS.has(key));
}

/** Live (non-deleted) Persona IDs inside this Shared Space Y.Doc. */
function liveSharedPersonaIds(doc: Y.Doc): Set<string> {
  const ids = new Set<string>();
  doc.getMap<SharedItemMeta>('items').forEach((item) => {
    if (item && !item.deleted && item.kind === 'persona' && typeof item.id === 'string') {
      ids.add(item.id);
    }
  });
  return ids;
}

/** Live folder IDs inside this Shared Space Y.Doc. */
function liveSharedFolderIds(doc: Y.Doc): Set<string> {
  const ids = new Set<string>();
  doc.getMap<SharedFolder>('folders').forEach((folder, key) => {
    if (folder) ids.add(folder.id || key);
  });
  return ids;
}

/** Only keep a folder ID that belongs to this Shared Space; drop foreign/private folder IDs. */
export function sanitizeSharedFolderId(doc: Y.Doc, folderId: string | null | undefined): string | null {
  if (!folderId || typeof folderId !== 'string') return null;
  return liveSharedFolderIds(doc).has(folderId) ? folderId : null;
}

const PRIVATE_MEDIA_REF = /pn:(?:img|file)\/[\w-]*/gi;

// Drawing files and Canvas cards use src, but all three formats can carry
// nested extra fields. Decode JSON escapes before matching (sharedSpaceCanvasIsolation.test.ts).
function sanitizeCanvasBody(body: string) {
  if (!/pn:|\\u/i.test(body)) return { body, changed: false };
  let changed = false;
  try {
    const parsed = JSON.parse(body, (key, value: unknown) => {
      if (key.search(PRIVATE_MEDIA_REF) !== -1) {
        changed = true;
        return undefined;
      }
      if (typeof value !== 'string') return value;
      const clean = value.replace(PRIVATE_MEDIA_REF, '');
      if (clean === value) return value;
      changed = true;
      return key === 'src' ? undefined : clean;
    });
    return { body: changed ? JSON.stringify(parsed) : body, changed };
  } catch {
    const clean = body.replace(PRIVATE_MEDIA_REF, '');
    return { body: clean, changed: clean !== body };
  }
}

/** Sanitize a structured shared item body before writing or exporting. */
export function sanitizeSharedBody(
  doc: Y.Doc,
  kind: SharedItemKind | undefined,
  body: string,
): { body: string; changed: boolean } {
  if (kind === 'drawing' || kind === 'canvas' || kind === 'doodle') return sanitizeCanvasBody(body);
  if (!body || (kind !== 'login' && kind !== 'contact')) return { body, changed: false };
  let parsed: unknown;
  try {
    parsed = JSON.parse(body);
  } catch {
    return { body, changed: false };
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return { body, changed: false };
  const record = parsed as Record<string, unknown>;
  let changed = false;

  if (kind === 'login' && 'personaId' in record) {
    const pid = typeof record.personaId === 'string' ? record.personaId.trim() : '';
    if (!pid || !liveSharedPersonaIds(doc).has(pid)) {
      delete record.personaId;
      changed = true;
    }
  }

  if (kind === 'contact' && typeof record.photo === 'string' && record.photo.startsWith('pn:img/')) {
    delete record.photo;
    if ('photoBytes' in record) delete record.photoBytes;
    changed = true;
  }

  return changed ? { body: JSON.stringify(record), changed: true } : { body, changed: false };
}

/** Validate a legacy/flat shared field write. Returns `null` when disallowed. */
export function sanitizeSharedField(
  doc: Y.Doc,
  key: string,
  value: string,
): string | null {
  if (key === 'personaId') {
    const trimmed = value.trim();
    if (!trimmed || !liveSharedPersonaIds(doc).has(trimmed)) return null;
  }
  if (key === 'photo' && value.startsWith('pn:img/')) return null;
  return value;
}

// Older documents store a whole record under the item ID (sharedSpaceModel.readSharedFields).
function cleanLegacyFields(doc: Y.Doc, item: SharedItemMeta | undefined, value: unknown): unknown {
  if (!item || item.deleted || !value || typeof value !== 'object' || Array.isArray(value)) return null;
  const clean: Record<string, unknown> = { ...value };
  let changed = false;
  for (const [key, raw] of Object.entries(value)) {
    if (typeof raw !== 'string' || sanitizeSharedField(doc, key, raw) === null) {
      delete clean[key];
      changed = true;
    } else if (key === 'body') {
      const result = sanitizeSharedBody(doc, item.kind, raw);
      clean[key] = result.body;
      changed ||= result.changed;
    }
  }
  return changed ? clean : value;
}

/** Sanitize shared item metadata (allowlisted trackers, in-space folderId, no PIN flag). */
export function sanitizeSharedItemMeta(
  doc: Y.Doc,
  item: SharedItemMeta,
): { item: SharedItemMeta; changed: boolean } {
  const raw = item as SharedItemMeta & { pinProtected?: unknown };
  const hasPinField = 'pinProtected' in raw;
  const cleanFolderId = sanitizeSharedFolderId(doc, item.folderId);
  const badTrackers = hasDisallowedSharedTrackers(item.trackers);
  const cleanTrackers = sanitizeSharedTrackers(item.trackers);
  const cleanTags = Array.isArray(item.tags) ? item.tags.filter((t): t is string => typeof t === 'string') : [];
  const tagsChanged = !Array.isArray(item.tags) || cleanTags.length !== item.tags.length;
  const folderChanged = cleanFolderId !== item.folderId;
  const trackersChanged = badTrackers || (item.trackers !== undefined && cleanTrackers === undefined);
  const cleanStarred = item.starred === true ? true : undefined;
  const cleanLocked = item.locked === true ? true : undefined;
  const cleanTrashed = item.trashed === true ? true : undefined;
  const cleanTrashedAt = cleanTrashed && typeof item.trashedAt === 'number' && Number.isFinite(item.trashedAt)
    ? item.trashedAt
    : undefined;
  const flagsChanged =
    item.starred !== cleanStarred ||
    item.locked !== cleanLocked ||
    item.trashed !== cleanTrashed ||
    item.trashedAt !== cleanTrashedAt;

  if (!hasPinField && !folderChanged && !trackersChanged && !tagsChanged && !flagsChanged) {
    return { item, changed: false };
  }
  const next: SharedItemMeta = {
    id: item.id,
    kind: item.kind,
    title: item.title,
    folderId: cleanFolderId,
    tags: cleanTags,
    ...(item.createdAt !== undefined ? { createdAt: item.createdAt } : {}),
    updatedAt: item.updatedAt,
    ...(cleanTrackers ? { trackers: cleanTrackers } : {}),
    ...(cleanStarred ? { starred: true } : {}),
    ...(cleanLocked ? { locked: true } : {}),
    ...(cleanTrashed ? { trashed: true } : {}),
    ...(cleanTrashedAt !== undefined ? { trashedAt: cleanTrashedAt } : {}),
    ...(item.deleted ? { deleted: true } : {}),
  };
  return { item: next, changed: true };
}

/** Sanitize a `spaceMeta` string entry so hiddenSections, defaultView, and icon
 *  only carry valid shared values (never private views, trackers, or private blobs). */
function sanitizeSharedSpaceMetaValue(key: string, value: string): string {
  if (key === 'hiddenSections') {
    return parseHiddenSpaceSections(value).join(',');
  }
  if (key === 'defaultView') {
    return value === 'home' || isSpaceSection(value) ? value : 'home';
  }
  if (key === 'icon') {
    const trimmed = value.trim();
    if (!trimmed || trimmed.length > 64 || trimmed.startsWith('pn:img/')) return '';
    return trimmed;
  }
  return value;
}

/** Scrub any boundary violation present in `doc` in-place. Returns `true` if
 *  anything was modified (meaning an earlier direct Y.Doc write bypassed the
 *  canonical model helpers and carried forbidden data). */
export function sanitizeSharedDocInPlace(doc: Y.Doc, origin: unknown): boolean {
  let violated = false;
  const spaceMeta = doc.getMap<string>('spaceMeta');
  const items = doc.getMap<SharedItemMeta>('items');
  const bodies = doc.getMap<string>('bodies');
  const fields = doc.getMap<unknown>('fields');

  const spaceMetaFixes: Array<[string, string]> = [];
  spaceMeta.forEach((value, key) => {
    if (typeof value !== 'string') return;
    const clean = sanitizeSharedSpaceMetaValue(key, value);
    if (clean !== value) {
      violated = true;
      spaceMetaFixes.push([key, clean]);
    }
  });

  const metaFixes: Array<[string, SharedItemMeta]> = [];
  const bodyFixes: Array<[string, string]> = [];
  const fieldFixes: Array<[string, unknown]> = [];
  const fieldDeletes: string[] = [];

  items.forEach((item, key) => {
    if (!item) return;
    const res = sanitizeSharedItemMeta(doc, item);
    if (res.changed) {
      violated = true;
      metaFixes.push([key, res.item]);
    }
    const rawBody = bodies.get(item.id);
    if (typeof rawBody === 'string') {
      const bRes = sanitizeSharedBody(doc, item.kind, rawBody);
      if (bRes.changed) {
        violated = true;
        bodyFixes.push([item.id, bRes.body]);
      }
    }
  });

  const livePersonas = liveSharedPersonaIds(doc);
  fields.forEach((value, mapKey) => {
    const colon = mapKey.indexOf(':');
    if (colon === -1) {
      const clean = cleanLegacyFields(doc, items.get(mapKey), value);
      if (clean === null) fieldDeletes.push(mapKey);
      else if (clean !== value) fieldFixes.push([mapKey, clean]);
      violated ||= clean === null || clean !== value;
      return;
    }
    const itemId = mapKey.slice(0, colon);
    const fieldName = mapKey.slice(colon + 1);
    if (fieldName === 'personaId' && (typeof value !== 'string' || !livePersonas.has(value.trim()))) {
      violated = true;
      fieldDeletes.push(mapKey);
    } else if (fieldName === 'photo' && typeof value === 'string' && value.startsWith('pn:img/')) {
      violated = true;
      fieldDeletes.push(mapKey);
    } else if (fieldName === 'body' && typeof value === 'string') {
      const item = items.get(itemId);
      const bRes = sanitizeSharedBody(doc, item?.kind, value);
      if (bRes.changed) {
        violated = true;
        fieldFixes.push([mapKey, bRes.body]);
      }
    }
  });

  if (!violated) return false;
  doc.transact(() => {
    for (const [k, v] of spaceMetaFixes) spaceMeta.set(k, v);
    for (const [k, v] of metaFixes) items.set(k, v);
    for (const [k, v] of bodyFixes) bodies.set(k, v);
    for (const [k, v] of fieldFixes) fields.set(k, v);
    for (const k of fieldDeletes) fields.delete(k);
  }, origin);
  return true;
}

function cloneXmlElement(src: Y.XmlElement): Y.XmlElement {
  const el = new Y.XmlElement(src.nodeName);
  const attrs = src.getAttributes();
  for (const [k, v] of Object.entries(attrs)) {
    if (v !== undefined) el.setAttribute(k, v);
  }
  cloneXmlFragmentNodes(src, el);
  return el;
}

export function cloneXmlFragmentNodes(src: Y.XmlFragment, dst: Y.XmlFragment): void {
  const nodes: Array<Y.XmlElement | Y.XmlText> = [];
  for (let i = 0; i < src.length; i++) {
    const child = src.get(i);
    if (child instanceof Y.XmlElement) nodes.push(cloneXmlElement(child));
    else if (child instanceof Y.XmlText) {
      const txt = new Y.XmlText();
      const delta = child.toDelta();
      if (delta.length > 0) txt.applyDelta(delta);
      nodes.push(txt);
    }
  }
  if (nodes.length > 0) dst.insert(0, nodes);
}

/** Reserve the high clientID band for tombstone-free boundary-scrub snapshots
 *  so their Y.Map writes deterministically win over normal session clientIDs
 *  (which are masked to 31 bits) without carrying stripped CRDT history. */
const CLEAN_SNAPSHOT_CLIENT_BASE = 0xf000_0000;

/** Encode a clean full-state update from a fresh `Y.Doc` containing only
 *  sanitized live structures, ensuring zero CRDT history of stripped fields
 *  can leak into outbound snapshots. */
export function encodeCleanSharedDocUpdate(doc: Y.Doc): Uint8Array {
  const clean = new Y.Doc();
  let maxClient = CLEAN_SNAPSHOT_CLIENT_BASE;
  for (const cid of doc.store.clients.keys()) {
    if (cid >= maxClient && cid < 0xffff_fffe) maxClient = cid;
  }
  clean.clientID = maxClient + 1;
  try {
    clean.transact(() => {
      const srcMeta = doc.getMap<string>('spaceMeta');
      const dstMeta = clean.getMap<string>('spaceMeta');
      srcMeta.forEach((v, k) => {
        if (typeof v === 'string') dstMeta.set(k, sanitizeSharedSpaceMetaValue(k, v));
      });

      const srcFolders = doc.getMap<SharedFolder>('folders');
      const dstFolders = clean.getMap<SharedFolder>('folders');
      srcFolders.forEach((f, k) => {
        if (f) dstFolders.set(k, { id: f.id, name: f.name, parentId: f.parentId ?? null });
      });

      const srcItems = doc.getMap<SharedItemMeta>('items');
      const dstItems = clean.getMap<SharedItemMeta>('items');
      const srcBodies = doc.getMap<string>('bodies');
      const dstBodies = clean.getMap<string>('bodies');
      const liveItemIds = new Set<string>();

      srcItems.forEach((item, key) => {
        if (!item) return;
        const { item: safe } = sanitizeSharedItemMeta(doc, item);
        dstItems.set(key, safe);
        if (safe.deleted) return;
        liveItemIds.add(safe.id);
        const rawBody = srcBodies.get(item.id);
        if (typeof rawBody === 'string') {
          dstBodies.set(item.id, sanitizeSharedBody(doc, safe.kind, rawBody).body);
        }
        const fragName = `body:${item.id}`;
        const srcFrag = doc.getXmlFragment(fragName);
        if (srcFrag.length > 0) {
          cloneXmlFragmentNodes(srcFrag, clean.getXmlFragment(fragName));
        }
        const strokesName = `strokes:${item.id}`;
        const srcStrokes = doc.getArray(strokesName);
        if (srcStrokes.length > 0) {
          clean.getArray(strokesName).push(srcStrokes.toArray());
        }
        const canvasName = `canvas:${item.id}`;
        const srcCanvas = doc.getMap(canvasName);
        if (srcCanvas.size > 0) {
          const dstCanvas = clean.getMap(canvasName);
          srcCanvas.forEach((v, k) => dstCanvas.set(k, v));
        }
      });

      const srcFields = doc.getMap<unknown>('fields');
      const dstFields = clean.getMap<unknown>('fields');
      const livePersonas = liveSharedPersonaIds(doc);
      srcFields.forEach((v, k) => {
        const colon = k.indexOf(':');
        if (colon === -1) {
          const record = cleanLegacyFields(doc, srcItems.get(k), v);
          if (record !== null) dstFields.set(k, record);
          return;
        }
        const itemId = k.slice(0, colon);
        if (!liveItemIds.has(itemId)) return;
        const fieldName = k.slice(colon + 1);
        if (fieldName === 'personaId' && (typeof v !== 'string' || !livePersonas.has(v.trim()))) return;
        if (fieldName === 'photo' && typeof v === 'string' && v.startsWith('pn:img/')) return;
        if (fieldName === 'body' && typeof v === 'string') {
          dstFields.set(k, sanitizeSharedBody(doc, srcItems.get(itemId)?.kind, v).body);
          return;
        }
        dstFields.set(k, v);
      });
    });
    return Y.encodeStateAsUpdate(clean);
  } finally {
    clean.destroy();
  }
}
