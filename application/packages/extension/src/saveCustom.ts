/**
 * Vault item saves and the Custom copy size limit.
 */
import {
  COPY_VERSION,
  padInboxJson,
  parseInboxCard,
  parseInboxCardEdit,
  parseInboxCustom,
  parseInboxCustomEdit,
  parseInboxIdentity,
  parseInboxIdentityEdit,
  parseInboxSshKey,
  parseInboxSshKeyEdit,
  vaultEditProof,
  type CustomCopyEntry,
  type InboxCardEdit,
  type InboxCustom,
  type InboxCustomEdit,
  type InboxIdentityEdit,
  type InboxSshKeyEdit,
} from '@notes/shared/extension';
import { detectCardNetwork } from '@web/cardBody';
import { sshKeyFingerprint, sshKeyType } from '@web/sshKeyBody';
import { sameConnection } from './accountStore';
import { serverClock } from './api';
import { readConnection } from './connection';
import { lastPullAt, loginsKey } from './logins';
import { pendingRowId, type CustomPendingBase, type PendingEdit, type PendingFollowUp } from './pending';
import { parseCardBase, parseCustomBase, parseIdentityBase, parsePatchFields, parseSshBase } from './pendingFollowUp';
import type { CardEditRequest, CardRequest, IdentityEditRequest, IdentityRequest, SshEditRequest, SshRequest } from './save';
import { acceptedAt, LOGINEDIT_MAX_AGE_MS } from './queue';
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

/** Exact UTF-8 serialized limit for an indivisible Custom copy row (matches `copyPush.ts`). */
export const CUSTOM_COPY_MAX_UTF8 = 49_000;
const utf8Enc = new TextEncoder();

export function customCopyUtf8Bytes(entry: Omit<CustomCopyEntry, 'v' | 'kind' | 'item'> & { item?: string }): number {
  const projected: CustomCopyEntry = {
    v: COPY_VERSION,
    kind: 'custom',
    extrasV: 1,
    item: entry.item ?? PLACEHOLDER_ITEM_ID,
    name: entry.name,
    pinned: entry.pinned,
    ...(entry.preset ? { preset: entry.preset } : {}),
    ...(entry.website ? { website: entry.website } : {}),
    ...(entry.notes ? { notes: entry.notes } : {}),
    ...(entry.fields?.length ? { fields: entry.fields } : {}),
    ...(entry.expires ? { expires: entry.expires } : {}),
  };
  return utf8Enc.encode(JSON.stringify(projected)).length;
}

export type CustomRequest = Omit<InboxCustom, 'v' | 'id'>;

export function saveCustom(req: CustomRequest): Promise<SaveResult> {
  return saveVaultItem('custom', req);
}

type VaultItemKind = keyof typeof editParsers;

