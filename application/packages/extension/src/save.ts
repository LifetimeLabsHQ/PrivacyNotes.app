/**
 * Save a clip, note, or vault item (login, card, SSH key): seal it in the
 * background, queue it, send it. The popup hands it over and may close;
 * Save is answered only after the sealed rows are stored.
 */
import { linkDedupeKey } from '@web/linkBody';
import { browser } from 'wxt/browser';
import {
  INBOX_TABS_LIMITS,
  hashHex,
  inboxNoteTitle,
  isAppBoundLogin,
  isIsoExpiryDay,
  packInboxPicture,
  padInboxJson,
  parseInboxClip,
  parseInboxCustomFields,
  parseInboxLogin,
  parseInboxLoginEdit,
  parseInboxNote,
  parseInboxTabs,
  validWebUrl,
  vaultEditProof,
  type InboxCard,
  type InboxCardEdit,
  type InboxClip,
  type InboxIdentity,
  type InboxIdentityEdit,
  type InboxKind,
  type InboxLogin,
  type InboxLoginEdit,
  type InboxNewFolder,
  type InboxNote,
  type InboxSshKey,
  type InboxSshKeyEdit,
  type InboxTabItem,
  type InboxTabs,
  type VaultEditKind,
} from '@notes/shared/extension';
import { inboxNoteFits, type Clip } from '@notes/clipper';
import { checkedClip, clipWithFailedPictureLinks } from './clipping';
import { sameConnection, withAccountStore, withPromotion } from './accountStore';
import { serverClock } from './api';
import { readConnection, type Connection } from './connection';
import { acceptedAt, flashBadge, LOGINEDIT_MAX_AGE_MS, postNow, type Queued } from './queue';
import { allEntries, countPasskeys, lastPullAt, loginsKey, readReadyFollowUps } from './logins';
import { writeLiveLogin } from './liveSpaces';
import { isSharedSpace } from './loginSpaces';
import { isSpaceId } from '@web/spaceIds';
import {
  cardEditBase,
  identityEditBase,
  loginEditBase,
  pendingRowId,
  readPending,
  sshEditBase,
  type CardPendingBase,
  type IdentityPendingBase,
  type PendingFollowUp,
  type SshPendingBase,
} from './pending';
import { customEditBase } from './pendingCustom';
import { cropPicture, fetchPictures, type Picture } from './pictures';
import {
  commitPendingEdit,
  PLACEHOLDER_ITEM_ID,
  ROW_MAX,
  sanitizeFolder,
  sanitizeNewFolder,
  sanitizeTags,
  savePendingRowEdit,
  seal,
  sendRows,
  type LoginEditResult,
  type Promotion,
  type SaveResult,
} from './saveCore';
import { saveCustomEdit, saveVaultEdit, saveVaultItem } from './saveCustom';

export type { LoginEditResult, SaveResult };

function followUpExtras(src: {
  setFields?: PendingFollowUp['setFields'];
  addFields?: PendingFollowUp['addFields'];
  setExpires?: PendingFollowUp['setExpires'];
  pinned?: boolean;
  pinProtected?: boolean;
}): Partial<PendingFollowUp> {
  return {
    ...(src.setFields !== undefined ? { setFields: src.setFields } : {}),
    ...(src.addFields?.length ? { addFields: src.addFields } : {}),
    ...(src.setExpires !== undefined ? { setExpires: src.setExpires } : {}),
    ...(src.pinned !== undefined ? { pinned: src.pinned } : {}),
    ...(src.pinProtected === true ? { pinProtected: true as const } : {}),
  };
}

export type SaveRequest =
  | { mode: 'note' | 'selection'; url: string; title: string; clip: Clip; pictures: boolean; crop?: string; tags?: string[]; folder?: string; newFolder?: InboxNewFolder }
  | { mode: 'bookmark'; url: string; title: string; tags?: string[]; folder?: string; newFolder?: InboxNewFolder };

export interface TabsRequest {
  tabs: InboxTabItem[];
  tags?: string[];
  folder?: string;
  newFolder?: InboxNewFolder;
  groupFolders?: boolean;
}

