import { isAndroidAppUrl, isAppBoundLogin, parseInboxLogin, validWebUrl as webUrl, vaultEditProofOk, type InboxCardEdit, type InboxCustomEdit, type InboxCustomField, type InboxCustomItemField, type InboxIdentityEdit, type InboxLoginEdit, type InboxNewFolder, type InboxSshKeyEdit, type VaultEditKind } from '@notes/shared/extension';
import { db, type LocalNote } from '../db';
import { createNote, updateNoteFrom } from '../notesRepo';
import { keepCurrentText } from '../replacedCopies';
import { parseLoginBody, serializeLoginBody } from '../loginBody';
import { cardExtrasOf, customExtrasOf, identityExtrasOf, loginExtrasOf, newLoginField, sshExtrasOf, withCardExtras, withCustomExtras, withIdentityExtras, withLoginExtras, withSshExtras, type LoginField, type SignInProvider } from '../loginExtras';
import { storedVaultExpiryDay, withVaultExpiry } from '../vaultExpiry';
import { detectCardNetwork, parseCardBody, serializeCardBody } from '../cardBody';
import { parseCustomBody, serializeCustomBody } from '../customBody';
import { parseIdentityBody, serializeIdentityBody } from '../identityBody';
import { parseSshKeyBody, serializeSshKeyBody } from '../sshKeyBody';
import { hasPin } from '../pin';
import { isRetiredLoginsKey } from '../extensionKeys';
import { loginsKeyFor } from '../extensionKeyring';
import type { AdoptDeps } from './store';

/** The shape check of a login payload. */
export function parseLogin(
  value: unknown,
  rowId: string,
): {
  name: string;
  url: string;
  extraUrls: string[];
  extraUsernames: string[];
  signIn?: SignInProvider;
  username: string;
  password: string;
  totp: string;
  notes: string;
  fields: InboxCustomField[];
  expires?: string;
  pinned: boolean;
  pinProtected: boolean;
  tags: string[];
  spaceId?: string;
  folder?: string;
  newFolder?: InboxNewFolder;
} | null {
  const parsed = parseInboxLogin(value, rowId);
  if (!parsed) return null;
  return {
    name: parsed.name,
    ...(parsed.spaceId ? { spaceId: parsed.spaceId } : {}),
    url: parsed.url,
    extraUrls: parsed.extraUrls ?? [],
    extraUsernames: parsed.extraUsernames ?? [],
    ...(parsed.signIn ? { signIn: parsed.signIn } : {}),
    username: parsed.username,
    password: parsed.password,
    totp: parsed.totp ?? '',
    notes: parsed.notes ?? '',
    fields: parsed.fields ?? [],
    ...(parsed.expires ? { expires: parsed.expires } : {}),
    pinned: parsed.pinned === true,
    pinProtected: parsed.pinProtected === true,
    tags: parsed.tags ?? [],
    ...(parsed.folder ? { folder: parsed.folder } : {}),
    ...(parsed.newFolder ? { newFolder: parsed.newFolder } : {}),
  };
}

export function derivedCardTitle(name: string, cardNumber: string, cardholderName: string): string {
  if (name.trim()) return name.trim();
  const digits = cardNumber.replace(/\D/g, '');
  if (digits.length >= 4) {
    const network = detectCardNetwork(digits);
    const last4 = digits.slice(-4);
    return network ? `${network} ending in ${last4}` : `Card ending in ${last4}`;
  }
  return cardholderName.trim();
}

/** Whether the item of a row is on the server: pushed, or deleted and the
 *  delete pushed. Only then may the row go. */
export function onServer(n: LocalNote | undefined): boolean {
  return !!n && n.dirty === 0 && (n.deleted === 1 || !!n.syncedNonce);
}

// ── Vault edits from the extension ─────────────────────────────────

type ParsedLoginEdit =
  | { kind: 'loginedit'; edit: InboxLoginEdit }
  | { kind: 'logineditplus'; edit: InboxLoginEdit };
type FieldEdit =
  | { kind: 'cardedit'; edit: InboxCardEdit }
  | { kind: 'sshedit'; edit: InboxSshKeyEdit }
  | { kind: 'identityedit'; edit: InboxIdentityEdit };
export type ParsedVaultEdit =
  | ParsedLoginEdit
  | FieldEdit
  | { kind: 'customedit'; edit: InboxCustomEdit };

export function toVaultFields(fields: readonly InboxCustomField[]): LoginField[] {
  return fields.map((f) => newLoginField(f.type, f.label, f.value));
}

