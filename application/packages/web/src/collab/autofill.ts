import { deriveEncryptionKey, phraseToSeed, UUID_SHAPE } from '@notes/shared';
import { deriveVaultCollabIdentity } from '@notes/shared/collab';
import { COPY_VERSION, spaceLoginFingerprint, isAppBoundLogin, parseInboxLoginEdit, validWebUrl, type AutofillSpace, type LoginCopyEntry } from '@notes/shared/extension';
import * as Y from 'yjs';
import { AUTOFILL_CHANGED, loginDestination, loginFolders } from '../security/autofillSpaces';
import { loadLocalSettings } from '../userSettings';
import { db } from '../db';
import { isDemoMode } from '../demo';
import { ringKeyCopies } from '../keyRing';
import { buildInboxLoginTrackers, editableLogin, editedLoginBody, editedLoginTrackers, parseLogin } from '../extensionSync/vaultEdits';
import { parseLoginBody, serializeLoginBody } from '../loginBody';
import { loginExtrasOf, withLoginExtras } from '../loginExtras';
import { storedVaultExpiryDay } from '../vaultExpiry';
import { isSpaceId } from '../spaceIds';
import { createNote, trashIfEmpty } from '../notesRepo';
import { collabEnabled } from './collabConfig';
import { storedCollabDeviceId, loadSpaceTrustAnchor, loadStoredYDocUpdate } from './collabStore';
import type { EncryptedYjsSession } from './encryptedYjsSession';
import { sharedItemToLocalNote } from './sharedSpaceAdapter';
import { createSharedItem, listSharedItems, readSharedBody, trashSharedItem, updateSharedItemMeta, writeSharedBody } from './sharedSpaceModel';
import { canPersistCollab, readSharedSpaceList } from './sharedSpacesIndex';

let live: EncryptedYjsSession | undefined;

export function attachAutofillSpace(session: EncryptedYjsSession) {
  live = session;
  const change = () => window.dispatchEvent(new Event(AUTOFILL_CHANGED));
  session.doc.on('update', change);
  change();
  return () => {
    session.doc.off('update', change);
    if (live === session) live = undefined;
    change();
  };
}

function movable(body: string, trackers?: Record<string, unknown>) {
  const { notes, totp, url } = parseLoginBody(body);
  const { fields, extraUrls, extraUsernames, signIn } = loginExtrasOf(trackers);
  if (notes || totp || storedVaultExpiryDay(trackers) || fields.length || extraUsernames?.length || signIn || isAppBoundLogin([url, ...extraUrls])) return false;
  try {
    return Object.keys(JSON.parse(body)).every(k => ['url', 'username', 'password', 'totp', 'notes'].includes(k));
  } catch {
    return false;
  }
}

export function sharedLoginRows(doc: Y.Doc, id: string): LoginCopyEntry[] {
  const rows: LoginCopyEntry[] = [];
  for (const item of listSharedItems(doc)) {
    if (item.kind !== 'login' || item.locked || !UUID_SHAPE.test(item.id)) continue;
    const n = sharedItemToLocalNote(doc, item, false);
    const { username, password, url } = parseLoginBody(n.body);
    if (!password) continue;
    const { extraUrls } = loginExtrasOf(n.trackers);
    // Only password fill leaves the room. No private key, field, 2FA seed or note.
    rows.push({
      v: COPY_VERSION, kind: 'login', spaceId: id, item: id + ':' + n.id, name: n.title,
      pinned: !!n.starred, username, password, totp: '', urls: [url, ...extraUrls].filter(Boolean),
      notesOmitted: true, fieldsOmitted: true, moveRestricted: !movable(n.body, n.trackers),
    });
  }
  return rows;
}

