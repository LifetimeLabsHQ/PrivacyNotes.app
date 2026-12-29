import { hkdf } from '@noble/hashes/hkdf.js';
import { sha256 } from '@noble/hashes/sha2.js';
import { concatBytes } from '@noble/hashes/utils.js';
import { HEX32_KEY, UUID_SHAPE, base64ToBytes, bytesToBase64, decryptJsonAad, encryptBytesAad } from '../crypto.js';
import { parseCopyEntry, type LoginCopyEntry } from './copyEntries.js';
import { padInboxJson } from './inboxCrypto.js';
import { hashHex } from './pairing.js';
import type { AutofillSpace } from './payloads.js';

export interface SpaceGrant {
  spaceId: string;
  deviceId: string;
  tokenId: string;
  tag: string;
  rosterRevision: number;
  keyVersion: number;
  grantId: string;
  copyId: string;
}
export interface SpaceCopyRow extends SpaceGrant { payload: string }
export interface BrowserSpaceCopy { space: AutofillSpace; items: LoginCopyEntry[]; writeKey: string }
const utf8 = new TextEncoder();

export function validSpaceGrant(g: SpaceGrant): boolean {
  return !!g && [g.spaceId, g.tokenId, g.grantId, g.copyId].every(id => typeof id === 'string' && UUID_SHAPE.test(id)) &&
    typeof g.deviceId === 'string' && HEX32_KEY.test(g.deviceId) && typeof g.tag === 'string' && /^[0-9a-f]{32}$/.test(g.tag) &&
    [g.rosterRevision, g.keyVersion].every(n => Number.isSafeInteger(n) && n > 0);
}

// A refresh changes copyId. Existing requests survive a refresh, never a new
// grant, a membership change or a key rotation.
function scope(account: string, g: SpaceGrant) {
  if (!HEX32_KEY.test(account) || !validSpaceGrant(g)) throw new Error('Invalid Space grant');
  return [account, g.spaceId, g.deviceId, g.tokenId, g.tag, g.grantId, g.rosterRevision, g.keyVersion].join(':');
}

// P alone is shared across browsers. Kext alone is available while locked.
function copyKey(p: Uint8Array, kext: Uint8Array): Uint8Array {
  if (p.length !== 32 || kext.length !== 32) throw new Error('Invalid browser key');
  return hkdf(sha256, p, kext, utf8.encode('pn-extension-space-copy-v1'), 32);
}

// Other devices can open the signed account inbox. Only the approving device
// and a browser that opened this grant's copy can read the enclosed password.
export function spaceWriteKey(deviceSecret: Uint8Array, account: string, grant: SpaceGrant) {
  if (deviceSecret.length !== 32) throw new Error('Invalid device key');
  return hkdf(sha256, deviceSecret, undefined, utf8.encode('pn-extension-space-write-v1:' + scope(account, grant)), 32);
}

function seal(value: unknown, key: Uint8Array, aad: string) {
  try {
    const { nonce, ciphertext } = encryptBytesAad(padInboxJson(value), key, aad);
    return bytesToBase64(concatBytes(nonce, ciphertext));
  } finally {
    key.fill(0);
  }
}

function open<T>(payload: string, key: Uint8Array, aad: string) {
  try {
    const bytes = base64ToBytes(payload);
    return decryptJsonAad<T>(bytes.subarray(24), bytes.subarray(0, 24), key, aad);
  } finally {
    key.fill(0);
  }
}

export function sealSpaceCopy(grant: SpaceGrant, copy: BrowserSpaceCopy, account: string, p: Uint8Array, kext: Uint8Array): SpaceCopyRow {
  const aad = 'pn-space-copy-v1:' + scope(account, grant) + ':' + grant.copyId;
  return { ...grant, payload: seal(copy, copyKey(p, kext), aad) };
}