export async function saveClip(req: SaveRequest, incognito = false, preloadedPicture?: Picture): Promise<SaveResult> {
  const connection = await readConnection();
  if (!connection) return { state: 'notConnected' };
  if (!connection.clips) return { state: 'notAllowed' };
  if (!validWebUrl(req.url) || typeof req.title !== 'string') return { state: 'failed' };
  return saveConnectedClip(req, connection, incognito, preloadedPicture);
}

async function saveConnectedClip(req: SaveRequest, connection: Connection, incognito: boolean, preloadedPicture?: Picture): Promise<SaveResult> {
  const clipId = crypto.randomUUID();
  const rows: Queued[] = [];
  let pictureIds: (string | null)[] = [];
  const tags = sanitizeTags(req.tags);
  const folder = sanitizeFolder(req.folder);
  const newFolder = sanitizeNewFolder(req.newFolder);
  const payload: InboxClip = {
    v: 1, id: clipId, mode: req.mode, url: req.url,
    title: req.title.slice(0, INBOX_TABS_LIMITS.title),
    ...(req.mode === 'bookmark' ? {} : { clip: req.clip, pictures: pictureIds }),
    tags, folder, newFolder,
    clippedAt: new Date().toISOString(),
  };
  const parsed = parseInboxClip(payload, clipId);
  if (parsed?.mode !== req.mode) return { state: 'failed' };
  // Older apps turn a whole page into a bookmark for one invalid picture.
  const clip = req.mode === 'bookmark' ? undefined : checkedClip(req.clip, parsed.url)?.clip ?? null;
  if (clip === null) return { state: 'failed' };
  if (clip) payload.clip = clip;
  const isSingleShot = 'crop' in req || preloadedPicture !== undefined;
  if (isSingleShot && (req.mode !== 'selection' || !req.pictures || clip?.images.length !== 1 ||
    clip.images[0]?.src !== req.url || !/^!\[(?:\\.|[^[\]\\])*\]\(pn-clip:0\)$/.test(clip.markdown))) return { state: 'failed' };
  let failedPictures = 0;
  if (clip && req.mode !== 'bookmark' && req.pictures) {
    failedPictures = req.clip.images.length - clip.images.length;
    const crop = preloadedPicture ?? ('crop' in req && req.crop !== undefined ? await cropPicture(req.crop) : null);
    if (isSingleShot && !crop) return { state: 'failed' };
    const pictures = crop ? [crop] : clip.images.length ? await fetchPictures(clip.images.map((i) => i.src)) : [];
    pictureIds = pictures.map((pic) => {
      if (!pic) {
        failedPictures += 1;
        return null;
      }
      const id = crypto.randomUUID();
      const row = seal(connection, 'picture', id, packInboxPicture({ v: 1, id, clip: clipId, type: pic.type, size: pic.bytes.length }, pic.bytes));
      if (row.payload.length > ROW_MAX) {
        failedPictures += 1;
        return null;
      }
      rows.push({ ...row, group: clipId });
      return id;
    });
    payload.pictures = pictureIds;
    if (crop && !pictureIds[0]) return { state: 'failed' };
  }
  if (parseInboxClip(payload, clipId)?.mode !== req.mode) return { state: 'failed' };
  const clipRow = seal(connection, 'clip', clipId, padInboxJson(payload));
  // A clip that fits a note can still outgrow a row once it is JSON and
  // sealed (quotes and line breaks escape): the bookmark stands in.
  if (clipRow.payload.length > ROW_MAX) {
    const bookmark = await saveConnectedClip({ mode: 'bookmark', url: req.url, title: req.title, tags, folder, newFolder }, connection, incognito);
    return bookmark.state === 'sent' || bookmark.state === 'queued' ? { ...bookmark, tooLong: true } : bookmark;
  }
  rows.push(clipRow);
  try {
    let preferred: Queued | undefined;
    const linkedClip = clip && clipWithFailedPictureLinks(clip, pictureIds, parsed.url);
    if (linkedClip) {
      const withLinks = { ...payload, clip: linkedClip };
      if (parseInboxClip(withLinks, clipId)?.mode === req.mode) {
        const candidate = seal(connection, 'clip', clipId, padInboxJson(withLinks));
        if (candidate.payload.length <= ROW_MAX) preferred = candidate;
      }
    }
    const state = await sendRows(rows, clipId, preferred);
    if (state === 'sent' || state === 'queued') {
      if (!incognito) await markManySaved(connection, [req.url]);
      if (state === 'sent') await flashBadge('saved').catch(() => undefined);
      return { state, failedPictures };
    }
    return { state };
  } catch (err) {
    console.warn('[privacynotes] save failed:', err instanceof Error ? err.message : 'unknown');
    return { state: 'failed' };
  }
}