export async function saveVaultItem(
  type: VaultItemKind,
  req: CardRequest | SshRequest | IdentityRequest | CustomRequest,
): Promise<SaveResult> {
  const connection = await readConnection();
  if (!connection) return { state: 'notConnected' };
  if (!connection.logins) return { state: 'notAllowed' };
  const id = crypto.randomUUID();
  const { tags, folder, newFolder, ...rest } = req;
  const cleanTags = sanitizeTags(tags);
  const cleanFolder = sanitizeFolder(folder);
  const cleanNewFolder = sanitizeNewFolder(newFolder);
  const candidate = {
    v: 1, id, ...rest,
    ...(cleanTags ? { tags: cleanTags } : {}),
    ...(cleanFolder ? { folder: cleanFolder } : {}),
    ...(cleanNewFolder ? { newFolder: cleanNewFolder } : {}),
  };
  const { kind, item } = type === 'card' ? { kind: type, item: parseInboxCard(candidate, id) }
    : type === 'ssh' ? { kind: type, item: parseInboxSshKey(candidate, id) }
    : type === 'identity' ? { kind: type, item: parseInboxIdentity(candidate, id) }
    : { kind: type, item: parseInboxCustom(candidate, id) };
  if (!item) return { state: 'failed' };
  const pinned = item.pinned === true;
  if (kind === 'custom' && customCopyUtf8Bytes({ ...item, pinned }) > CUSTOM_COPY_MAX_UTF8) return { state: 'tooLong' };
  const row = seal(connection, kind, id, padInboxJson(item));
  if (row.payload.length > ROW_MAX) return { state: kind === 'custom' ? 'tooLong' : 'failed' };
  try {
    const state = await sendRows([row], id);
    if (state !== 'sent' && state !== 'queued') return { state };
    if (!item.pinProtected && await loginsKey()) {
      const snapshot: Pick<PendingEdit, 'cardBase' | 'sshBase' | 'identityBase' | 'customBase'> = {};
      if (kind === 'card') {
        snapshot.cardBase = parseCardBase({
          ...item, pinned, holder: item.cardholderName, number: item.cardNumber, network: detectCardNetwork(item.cardNumber),
        });
      } else if (kind === 'ssh') {
        // Never write privateKey or passphrase into pending storage.
        snapshot.sshBase = parseSshBase({
          ...item, pinned, fingerprint: await sshKeyFingerprint(item.publicKey), keyType: sshKeyType(item.publicKey),
        });
      } else if (kind === 'identity') {
        snapshot.identityBase = parseIdentityBase({ ...item, pinned });
      } else {
        snapshot.customBase = parseCustomBase({ ...item, pinned });
      }
      await commitPendingEdit({
        row: id,
        kind,
        item: null,
        pendingNew: true,
        at: acceptedAt(id) ?? Date.now(),
        set: {},
        addPasskeys: [],
        ...(pinned ? { pinned } : {}),
        base: { name: item.name, username: '', url: '' },
        ...snapshot,
      }, undefined, connection).catch(() => undefined);
    }
    return { state, failedPictures: 0 };
  } catch {
    return { state: 'failed' };
  }
}

export type CustomEditRequest = Omit<InboxCustomEdit, 'v' | 'id' | 'queuedAt' | 'proof'> & {
  pendingBase?: CustomPendingBase;
};

function projectedCustomEditSize(base: CustomPendingBase | undefined, edit: InboxCustomEdit): number {
  if (!base) return 0;
  const removed = new Set(edit.removeFieldIds ?? []);
  const upserts = new Map((edit.upsertFields ?? []).map((f) => [f.id, f] as const));
  const seen = new Set<string>();
  let fields = (base.fields ?? []).flatMap((f) => {
    if (removed.has(f.id)) return [];
    const rep = upserts.get(f.id);
    if (rep) {
      seen.add(f.id);
      return [rep];
    }
    return [f];
  });
  for (const f of edit.upsertFields ?? []) {
    if (!seen.has(f.id) && !removed.has(f.id)) fields.push(f);
  }
  if (edit.fieldOrder?.length) {
    const idx = new Map(edit.fieldOrder.map((id, i) => [id, i]));
    fields = [
      ...fields.filter((f) => idx.has(f.id)).sort((a, b) => idx.get(a.id)! - idx.get(b.id)!),
      ...fields.filter((f) => !idx.has(f.id)),
    ];
  }
  return customCopyUtf8Bytes({
    item: edit.item,
    name: edit.set.name ?? base.name,
    pinned: edit.pinned ?? base.pinned ?? false,
    preset: edit.setPreset !== undefined ? (edit.setPreset ?? undefined) : base.preset,
    website: edit.set.website !== undefined ? (edit.set.website || undefined) : base.website,
    notes: edit.set.notes !== undefined ? (edit.set.notes || undefined) : base.notes,
    fields: fields.length ? fields : undefined,
    expires: edit.setExpires !== undefined ? (edit.setExpires ?? undefined) : base.expires,
  });
}

export function saveCustomEdit(req: CustomEditRequest, replaceRow?: Promotion): Promise<LoginEditResult> {
  return saveVaultEdit('custom', req, replaceRow);
}

const editParsers = {
  card: parseInboxCardEdit,
  ssh: parseInboxSshKeyEdit,
  identity: parseInboxIdentityEdit,
  custom: parseInboxCustomEdit,
};