export function toCustomVaultFields(fields: readonly InboxCustomItemField[]): LoginField[] {
  return fields.map((f) => ({
    id: f.id,
    label: f.label,
    value: f.value,
    type: f.type,
    ...(f.slot ? { slot: f.slot } : {}),
  }));
}

/** Shared tracker map for a newly adopted login from either the extension inbox
 *  or the phone autofill outbox, so extra URLs, custom fields, OAuth provider,
 *  and expiry stay identical across both adoption paths. */
export function buildInboxLoginTrackers(login: {
  signIn?: SignInProvider;
  extraUsernames?: readonly string[];
  extraUrls: readonly string[];
  fields: readonly InboxCustomField[];
  expires?: string;
}): Record<string, unknown> | undefined {
  const extraUsernames = login.extraUsernames ?? [];
  const baseTrackers =
    login.signIn || extraUsernames.length || login.extraUrls.length || login.fields.length
      ? withLoginExtras(undefined, {
          signIn: login.signIn,
          extraUsernames: [...extraUsernames],
          extraUrls: [...login.extraUrls],
          fields: toVaultFields(login.fields),
        })
      : undefined;
  return login.expires ? withVaultExpiry(baseTrackers, { day: login.expires }) : baseTrackers;
}

export function isInboxFieldType(type: string): type is InboxCustomField['type'] {
  return type === 'text' || type === 'hidden' || type === 'question';
}

/** Replace the `text`/`hidden`/`question` fields on a vault item while reusing
 *  existing field ids where possible and preserving any future field types the
 *  extension does not model. */
function mergeSetFields(existing: readonly LoginField[], next: readonly InboxCustomField[]): LoginField[] {
  const preserved = existing.filter((f) => !isInboxFieldType(f.type));
  const pool = existing.filter((f) => isInboxFieldType(f.type));
  const used = new Set<number>();
  const mapped: LoginField[] = next.map((f) => {
    let idx = pool.findIndex((e, i) => !used.has(i) && e.label === f.label && e.value === f.value && e.type === f.type);
    if (idx < 0) {
      idx = pool.findIndex((e, i) => !used.has(i) && e.label === f.label && e.type === f.type);
    }
    if (idx >= 0) {
      used.add(idx);
      return { id: pool[idx]!.id, label: f.label, value: f.value, type: f.type };
    }
    return newLoginField(f.type, f.label, f.value);
  });
  return [...mapped, ...preserved];
}

function hasExactFields(existing: readonly LoginField[], want: readonly InboxCustomField[] | undefined): boolean {
  if (want === undefined) return true;
  const modeled = existing.filter((f) => isInboxFieldType(f.type));
  if (modeled.length !== want.length) return false;
  return want.every((w, i) => {
    const cur = modeled[i]!;
    return cur.label === w.label && cur.value === w.value && cur.type === w.type;
  });
}

function hasAddedFields(existing: readonly LoginField[], added: readonly InboxCustomField[] | undefined): boolean {
  if (!added?.length) return true;
  const used = new Set<number>();
  for (const want of added) {
    const idx = existing.findIndex(
      (f, i) => !used.has(i) && f.label === want.label && f.value === want.value && f.type === want.type,
    );
    if (idx < 0) return false;
    used.add(idx);
  }
  return true;
}

export type EditPlan =
  | { step: 'settle'; target: string; record: boolean }
  | { step: 'drop' }
  | { step: 'wait' }
  | { step: 'apply'; edit: ParsedVaultEdit; target: string }
  | { step: 'create'; edit: ParsedLoginEdit; forcePin?: boolean };

export type EditTrust = 'proven' | 'wait' | 'unproven';

export function vaultEditTrust(parsed: ParsedVaultEdit, deps: Pick<AdoptDeps, 'pubkey' | 'contentKey' | 'readKeys'>): EditTrust {
  const { kind, edit } = parsed;
  if (!edit.item || !edit.proof) return 'unproven';
  const keys = deps.readKeys();
  const p = loginsKeyFor(keys, deps.contentKey, edit.proof.tag);
  if (!p) return isRetiredLoginsKey(keys, edit.proof.tag) ? 'unproven' : 'wait';
  return vaultEditProofOk(edit.proof.mac, p, deps.pubkey, kind, edit.id, edit.item) ? 'proven' : 'unproven';
}

function expectedNoteType(kind: VaultEditKind): 'login' | 'card' | 'ssh-key' | 'identity' | 'custom' {
  return kind === 'loginedit' || kind === 'logineditplus'
    ? 'login'
    : kind === 'cardedit'
      ? 'card'
      : kind === 'identityedit'
        ? 'identity'
        : kind === 'customedit'
          ? 'custom'
          : 'ssh-key';
}