export type LoginRequest = Omit<InboxLogin, 'v' | 'id'>;

export async function saveLogin(req: LoginRequest): Promise<SaveResult> {
  if (isSharedSpace(req.spaceId)) {
    return await writeLiveLogin({ kind: 'login', row: req }).catch(() => false) ? { state: 'sent', failedPictures: 0 } : { state: 'failed' };
  }
  const connection = await readConnection();
  if (!connection) return { state: 'notConnected' };
  if (!connection.logins) return { state: 'notAllowed' };
  const id = crypto.randomUUID();
  const { tags, folder, newFolder, fields, expires, pinned, pinProtected, ...rest } = req;
  const cleanTags = sanitizeTags(tags);
  const cleanFolder = sanitizeFolder(folder);
  const cleanNewFolder = sanitizeNewFolder(newFolder);
  const cleanFields = fields !== undefined ? parseInboxCustomFields(fields) : undefined;
  if (fields !== undefined && cleanFields === null) return { state: 'failed' };
  const cleanExpires = expires ? (isIsoExpiryDay(expires) ? expires : null) : undefined;
  if (cleanExpires === null) return { state: 'failed' };
  const candidate: InboxLogin = {
    v: 1, id, ...rest,
    ...(cleanTags ? { tags: cleanTags } : {}),
    ...(cleanFolder ? { folder: cleanFolder } : {}),
    ...(cleanNewFolder ? { newFolder: cleanNewFolder } : {}),
    ...(cleanFields?.length ? { fields: cleanFields } : {}),
    ...(cleanExpires ? { expires: cleanExpires } : {}),
    ...(pinned === true ? { pinned: true } : {}),
    ...(pinProtected === true ? { pinProtected: true } : {}),
  };
  const payload = parseInboxLogin(candidate, id);
  if (!payload) return { state: 'failed' };
  const hasExtended = Boolean(payload.signIn || payload.extraUrls?.length || payload.extraUsernames?.length || payload.fields?.length || payload.expires || payload.pinned || payload.pinProtected);
  const kind: InboxKind = hasExtended ? 'loginplus' : 'login';
  const row = seal(connection, kind, id, padInboxJson(payload));
  if (row.payload.length > ROW_MAX) return { state: 'failed' };
  try {
    const state = await sendRows([row], id);
    if (state === 'sent' || state === 'queued') {
      // Show newly added non-PIN logins immediately when unlocked.
      if (!payload.pinProtected) {
        const key = await loginsKey();
        if (key) {
          await commitPendingEdit({
            row: id,
            kind: 'login',
            item: null,
            pendingNew: true,
            ...(payload.spaceId ? { spaceId: payload.spaceId } : {}),
            at: acceptedAt(id) ?? Date.now(),
            set: {
              name: payload.name,
              url: payload.url,
              username: payload.username,
              password: payload.password,
              totp: payload.totp,
              ...(payload.notes ? { notes: payload.notes } : {}),
            },
            addPasskeys: [],
            ...(payload.signIn ? { setSignIn: payload.signIn } : {}),
            ...(payload.extraUrls?.length ? { setExtraUrls: payload.extraUrls } : {}),
            ...(payload.extraUsernames?.length ? { setExtraUsernames: payload.extraUsernames } : {}),
            ...(payload.fields?.length ? { setFields: payload.fields } : {}),
            ...(payload.expires ? { setExpires: payload.expires } : {}),
            ...(payload.pinned === true ? { pinned: true } : {}),
            base: { name: payload.name, username: payload.username, url: payload.url },
          }, undefined, connection).catch(() => undefined);
        }
      }
      return { state, failedPictures: 0 };
    }
    return { state };
  } catch {
    return { state: 'failed' };
  }
}

export type LoginEditRequest = Omit<InboxLoginEdit, 'v' | 'id' | 'queuedAt'> & {
  sourceFingerprint?: string;
  /** A site passkey: the row must reach the server now, or nothing is made
   *  (P24); never left in the queue. */
  mustSend?: boolean;
};

