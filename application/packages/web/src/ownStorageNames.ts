/**
 * Step 3's object and folder keys under an account's folder,
 * as the native command builds them (src-tauri/src/own_storage/names.rs): `n/` and `h/` split by
 * the id's first two characters, `s/` and `i/` flat, nonce in lowercase hex. Both read the vectors
 * in src-tauri/tests/fixtures/own_storage_names.json, so the web dev build names objects like the apps.
 */
import { HEX32_KEY, UUID_SHAPE } from '@notes/shared';
import type { StorageFolder, StorageObject } from './ownStorageNative';

const NONCE = /^[0-9a-f]{48}$/;
const SHARD = /^[0-9a-f]{2}$/;
const LETTER = { notes: 'n', history: 'h', settings: 's', lists: 'i' } as const;

/** A nonce as a name carries it: 24 bytes in lowercase hex. */
export function isNonceHex(s: string): boolean {
  return NONCE.test(s);
}

/** The shard of a note or history id: its first two characters. */
export function shardOf(id: string): string {
  return id.slice(0, 2);
}

function refuse(): never {
  throw new Error('bad-name');
}

/** The key of a step 3 object; throws `bad-name` for anything but the shapes of 8.3. */
export function objectKey(account: string, object: StorageObject): string {
  if (typeof account !== 'string' || !HEX32_KEY.test(account)) refuse();
  if (!isNonceHex(object.nonce)) refuse();
  switch (object.kind) {
    case 'note':
    case 'history':
      if (!UUID_SHAPE.test(object.id)) refuse();
      return `${account}/${object.kind === 'note' ? 'n' : 'h'}/${shardOf(object.id)}/${object.id}.${object.nonce}`;
    case 'settings':
      return `${account}/s/${object.nonce}`;
    case 'list':
      return `${account}/i/${object.nonce}`;
    default:
      return refuse();
  }
}

/** The key of a step 3 folder, ending in `/`; a shard only for notes and history. */
export function folderKey(account: string, folder: StorageFolder): string {
  if (typeof account !== 'string' || !HEX32_KEY.test(account)) refuse();
  if (!Object.hasOwn(LETTER, folder.kind)) refuse();
  const letter = LETTER[folder.kind];
  if (!('shard' in folder) || folder.shard === undefined) return `${account}/${letter}/`;
  if ((folder.kind !== 'notes' && folder.kind !== 'history') || !SHARD.test(folder.shard)) refuse();
  return `${account}/${letter}/${folder.shard}/`;
}

/**
 * Parse a relative step 3 object name (`n/<ab>/<uuid>.<48hex>`, `h/<ab>/<uuid>.<48hex>`,
 * `s/<48hex>`, `i/<48hex>`) strictly checking UUID shape, 48-char lowercase hex nonce,
 * and `ab === shardOf(id)`. Returns null for any other shape.
 */
export function parseObjectName(relative: string): StorageObject | null {
  const parts = relative.split('/');
  if (parts.length === 3) {
    const [first, shard, file] = parts;
    if (first !== 'n' && first !== 'h') return null;
    const dot = file!.split('.');
    if (dot.length !== 2) return null;
    const [id, nonce] = dot;
    if (!UUID_SHAPE.test(id!) || !isNonceHex(nonce!) || shard !== shardOf(id!)) return null;
    return { kind: first === 'n' ? 'note' : 'history', id: id!, nonce: nonce! };
  }
  if (parts.length === 2) {
    const [first, nonce] = parts;
    if ((first !== 's' && first !== 'i') || !isNonceHex(nonce!)) return null;
    return { kind: first === 's' ? 'settings' : 'list', nonce: nonce! };
  }
  return null;
}