/** A live vault item that takes edits: matching type, not deleted, trashed, behind PIN, or read-only. */
function editableVaultItem(n: LocalNote | undefined, type: 'login' | 'card' | 'ssh-key' | 'identity' | 'custom'): n is LocalNote {
  return !!n && n.type === type && n.deleted !== 1 && n.trashed !== 1 && n.pinProtected !== 1 && n.locked !== 1;
}

/** A live login that takes edits: not deleted, trashed, behind the PIN or read-only. */
export const editableLogin = (n: LocalNote | undefined): n is LocalNote => editableVaultItem(n, 'login');

/** Settle on this item, or give a login back the passkeys of the row it lost. */
async function settleOn(parsed: ParsedVaultEdit, target: string, record: boolean): Promise<EditPlan> {
  if (parsed.kind === 'loginedit' || parsed.kind === 'logineditplus') {
    const n = await db.notes.get(target);
    if (editableLogin(n)) {
      const held = new Set(parseLoginBody(n.body).passkeys.map((p) => p.credentialId));
      const missing = parsed.edit.addPasskeys.filter((p) => !held.has(p.credentialId));
      if (missing.length) {
        return {
          step: 'apply',
          edit: {
            kind: parsed.kind,
            edit: {
              ...parsed.edit,
              set: {},
              addPasskeys: missing,
              setSignIn: undefined,
              setExpires: undefined,
              setExtraUrls: undefined,
              setExtraUsernames: undefined,
              addExtraUrls: undefined,
              pinned: undefined,
              pinProtected: undefined,
              addFields: undefined,
              setFields: undefined,
            },
          },
          target,
        };
      }
    }
  }
  return { step: 'settle', target, record };
}

/** Whether this device applied an edit of `item` from a row the server
 *  stamped after `createdAt`. */
async function newerEditApplied(account: string, item: string, createdAt: string): Promise<boolean> {
  const at = Date.parse(createdAt);
  if (!Number.isFinite(at)) return false;
  const records = await db.appliedInbox.where('account').equals(account).toArray();
  return records.some((r) => r.item === item && typeof r.rowAt === 'string' && Date.parse(r.rowAt) > at);
}

export async function planEdit(
  parsed: ParsedVaultEdit,
  itemId: string,
  account: string,
  gone: Set<string>,
  trust: EditTrust,
  createdAt: string,
  canPinProtect: boolean,
  pinUnknown: boolean,
): Promise<EditPlan> {
  const applied = await db.appliedInbox.get(parsed.edit.id);
  if (applied && applied.account === account) return settleOn(parsed, applied.item, false);
  if (trust === 'wait') return { step: 'wait' };
  // Carried, applied or created now, the row would settle without the mark.
  if (parsed.edit.pinProtected === true && pinUnknown) return { step: 'wait' };
  const targetId = parsed.edit.item;
  // An unproven row never reads the item it names: it creates a new item.
  const target = trust === 'proven' && targetId ? await db.notes.get(targetId) : undefined;
  if (trust === 'proven' && targetId && !target && !gone.has(targetId)) return { step: 'wait' };
  const targetWasPin = target?.pinProtected === 1;
  if (!editableVaultItem(target, expectedNoteType(parsed.kind))) {
    // Only login edits fall back to creating a new item (to rescue passkeys,
    // and login `base` never carries a password). Card and SSH edits carry no
    // passkeys: when their target is deleted, trashed, behind PIN, or unproven,
    // settle (drop) the row so a deleted item never resurrects, a PIN-protected
    // item never gets an open twin, and unproven edits never bypass note quota.
    if (parsed.kind === 'cardedit' || parsed.kind === 'sshedit' || parsed.kind === 'identityedit' || parsed.kind === 'customedit') {
      return { step: 'drop' };
    }
    if (parsed.edit.spaceId) return { step: 'drop' };
    // A new item made before (by this app, or another app's and pulled).
    if (await db.notes.get(itemId)) return settleOn(parsed, itemId, true);
    // Preserve PIN protection if the target login turned PIN-protected before adoption.
    return { step: 'create', edit: parsed, forcePin: targetWasPin };
  }
  if (carriesVaultEdit(target, parsed, canPinProtect)) return { step: 'settle', target: target.id, record: true };
  // A newer edit of this item ran first (this row waited for its logins key):
  // its values stand, and a login edit adds only the passkeys it carries.
  if (await newerEditApplied(account, target.id, createdAt)) {
    if (parsed.kind === 'loginedit' || parsed.kind === 'logineditplus') {
      return settleOn({
        kind: parsed.kind,
        edit: {
          ...parsed.edit,
          set: {},
          spaceId: undefined,
          setSignIn: undefined,
          setExtraUrls: undefined,
          setExtraUsernames: undefined,
          addExtraUrls: undefined,
          pinned: undefined,
          pinProtected: undefined,
          addFields: undefined,
          setFields: undefined,
          setExpires: undefined,
        },
      }, target.id, true);
    }
    return { step: 'settle', target: target.id, record: true };
  }
  return { step: 'apply', edit: parsed, target: target.id };
}

