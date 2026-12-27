/**
 * The keys of the account's earlier phrases (sync, local at rest, inbox) by
 * epoch, opened in memory, so older rows, local data and backups still open
 * after a phrase change. Current keys live in the auth state and localKey.ts.
 */
import { onLocalDataKeyCleared, onLocalDataKeyReplaced } from './localKey';

export type KeyKind = 'sync' | 'local' | 'inbox';
export type EpochKeys = Record<KeyKind, Uint8Array>;

let current = 1;
let ringOwner: string | null = null;
const ring = new Map<number, EpochKeys>();
// The highest epoch a record showed this device: a server row, or a local
// record another tab wrote. Above `current`, the account changed its phrase
// after this device took its keys (section 7).
let seenEpoch = 1;
// When the account's current epoch began, on the server's clock (ms); null
// while this device does not know it.
let rotatedAt: number | null = null;
const epochListeners = new Set<() => void>();

/** A record names an epoch this device holds no key for, and no key it
 *  holds opened it. The record is kept, never deleted. */
export class KeyEpochUnknown extends Error {
  constructor(readonly epoch: number) {
    super(`no key of epoch ${epoch} on this device`);
    this.name = 'KeyEpochUnknown';
  }
}

/** A record's epoch marker as a number. No marker is epoch 1, the first
 *  phrase. A marker that is not a whole number from 1 names no epoch this
 *  device can hold (NaN). */
export function epochOf(marker: unknown): number {
  if (marker === undefined || marker === null) return 1;
  return typeof marker === 'number' && Number.isSafeInteger(marker) && marker >= 1 ? marker : NaN;
}

/** The epoch of this device's current keys. */
export function currentKeyEpoch(): number {
  return current;
}

/** The marker a writer puts on a record sealed under the current keys: none
 *  for epoch 1, so an unchanged account's records carry no marker. */
export function epochMarker(): { e?: number } {
  return current === 1 ? {} : { e: current };
}

/** The `key_epoch` column a server write under the current keys carries:
 *  none for epoch 1, so every row of an unchanged account is written as
 *  before and the column keeps its default. */
export function keyEpochColumn(epoch = current): { key_epoch?: number } {
  return epoch === 1 ? {} : { key_epoch: epoch };
}

/** Whether this device holds the keys of an epoch. */
export function holdsEpoch(epoch: number): boolean {
  return epoch === current || ring.has(epoch);
}

/** A record named this epoch. */
export function noteAccountEpoch(epoch: number): void {
  if (Number.isSafeInteger(epoch) && epoch > seenEpoch) seenEpoch = epoch;
}

/** The account's epoch as far as this device knows. */
export function accountKeyEpoch(): number {
  return Math.max(current, seenEpoch);
}

/**
 * True when this device holds a key for every epoch the account has had, as
 * far as it knows. Only then can a record that carries no marker and opens
 * under none of them be called damaged. Otherwise it can be sealed to a key
 * this device has not received yet, and it waits.
 */
export function holdsEveryEpoch(): boolean {
  if (seenEpoch > current) return false;
  for (let e = 1; e < current; e++) if (!ring.has(e)) return false;
  return true;
}

/**
 * Copies of every earlier epoch's keys this device holds, for the phrase
 * change, which seals them with the current epoch's into the next ring. The
 * caller zeroes them.
 */
export function ringKeyCopies(expectedOwner: string): Map<number, EpochKeys> | null;
export function ringKeyCopies(): Map<number, EpochKeys>;
export function ringKeyCopies(expectedOwner?: string): Map<number, EpochKeys> | null {
  if (expectedOwner !== undefined && ringOwner !== null && ringOwner !== expectedOwner) return null;
  const out = new Map<number, EpochKeys>();
  for (const [e, keys] of ring) out.set(e, { sync: new Uint8Array(keys.sync), local: new Uint8Array(keys.local), inbox: new Uint8Array(keys.inbox) });
  return out;
}

/** True when `key` is a key of an earlier epoch this device holds. The
 *  background pass refuses to treat such a key as the current one. */
export function isRingKey(kind: KeyKind, key: Uint8Array): boolean {
  for (const keys of ring.values()) {
    const k = keys[kind];
    if (k.length === key.length && k.every((b, i) => b === key[i])) return true;
  }
  return false;
}

/** Runs when the epoch of the current keys changes: a cache keyed by the
 *  account id alone holds a key of the old epoch then. */
export function onKeyEpochChange(cb: () => void): void {
  epochListeners.add(cb);
}