export async function sharedAutofillCopy(account?: string, phrase?: string) {
  const spaces: AutofillSpace[] = [];
  const items: LoginCopyEntry[] = [];
  if (isDemoMode() || !collabEnabled() || !canPersistCollab()) return { spaces, items };
  const opted = readSharedSpaceList().filter(s => s.autofillDevice && UUID_SHAPE.test(s.spaceId));
  if (!opted.length) return { spaces, items };
  const candidateIds = new Set<string>();
  const legacyId = await storedCollabDeviceId();
  if (legacyId) candidateIds.add(legacyId);
  if (live) candidateIds.add(live.device.deviceId);
  if (phrase) {
    const seed = await phraseToSeed(phrase);
    const syncKey = deriveEncryptionKey(seed);
    try {
      const primary = await deriveVaultCollabIdentity(syncKey);
      candidateIds.add(primary.deviceId);
      primary.signSecret.fill(0);
      primary.boxSecret.fill(0);
    } finally {
      syncKey.fill(0);
      seed.fill(0);
    }
  }
  const priorMap = account ? ringKeyCopies(account) : null;
  if (priorMap) {
    try {
      for (const entry of priorMap.values()) {
        try {
          const prior = await deriveVaultCollabIdentity(entry.sync);
          candidateIds.add(prior.deviceId);
          prior.signSecret.fill(0);
          prior.boxSecret.fill(0);
        } catch {
          /* skip invalid ring key */
        }
      }
    } finally {
      for (const entry of priorMap.values()) {
        entry.sync.fill(0);
        entry.local.fill(0);
        entry.inbox.fill(0);
      }
    }
  }
  for (const s of opted) {
    if (!s.autofillDevice || !candidateIds.has(s.autofillDevice)) continue;
    const id = 'shared:' + s.spaceId;
    const session = live?.spaceId === s.spaceId ? live : undefined;
    if (session) {
      if (!session.canEdit() || !session.getStatus().connected) continue;
      items.push(...sharedLoginRows(session.doc, id));
    } else {
      if (!(await loadSpaceTrustAnchor(s.spaceId))) continue;
      const update = await loadStoredYDocUpdate(s.spaceId);
      if (!update) continue;
      const doc = new Y.Doc();
      try {
        Y.applyUpdate(doc, update);
        items.push(...sharedLoginRows(doc, id));
      } finally {
        doc.destroy();
      }
    }
    spaces.push({ id, name: s.name, shared: true });
  }
  return { spaces, items };
}

/** Only a verified local phone or paired browser request reaches this path.
 * No shared request may fall back to a new private inbox item. */