/** Strip web URL writes from edits targeting an app-bound login so an inbox or
 *  outbox edit cannot lift D10 passkey isolation (vaultEditsAppBound.test.ts). */
function guardAppBoundLoginEdit(
  edit: InboxLoginEdit,
  currentBodyUrl: string,
  trackers: Record<string, unknown> | undefined,
): InboxLoginEdit {
  if (!isAppBoundLogin([currentBodyUrl, ...loginExtrasOf(trackers).extraUrls])) return edit;
  const dropUrl = edit.set.url !== undefined && (
    edit.set.url.trim() !== '' ? !/^android(?:app)?:/i.test(edit.set.url.trim()) : isAndroidAppUrl(currentBodyUrl.trim())
  );
  const keptExtraUrls = edit.setExtraUrls?.filter((u) => {
    const trimmed = u.trim();
    return trimmed !== '' && /^android(?:app)?:/i.test(trimmed);
  });
  const dropExtras = edit.setExtraUrls !== undefined && keptExtraUrls!.length !== edit.setExtraUrls.length;
  if (!dropUrl && !dropExtras) return edit;
  const nextSet = dropUrl ? { ...edit.set } : edit.set;
  if (dropUrl) delete nextSet.url;
  return {
    ...edit,
    set: nextSet,
    ...(dropExtras ? { setExtraUrls: keptExtraUrls!.length ? keptExtraUrls : undefined } : {}),
  };
}

/** Whether a login already holds every value an edit sets. */
export function carriesLoginEdit(
  n: Pick<LocalNote, 'title' | 'body' | 'trackers'> & Partial<Pick<LocalNote, 'starred' | 'pinProtected'>>,
  edit: InboxLoginEdit,
  canPinProtect = false,
): boolean {
  if (edit.spaceId) return false;
  const l = parseLoginBody(n.body);
  edit = guardAppBoundLoginEdit(edit, l.url, n.trackers);
  const { name, ...fields } = edit.set;
  if (name !== undefined && n.title !== name) return false;
  for (const [key, value] of Object.entries(fields) as [keyof typeof fields, string][]) {
    if (l[key] !== value) return false;
  }
  const ids = new Set(l.passkeys.map((p) => p.credentialId));
  if (!edit.addPasskeys.every((p) => ids.has(p.credentialId))) return false;
  const loginExtras = loginExtrasOf(n.trackers);
  const extra = loginExtras.extraUrls;
  if (edit.setExtraUrls !== undefined) {
    const existingWeb = extra.filter((u) => webUrl(u) !== null);
    if (existingWeb.length !== edit.setExtraUrls.length) return false;
    if (existingWeb.some((u, i) => u !== edit.setExtraUrls![i])) return false;
  }
  if (edit.addExtraUrls?.length) {
    const have = new Set(extra);
    if (!edit.addExtraUrls.every((u) => have.has(u))) return false;
  }
  if (edit.setExtraUsernames !== undefined) {
    const existingUsers = loginExtras.extraUsernames ?? [];
    if (existingUsers.length !== edit.setExtraUsernames.length) return false;
    if (existingUsers.some((u, i) => u !== edit.setExtraUsernames![i])) return false;
  }
  if (!hasAddedFields(loginExtras.fields, edit.addFields)) return false;
  if (!hasExactFields(loginExtras.fields, edit.setFields)) return false;
  if (edit.pinned !== undefined && ((n.starred ?? 0) === 1) !== edit.pinned) return false;
  if (edit.pinProtected === true && canPinProtect && (n.pinProtected ?? 0) !== 1) return false;
  if (edit.setExpires !== undefined && storedVaultExpiryDay(n.trackers) !== edit.setExpires) return false;
  if (editedLoginTrackers(n.trackers, edit, l.url) !== n.trackers) return false;
  return true;
}

const fieldEditors = {
  cardedit: { parse: parseCardBody, read: cardExtrasOf, write: withCardExtras },
  sshedit: { parse: parseSshKeyBody, read: sshExtrasOf, write: withSshExtras },
  identityedit: { parse: parseIdentityBody, read: identityExtrasOf, write: withIdentityExtras },
};