export function openSpaceCopy(
  row: SpaceCopyRow, account: string, tokenId: string, tag: string, p: Uint8Array, kext: Uint8Array,
): BrowserSpaceCopy | null {
  try {
    if (!row || row.tokenId !== tokenId || row.tag !== tag || typeof row.payload !== 'string' || row.payload.length > 1048576) return null;
    const aad = 'pn-space-copy-v1:' + scope(account, row) + ':' + row.copyId;
    const { space, items, writeKey } = open<BrowserSpaceCopy>(row.payload, copyKey(p, kext), aad);
    const id = 'shared:' + row.spaceId;
    if (space.id !== id || space.shared !== true || typeof space.name !== 'string' || !space.name.trim() ||
        !Array.isArray(items) || typeof writeKey !== 'string' || base64ToBytes(writeKey).length !== 32) return null;
    const seen = new Set<string>();
    const logins: LoginCopyEntry[] = [];
    for (const item of items) {
      const entry = parseCopyEntry({ ...item, spaceId: undefined });
      if (item.spaceId !== id || entry?.kind !== 'login' || !entry.item.startsWith(id + ':') ||
          !UUID_SHAPE.test(entry.item.slice(id.length + 1)) || seen.has(entry.item) || !entry.password) return null;
      seen.add(entry.item);
      const { v, kind, name, username, password, urls, pinned, moveRestricted } = entry;
      logins.push({ v, kind, item: entry.item, spaceId: id, name, username, password, urls, pinned, moveRestricted,
        totp: '', notesOmitted: true, fieldsOmitted: true });
    }
    return { space: { id, shared: true, name: space.name }, items: logins, writeKey };
  } catch {
    return null;
  }
}

type Source = Pick<LoginCopyEntry, 'item' | 'spaceId' | 'name' | 'pinned' | 'username' | 'password' | 'urls'>;
export function spaceLoginFingerprint(e: Source): string {
  return hashHex(utf8.encode(JSON.stringify([e.item, e.spaceId ?? 'personal', e.name, e.pinned, e.username, e.password, e.urls])));
}

export function makeSpaceRequest(
  row: SpaceCopyRow, copy: BrowserSpaceCopy, account: string, id: string,
  kind: 'login' | 'loginedit', request: object, source?: LoginCopyEntry,
): Uint8Array {
  const { payload: _payload, ...grant } = row;
  const aad = 'pn-space-request-v1:' + scope(account, grant) + ':' + id;
  const inner = { kind, request, issued: Date.now(), source: source && spaceLoginFingerprint(source) };
  return padInboxJson({ grant, payload: seal(inner, base64ToBytes(copy.writeKey), aad) });
}

interface SpaceRequest {
  kind: 'login' | 'loginedit';
  issued: number;
  request: Record<string, unknown>;
  source?: string;
}

// The picker cannot edit data it never received. Explicit notes and TOTP
// are allowed only on a new login, where the sharing prompt includes them.
export function spaceRequestFieldsAllowed(kind: 'login' | 'loginedit', request: object): boolean {
  const fields = kind === 'login'
    ? ['spaceId', 'name', 'url', 'username', 'password', 'pinned', 'extraUrls', 'notes', 'totp']
    : ['spaceId', 'item', 'base', 'set', 'addPasskeys', 'setExtraUrls', 'pinned'];
  if (Object.keys(request).some(k => !fields.includes(k))) return false;
  if (kind === 'login') return true;
  const { base, set } = request as { base?: object; set?: object };
  return !!base && !!set && Object.keys(base).every(k => ['name', 'username', 'url'].includes(k)) &&
    Object.keys(set).every(k => ['name', 'username', 'url', 'password'].includes(k));
}

export function openSpaceRequest(
  row: SpaceCopyRow, deviceSecret: Uint8Array, account: string, id: string,
): SpaceRequest | null {
  try {
    const aad = 'pn-space-request-v1:' + scope(account, row) + ':' + id;
    const req = open<SpaceRequest>(row.payload, spaceWriteKey(deviceSecret, account, row), aad);
    if (!Number.isSafeInteger(req.issued) || !req.request || typeof req.request !== 'object' ||
        !(req.kind === 'login' ? req.source === undefined : req.kind === 'loginedit' && !!req.source && HEX32_KEY.test(req.source))) return null;
    return spaceRequestFieldsAllowed(req.kind, req.request) ? req : null;
  } catch {
    return null;
  }
}
