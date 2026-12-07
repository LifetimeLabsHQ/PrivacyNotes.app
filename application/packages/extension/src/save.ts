/**
 * Save a clip, note, or vault item (login, card, SSH key): seal it in the
 * background, queue it, send it. The popup hands the save over at once and
 * may close; nothing is lost. Save is answered only after the sealed rows are
 * stored.
 * Spec: docs/internal/plans/browser-extension-build.md (sections 3.3 and 3.4, step 6)
 */
import { browser } from 'wxt/browser';
import {
  hashHex,
  inboxNoteTitle,
  isIsoExpiryDay,
  packInboxPicture,
  padInboxJson,
  parseInboxCard,
  parseInboxCardEdit,
  parseInboxCustomFields,
  parseInboxIdentity,
  parseInboxIdentityEdit,
  parseInboxLogin,
  parseInboxLoginEdit,
  parseInboxNewFolder,
  parseInboxNote,
  parseInboxSshKey,
  parseInboxSshKeyEdit,
  parseInboxTabs,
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
import { detectCardNetwork } from '@web/cardBody';
import { sshKeyFingerprint, sshKeyType } from '@web/sshKeyBody';
import { serverClock } from './api';
import { readConnection, sealRow, type Connection } from './connection';
import { acceptedAt, enqueue, flashBadge, flush, postNow, type Queued } from './queue';
import { countPasskeys, lastPullAt, loginsKey } from './logins';
import { addPending, type CardPendingBase, type IdentityPendingBase, type SshEditSet, type SshPendingBase } from './pending';
import { fetchPictures } from './pictures';

export type SaveRequest =
  | { mode: 'note' | 'selection'; url: string; title: string; clip: Clip; pictures: boolean; tags?: string[]; folder?: string; newFolder?: InboxNewFolder }
  | { mode: 'bookmark'; url: string; title: string; tags?: string[]; folder?: string; newFolder?: InboxNewFolder };

export interface TabsRequest {
  tabs: InboxTabItem[];
  tags?: string[];
  folder?: string;
  newFolder?: InboxNewFolder;
  groupFolders?: boolean;
}

export type SaveResult =
  /** `tooLong`: the page did not fit one row and was saved as a bookmark. */
  | { state: 'sent' | 'queued'; failedPictures: number; tooLong?: boolean }
  | { state: 'full' | 'notConnected' | 'notAllowed' | 'revoked' | 'failed' };

function seal(connection: Connection, kind: InboxKind, id: string, plain: Uint8Array): Queued {
  return {
    id, kind, group: id,
    payload: sealRow(connection, kind, id, plain),
  };
}

// Spec: docs/internal/plans/browser-extension-build.md (section 4, 1.5 MiB a row)
const ROW_MAX = 1572864;

const sanitizeTags = (tags?: string[]): string[] | undefined => {
  if (!tags?.length) return undefined;
  const clean = [...new Set(tags.map((t) => t.replace(/^#+/, '').trim().slice(0, 200)).filter(Boolean))].slice(0, 20);
  return clean.length ? clean : undefined;
};

const sanitizeFolder = (folder?: string): string | undefined =>
  folder && folder.length <= 200 ? folder : undefined;

const sanitizeNewFolder = (nf?: InboxNewFolder): InboxNewFolder | undefined => {
  const parsed = parseInboxNewFolder(nf);
  return parsed ?? undefined;
};

async function sendRows(rows: Queued[], group: string): Promise<'sent' | 'queued' | 'full' | 'revoked' | 'failed'> {
  if (!(await enqueue(rows))) return 'full';
  const result = await flush();
  if (result.revoked) return 'revoked';
  if (result.dropped.includes(group)) return 'failed';
  return result.sent.includes(group) ? 'sent' : 'queued';
}

export async function saveClip(req: SaveRequest): Promise<SaveResult> {
  const connection = await readConnection();
  if (!connection) return { state: 'notConnected' };
  if (!connection.clips) return { state: 'notAllowed' };
  const clipId = crypto.randomUUID();
  const rows: Queued[] = [];
  let pictureIds: (string | null)[] = [];
  let failedPictures = 0;
  if (req.mode !== 'bookmark' && req.pictures && req.clip.images.length) {
    const pictures = await fetchPictures(req.clip.images.map((i) => i.src));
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
  }
  const tags = sanitizeTags(req.tags);
  const folder = sanitizeFolder(req.folder);
  const newFolder = sanitizeNewFolder(req.newFolder);
  const payload: InboxClip = {
    v: 1,
    id: clipId,
    mode: req.mode,
    url: req.url,
    title: req.title.slice(0, 1000),
    ...(req.mode === 'bookmark' ? {} : { clip: req.clip, pictures: pictureIds }),
    ...(tags?.length ? { tags } : {}),
    ...(folder ? { folder } : {}),
    ...(newFolder ? { newFolder } : {}),
    clippedAt: new Date().toISOString(),
  };
  const clipRow = seal(connection, 'clip', clipId, padInboxJson(payload));
  // A clip that fits a note can still outgrow a row once it is JSON and
  // sealed (quotes and line breaks escape): the bookmark stands in.
  if (clipRow.payload.length > ROW_MAX) {
    const bookmark = await saveClip({ mode: 'bookmark', url: req.url, title: req.title, ...(tags?.length ? { tags } : {}), ...(folder ? { folder } : {}), ...(newFolder ? { newFolder } : {}) });
    return bookmark.state === 'sent' || bookmark.state === 'queued' ? { ...bookmark, tooLong: true } : bookmark;
  }
  rows.push(clipRow);
  try {
    const state = await sendRows(rows, clipId);
    if (state === 'sent' || state === 'queued') {
      await markSaved(req.url);
      if (state === 'sent') await flashBadge('saved');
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
  const hasExtended = Boolean(payload.extraUrls?.length || payload.fields?.length || payload.expires || payload.pinned || payload.pinProtected);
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
          await addPending({
            row: id,
            kind: 'login',
            item: null,
            pendingNew: true,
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
            ...(payload.extraUrls?.length ? { setExtraUrls: payload.extraUrls } : {}),
            ...(payload.fields?.length ? { setFields: payload.fields } : {}),
            ...(payload.expires ? { setExpires: payload.expires } : {}),
            ...(payload.pinned === true ? { pinned: true } : {}),
            base: { name: payload.name, username: payload.username, url: payload.url },
          }, key.p, key.tag, key.account).catch(() => undefined);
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
  /** A site passkey: the row must reach the server now, or nothing is made
   *  (P24); never left in the queue. */
  mustSend?: boolean;
};

/** `unknown`: a row that must reach the server now got no answer in its
 *  time, so the server may have taken it (`postNow`, beta #125). */
export type LoginEditResult = { state: 'sent' | 'queued' } | { state: 'invalid' | 'full' | 'notConnected' | 'notAllowed' | 'revoked' | 'failed' | 'unknown' };

/**
 * A change to a login, or a new login with a site passkey: the inbox kind
 * `loginedit`, with the logins permission. Checked with the app's own shape
 * check before it is sealed. Once the row is sent (or, for an edit without
 * a passkey, queued) it goes into the pending store, so the popup shows it
 * before the next pull.
 * Spec: docs/contrib/passkeys.md (sections 5.4 Saving and 6)
 */
export async function saveLoginEdit(req: LoginEditRequest): Promise<LoginEditResult> {
  const connection = await readConnection();
  if (!connection) return { state: 'notConnected' };
  if (!connection.logins) return { state: 'notAllowed' };
  const id = crypto.randomUUID();
  const { mustSend, ...fields } = req;
  // The queue time, sealed in the row and kept as the queue's `at`
  // (beta #140 item 1).
  const queuedAt = Date.now();
  const edit = parseInboxLoginEdit({ v: 1, id, ...fields, queuedAt }, id);
  if (!edit) return { state: 'invalid' };
  const key = await loginsKey();
  const hasExtended = Boolean(
    edit.set.notes !== undefined ||
    edit.setExtraUrls !== undefined ||
    edit.addFields?.length ||
    edit.setFields !== undefined ||
    edit.setExpires !== undefined ||
    edit.pinned !== undefined ||
    edit.pinProtected === true,
  );
  const kind: VaultEditKind = hasExtended ? 'logineditplus' : 'loginedit';
  // A change to a login that exists carries the proof that this extension
  // was unlocked; without it the app makes a new login (section 16, finding 1).
  if (edit.item) {
    if (!key) return { state: 'failed' };
    edit.proof = { tag: key.tag, mac: vaultEditProof(key.p, key.account, kind, id, edit.item) };
  }
  const row = seal(connection, kind, id, padInboxJson(edit));
  if (row.payload.length > ROW_MAX) return { state: 'invalid' };
  // A row that may wait in the queue carries the server's time from before
  // it, so its age is counted on the server's clock (queue.ts, beta #129).
  // The newest server answer, not the last completed pull: an old pull with
  // a fresh unlock would date the row past the 80 days (410 too_old).
  const since = mustSend ? undefined : Math.max((await serverClock()) ?? 0, (await lastPullAt()) ?? 0) || undefined;
  if (since !== undefined) row.since = since;
  row.at = queuedAt;
  try {
    const state = mustSend ? await postNow(row) : await sendRows([row], id);
    if (state !== 'sent' && state !== 'queued') return { state };
    if (key) {
      await addPending({
        row: id,
        item: edit.item ?? null,
        // The server's clock where it answered; a queued row's own time
        // otherwise, which a later change of its login still passes.
        at: acceptedAt(id) ?? Date.now(),
        set: edit.set,
        addPasskeys: edit.addPasskeys,
        ...(edit.setExtraUrls !== undefined ? { setExtraUrls: edit.setExtraUrls } : {}),
        ...(edit.setFields !== undefined ? { setFields: edit.setFields } : {}),
        ...(edit.addFields?.length ? { addFields: edit.addFields } : {}),
        ...(edit.setExpires !== undefined ? { setExpires: edit.setExpires } : {}),
        ...(edit.pinned !== undefined ? { pinned: edit.pinned } : {}),
        base: edit.base ?? { name: edit.set.name ?? '', username: edit.set.username ?? '', url: edit.set.url ?? '' },
      }, key.p, key.tag, key.account).catch(() => undefined);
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

export async function saveCard(req: CardRequest): Promise<SaveResult> {
  const connection = await readConnection();
  if (!connection) return { state: 'notConnected' };
  if (!connection.logins) return { state: 'notAllowed' };
  const id = crypto.randomUUID();
  const { tags, folder, newFolder, ...rest } = req;
  const cleanTags = sanitizeTags(tags);
  const cleanFolder = sanitizeFolder(folder);
  const cleanNewFolder = sanitizeNewFolder(newFolder);
  const card = parseInboxCard({
    v: 1, id, ...rest,
    ...(cleanTags ? { tags: cleanTags } : {}),
    ...(cleanFolder ? { folder: cleanFolder } : {}),
    ...(cleanNewFolder ? { newFolder: cleanNewFolder } : {}),
  }, id);
  if (!card) return { state: 'failed' };
  const row = seal(connection, 'card', id, padInboxJson(card));
  if (row.payload.length > ROW_MAX) return { state: 'failed' };
  try {
    const state = await sendRows([row], id);
    if (state === 'sent' || state === 'queued') {
      if (!card.pinProtected) {
        const key = await loginsKey();
        if (key) {
          const cardBase: CardPendingBase = {
            name: card.name,
            holder: card.cardholderName,
            number: card.cardNumber,
            expMonth: card.expMonth,
            expYear: card.expYear,
            cvv: card.cvv,
            ...(card.billingZip ? { billingZip: card.billingZip } : {}),
            network: detectCardNetwork(card.cardNumber),
            ...(card.notes ? { notes: card.notes } : {}),
            ...(card.fields?.length ? { fields: card.fields } : {}),
            pinned: card.pinned === true,
          };
          await addPending({
            row: id,
            kind: 'card',
            item: null,
            pendingNew: true,
            at: acceptedAt(id) ?? Date.now(),
            set: {},
            addPasskeys: [],
            ...(card.pinned === true ? { pinned: true } : {}),
            base: { name: card.name, username: '', url: '' },
            cardBase,
          }, key.p, key.tag, key.account).catch(() => undefined);
        }
      }
      return { state, failedPictures: 0 };
    }
    return { state };
  } catch {
    return { state: 'failed' };
  }
}

export type CardEditRequest = Omit<InboxCardEdit, 'v' | 'id' | 'queuedAt' | 'proof'> & {
  pendingBase?: CardPendingBase;
};

export async function saveCardEdit(req: CardEditRequest): Promise<LoginEditResult> {
  const connection = await readConnection();
  if (!connection) return { state: 'notConnected' };
  if (!connection.logins) return { state: 'notAllowed' };
  const id = crypto.randomUUID();
  const { pendingBase, ...fields } = req;
  const queuedAt = Date.now();
  const edit = parseInboxCardEdit({ v: 1, id, ...fields, queuedAt }, id);
  if (!edit) return { state: 'invalid' };
  const key = await loginsKey();
  if (!key) return { state: 'failed' };
  edit.proof = { tag: key.tag, mac: vaultEditProof(key.p, key.account, 'cardedit', id, edit.item) };
  const row = seal(connection, 'cardedit', id, padInboxJson(edit));
  if (row.payload.length > ROW_MAX) return { state: 'invalid' };
  const since = Math.max((await serverClock()) ?? 0, (await lastPullAt()) ?? 0) || undefined;
  if (since !== undefined) row.since = since;
  row.at = queuedAt;
  try {
    const state = await sendRows([row], id);
    if (state !== 'sent' && state !== 'queued') return { state };
    await addPending({
      row: id,
      kind: 'card',
      item: edit.item,
      at: acceptedAt(id) ?? Date.now(),
      set: {},
      addPasskeys: [],
      ...(edit.pinned !== undefined ? { pinned: edit.pinned } : {}),
      ...(edit.setFields !== undefined ? { setFields: edit.setFields } : {}),
      ...(edit.addFields?.length ? { addFields: edit.addFields } : {}),
      base: { name: pendingBase?.name ?? edit.set.name ?? '', username: '', url: '' },
      cardSet: edit.set,
      ...(pendingBase ? { cardBase: pendingBase } : {}),
    }, key.p, key.tag, key.account).catch(() => undefined);
    return { state };
  } catch {
    return { state: 'failed' };
  }
}

export type SshRequest = Omit<InboxSshKey, 'v' | 'id'>;

export async function saveSsh(req: SshRequest): Promise<SaveResult> {
  const connection = await readConnection();
  if (!connection) return { state: 'notConnected' };
  if (!connection.logins) return { state: 'notAllowed' };
  const id = crypto.randomUUID();
  const { tags, folder, newFolder, ...rest } = req;
  const cleanTags = sanitizeTags(tags);
  const cleanFolder = sanitizeFolder(folder);
  const cleanNewFolder = sanitizeNewFolder(newFolder);
  const ssh = parseInboxSshKey({
    v: 1, id, ...rest,
    ...(cleanTags ? { tags: cleanTags } : {}),
    ...(cleanFolder ? { folder: cleanFolder } : {}),
    ...(cleanNewFolder ? { newFolder: cleanNewFolder } : {}),
  }, id);
  if (!ssh) return { state: 'failed' };
  const row = seal(connection, 'ssh', id, padInboxJson(ssh));
  if (row.payload.length > ROW_MAX) return { state: 'failed' };
  try {
    const state = await sendRows([row], id);
    if (state === 'sent' || state === 'queued') {
      if (!ssh.pinProtected) {
        const key = await loginsKey();
        if (key) {
          // Never write privateKey or passphrase into pending storage.
          const sshBase: SshPendingBase = {
            name: ssh.name,
            ...(ssh.label ? { label: ssh.label } : {}),
            ...(ssh.host ? { host: ssh.host } : {}),
            publicKey: ssh.publicKey,
            fingerprint: await sshKeyFingerprint(ssh.publicKey),
            keyType: sshKeyType(ssh.publicKey),
            ...(ssh.notes ? { notes: ssh.notes } : {}),
            ...(ssh.fields?.length ? { fields: ssh.fields } : {}),
            ...(ssh.expires ? { expires: ssh.expires } : {}),
            pinned: ssh.pinned === true,
          };
          await addPending({
            row: id,
            kind: 'ssh',
            item: null,
            pendingNew: true,
            at: acceptedAt(id) ?? Date.now(),
            set: {},
            addPasskeys: [],
            ...(ssh.pinned === true ? { pinned: true } : {}),
            base: { name: ssh.name, username: '', url: '' },
            sshBase,
          }, key.p, key.tag, key.account).catch(() => undefined);
        }
      }
      return { state, failedPictures: 0 };
    }
    return { state };
  } catch {
    return { state: 'failed' };
  }
}

export type SshEditRequest = Omit<InboxSshKeyEdit, 'v' | 'id' | 'queuedAt' | 'proof'> & {
  pendingBase?: SshPendingBase;
};

export async function saveSshEdit(req: SshEditRequest): Promise<LoginEditResult> {
  const connection = await readConnection();
  if (!connection) return { state: 'notConnected' };
  if (!connection.logins) return { state: 'notAllowed' };
  const id = crypto.randomUUID();
  const { pendingBase, ...fields } = req;
  const queuedAt = Date.now();
  const edit = parseInboxSshKeyEdit({ v: 1, id, ...fields, queuedAt }, id);
  if (!edit) return { state: 'invalid' };
  const key = await loginsKey();
  if (!key) return { state: 'failed' };
  edit.proof = { tag: key.tag, mac: vaultEditProof(key.p, key.account, 'sshedit', id, edit.item) };
  const row = seal(connection, 'sshedit', id, padInboxJson(edit));
  if (row.payload.length > ROW_MAX) return { state: 'invalid' };
  const since = Math.max((await serverClock()) ?? 0, (await lastPullAt()) ?? 0) || undefined;
  if (since !== undefined) row.since = since;
  row.at = queuedAt;
  try {
    const state = await sendRows([row], id);
    if (state !== 'sent' && state !== 'queued') return { state };
    // Never write privateKey or passphrase into pending storage.
    const sshSet: SshEditSet = {};
    if (edit.set.name !== undefined) sshSet.name = edit.set.name;
    if (edit.set.label !== undefined) sshSet.label = edit.set.label;
    if (edit.set.host !== undefined) sshSet.host = edit.set.host;
    if (edit.set.publicKey !== undefined) sshSet.publicKey = edit.set.publicKey;
    if (edit.set.notes !== undefined) sshSet.notes = edit.set.notes;
    const sshFingerprint = sshSet.publicKey !== undefined ? await sshKeyFingerprint(sshSet.publicKey) : undefined;
    const sshKeyTypeVal = sshSet.publicKey !== undefined ? sshKeyType(sshSet.publicKey) : undefined;
    await addPending({
      row: id,
      kind: 'ssh',
      item: edit.item,
      at: acceptedAt(id) ?? Date.now(),
      set: {},
      addPasskeys: [],
      ...(edit.pinned !== undefined ? { pinned: edit.pinned } : {}),
      ...(edit.setFields !== undefined ? { setFields: edit.setFields } : {}),
      ...(edit.addFields?.length ? { addFields: edit.addFields } : {}),
      ...(edit.setExpires !== undefined ? { setExpires: edit.setExpires } : {}),
      base: { name: pendingBase?.name ?? sshSet.name ?? '', username: '', url: '' },
      sshSet,
      ...(pendingBase ? { sshBase: pendingBase } : {}),
      ...(sshFingerprint !== undefined ? { sshFingerprint } : {}),
      ...(sshKeyTypeVal !== undefined ? { sshKeyType: sshKeyTypeVal } : {}),
    }, key.p, key.tag, key.account).catch(() => undefined);
    return { state };
  } catch {
    return { state: 'failed' };
  }
}

export type IdentityRequest = Omit<InboxIdentity, 'v' | 'id'>;

export async function saveIdentity(req: IdentityRequest): Promise<SaveResult> {
  const connection = await readConnection();
  if (!connection) return { state: 'notConnected' };
  if (!connection.logins) return { state: 'notAllowed' };
  const id = crypto.randomUUID();
  const { tags, folder, newFolder, ...rest } = req;
  const cleanTags = sanitizeTags(tags);
  const cleanFolder = sanitizeFolder(folder);
  const cleanNewFolder = sanitizeNewFolder(newFolder);
  const ident = parseInboxIdentity({
    v: 1, id, ...rest,
    ...(cleanTags ? { tags: cleanTags } : {}),
    ...(cleanFolder ? { folder: cleanFolder } : {}),
    ...(cleanNewFolder ? { newFolder: cleanNewFolder } : {}),
  }, id);
  if (!ident) return { state: 'failed' };
  const row = seal(connection, 'identity', id, padInboxJson(ident));
  if (row.payload.length > ROW_MAX) return { state: 'failed' };
  try {
    const state = await sendRows([row], id);
    if (state === 'sent' || state === 'queued') {
      if (!ident.pinProtected) {
        const key = await loginsKey();
        if (key) {
          const identityBase: IdentityPendingBase = {
            name: ident.name,
            title: ident.title ?? '',
            firstName: ident.firstName ?? '',
            middleName: ident.middleName ?? '',
            lastName: ident.lastName ?? '',
            suffix: ident.suffix ?? '',
            birthDate: ident.birthDate ?? '',
            username: ident.username ?? '',
            company: ident.company ?? '',
            jobTitle: ident.jobTitle ?? '',
            ssn: ident.ssn ?? '',
            passportNumber: ident.passportNumber ?? '',
            licenseNumber: ident.licenseNumber ?? '',
            email: ident.email ?? '',
            phone: ident.phone ?? '',
            address1: ident.address1 ?? '',
            address2: ident.address2 ?? '',
            address3: ident.address3 ?? '',
            city: ident.city ?? '',
            state: ident.state ?? '',
            postalCode: ident.postalCode ?? '',
            country: ident.country ?? '',
            ...(ident.notes ? { notes: ident.notes } : {}),
            ...(ident.fields?.length ? { fields: ident.fields } : {}),
            ...(ident.expires ? { expires: ident.expires } : {}),
            pinned: ident.pinned === true,
          };
          await addPending({
            row: id,
            kind: 'identity',
            item: null,
            pendingNew: true,
            at: acceptedAt(id) ?? Date.now(),
            set: {},
            addPasskeys: [],
            ...(ident.pinned === true ? { pinned: true } : {}),
            base: { name: ident.name, username: '', url: '' },
            identityBase,
          }, key.p, key.tag, key.account).catch(() => undefined);
        }
      }
      return { state, failedPictures: 0 };
    }
    return { state };
  } catch {
    return { state: 'failed' };
  }
}

export type IdentityEditRequest = Omit<InboxIdentityEdit, 'v' | 'id' | 'queuedAt' | 'proof'> & {
  pendingBase?: IdentityPendingBase;
};

export async function saveIdentityEdit(req: IdentityEditRequest): Promise<LoginEditResult> {
  const connection = await readConnection();
  if (!connection) return { state: 'notConnected' };
  if (!connection.logins) return { state: 'notAllowed' };
  const id = crypto.randomUUID();
  const { pendingBase, ...fields } = req;
  const queuedAt = Date.now();
  const edit = parseInboxIdentityEdit({ v: 1, id, ...fields, queuedAt }, id);
  if (!edit) return { state: 'invalid' };
  const key = await loginsKey();
  if (!key) return { state: 'failed' };
  edit.proof = { tag: key.tag, mac: vaultEditProof(key.p, key.account, 'identityedit', id, edit.item) };
  const row = seal(connection, 'identityedit', id, padInboxJson(edit));
  if (row.payload.length > ROW_MAX) return { state: 'invalid' };
  const since = Math.max((await serverClock()) ?? 0, (await lastPullAt()) ?? 0) || undefined;
  if (since !== undefined) row.since = since;
  row.at = queuedAt;
  try {
    const state = await sendRows([row], id);
    if (state !== 'sent' && state !== 'queued') return { state };
    await addPending({
      row: id,
      kind: 'identity',
      item: edit.item,
      at: acceptedAt(id) ?? Date.now(),
      set: {},
      addPasskeys: [],
      ...(edit.pinned !== undefined ? { pinned: edit.pinned } : {}),
      ...(edit.setFields !== undefined ? { setFields: edit.setFields } : {}),
      ...(edit.addFields?.length ? { addFields: edit.addFields } : {}),
      ...(edit.setExpires !== undefined ? { setExpires: edit.setExpires } : {}),
      base: { name: pendingBase?.name ?? edit.set.name ?? '', username: '', url: '' },
      identitySet: edit.set,
      ...(pendingBase ? { identityBase: pendingBase } : {}),
    }, key.p, key.tag, key.account).catch(() => undefined);
    return { state };
  } catch {
    return { state: 'failed' };
  }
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
 * Spec: docs/internal/specs/quick-note-694.md (section 4.2)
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
    if (state === 'sent') await flashBadge('saved');
    return { state };
  } catch {
    return { state: 'failed' };
  }
}

/**
 * Save a batch of open browser tabs in one sealed `tabs` row (#998).
 * Atomic: the popup only closes tabs after this returns `sent` or `queued`.
 */
export async function saveTabs(req: TabsRequest): Promise<SaveResult> {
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
      await markManySaved(payload.tabs.map((tab) => tab.url));
      if (state === 'sent') await flashBadge('saved');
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

/** A page address as one key: no fragment. Stored as a hash, never in the clear. */
function pageKey(url: string): string {
  try {
    const u = new URL(url);
    u.hash = '';
    return hashHex(new TextEncoder().encode(u.href));
  } catch {
    return hashHex(new TextEncoder().encode(url));
  }
}

async function markManySaved(urls: readonly string[]): Promise<void> {
  if (!urls.length) return;
  const saved = ((await browser.storage.local.get(SAVED_KEY))[SAVED_KEY] as Record<string, string> | undefined) ?? {};
  const now = new Date().toISOString();
  for (const url of urls) saved[pageKey(url)] = now;
  const keys = Object.keys(saved);
  if (keys.length > SAVED_MAX) {
    for (const k of keys.sort((a, b) => saved[a]!.localeCompare(saved[b]!)).slice(0, keys.length - SAVED_MAX)) delete saved[k];
  }
  await browser.storage.local.set({ [SAVED_KEY]: saved });
}

async function markSaved(url: string): Promise<void> {
  await markManySaved([url]);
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