function carriesCustomEdit(n: LocalNote, edit: InboxCustomEdit, canPinProtect: boolean): boolean {
  const c = parseCustomBody(n.body);
  const { name, ...fields } = edit.set;
  if (name !== undefined && n.title !== name) return false;
  if (fields.website !== undefined && c.website !== fields.website) return false;
  if (fields.notes !== undefined && c.notes !== fields.notes) return false;
  if (edit.setPreset !== undefined && (c.preset || null) !== edit.setPreset) return false;
  const existing = customExtrasOf(n.trackers).fields;
  const byId = new Map(existing.map((f, idx) => [f.id, { f, idx }] as const));
  if (edit.removeFieldIds?.some((id) => byId.has(id))) return false;
  for (const want of edit.upsertFields ?? []) {
    const hit = byId.get(want.id)?.f;
    if (!hit || hit.label !== want.label || hit.value !== want.value || hit.type !== want.type || (hit.slot ?? undefined) !== (want.slot ?? undefined)) {
      return false;
    }
  }
  if (edit.fieldOrder?.length) {
    let nextIdx = 0;
    for (const id of edit.fieldOrder) {
      const hit = byId.get(id);
      if (!hit) continue;
      if (hit.idx !== nextIdx) return false;
      nextIdx++;
    }
  }
  if (edit.pinned !== undefined && (n.starred === 1) !== edit.pinned) return false;
  if (edit.pinProtected === true && canPinProtect && n.pinProtected !== 1) return false;
  if (edit.setExpires !== undefined && storedVaultExpiryDay(n.trackers) !== edit.setExpires) return false;
  return true;
}

function carriesVaultEdit(n: LocalNote, parsed: ParsedVaultEdit, canPinProtect: boolean): boolean {
  if (parsed.kind === 'loginedit' || parsed.kind === 'logineditplus') return carriesLoginEdit(n, parsed.edit, canPinProtect);
  if (parsed.kind === 'customedit') return carriesCustomEdit(n, parsed.edit, canPinProtect);
  const { parse, read } = fieldEditors[parsed.kind];
  const body = parse(n.body);
  const { edit } = parsed;
  const { name, ...fields } = edit.set;
  if (name !== undefined && n.title !== name) return false;
  for (const [key, value] of Object.entries(fields)) {
    if (Reflect.get(body, key) !== value) return false;
  }
  const existing = read(n.trackers).fields;
  if (!hasAddedFields(existing, edit.addFields)) return false;
  if (!hasExactFields(existing, edit.setFields)) return false;
  if (edit.pinned !== undefined && (n.starred === 1) !== edit.pinned) return false;
  if (edit.pinProtected === true && canPinProtect && n.pinProtected !== 1) return false;
  if (parsed.kind !== 'cardedit' && parsed.edit.setExpires !== undefined && storedVaultExpiryDay(n.trackers) !== parsed.edit.setExpires) return false;
  return true;
}

/** The login body with an edit applied: each set field, and the passkeys
 *  added by credential id, an equal id replaced. Every other key stays. */
export function editedLoginBody(
  body: string,
  edit: InboxLoginEdit,
  trackers?: Record<string, unknown>,
): string {
  const l = parseLoginBody(body);
  const effective = guardAppBoundLoginEdit(edit, l.url, trackers);
  const { name: _name, ...fields } = effective.set;
  const added = new Set(effective.addPasskeys.map((p) => p.credentialId));
  return serializeLoginBody(
    { ...l, ...fields, passkeys: [...l.passkeys.filter((p) => !added.has(p.credentialId)), ...effective.addPasskeys] },
    body,
  );
}

function editedCardBody(body: string, edit: InboxCardEdit): string {
  const c = parseCardBody(body);
  const { name: _name, ...fields } = edit.set;
  return serializeCardBody({ ...c, ...fields }, body);
}

/** Only fields explicitly present in `edit.set` are written: existing privateKey,
 *  passphrase, and notes remain untouched when absent from `edit.set`. */
function editedSshBody(body: string, edit: InboxSshKeyEdit): string {
  const s = parseSshKeyBody(body);
  const { name: _name, ...fields } = edit.set;
  return serializeSshKeyBody({ ...s, ...fields }, body);
}

function editedIdentityBody(body: string, edit: InboxIdentityEdit): string {
  const id = parseIdentityBody(body);
  const { name: _name, ...fields } = edit.set;
  return serializeIdentityBody({ ...id, ...fields }, body);
}

/** Preserves app-only files and unknown body keys while updating only changed fields. */
function editedCustomBody(body: string, edit: InboxCustomEdit): string {
  const c = parseCustomBody(body);
  const { name: _name, ...fields } = edit.set;
  const preset = edit.setPreset !== undefined ? (edit.setPreset ?? '') : c.preset;
  return serializeCustomBody({ ...c, ...fields, preset }, body);
}

