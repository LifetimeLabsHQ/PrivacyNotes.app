/**
 * The rows the Move In and Move Back of ownStorageNotesMove.ts read, and the
 * checks that a row or an object opens on this device and is bound to its row.
 * Pure: no state, the key is always a parameter.
 */
import { NOTE_BIND_REQUIRED_FROM, base64ToBytes, checkNoteBind, decryptNote } from '@notes/shared';
import { currentKeyEpoch, epochOf, openWithRing, openWithRingAt } from './keyRing';
import { historyObject, versionObject } from './ownStorageNotes';

export const PAGE = 200;
export const AT_ONCE = 4;

export type NoteMoveRow = {
  id: string;
  ciphertext: string | null;
  nonce: string;
  key_epoch?: number;
  updated_at: string;
  changed_at: string;
  in_storage?: boolean;
};

export type VerMoveRow = {
  id: string;
  note_id: string;
  ciphertext: string | null;
  nonce: string;
  key_epoch?: number;
  created_at?: string;
  in_storage?: boolean;
};

export type SettingsMoveRow = {
  user_pubkey: string;
  ciphertext: string;
  nonce: string;
  updated_at: string;
  key_epoch?: number;
};

export function b64BytesOf(rawLen: number): number {
  return 4 * Math.ceil(rawLen / 3);
}

/** Open a note payload and reject any payload bound to another row (`moved`). */
export function openVerifiedNote(
  ctBytes: Uint8Array,
  row: Pick<NoteMoveRow, 'id' | 'nonce' | 'key_epoch' | 'updated_at' | 'changed_at'>,
  encryptionKey: Uint8Array,
): 'current' | 'refresh' | false {
  try {
    const nonce = base64ToBytes(row.nonce);
    const declared = epochOf(row.key_epoch);
    if (!Number.isFinite(declared)) return false;
    const { value: dec, epoch } = openWithRingAt('sync', encryptionKey, (k) => decryptNote(ctBytes, nonce, k), declared, Date.parse(row.changed_at));
    if (declared > currentKeyEpoch()) return false;
    const bind = checkNoteBind(dec.bind, { id: row.id, kind: 'note', updatedAt: row.updated_at }, row.changed_at);
    if (bind === 'moved') return false;
    if (epoch !== currentKeyEpoch() || declared !== epoch || (bind === 'legacy' && NOTE_BIND_REQUIRED_FROM !== null)) return 'refresh';
    return 'current';
  } catch {
    return false;
  }
}

/** Open a note_versions payload and reject any payload bound to another note (`moved`). */
export function openVerifiedVersion(
  ctBytes: Uint8Array,
  row: Pick<VerMoveRow, 'note_id' | 'nonce' | 'key_epoch' | 'created_at'>,
  encryptionKey: Uint8Array,
): boolean {
  try {
    const nonce = base64ToBytes(row.nonce);
    const dec = openWithRing('sync', encryptionKey, (k) => decryptNote(ctBytes, nonce, k), epochOf(row.key_epoch), row.created_at ? Date.parse(row.created_at) : undefined);
    return checkNoteBind(dec.bind, { id: row.note_id, kind: 'version' }, undefined, null) !== 'moved';
  } catch {
    return false;
  }
}

/** Whether a row the move in would take opens on this device: its ciphertext, its name and its binding. */
export function noteRowOpens(row: NoteMoveRow, encryptionKey: Uint8Array): { bytes: Uint8Array; opened: 'current' | 'refresh' } | null {
  if (!row.ciphertext || !versionObject(row.id, row.nonce)) return null;
  try {
    const ctBytes = base64ToBytes(row.ciphertext);
    const opened = openVerifiedNote(ctBytes, row, encryptionKey);
    return opened ? { bytes: ctBytes, opened } : null;
  } catch {
    return null;
  }
}

export function versionRowOpens(row: VerMoveRow, encryptionKey: Uint8Array): Uint8Array | null {
  if (!row.ciphertext || !historyObject(row.id, row.nonce)) return null;
  try {
    const ctBytes = base64ToBytes(row.ciphertext);
    return openVerifiedVersion(ctBytes, row, encryptionKey) ? ctBytes : null;
  } catch {
    return null;
  }
}