/**
 * A change to a login, or a new login with a site passkey: inbox kind
 * `loginedit`, logins permission. Once sent (an edit without a passkey:
 * queued) it enters the pending store; the popup shows it before the next pull.
 */
function loginEditSetExtras(src: Pick<InboxLoginEdit, 'spaceId' | 'setSignIn' | 'setExtraUrls' | 'setExtraUsernames'>) {
  return {
    ...(src.spaceId ? { spaceId: src.spaceId } : {}),
    ...(src.setSignIn !== undefined ? { setSignIn: src.setSignIn } : {}),
    ...(src.setExtraUrls !== undefined ? { setExtraUrls: src.setExtraUrls } : {}),
    ...(src.setExtraUsernames !== undefined ? { setExtraUsernames: src.setExtraUsernames } : {}),
  };
}

function hasWebUrlWrite(edit: Pick<InboxLoginEdit, 'set' | 'setExtraUrls'>): boolean {
  return Boolean(edit.set.url?.trim()) || Boolean(edit.setExtraUrls?.some((u) => u.trim() !== ''));
}

async function isExistingAppBoundLogin(item: string): Promise<boolean> {
  const existing = (await allEntries())?.entries.find((e) => e.kind === 'login' && e.item === item);
  return existing?.kind === 'login' && isAppBoundLogin(existing.urls);
}

export async function saveLoginEdit(req: LoginEditRequest, replaceRow?: Promotion): Promise<LoginEditResult> {
  const pendingRow = req.item ? pendingRowId(req.item) : null;
  if (req.item?.startsWith('shared:') || isSharedSpace(req.spaceId)) {
    if (!req.item || replaceRow || pendingRow || req.mustSend || req.addPasskeys?.length || req.pinProtected ||
        req.setFields || req.addFields) return { state: 'invalid' };
    if (req.item.startsWith('shared:')) {
      if (req.spaceId !== undefined && !isSpaceId(req.spaceId) && !(isSharedSpace(req.spaceId) && req.item.startsWith(req.spaceId + ':'))) return { state: 'invalid' };
    }
    return await writeLiveLogin({ kind: 'loginedit', row: req }).catch(() => false) ? { state: 'sent' } : { state: 'failed' };
  }
  if (req.sourceFingerprint !== undefined) return { state: 'invalid' };
  if (pendingRow) {
    if (req.mustSend || req.addPasskeys?.length) return { state: 'invalid' };
    const { mustSend: _m, ...fields } = req;
    const probeId = crypto.randomUUID();
    const checked = parseInboxLoginEdit({ v: 1, id: probeId, ...fields, item: PLACEHOLDER_ITEM_ID, queuedAt: Date.now() }, probeId);
    if (!checked) return { state: 'invalid' };
    if (req.item && hasWebUrlWrite(checked) && await isExistingAppBoundLogin(req.item)) return { state: 'invalid' };
    const res = await savePendingRowEdit(pendingRow, {
      ...(Object.keys(checked.set).length ? { set: checked.set } : {}),
      ...loginEditSetExtras(checked),
      ...followUpExtras(checked),
    });
    if ('done' in res) return res.done;
    return saveLoginEdit({ ...req, item: res.resolved }, replaceRow);
  }
  const connection = await readConnection();
  if (!connection) return { state: 'notConnected' };
  if (replaceRow && !sameConnection(connection, replaceRow.connection)) return { state: 'notConnected' };
  if (!connection.logins) return { state: 'notAllowed' };
  const id = crypto.randomUUID();
  const { mustSend, ...fields } = req;
  // The queue time, sealed in the row and kept as the queue's `at`.
  const queuedAt = Date.now();
  const edit = parseInboxLoginEdit({ v: 1, id, ...fields, queuedAt }, id);
  if (!edit) return { state: 'invalid' };
  const key = await loginsKey();
  const hasExtended = Boolean(
    edit.set.notes !== undefined || edit.setSignIn !== undefined || edit.setExtraUrls !== undefined || edit.setExtraUsernames !== undefined ||
    edit.addFields?.length || edit.setFields !== undefined || edit.setExpires !== undefined || edit.pinned !== undefined || edit.pinProtected === true,
  );
  const kind: VaultEditKind = hasExtended ? 'logineditplus' : 'loginedit';
  // A change to a login that exists carries the proof that this extension
  // was unlocked; without it the app makes a new login (section 16, finding 1).
  if (edit.item) {
    if (!key || key.account !== connection.account) return { state: 'failed' };
    // Never attach web URLs to a cert-bound Android login (D10, extensionSaveLoginValidation.test.ts).
    if (hasWebUrlWrite(edit) && await isExistingAppBoundLogin(edit.item)) return { state: 'invalid' };
    edit.proof = { tag: key.tag, mac: vaultEditProof(key.p, key.account, kind, id, edit.item) };
  }
  const row = seal(connection, kind, id, padInboxJson(edit));
  if (row.payload.length > ROW_MAX) return { state: 'invalid' };
  // A row that may wait in the queue carries the server's time from before
  // it, so its age is counted on the server's clock (queue.ts).
  // The newest server answer, not the last completed pull: an old pull with
  // a fresh unlock would date the row past the 80 days (410 too_old).
  const since = mustSend ? undefined : await serverClock(await lastPullAt(), LOGINEDIT_MAX_AGE_MS);
  if (since !== undefined) row.since = since;
  row.at = queuedAt;
  try {
    const state = mustSend ? await postNow(row) : await sendRows([row], id);
    if (state !== 'sent' && state !== 'queued') return { state };
    if (key) {
      await commitPendingEdit({
        row: id,
        item: edit.item ?? null,
        // The server's clock where it answered; a queued row's own time
        // otherwise, which a later change of its login still passes.
        at: acceptedAt(id) ?? Date.now(),
        set: edit.set,
        addPasskeys: edit.addPasskeys,
        ...loginEditSetExtras(edit),
        ...followUpExtras(edit),
        base: edit.base ?? { name: edit.set.name ?? '', username: edit.set.username ?? '', url: edit.set.url ?? '' },
      }, replaceRow, connection).catch(() => undefined);
      // A locked door reads the count: the passkey just saved must be in it
      // before the next pull.
      if (edit.addPasskeys.length) await countPasskeys().catch(() => undefined);
    }
    return { state };
  } catch {
    return { state: 'failed' };
  }
}