/** The trackers map with the login's extra URLs and fields applied.
 *  `setExtraUrls` replaces web URLs but keeps non-web phone app bindings
 *  (`androidapp://`, `android:apk-key-hash:`). A non-web primary body URL that
 *  `edit.set.url` replaces moves into `extraUrls`. When the body URL is empty
 *  or non-web, the replaced `edit.base.url` leaves `extraUrls` unless
 *  `setExtraUrls` is sent. */
export function editedLoginTrackers(
  trackers: Record<string, unknown> | undefined,
  edit: InboxLoginEdit,
  currentBodyUrl?: string,
): Record<string, unknown> | undefined {
  edit = guardAppBoundLoginEdit(edit, currentBodyUrl ?? '', trackers);
  const replacingNonWebPrimary =
    edit.set.url !== undefined &&
    !!currentBodyUrl?.trim() &&
    webUrl(currentBodyUrl) === null &&
    currentBodyUrl.trim() !== edit.set.url;
  const replacingExtraPrimary =
    edit.set.url !== undefined &&
    edit.setExtraUrls === undefined &&
    webUrl(currentBodyUrl ?? '') === null &&
    !!edit.base?.url;
  const expiryChanging = edit.setExpires !== undefined && storedVaultExpiryDay(trackers) !== edit.setExpires;
  if (
    edit.setSignIn === undefined &&
    !replacingNonWebPrimary &&
    !replacingExtraPrimary &&
    edit.setExtraUrls === undefined &&
    edit.setExtraUsernames === undefined &&
    !edit.addExtraUrls?.length &&
    !edit.addFields?.length &&
    edit.setFields === undefined &&
    !expiryChanging
  ) {
    return trackers;
  }
  const prev = loginExtrasOf(trackers);
  let nextUrls: string[];
  if (edit.setExtraUrls !== undefined) {
    const preservedNonWeb = prev.extraUrls.filter((u) => webUrl(u) === null);
    const seen = new Set<string>();
    nextUrls = [];
    for (const u of [...edit.setExtraUrls, ...preservedNonWeb]) {
      if (!seen.has(u)) {
        seen.add(u);
        nextUrls.push(u);
      }
    }
  } else {
    nextUrls = [...prev.extraUrls];
    if (replacingExtraPrimary && edit.base?.url) {
      const baseNorm = webUrl(edit.base.url);
      const dropIdx = nextUrls.findIndex((u) => u === edit.base!.url || (baseNorm !== null && webUrl(u) === baseNorm));
      if (dropIdx >= 0) nextUrls.splice(dropIdx, 1);
    }
  }
  if (replacingNonWebPrimary && currentBodyUrl) {
    const trimmed = currentBodyUrl.trim();
    if (!nextUrls.includes(trimmed)) nextUrls.push(trimmed);
  }
  if (edit.addExtraUrls?.length) {
    const seen = new Set(nextUrls);
    for (const u of edit.addExtraUrls) {
      if (!seen.has(u)) {
        seen.add(u);
        nextUrls.push(u);
      }
    }
  }
  const prevUsers = prev.extraUsernames ?? [];
  const nextUsers = edit.setExtraUsernames !== undefined ? [...edit.setExtraUsernames] : prevUsers;
  const usersUnchanged = nextUsers.length === prevUsers.length && nextUsers.every((u, i) => u === prevUsers[i]);
  const urlsUnchanged = nextUrls.length === prev.extraUrls.length && nextUrls.every((u, i) => u === prev.extraUrls[i]);
  const fieldsUnchanged = edit.setFields !== undefined
    ? hasExactFields(prev.fields, edit.setFields)
    : !edit.addFields?.length;
  const providerChanged = edit.setSignIn !== undefined && edit.setSignIn !== (prev.signIn ?? null);
  if (usersUnchanged && urlsUnchanged && fieldsUnchanged && !providerChanged && !expiryChanging) return trackers;
  const nextFields = edit.setFields !== undefined
    ? mergeSetFields(prev.fields, edit.setFields)
    : [...prev.fields, ...(edit.addFields?.length ? toVaultFields(edit.addFields) : [])];
  let out = (!usersUnchanged || !urlsUnchanged || !fieldsUnchanged || providerChanged)
    ? withLoginExtras(trackers, { extraUsernames: nextUsers, extraUrls: nextUrls, fields: nextFields, ...(providerChanged ? { signIn: edit.setSignIn } : {}) })
    : trackers;
  if (expiryChanging) out = withVaultExpiry(out, { day: edit.setExpires });
  return out;
}