export async function writeSharedLogin(
  kind: 'login' | 'loginedit', row: Record<string, unknown>, rowId: string, newId: string, current: () => boolean,
  browser?: { session: EncryptedYjsSession; source?: string },
): Promise<boolean> {
  const session = browser?.session ?? live;
  if (!session || isDemoMode() || !collabEnabled()) return false;
  const space = 'shared:' + session.spaceId;
  const ready = () => current() && session.canEdit() && session.getStatus().connected &&
    !session.getStatus().audiencePause && !session.getStatus().lastError &&
    (!!browser || (live === session && readSharedSpaceList().some(s =>
      s.spaceId === session.spaceId && s.autofillDevice === session.device.deviceId)));
  if (!ready() || !UUID_SHAPE.test(newId) || row.id !== rowId || row.pinProtected) return false;
  const { spaceId, sourceSpaceId, item, ...rest } = row;
  if (sourceSpaceId !== undefined && sourceSpaceId !== space) return false;
  const sharedSource = typeof item === 'string' && item.startsWith(space + ':');
  if (!sharedSource && (sourceSpaceId !== undefined || spaceId !== space)) return false;
  if (sharedSource && spaceId !== undefined && !isSpaceId(spaceId) && spaceId !== space) return false;
  const target = sharedSource ? item.slice(space.length + 1) : item;
  const doc = session.doc;
  const find = (id: string) => listSharedItems(doc).find(i => i.id === id && i.kind === 'login' && !i.locked);
  if (kind === 'login') {
    if (item !== undefined || sourceSpaceId !== undefined || spaceId !== space) return false;
    const login = parseLogin(rest, rowId);
    if (!login || !login.password) return false;
    if (!doc.getMap('items').has(newId)) {
      const { username, password, url, totp, notes } = login;
      doc.transact(() => {
        createSharedItem(doc, { id: newId, kind: 'login', title: login.name || url || username,
          body: serializeLoginBody({ username, password, url, totp, notes }), trackers: buildInboxLoginTrackers(login) });
        if (login.pinned) updateSharedItemMeta(doc, newId, { starred: true });
      });
    }
    return await confirmed(session, ready) && !!find(newId);
  }
  if (typeof target !== 'string' || !UUID_SHAPE.test(target)) return false;
  const edit = parseInboxLoginEdit({ ...rest, item: target }, rowId, !!spaceId);
  if (!edit || edit.addPasskeys.length) return false;
  const meta = find(target);
  const source = sharedSource ? (meta && sharedItemToLocalNote(doc, meta, false)) : await db.notes.get(target);
  if (!ready() || !editableLogin(source)) return false;
  const existing = parseLoginBody(source.body);
  // A queued edit must still refer to the password and audience the user saw.
  if (browser) {
    if (isAppBoundLogin([existing.url, ...loginExtrasOf(source.trackers).extraUrls]) &&
        (edit.set.url !== undefined || edit.setExtraUrls !== undefined)) return false;
    const settings = loadLocalSettings();
    const folder = settings.spaces && source.folderId && loginFolders(settings).get(source.folderId);
    const fingerprint = spaceLoginFingerprint({
      item: String(item), name: source.title, pinned: !!source.starred, spaceId: sharedSource ? space : folder || 'personal',
      username: existing.username, password: existing.password, urls: [existing.url, ...loginExtrasOf(source.trackers).extraUrls].filter(Boolean),
    });
    if (browser.source !== fingerprint) return false;
  }
  const title = edit.set.name ?? source.title;
  const body = editedLoginBody(source.body, edit, source.trackers);
  const trackers = editedLoginTrackers(source.trackers, edit, existing.url);
  const starred = edit.pinned ?? !!source.starred;
  if (sharedSource && (!spaceId || spaceId === space)) {
    doc.transact(() => {
      writeSharedBody(doc, target, body);
      updateSharedItemMeta(doc, target, { title, trackers, starred });
    });
    return confirmed(session, ready);
  }
  // Cross-boundary moves never carry hidden attachments or passkeys.
  if (!movable(source.body, source.trackers) || !movable(body, trackers)) return false;
  const loginTrackers = withLoginExtras(undefined, loginExtrasOf(trackers));
  if (!sharedSource) {
    if (source.title !== edit.base?.name || existing.username !== edit.base.username || (validWebUrl(existing.url) ?? existing.url) !== edit.base.url) return false;
    // The destination ID stays stable across an interrupted receipt.
    if (!doc.getMap('items').has(newId)) {
      doc.transact(() => {
        createSharedItem(doc, { id: newId, kind: 'login', title, body, trackers: loginTrackers });
        updateSharedItemMeta(doc, newId, { starred });
      });
    }
    if (!await confirmed(session, ready)) return false;
    return trashIfEmpty(target, n => ready() && editableLogin(n) && n.updatedAt === source.updatedAt &&
      n.body === source.body && readSharedBody(doc, newId) === body && find(newId)?.title === title.trim());
  }
  const folder = loginDestination(String(spaceId), true);
  if (folder === false || !ready()) return false;
  const saved = await db.notes.get(newId);
  if (!ready() || (saved && (!editableLogin(saved) || saved.body !== body || saved.title !== title || saved.folderId !== folder))) return false;
  if (!saved) await createNote(title, body, [], starred, 'login', folder, {
    id: newId, counted: false, trackers: loginTrackers,
  });
  if (!ready() || readSharedBody(doc, target) !== source.body ||
      doc.getMap<typeof meta>('items').get(target)?.updatedAt !== meta?.updatedAt) return false;
  trashSharedItem(doc, target);
  return confirmed(session, ready);
}

// A local document change can precede a relay receipt or a disconnect.
async function confirmed(session: EncryptedYjsSession, ready: () => boolean) {
  if (ready() && session.getStatus().pendingOfflineUpdates) {
    await new Promise<void>(resolve => {
      const timeout = AbortSignal.timeout(8000);
      const done = () => { off(); timeout.removeEventListener('abort', done); resolve(); };
      const off = session.subscribe(() => {
        if (!ready() || !session.getStatus().pendingOfflineUpdates) done();
      });
      timeout.addEventListener('abort', done);
    });
  }
  return ready() && !session.getStatus().pendingOfflineUpdates;
}