export type CardRequest = Omit<InboxCard, 'v' | 'id'>;

export function saveCard(req: CardRequest): Promise<SaveResult> {
  return saveVaultItem('card', req);
}

export type CardEditRequest = Omit<InboxCardEdit, 'v' | 'id' | 'queuedAt' | 'proof'> & {
  pendingBase?: CardPendingBase;
};

export function saveCardEdit(req: CardEditRequest, replaceRow?: Promotion): Promise<LoginEditResult> {
  return saveVaultEdit('card', req, replaceRow);
}

export type SshRequest = Omit<InboxSshKey, 'v' | 'id'>;

export function saveSsh(req: SshRequest): Promise<SaveResult> {
  return saveVaultItem('ssh', req);
}

export type SshEditRequest = Omit<InboxSshKeyEdit, 'v' | 'id' | 'queuedAt' | 'proof'> & {
  pendingBase?: SshPendingBase;
};

export function saveSshEdit(req: SshEditRequest, replaceRow?: Promotion): Promise<LoginEditResult> {
  return saveVaultEdit('ssh', req, replaceRow);
}

export type IdentityRequest = Omit<InboxIdentity, 'v' | 'id'>;

export function saveIdentity(req: IdentityRequest): Promise<SaveResult> {
  return saveVaultItem('identity', req);
}

export type IdentityEditRequest = Omit<InboxIdentityEdit, 'v' | 'id' | 'queuedAt' | 'proof'> & {
  pendingBase?: IdentityPendingBase;
};

export function saveIdentityEdit(req: IdentityEditRequest, replaceRow?: Promotion): Promise<LoginEditResult> {
  return saveVaultEdit('identity', req, replaceRow);
}