function editedFieldTrackers(
  trackers: Record<string, unknown> | undefined,
  parsed: FieldEdit,
): Record<string, unknown> | undefined {
  const { read, write } = fieldEditors[parsed.kind];
  const { setFields, addFields } = parsed.edit;
  const setExpires = parsed.kind === 'cardedit' ? undefined : parsed.edit.setExpires;
  const expiryChanging = setExpires !== undefined && storedVaultExpiryDay(trackers) !== setExpires;
  let out = trackers;
  if (setFields !== undefined) {
    const { fields } = read(trackers);
    if (!hasExactFields(fields, setFields)) {
      out = write(trackers, { fields: mergeSetFields(fields, setFields) });
    }
  } else if (addFields?.length) {
    out = write(trackers, { fields: [...read(trackers).fields, ...toVaultFields(addFields)] });
  }
  if (expiryChanging) out = withVaultExpiry(out, { day: setExpires });
  return out;
}

/** Merge Custom item field deltas by stable ID so concurrent edits to distinct rows survive. */
function mergeCustomEditFields(existing: readonly LoginField[], edit: InboxCustomEdit): LoginField[] {
  const removed = new Set(edit.removeFieldIds ?? []);
  const upserts = new Map((edit.upsertFields ?? []).map((f) => [f.id, f] as const));
  const seen = new Set<string>();
  let next: LoginField[] = [];
  for (const field of existing) {
    if (removed.has(field.id)) continue;
    const replacement = upserts.get(field.id);
    if (replacement) {
      next.push({
        id: replacement.id,
        label: replacement.label,
        value: replacement.value,
        type: replacement.type,
        ...(replacement.slot ? { slot: replacement.slot } : {}),
      });
      seen.add(field.id);
    } else {
      next.push(field);
    }
  }
  for (const field of edit.upsertFields ?? []) {
    if (seen.has(field.id) || removed.has(field.id)) continue;
    next.push({
      id: field.id,
      label: field.label,
      value: field.value,
      type: field.type,
      ...(field.slot ? { slot: field.slot } : {}),
    });
  }
  if (edit.fieldOrder?.length) {
    const orderIdx = new Map(edit.fieldOrder.map((id, i) => [id, i]));
    const ordered = next
      .filter((f) => orderIdx.has(f.id))
      .sort((a, b) => orderIdx.get(a.id)! - orderIdx.get(b.id)!);
    const rest = next.filter((f) => !orderIdx.has(f.id));
    next = [...ordered, ...rest];
  }
  return next;
}

function editedCustomTrackers(
  trackers: Record<string, unknown> | undefined,
  edit: InboxCustomEdit,
): Record<string, unknown> | undefined {
  const expiryChanging = edit.setExpires !== undefined && storedVaultExpiryDay(trackers) !== edit.setExpires;
  const hasFieldEdits = Boolean(edit.upsertFields?.length || edit.removeFieldIds?.length || edit.fieldOrder?.length);
  if (!hasFieldEdits && !expiryChanging) return trackers;
  let out = trackers;
  if (hasFieldEdits) {
    const prev = customExtrasOf(out).fields;
    const next = mergeCustomEditFields(prev, edit);
    const same =
      prev.length === next.length &&
      prev.every((p, i) => {
        const q = next[i]!;
        return p.id === q.id && p.label === q.label && p.value === q.value && p.type === q.type && (p.slot ?? undefined) === (q.slot ?? undefined);
      });
    if (!same) out = withCustomExtras(out, { fields: next });
  }
  if (expiryChanging) out = withVaultExpiry(out, { day: edit.setExpires });
  return out;
}

export async function recordApplied(id: string, account: string, item: string, now: number, rowAt?: string): Promise<void> {
  await db.appliedInbox.put({ id, account, item, at: new Date(now).toISOString(), ...(rowAt ? { rowAt } : {}) });
}