function pendingPatch(kind: VaultItemKind, edit: InboxCardEdit | InboxSshKeyEdit | InboxIdentityEdit | InboxCustomEdit): PendingFollowUp {
  // Only the pending allowlist may project SSH fields. Private keys and passphrases stay in the sealed row.
  const { set, ...extras } = edit;
  return parsePatchFields({ ...extras, [`${kind}Set`]: set });
}

export async function saveVaultEdit(
  kind: VaultItemKind,
  req: CardEditRequest | SshEditRequest | IdentityEditRequest | CustomEditRequest,
  replaceRow?: Promotion,
): Promise<LoginEditResult> {
  const parse = editParsers[kind];
  const pendingRow = pendingRowId(req.item);
  if (pendingRow) {
    const { pendingBase, ...fields } = req;
    const probeId = crypto.randomUUID();
    const checked = parse({ v: 1, id: probeId, ...fields, item: PLACEHOLDER_ITEM_ID, queuedAt: Date.now() }, probeId);
    if (!checked || (kind === 'ssh' && ('privateKey' in checked.set || 'passphrase' in checked.set))) return { state: 'invalid' };
    if (kind === 'custom' && projectedCustomEditSize(pendingBase as CustomPendingBase | undefined, checked) > CUSTOM_COPY_MAX_UTF8) return { state: 'tooLong' };
    const patch = pendingPatch(kind, checked);
    if (patch.sshSet?.publicKey !== undefined) {
      patch.sshFingerprint = await sshKeyFingerprint(patch.sshSet.publicKey);
      patch.sshKeyType = sshKeyType(patch.sshSet.publicKey);
    }
    if (checked.pinProtected === true) patch.pinProtected = true;
    const res = await savePendingRowEdit(pendingRow, patch);
    if ('done' in res) return res.done;
    return saveVaultEdit(kind, { ...req, item: res.resolved }, replaceRow);
  }
  const connection = await readConnection();
  if (!connection) return { state: 'notConnected' };
  if (replaceRow && !sameConnection(connection, replaceRow.connection)) return { state: 'notConnected' };
  if (!connection.logins) return { state: 'notAllowed' };
  const id = crypto.randomUUID();
  const { pendingBase, ...fields } = req;
  const queuedAt = Date.now();
  const edit = parse({ v: 1, id, ...fields, queuedAt }, id);
  if (!edit) return { state: 'invalid' };
  if (kind === 'custom' && projectedCustomEditSize(pendingBase as CustomPendingBase | undefined, edit) > CUSTOM_COPY_MAX_UTF8) return { state: 'tooLong' };
  const key = await loginsKey();
  if (!key || key.account !== connection.account) return { state: 'failed' };
  const editKind = `${kind}edit` as const;
  edit.proof = { tag: key.tag, mac: vaultEditProof(key.p, key.account, editKind, id, edit.item) };
  const row = seal(connection, editKind, id, padInboxJson(edit));
  if (row.payload.length > ROW_MAX) return { state: kind === 'custom' ? 'tooLong' : 'invalid' };
  const since = await serverClock(await lastPullAt(), LOGINEDIT_MAX_AGE_MS);
  if (since !== undefined) row.since = since;
  row.at = queuedAt;
  try {
    const state = await sendRows([row], id);
    if (state !== 'sent' && state !== 'queued') return { state };
    const patch = pendingPatch(kind, edit);
    if (patch.sshSet?.publicKey !== undefined) {
      patch.sshFingerprint = await sshKeyFingerprint(patch.sshSet.publicKey);
      patch.sshKeyType = sshKeyType(patch.sshSet.publicKey);
    }
    await commitPendingEdit({
      row: id,
      kind,
      item: edit.item,
      at: acceptedAt(id) ?? Date.now(),
      set: {},
      addPasskeys: [],
      ...patch,
      base: { name: pendingBase?.name ?? edit.set.name ?? '', username: '', url: '' },
      ...(pendingBase ? { [`${kind}Base`]: pendingBase } : {}),
    }, replaceRow, connection).catch(() => undefined);
    return { state };
  } catch {
    return { state: 'failed' };
  }
}