/** Promote deferred edits attached to pending new items once the app adopts them. */
export async function promotePendingFollowUps(): Promise<void> {
  await withPromotion(async () => {
    const connection = await readConnection();
    if (!connection) return;
    const ready = await readReadyFollowUps();
    if (!ready.length) return;
    const key = await loginsKey();
    if (!key) return;
    for (const { row, kind, target, followUp } of ready) {
      const promotion = { row, connection, item: target.item };
      const current = await readPending(key.p, key.tag, key.account);
      if (!current.some((e) => e.row === row && e.item === null && e.followUp)) continue;
      let res: LoginEditResult = { state: 'invalid' };
      const extras = followUpExtras(followUp);
      if (kind === 'login' && target.kind === 'login') {
        res = await saveLoginEdit({
          item: target.item,
          set: followUp.set ?? {},
          addPasskeys: [],
          ...loginEditSetExtras(followUp),
          ...extras,
          base: loginEditBase(target),
          mustSend: false,
        }, promotion);
      } else if (kind === 'card' && target.kind === 'card') {
        const { setExpires: _e, ...cardExtras } = extras;
        res = await saveCardEdit({ item: target.item, set: followUp.cardSet ?? {}, ...cardExtras, pendingBase: cardEditBase(target) }, promotion);
      } else if (kind === 'ssh' && target.kind === 'ssh') {
        res = await saveSshEdit({ item: target.item, set: followUp.sshSet ?? {}, ...extras, pendingBase: sshEditBase(target) }, promotion);
      } else if (kind === 'identity' && target.kind === 'identity') {
        res = await saveIdentityEdit({ item: target.item, set: followUp.identitySet ?? {}, ...extras, pendingBase: identityEditBase(target) }, promotion);
      } else if (kind === 'custom' && target.kind === 'custom') {
        res = await saveCustomEdit({
          item: target.item,
          set: followUp.customSet ?? {},
          ...(followUp.setPreset !== undefined ? { setPreset: followUp.setPreset } : {}),
          ...(followUp.upsertFields?.length ? { upsertFields: followUp.upsertFields } : {}),
          ...(followUp.removeFieldIds?.length ? { removeFieldIds: followUp.removeFieldIds } : {}),
          ...(followUp.fieldOrder?.length ? { fieldOrder: followUp.fieldOrder } : {}),
          ...(followUp.setExpires !== undefined ? { setExpires: followUp.setExpires } : {}),
          ...(followUp.pinned !== undefined ? { pinned: followUp.pinned } : {}),
          ...(followUp.pinProtected === true ? { pinProtected: true as const } : {}),
          pendingBase: customEditBase(target),
        }, promotion);
      }
      if (res.state === 'invalid') await commitPendingEdit(null, promotion, connection);
    }
  });
}

export interface NoteRequest {
  /** Empty: the first heading or line of the text, as `privacynotes save`. */
  title: string;
  markdown: string;
  tags: string[];
  /** Optional folder id chosen in the extension (Pro). */
  folder?: string;
  /** Optional new folder to create on app sync (Pro). */
  newFolder?: InboxNewFolder;
}

export type NoteResult = { state: 'sent' | 'queued' } | { state: 'tooLong' | 'full' | 'notConnected' | 'notAllowed' | 'revoked' | 'failed' };

/**
 * A note typed in the popup: sealed as the inbox kind `note`, with `from`
 * set so the app puts it at the root, not in the Agent folder. It needs the
 * clips permission, not the vault unlock, and waits in the queue offline.
 */
export async function saveNote(req: NoteRequest): Promise<NoteResult> {
  const connection = await readConnection();
  if (!connection) return { state: 'notConnected' };
  if (!connection.clips) return { state: 'notAllowed' };
  const id = crypto.randomUUID();
  const title = req.title.trim() || inboxNoteTitle(req.markdown);
  const cleanFolder = sanitizeFolder(req.folder);
  const cleanNewFolder = sanitizeNewFolder(req.newFolder);
  const note: InboxNote = {
    v: 1, id, title, markdown: req.markdown, tags: sanitizeTags(req.tags) ?? [], savedAt: new Date().toISOString(), from: 'browser',
    ...(cleanFolder ? { folder: cleanFolder } : {}),
    ...(cleanNewFolder ? { newFolder: cleanNewFolder } : {}),
  };
  // The app runs the same check: a note it would refuse is never sent.
  if (!parseInboxNote(note, id) || !inboxNoteFits(note.markdown)) return { state: 'tooLong' };
  const row = seal(connection, 'note', id, padInboxJson(note));
  if (row.payload.length > ROW_MAX) return { state: 'tooLong' };
  try {
    const state = await sendRows([row], id);
    if (state === 'sent') await flashBadge('saved').catch(() => undefined);
    return { state };
  } catch {
    return { state: 'failed' };
  }
}