function buildEditPatch(
  current: LocalNote,
  parsed: ParsedVaultEdit,
  canPinProtect: boolean,
): { title?: string; body?: string; trackers?: Record<string, unknown>; starred?: number; pinProtected?: number } | null {
  if (!editableVaultItem(current, expectedNoteType(parsed.kind))) return null;
  const body =
    parsed.kind === 'loginedit' || parsed.kind === 'logineditplus'
      ? editedLoginBody(current.body, parsed.edit, current.trackers)
      : parsed.kind === 'cardedit'
        ? editedCardBody(current.body, parsed.edit)
        : parsed.kind === 'identityedit'
          ? editedIdentityBody(current.body, parsed.edit)
          : parsed.kind === 'customedit'
            ? editedCustomBody(current.body, parsed.edit)
            : editedSshBody(current.body, parsed.edit);
  const title = parsed.edit.set.name ?? current.title;
  const trackers =
    parsed.kind === 'loginedit' || parsed.kind === 'logineditplus'
      ? editedLoginTrackers(current.trackers, parsed.edit, parseLoginBody(current.body).url)
      : parsed.kind === 'customedit'
        ? editedCustomTrackers(current.trackers, parsed.edit)
        : editedFieldTrackers(current.trackers, parsed);
  const nextStarred = parsed.edit.pinned !== undefined ? (parsed.edit.pinned ? 1 : 0) : current.starred;
  // One-way only: extension edits may enable PIN protection when a PIN exists, never clear it.
  const nextPin = parsed.edit.pinProtected === true && canPinProtect ? 1 : current.pinProtected;
  const changed =
    body !== current.body ||
    title !== current.title ||
    trackers !== current.trackers ||
    nextStarred !== current.starred ||
    nextPin !== current.pinProtected;
  if (!changed) return null;
  return {
    ...(body !== current.body ? { body } : {}),
    ...(title !== current.title ? { title } : {}),
    ...(trackers !== current.trackers ? { trackers } : {}),
    ...(nextStarred !== current.starred ? { starred: nextStarred } : {}),
    ...(nextPin !== current.pinProtected ? { pinProtected: nextPin } : {}),
  };
}

export async function runEdit(
  plan: EditPlan,
  rowId: string,
  itemId: string,
  claimed: boolean,
  deps: AdoptDeps,
  rowAt?: string,
): Promise<'settle' | 'created' | 'applied' | 'wait'> {
  const now = deps.now?.() ?? Date.now();
  const canPinProtect = deps.hasPin ? deps.hasPin() : hasPin();
  if (plan.step === 'wait') return 'wait';
  if (plan.step === 'drop') return 'settle';
  if (plan.step === 'settle') {
    if (plan.record && deps.isCurrent()) await recordApplied(rowId, deps.pubkey, plan.target, now, rowAt);
    const n = await db.notes.get(plan.target);
    // An item purged from this device has nothing left to push.
    return !n || onServer(n) ? 'settle' : 'wait';
  }
  if (!claimed || !deps.isCurrent()) return 'wait';
  if (plan.step === 'apply') {
    const parsed = plan.edit;
    // The item as it is goes into the replaced copies first, so its History
    // window offers it back: an edit can replace a password, card, or SSH key.
    const before = await db.notes.get(plan.target);
    if (before && buildEditPatch(before, parsed, canPinProtect)) {
      await keepCurrentText(before, now);
    }
    // The patch is built from the row inside the write's own transaction, so
    // an edit landing meanwhile is not written over.
    const move = 'spaceId' in parsed.edit && parsed.edit.spaceId;
    const spaces = move ? await import('../security/autofillSpaces') : undefined;
    if (!deps.isCurrent()) return 'wait';
    const folderId = move && spaces ? spaces.loginDestination(move, !!deps.foldersUnlocked?.()) : undefined;
    if (folderId === false || !deps.isCurrent()) return 'wait';
    const written = await updateNoteFrom(plan.target, current => {
      if (!deps.isCurrent() || !editableVaultItem(current, expectedNoteType(parsed.kind))) return null;
      const patch = buildEditPatch(current, parsed, canPinProtect);
      return folderId === undefined ? patch : { ...patch, folderId };
    });
    if (!written) return 'wait';
    await recordApplied(rowId, deps.pubkey, plan.target, now, rowAt);
    return 'applied';
  }
  const { edit } = plan.edit;
  // When copying pinProtected from a target that is already behind PIN, preserve it
  // even if PIN settings have not finished syncing to this device yet.
  const wantPin = plan.forcePin === true || (edit.pinProtected === true && canPinProtect);
  const wantStar = edit.pinned === true;
  const base = edit.base ?? { name: '', username: '', url: '' };
  const body = editedLoginBody(
    serializeLoginBody({ url: base.url, username: base.username, password: '', totp: '', notes: '' }),
    edit,
  );
  const l = parseLoginBody(body);
  const title = edit.set.name ?? base.name;
  const trackers = editedLoginTrackers(undefined, edit);
  await createNote(title || l.url || l.username || edit.addPasskeys[0]?.rpId || '', body, [], wantStar, 'login', null, {
    id: itemId,
    counted: false,
    pinProtected: wantPin,
    trackers,
  });
  await recordApplied(rowId, deps.pubkey, itemId, now, rowAt);
  return 'created';
}