function zeroRing(): void {
  for (const keys of ring.values()) for (const key of Object.values(keys)) key.fill(0);
  ring.clear();
}

function setEpoch(epoch: number): void {
  const changed = epoch !== current;
  current = epoch;
  if (changed) for (const cb of epochListeners) cb();
}

/**
 * The server's time of the account's last phrase change (ms), from
 * `account_key_ring`: from then on no ring key opens a record that names when
 * the server changed it. A time that does not parse leaves the one known.
 */
export function noteKeyRingRotatedAt(at: number | null | undefined): void {
  if (typeof at === 'number' && Number.isFinite(at)) rotatedAt = at;
}

/** The time noteKeyRingRotatedAt took, or null. */
export function keyRingRotatedAt(): number | null {
  return rotatedAt;
}

/**
 * Install the opened ring and the epoch of the current keys. The ring holds
 * earlier epochs only; each key is copied in, and every key held before is
 * zeroed. `at`: when the current epoch began, when the caller knows it.
 */
export function installKeyRing(epoch: number, entries: ReadonlyMap<number, EpochKeys>, at?: number | null, owner: string | null = null): void {
  if (!Number.isSafeInteger(epoch) || epoch < 1) throw new Error('a key epoch is a whole number from 1');
  for (const e of entries.keys()) {
    if (!Number.isSafeInteger(e) || e < 1 || e >= epoch) throw new Error('a key ring holds earlier epochs only');
  }
  zeroRing();
  ringOwner = owner;
  if (epoch !== current) rotatedAt = null;
  for (const [e, keys] of entries) {
    ring.set(e, { sync: new Uint8Array(keys.sync), local: new Uint8Array(keys.local), inbox: new Uint8Array(keys.inbox) });
  }
  setEpoch(epoch);
  noteKeyRingRotatedAt(at);
}

/** Forget the ring and every epoch this device has seen. */
export function clearKeyRing(): void {
  zeroRing();
  ringOwner = null;
  seenEpoch = 1;
  rotatedAt = null;
  setEpoch(1);
}
// A different local key starts with no ring, so the next sign-in never
// inherits the last one's. So whoever installs a ring registers the local key
// first, then installs the ring before any reader runs: until then this
// device reads as epoch 1 with every key held.
onLocalDataKeyCleared(clearKeyRing);
onLocalDataKeyReplaced(clearKeyRing);

/** The epochs to try, in reading order. */
function readingOrder(declared: number | undefined): number[] {
  const out: number[] = [];
  if (declared !== undefined && holdsEpoch(declared)) out.push(declared);
  if (!out.includes(current)) out.push(current);
  for (const e of [...ring.keys()].sort((a, b) => b - a)) if (!out.includes(e)) out.push(e);
  return out;
}

/**
 * Open a record with the keys this device holds, in reading order. A ring key
 * reaches `open` as a copy zeroed afterwards, so `open` must finish with it
 * before it returns. Throws KeyEpochUnknown when the record names an epoch not
 * held and no key opened it (the record is kept), else the current key's error.
 */
export function openWithRing<T>(kind: KeyKind, currentKey: Uint8Array, open: (key: Uint8Array) => T, declared?: number, writtenAt?: number): T {
  return openWithRingAt(kind, currentKey, open, declared, writtenAt).value;
}

/**
 * openWithRing, and the epoch that opened it. `writtenAt` (ms, server clock):
 * a record changed after the last phrase change gets no ring key; only the
 * replaced phrase's holder wrote it, and every device would trust it.
 */
export function openWithRingAt<T>(kind: KeyKind, currentKey: Uint8Array, open: (key: Uint8Array) => T, declared?: number, writtenAt?: number): { value: T; epoch: number } {
  if (declared !== undefined && declared > current) noteAccountEpoch(declared);
  const ringClosed = writtenAt !== undefined && Number.isFinite(writtenAt) && rotatedAt !== null && writtenAt > rotatedAt;
  let currentErr: unknown;
  for (const e of readingOrder(declared)) {
    if (e === current) {
      try {
        return { value: open(currentKey), epoch: e };
      } catch (err) {
        currentErr = err;
      }
      continue;
    }
    if (ringClosed) continue;
    const copy = new Uint8Array(ring.get(e)![kind]);
    try {
      return { value: open(copy), epoch: e };
    } catch {
      /* the next key */
    } finally {
      copy.fill(0);
    }
  }
  if (declared !== undefined && !holdsEpoch(declared)) throw new KeyEpochUnknown(declared);
  throw currentErr;
}