/**
 * Save a batch of open browser tabs in one sealed `tabs` row.
 * Atomic: the popup only closes tabs after this returns `sent` or `queued`.
 */
export async function saveTabs(req: TabsRequest, incognito = false): Promise<SaveResult> {
  const connection = await readConnection();
  if (!connection) return { state: 'notConnected' };
  if (!connection.clips) return { state: 'notAllowed' };
  const id = crypto.randomUUID();
  const cleanTags = sanitizeTags(req.tags);
  const cleanFolder = sanitizeFolder(req.folder);
  const cleanNewFolder = sanitizeNewFolder(req.newFolder);
  const payload = parseInboxTabs({
    v: 1,
    id,
    tabs: req.tabs.map((tab) => ({
      url: tab.url,
      title: tab.title.slice(0, 1000),
      ...(tab.group ? { group: tab.group.slice(0, 200) } : {}),
    })),
    ...(cleanTags?.length ? { tags: cleanTags } : {}),
    ...(cleanFolder ? { folder: cleanFolder } : {}),
    ...(cleanNewFolder ? { newFolder: cleanNewFolder } : {}),
    ...(req.groupFolders === true ? { groupFolders: true } : {}),
    clippedAt: new Date().toISOString(),
  } satisfies InboxTabs, id);
  if (!payload) return { state: 'failed' };
  const row = seal(connection, 'tabs', id, padInboxJson(payload));
  if (row.payload.length > ROW_MAX) return { state: 'failed' };
  try {
    const state = await sendRows([row], id);
    if (state === 'sent' || state === 'queued') {
      if (!incognito) await markManySaved(connection, payload.tabs.map((tab) => tab.url));
      if (state === 'sent') await flashBadge('saved').catch(() => undefined);
      return { state, failedPictures: 0 };
    }
    return { state };
  } catch (err) {
    console.warn('[privacynotes] save tabs failed:', err instanceof Error ? err.message : 'unknown');
    return { state: 'failed' };
  }
}

// ── Saved pages ────────────────────────────────────────────────────

const SAVED_KEY = 'saved';
const SAVED_MAX = 2000;

// A fragment-free hash cannot distinguish an app route from its root.
// Domain-separate exact saves without changing the local hash-to-date map.
function pageKey(url: string): string {
  return hashHex(new TextEncoder().encode('page:v2:' + linkDedupeKey(url)));
}

async function markManySaved(connection: Connection, urls: readonly string[]): Promise<void> {
  await withAccountStore(async () => {
    if (!urls.length || !sameConnection(await readConnection(), connection)) return;
    const saved = ((await browser.storage.local.get(SAVED_KEY))[SAVED_KEY] as Record<string, string> | undefined) ?? {};
    const now = new Date().toISOString();
    for (const url of urls) saved[pageKey(url)] = now;
    const keys = Object.keys(saved);
    if (keys.length > SAVED_MAX) {
      for (const k of keys.sort((a, b) => saved[a]!.localeCompare(saved[b]!)).slice(0, keys.length - SAVED_MAX)) delete saved[k];
    }
    await browser.storage.local.set({ [SAVED_KEY]: saved });
  }).catch(() => undefined);
}

/** When this browser last saved the page, or null. */
export async function savedOn(url: string): Promise<string | null> {
  const saved = ((await browser.storage.local.get(SAVED_KEY))[SAVED_KEY] as Record<string, string> | undefined) ?? {};
  return saved[pageKey(url)] ?? null;
}

/** Which of these URLs this browser already saved (clips, bookmarks, tabs). */
export async function savedUrls(urls: readonly string[]): Promise<Set<string>> {
  const out = new Set<string>();
  if (!urls.length) return out;
  const saved = ((await browser.storage.local.get(SAVED_KEY))[SAVED_KEY] as Record<string, string> | undefined) ?? {};
  for (const url of urls) {
    if (saved[pageKey(url)]) out.add(url);
  }
  return out;
}
