// A roster establishes membership. A device grant binds a secondary device
// and box key to a Space and authorized sponsor, without elevating its role.
// Keep curves off the boot path via the separate @notes/shared/collab entry.

import { x25519 } from '@noble/curves/ed25519.js';
import { xchacha20poly1305 } from '@noble/ciphers/chacha.js';
import * as ed from '@noble/ed25519';
import { hkdf } from '@noble/hashes/hkdf.js';
import { sha256 } from '@noble/hashes/sha2.js';
import { randomBytes } from '@noble/hashes/utils.js';
import { base64ToBytes, bytesToBase64, bytesToHex, hexToBytes, HEX32_KEY } from './crypto.js';
import { BIP39_WORDS } from './wordlist.js';

const utf8 = new TextEncoder();

export const COLLAB_PROTOCOL_VERSION = 1;
const KEY_BYTES = 32;
const NONCE_BYTES = 24;
const SIG_BYTES = 64;

/** Per-installation signing (Ed25519) + key-agreement (X25519) identity. */
export interface CollabDeviceIdentity {
  /** Lowercase 64-hex Ed25519 public key uniquely naming this device. */
  deviceId: string;
  signSecret: Uint8Array;
  signPublic: Uint8Array;
  boxSecret: Uint8Array;
  boxPublic: Uint8Array;
  boxPublicHex: string;
}

export type CollabRole = 'owner' | 'backup' | 'member';

export interface CollabRosterMember {
  deviceId: string;
  boxPublicHex: string;
  label: string;
  role: CollabRole;
}

export interface CollabRosterPayload {
  v: 1;
  spaceId: string;
  revision: number;
  keyVersion: number;
  ownerDeviceId: string;
  members: CollabRosterMember[];
}

export interface SignedCollabRoster {
  payload: CollabRosterPayload;
  signerDeviceId: string;
  signature: string;
}

export interface WrappedSpaceKey {
  v: 1;
  spaceId: string;
  keyVersion: number;
  senderDeviceId: string;
  recipientDeviceId: string;
  recipientBoxHex: string;
  ephemeralBoxHex: string;
  nonce: string;
  ciphertext: string;
  signature: string;
}

export type CollabMessageKind = 'snapshot' | 'update' | 'ephemeral';

export type CollabWriteReceipt =
  | { type: 'ack'; msgId: string; kind: 'update' | 'snapshot'; seq: number }
  | { type: 'reject'; msgId: string; reason: string };

export interface CollabWireEnvelope {
  // Relay compaction metadata. The signed v1 message and existing ciphertext stay interoperable.
  throughSeq?: number;
  baseSnapshotId?: string | null;
  v: 1;
  kind: CollabMessageKind;
  spaceId: string;
  docId: string;
  keyVersion: number;
  snapshotId: string;
  msgId: string;
  authorDeviceId: string;
  nonce: string;
  ciphertext: string;
  signature: string;
}

/** Length-prefixed byte concat so field boundaries are unambiguous. */
function packFrames(parts: readonly Uint8Array[]): Uint8Array {
  let total = 0;
  for (const p of parts) total += 4 + p.length;
  const out = new Uint8Array(total);
  const view = new DataView(out.buffer);
  let offset = 0;
  for (const p of parts) {
    view.setUint32(offset, p.length, false);
    offset += 4;
    out.set(p, offset);
    offset += p.length;
  }
  return out;
}

function packStrings(parts: readonly string[]): Uint8Array {
  return packFrames(parts.map((s) => utf8.encode(s)));
}

function assertPositiveInt(n: number, name: string): void {
  if (!Number.isSafeInteger(n) || n < 1) {
    throw new Error(`${name} must be a positive integer`);
  }
}

function assertKey32(bytes: Uint8Array, name: string): void {
  if (bytes.length !== KEY_BYTES) {
    throw new Error(`${name} must be ${KEY_BYTES} bytes`);
  }
}

/** Generate a fresh random 32-byte symmetric Space key. */
export function generateSpaceKey(): Uint8Array {
  return randomBytes(KEY_BYTES);
}

function assertLiveSyncKey(syncKey: Uint8Array): void {
  assertKey32(syncKey, 'syncKey');
  let nonZero = 0;
  for (let i = 0; i < syncKey.length; i++) nonZero |= syncKey[i]!;
  if (nonZero === 0) throw new Error('syncKey required');
}

const VAULT_COLLAB_SIGN_INFO = utf8.encode('privacynotes-collab-sign-v1');
const VAULT_COLLAB_BOX_INFO = utf8.encode('privacynotes-collab-box-v1');
const VAULT_COLLAB_STATE_INFO = utf8.encode('privacynotes-collab-state-v1');

/** Derive a deterministic vault-bound Ed25519 + X25519 sharing identity from the account syncKey. */
export async function deriveVaultCollabIdentity(syncKey: Uint8Array): Promise<CollabDeviceIdentity> {
  assertLiveSyncKey(syncKey);
  const signSecret = hkdf(sha256, syncKey, undefined, VAULT_COLLAB_SIGN_INFO, KEY_BYTES);
  const boxSecret = hkdf(sha256, syncKey, undefined, VAULT_COLLAB_BOX_INFO, KEY_BYTES);
  const signPublic = await ed.getPublicKeyAsync(signSecret);
  const boxPublic = x25519.getPublicKey(boxSecret);
  return {
    deviceId: bytesToHex(signPublic),
    signSecret,
    signPublic,
    boxSecret,
    boxPublic,
    boxPublicHex: bytesToHex(boxPublic),
  };
}

/** Derive the 32-byte symmetric key that encrypts synced Shared Space vault state. */
export function deriveVaultCollabStateKey(syncKey: Uint8Array): Uint8Array {
  assertLiveSyncKey(syncKey);
  return hkdf(sha256, syncKey, undefined, VAULT_COLLAB_STATE_INFO, KEY_BYTES);
}

export interface VaultCollabAnchor {
  pinnedApprovers: string[];
  ownerDeviceId?: string;
  ownerDeviceIds?: string[];
  minRevision: number;
  minKeyVersion: number;
  wrapSender?: { deviceId: string; keyVersion: number };
}

export interface VaultCollabPendingInvite {
  spaceId: string;
  inviterDeviceId: string;
  inviterBoxHex: string;
  inviterNonce: string;
  inviterCommit: string;
  expiresAt: number;
}

export interface VaultCollabState {
  v: 1;
  defaultDisplayName?: string;
  anchors: Record<string, VaultCollabAnchor>;
  pendingInvites: Record<string, VaultCollabPendingInvite>;
}

function vaultStateAad(pubkey: string, keyEpoch: number, version: number): Uint8Array {
  if (!HEX32_KEY.test(pubkey)) throw new Error('pubkey malformed');
  assertPositiveInt(keyEpoch, 'keyEpoch');
  assertPositiveInt(version, 'version');
  return utf8.encode(`pn-collab-vault-state:v2:${pubkey}:${keyEpoch}:${version}`);
}

/** Encrypt a VaultCollabState payload with XChaCha20-Poly1305 bound to (pubkey, keyEpoch, version). */
export function sealVaultCollabState(
  state: VaultCollabState,
  stateKey: Uint8Array,
  pubkey: string,
  keyEpoch: number,
  version: number,
): { nonce: string; ciphertext: string } {
  assertKey32(stateKey, 'stateKey');
  const nonce = randomBytes(NONCE_BYTES);
  const aad = vaultStateAad(pubkey, keyEpoch, version);
  const plaintext = utf8.encode(JSON.stringify(state));
  const ciphertext = xchacha20poly1305(stateKey, nonce, aad).encrypt(plaintext);
  return { nonce: bytesToBase64(nonce), ciphertext: bytesToBase64(ciphertext) };
}

/** Decrypt and validate a VaultCollabState row bound to (pubkey, keyEpoch, version). */
export function openVaultCollabState(
  row: { nonce: string; ciphertext: string },
  stateKey: Uint8Array,
  pubkey: string,
  keyEpoch: number,
  version: number,
): VaultCollabState {
  assertKey32(stateKey, 'stateKey');
  const nonce = base64ToBytes(row.nonce);
  if (nonce.length !== NONCE_BYTES) throw new Error('invalid vault state nonce');
  const ciphertext = base64ToBytes(row.ciphertext);
  if (ciphertext.length < 16) throw new Error('invalid vault state ciphertext');
  const aad = vaultStateAad(pubkey, keyEpoch, version);
  const plaintext = xchacha20poly1305(stateKey, nonce, aad).decrypt(ciphertext);
  const parsed = JSON.parse(new TextDecoder().decode(plaintext)) as Partial<VaultCollabState>;
  if (!parsed || typeof parsed !== 'object' || parsed.v !== 1) {
    throw new Error('unsupported vault state version');
  }
  const anchors = parsed.anchors && typeof parsed.anchors === 'object' && !Array.isArray(parsed.anchors)
    ? parsed.anchors
    : {};
  const pendingInvites = parsed.pendingInvites && typeof parsed.pendingInvites === 'object' && !Array.isArray(parsed.pendingInvites)
    ? parsed.pendingInvites
    : {};
  return {
    v: 1,
    ...(typeof parsed.defaultDisplayName === 'string' && parsed.defaultDisplayName.trim()
      ? { defaultDisplayName: parsed.defaultDisplayName.trim() }
      : {}),
    anchors,
    pendingInvites,
  };
}

/** Generate a fresh device-local Ed25519 + X25519 keypair (independent of account phrase). */
export async function generateCollabDevice(): Promise<CollabDeviceIdentity> {
  const signSecret = randomBytes(KEY_BYTES);
  const signPublic = await ed.getPublicKeyAsync(signSecret);
  const boxSecret = randomBytes(KEY_BYTES);
  const boxPublic = x25519.getPublicKey(boxSecret);
  return {
    deviceId: bytesToHex(signPublic),
    signSecret,
    signPublic,
    boxSecret,
    boxPublic,
    boxPublicHex: bytesToHex(boxPublic),
  };
}

/** Generate a fresh 256-bit random hex nonce for commit-reveal SAS verification. */
export function generateCollabSasNonce(): string {
  return bytesToHex(randomBytes(KEY_BYTES));
}

function extractFourWords(digest: Uint8Array): [string, string, string, string] {
  const words: string[] = [];
  let bitPos = 0;
  for (let i = 0; i < 4; i++) {
    let idx = 0;
    for (let b = 0; b < 11; b++) {
      const byteIdx = Math.floor(bitPos / 8);
      const bitInByte = 7 - (bitPos % 8);
      idx = (idx << 1) | ((digest[byteIdx]! >> bitInByte) & 1);
      bitPos++;
    }
    words.push(BIP39_WORDS[idx]!.toUpperCase());
  }
  return [words[0]!, words[1]!, words[2]!, words[3]!];
}

/**
 * Commit an inviter's device keys and secret 256-bit nonce before the invitee
 * chooses their challenge nonce. Embedded in the invite `#` fragment and stored
 * on the invite row so the server cannot substitute keys or split nonces.
 */
export function collabInviteCommit(input: {
  spaceId: string;
  inviterDeviceId: string;
  inviterBoxHex: string;
  inviterNonce: string;
}): string {
  const { spaceId, inviterDeviceId, inviterBoxHex, inviterNonce } = input;
  if (!spaceId || ![inviterDeviceId, inviterBoxHex, inviterNonce].every((k) => HEX32_KEY.test(k))) {
    throw new Error('collab invite commit input malformed');
  }
  return bytesToHex(
    sha256(
      packStrings([
        'privacynotes-collab-invite-commit:v2',
        spaceId,
        inviterDeviceId,
        inviterBoxHex,
        inviterNonce,
      ]),
    ),
  );
}

/**
 * Derive 4 human-comparable verification words (44 bits from BIP39_WORDS)
 * binding the Space, both devices' signing & encryption keys, and both devices'
 * committed 256-bit nonces. Requires commit-reveal so a compromised server gets
 * a single 2^-44 guess with zero offline grinding.
 */
export function collabVerificationWords(input: {
  spaceId: string;
  inviterDeviceId: string;
  inviterBoxHex: string;
  inviteeDeviceId: string;
  inviteeBoxHex: string;
  inviterNonce: string;
  inviteeNonce: string;
}): [string, string, string, string] {
  const { spaceId, inviterDeviceId, inviterBoxHex, inviteeDeviceId, inviteeBoxHex, inviterNonce, inviteeNonce } = input;
  if (
    !spaceId ||
    ![inviterDeviceId, inviterBoxHex, inviteeDeviceId, inviteeBoxHex, inviterNonce, inviteeNonce].every((k) =>
      HEX32_KEY.test(k),
    )
  ) {
    throw new Error('collab verification input malformed');
  }
  const digest = sha256(
    packStrings([
      'privacynotes-collab-sas:v2',
      spaceId,
      inviterDeviceId,
      inviterBoxHex,
      inviteeDeviceId,
      inviteeBoxHex,
      inviterNonce,
      inviteeNonce,
    ]),
  );
  return extractFourWords(digest);
}

/**
 * Commit a requesting device's keys and secret 256-bit nonce before any
 * approving device sends its challenge nonce.
 */
export function collabDeviceApprovalCommit(input: {
  spaceId: string;
  requesterDeviceId: string;
  requesterBoxHex: string;
  requesterNonce: string;
}): string {
  const { spaceId, requesterDeviceId, requesterBoxHex, requesterNonce } = input;
  if (!spaceId || ![requesterDeviceId, requesterBoxHex, requesterNonce].every((k) => HEX32_KEY.test(k))) {
    throw new Error('collab device approval commit input malformed');
  }
  return bytesToHex(
    sha256(
      packStrings([
        'privacynotes-collab-approval-commit:v2',
        spaceId,
        requesterDeviceId,
        requesterBoxHex,
        requesterNonce,
      ]),
    ),
  );
}

/**
 * Derive 4 verification words for new-phone or lost-device approval, binding
 * the Space, both requester and approver keys, and both devices' 256-bit nonces.
 */
export function collabDeviceApprovalWords(input: {
  spaceId: string;
  requesterDeviceId: string;
  requesterBoxHex: string;
  approverDeviceId: string;
  approverBoxHex: string;
  requesterNonce: string;
  approverNonce: string;
}): [string, string, string, string] {
  const {
    spaceId,
    requesterDeviceId,
    requesterBoxHex,
    approverDeviceId,
    approverBoxHex,
    requesterNonce,
    approverNonce,
  } = input;
  if (
    !spaceId ||
    ![
      requesterDeviceId,
      requesterBoxHex,
      approverDeviceId,
      approverBoxHex,
      requesterNonce,
      approverNonce,
    ].every((k) => HEX32_KEY.test(k))
  ) {
    throw new Error('collab device approval verification input malformed');
  }
  const digest = sha256(
    packStrings([
      'privacynotes-collab-device-approval-sas:v2',
      spaceId,
      requesterDeviceId,
      requesterBoxHex,
      approverDeviceId,
      approverBoxHex,
      requesterNonce,
      approverNonce,
    ]),
  );
  return extractFourWords(digest);
}

function wrapAad(
  spaceId: string,
  keyVersion: number,
  senderDeviceId: string,
  recipientDeviceId: string,
  recipientBoxHex: string,
  ephemeralBoxHex: string,
): Uint8Array {
  return packStrings([
    'privacynotes-collab-wrap:v1',
    spaceId,
    String(keyVersion),
    senderDeviceId,
    recipientDeviceId,
    recipientBoxHex,
    ephemeralBoxHex,
  ]);
}

function deriveWrapKey(
  shared: Uint8Array,
  ephemeralBox: Uint8Array,
  recipientBox: Uint8Array,
  spaceId: string,
): Uint8Array {
  const salt = packFrames([ephemeralBox, recipientBox, utf8.encode(spaceId)]);
  return hkdf(sha256, shared, salt, utf8.encode('privacynotes-collab-wrap-key:v1'), KEY_BYTES);
}

/** Encrypt a Space key directly to one admitted device's X25519 key and sign with the approver's Ed25519 key. */
export async function wrapSpaceKey(params: {
  spaceId: string;
  keyVersion: number;
  spaceKey: Uint8Array;
  sender: CollabDeviceIdentity;
  recipientDeviceId: string;
  recipientBoxHex: string;
}): Promise<WrappedSpaceKey> {
  const { spaceId, keyVersion, spaceKey, sender, recipientDeviceId, recipientBoxHex } = params;
  if (!spaceId) throw new Error('spaceId required');
  assertPositiveInt(keyVersion, 'keyVersion');
  assertKey32(spaceKey, 'spaceKey');
  if (!HEX32_KEY.test(recipientDeviceId) || !HEX32_KEY.test(recipientBoxHex)) {
    throw new Error('recipient key malformed');
  }

  const recipientBox = hexToBytes(recipientBoxHex);
  const ephemeralSecret = randomBytes(KEY_BYTES);
  const ephemeralBox = x25519.getPublicKey(ephemeralSecret);
  const ephemeralBoxHex = bytesToHex(ephemeralBox);
  const shared = x25519.getSharedSecret(ephemeralSecret, recipientBox);
  const aeadKey = deriveWrapKey(shared, ephemeralBox, recipientBox, spaceId);

  const aad = wrapAad(spaceId, keyVersion, sender.deviceId, recipientDeviceId, recipientBoxHex, ephemeralBoxHex);
  const nonce = randomBytes(NONCE_BYTES);
  const ciphertext = xchacha20poly1305(aeadKey, nonce, aad).encrypt(spaceKey);
  const sigDigest = sha256(packFrames([utf8.encode('privacynotes-collab-wrap-sig:v1'), aad, nonce, ciphertext]));
  const signature = await ed.signAsync(sigDigest, sender.signSecret);

  return {
    v: COLLAB_PROTOCOL_VERSION,
    spaceId,
    keyVersion,
    senderDeviceId: sender.deviceId,
    recipientDeviceId,
    recipientBoxHex,
    ephemeralBoxHex,
    nonce: bytesToBase64(nonce),
    ciphertext: bytesToBase64(ciphertext),
    signature: bytesToBase64(signature),
  };
}

/** Verify the approver's signature and decrypt a wrapped Space key on the receiving device. */
export async function unwrapSpaceKey(params: {
  wrapped: WrappedSpaceKey;
  recipient: CollabDeviceIdentity;
  expectedSpaceId: string;
  allowedSenders: ReadonlySet<string>;
}): Promise<{ spaceKey: Uint8Array; keyVersion: number }> {
  const { wrapped, recipient, expectedSpaceId, allowedSenders } = params;
  if (wrapped.v !== COLLAB_PROTOCOL_VERSION) throw new Error('unsupported wrap version');
  if (wrapped.spaceId !== expectedSpaceId) throw new Error('spaceId mismatch');
  assertPositiveInt(wrapped.keyVersion, 'keyVersion');
  if (wrapped.recipientDeviceId !== recipient.deviceId || wrapped.recipientBoxHex !== recipient.boxPublicHex) {
    throw new Error('wrap not addressed to this device');
  }
  if (!HEX32_KEY.test(wrapped.senderDeviceId) || !allowedSenders.has(wrapped.senderDeviceId)) {
    throw new Error('sender not authorized');
  }
  if (!HEX32_KEY.test(wrapped.ephemeralBoxHex)) throw new Error('ephemeral key malformed');

  const nonce = base64ToBytes(wrapped.nonce);
  const ciphertext = base64ToBytes(wrapped.ciphertext);
  const signature = base64ToBytes(wrapped.signature);
  if (nonce.length !== NONCE_BYTES || signature.length !== SIG_BYTES) {
    throw new Error('wrap field lengths invalid');
  }

  const aad = wrapAad(
    wrapped.spaceId,
    wrapped.keyVersion,
    wrapped.senderDeviceId,
    wrapped.recipientDeviceId,
    wrapped.recipientBoxHex,
    wrapped.ephemeralBoxHex,
  );
  const sigDigest = sha256(packFrames([utf8.encode('privacynotes-collab-wrap-sig:v1'), aad, nonce, ciphertext]));
  const sigOk = await ed.verifyAsync(signature, sigDigest, hexToBytes(wrapped.senderDeviceId), { zip215: false });
  if (!sigOk) throw new Error('invalid wrap signature');

  const ephemeralBox = hexToBytes(wrapped.ephemeralBoxHex);
  const shared = x25519.getSharedSecret(recipient.boxSecret, ephemeralBox);
  const aeadKey = deriveWrapKey(shared, ephemeralBox, recipient.boxPublic, wrapped.spaceId);
  const spaceKey = xchacha20poly1305(aeadKey, nonce, aad).decrypt(ciphertext);
  assertKey32(spaceKey, 'unwrapped spaceKey');
  return { spaceKey, keyVersion: wrapped.keyVersion };
}

function messageAad(meta: {
  kind: CollabMessageKind;
  spaceId: string;
  docId: string;
  keyVersion: number;
  snapshotId: string;
  msgId: string;
  authorDeviceId: string;
}): Uint8Array {
  return packStrings([
    'privacynotes-collab-msg:v1',
    meta.kind,
    meta.spaceId,
    meta.docId,
    String(meta.keyVersion),
    meta.snapshotId,
    meta.msgId,
    meta.authorDeviceId,
  ]);
}

/** Seal and sign a Yjs snapshot, delta update, or ephemeral cursor awareness payload. */
export async function sealCollabMessage(params: {
  kind: CollabMessageKind;
  spaceId: string;
  docId: string;
  keyVersion: number;
  snapshotId: string;
  msgId?: string;
  spaceKey: Uint8Array;
  author: CollabDeviceIdentity;
  payload: Uint8Array;
}): Promise<CollabWireEnvelope> {
  const { kind, spaceId, docId, keyVersion, snapshotId, spaceKey, author, payload } = params;
  if (!spaceId || !docId) throw new Error('spaceId and docId required');
  assertPositiveInt(keyVersion, 'keyVersion');
  assertKey32(spaceKey, 'spaceKey');
  if ((kind === 'snapshot' || kind === 'update') && !snapshotId) {
    throw new Error(`${kind} requires snapshotId`);
  }

  const msgId = params.msgId ?? bytesToHex(randomBytes(16));
  const aad = messageAad({
    kind,
    spaceId,
    docId,
    keyVersion,
    snapshotId,
    msgId,
    authorDeviceId: author.deviceId,
  });
  const nonce = randomBytes(NONCE_BYTES);
  const ciphertext = xchacha20poly1305(spaceKey, nonce, aad).encrypt(payload);
  const sigDigest = sha256(packFrames([utf8.encode('privacynotes-collab-msg-sig:v1'), aad, nonce, ciphertext]));
  const signature = await ed.signAsync(sigDigest, author.signSecret);

  return {
    v: COLLAB_PROTOCOL_VERSION,
    kind,
    spaceId,
    docId,
    keyVersion,
    snapshotId,
    msgId,
    authorDeviceId: author.deviceId,
    nonce: bytesToBase64(nonce),
    ciphertext: bytesToBase64(ciphertext),
    signature: bytesToBase64(signature),
  };
}

/** Verify author membership, context binding, and Ed25519 signature before decrypting a collab envelope. */
export async function openCollabMessage(params: {
  envelope: CollabWireEnvelope;
  expectedSpaceId: string;
  expectedDocId: string;
  expectedKeyVersion: number;
  spaceKey: Uint8Array;
  allowedAuthors: ReadonlySet<string>;
}): Promise<Uint8Array> {
  const { envelope, expectedSpaceId, expectedDocId, expectedKeyVersion, spaceKey, allowedAuthors } = params;
  if (envelope.v !== COLLAB_PROTOCOL_VERSION) throw new Error('unsupported collab envelope version');
  if (envelope.spaceId !== expectedSpaceId || envelope.docId !== expectedDocId) {
    throw new Error('collab envelope context mismatch');
  }
  if (envelope.keyVersion !== expectedKeyVersion) {
    throw new Error(`key version mismatch (got ${envelope.keyVersion}, want ${expectedKeyVersion})`);
  }
  assertKey32(spaceKey, 'spaceKey');
  if (!HEX32_KEY.test(envelope.authorDeviceId) || !allowedAuthors.has(envelope.authorDeviceId)) {
    throw new Error('author device not in active roster');
  }
  if (envelope.kind !== 'snapshot' && envelope.kind !== 'update' && envelope.kind !== 'ephemeral') {
    throw new Error('unknown collab message kind');
  }
  if ((envelope.kind === 'snapshot' || envelope.kind === 'update') && !envelope.snapshotId) {
    throw new Error('missing snapshotId');
  }

  const nonce = base64ToBytes(envelope.nonce);
  const ciphertext = base64ToBytes(envelope.ciphertext);
  const signature = base64ToBytes(envelope.signature);
  if (nonce.length !== NONCE_BYTES || signature.length !== SIG_BYTES) {
    throw new Error('collab envelope field lengths invalid');
  }

  const aad = messageAad({
    kind: envelope.kind,
    spaceId: envelope.spaceId,
    docId: envelope.docId,
    keyVersion: envelope.keyVersion,
    snapshotId: envelope.snapshotId,
    msgId: envelope.msgId,
    authorDeviceId: envelope.authorDeviceId,
  });
  const sigDigest = sha256(packFrames([utf8.encode('privacynotes-collab-msg-sig:v1'), aad, nonce, ciphertext]));
  const sigOk = await ed.verifyAsync(signature, sigDigest, hexToBytes(envelope.authorDeviceId), { zip215: false });
  if (!sigOk) throw new Error('invalid collab message signature');

  return xchacha20poly1305(spaceKey, nonce, aad).decrypt(ciphertext);
}

function canonicalRosterBytes(payload: CollabRosterPayload): Uint8Array {
  const sorted = [...payload.members].sort((a, b) => (a.deviceId < b.deviceId ? -1 : a.deviceId > b.deviceId ? 1 : 0));
  const fields: string[] = [
    'privacynotes-collab-roster:v1',
    payload.spaceId,
    String(payload.revision),
    String(payload.keyVersion),
    payload.ownerDeviceId,
    String(sorted.length),
  ];
  for (const m of sorted) {
    fields.push(m.deviceId, m.boxPublicHex, m.role, m.label);
  }
  return packStrings(fields);
}

function bytesEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a[i]! ^ b[i]!;
  return diff === 0;
}

/** True when two roster payloads have identical canonical signed bytes. */
export function sameCollabRoster(a: CollabRosterPayload, b: CollabRosterPayload): boolean {
  return bytesEqual(canonicalRosterBytes(a), canonicalRosterBytes(b));
}

/** Sign a Space roster transition with an authorized approver device. */
export async function signCollabRoster(
  payload: CollabRosterPayload,
  signer: CollabDeviceIdentity,
): Promise<SignedCollabRoster> {
  if (!payload.spaceId) throw new Error('spaceId required');
  assertPositiveInt(payload.revision, 'revision');
  assertPositiveInt(payload.keyVersion, 'keyVersion');
  if (!HEX32_KEY.test(payload.ownerDeviceId)) throw new Error('ownerDeviceId malformed');
  const digest = sha256(canonicalRosterBytes(payload));
  const sig = await ed.signAsync(digest, signer.signSecret);
  return {
    payload,
    signerDeviceId: signer.deviceId,
    signature: bytesToBase64(sig),
  };
}

/** Verify a signed Space roster transition against the expected Space and allowed signers. */
export async function verifyCollabRoster(params: {
  signed: SignedCollabRoster;
  expectedSpaceId: string;
  minRevision: number;
  minKeyVersion?: number;
  allowedSigners: ReadonlySet<string>;
  previousRoster?: CollabRosterPayload;
  pinnedOwners?: { ownerDeviceId: string; ownerDeviceIds: readonly string[] };
}): Promise<CollabRosterPayload> {
  const { signed, expectedSpaceId, minRevision, minKeyVersion = 1, allowedSigners } = params;
  if (signed.payload.v !== COLLAB_PROTOCOL_VERSION) throw new Error('unsupported roster version');
  if (signed.payload.spaceId !== expectedSpaceId) throw new Error('roster spaceId mismatch');
  assertPositiveInt(signed.payload.revision, 'revision');
  assertPositiveInt(signed.payload.keyVersion, 'keyVersion');
  if (signed.payload.revision < minRevision) throw new Error('stale roster revision');
  if (signed.payload.keyVersion < minKeyVersion) throw new Error('stale roster keyVersion');
  if (!HEX32_KEY.test(signed.payload.ownerDeviceId)) throw new Error('ownerDeviceId malformed');
  if (!Array.isArray(signed.payload.members) || signed.payload.members.length === 0) {
    throw new Error('roster members empty');
  }
  const seen = new Set<string>();
  for (const m of signed.payload.members) {
    if (!m || typeof m.label !== 'string' || !HEX32_KEY.test(m.deviceId) || !HEX32_KEY.test(m.boxPublicHex)) {
      throw new Error('roster member key malformed');
    }
    if (m.role !== 'owner' && m.role !== 'backup' && m.role !== 'member') {
      throw new Error('roster member role invalid');
    }
    if (seen.has(m.deviceId)) throw new Error('duplicate member deviceId');
    seen.add(m.deviceId);
  }
  const owners = new Set(signed.payload.members.filter(m => m.role === 'owner').map(m => m.deviceId));
  if (!owners.has(signed.payload.ownerDeviceId) || (signed.payload.revision === 1 && owners.size !== 1)) {
    throw new Error('invalid roster owner');
  }
  const previous = params.previousRoster;
  let prior = params.pinnedOwners;
  if (previous) {
    if (signed.payload.revision < previous.revision) throw new Error('stale roster revision');
    if (signed.payload.keyVersion < previous.keyVersion) throw new Error('stale roster keyVersion');
    // Equal-revision re-delivery is valid only for the exact same roster (e.g.
    // delivering a missing wrappedKey), never a competing payload.
    if (signed.payload.revision === previous.revision && !sameCollabRoster(signed.payload, previous)) {
      throw new Error('conflicting roster revision');
    }
    const signer = previous.members.find(m => m.deviceId === signed.signerDeviceId);
    if (previous.spaceId !== expectedSpaceId || (signer?.role !== 'owner' && signer?.role !== 'backup')) {
      throw new Error('roster signer not authorized');
    }
    prior = {
      ownerDeviceId: previous.ownerDeviceId,
      ownerDeviceIds: previous.members.filter(m => m.role === 'owner').map(m => m.deviceId),
    };
  }
  if (prior && !prior.ownerDeviceIds.includes(signed.signerDeviceId) &&
      (prior.ownerDeviceId !== signed.payload.ownerDeviceId || owners.size !== prior.ownerDeviceIds.length ||
        prior.ownerDeviceIds.some(id => !owners.has(id)))) {
    throw new Error('backup cannot change roster owners');
  }
  if (!HEX32_KEY.test(signed.signerDeviceId) || !allowedSigners.has(signed.signerDeviceId)) {
    throw new Error('roster signer not authorized');
  }
  const sig = base64ToBytes(signed.signature);
  if (sig.length !== SIG_BYTES) throw new Error('roster signature length invalid');
  const digest = sha256(canonicalRosterBytes(signed.payload));
  const ok = await ed.verifyAsync(sig, digest, hexToBytes(signed.signerDeviceId), { zip215: false });
  if (!ok) throw new Error('invalid roster signature');
  return signed.payload;
}

export interface CollabDeviceGrantPayload {
  v: 1;
  spaceId: string;
  keyVersion: number;
  sponsorDeviceId: string;
  deviceId: string;
  boxPublicHex: string;
  label: string;
  trustedAdminIds: string[];
  issuedAt: number;
}

export interface SignedCollabDeviceGrant {
  payload: CollabDeviceGrantPayload;
  signature: string;
}

function canonicalDeviceGrantBytes(payload: CollabDeviceGrantPayload): Uint8Array {
  const admins = [...payload.trustedAdminIds].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  return packStrings([
    'privacynotes-collab-device-grant:v2',
    payload.spaceId,
    String(payload.keyVersion),
    payload.sponsorDeviceId,
    payload.deviceId,
    payload.boxPublicHex,
    payload.label,
    String(payload.issuedAt),
    String(admins.length),
    ...admins,
  ]);
}

/** Sign a member's own secondary-device grant without mutating the Owner-signed Space roster. */
export async function signCollabDeviceGrant(
  payload: CollabDeviceGrantPayload,
  sponsor: CollabDeviceIdentity,
): Promise<SignedCollabDeviceGrant> {
  if (!payload.spaceId) throw new Error('spaceId required');
  assertPositiveInt(payload.keyVersion, 'keyVersion');
  if (payload.sponsorDeviceId !== sponsor.deviceId) throw new Error('sponsor mismatch');
  if (!HEX32_KEY.test(payload.deviceId) || !HEX32_KEY.test(payload.boxPublicHex)) {
    throw new Error('grant device key malformed');
  }
  if (payload.deviceId === payload.sponsorDeviceId) throw new Error('cannot grant self');
  if (!Array.isArray(payload.trustedAdminIds) || payload.trustedAdminIds.length === 0) {
    throw new Error('trustedAdminIds required');
  }
  const digest = sha256(canonicalDeviceGrantBytes(payload));
  const sig = await ed.signAsync(digest, sponsor.signSecret);
  return { payload, signature: bytesToBase64(sig) };
}

/** Verify one member-signed secondary-device grant against an allowed sponsor set. */
export async function verifyCollabDeviceGrant(params: {
  signed: SignedCollabDeviceGrant;
  expectedSpaceId: string;
  expectedKeyVersion: number;
  allowedSponsors: ReadonlySet<string>;
}): Promise<CollabDeviceGrantPayload> {
  const { signed, expectedSpaceId, allowedSponsors } = params;
  const p = signed?.payload;
  if (!p || p.v !== COLLAB_PROTOCOL_VERSION) throw new Error('unsupported grant version');
  if (p.spaceId !== expectedSpaceId) throw new Error('grant spaceId mismatch');
  assertPositiveInt(p.keyVersion, 'keyVersion');
  if (p.keyVersion !== params.expectedKeyVersion) throw new Error('grant keyVersion mismatch');
  if (!HEX32_KEY.test(p.sponsorDeviceId) || !HEX32_KEY.test(p.deviceId) || !HEX32_KEY.test(p.boxPublicHex)) {
    throw new Error('grant key malformed');
  }
  if (p.deviceId === p.sponsorDeviceId) throw new Error('self grant invalid');
  if (!Array.isArray(p.trustedAdminIds) || p.trustedAdminIds.length === 0 || p.trustedAdminIds.some((id) => !HEX32_KEY.test(id))) {
    throw new Error('grant trustedAdminIds invalid');
  }
  if (!allowedSponsors.has(p.sponsorDeviceId)) throw new Error('grant sponsor not authorized');
  const sig = base64ToBytes(signed.signature);
  if (sig.length !== SIG_BYTES) throw new Error('grant signature length invalid');
  const digest = sha256(canonicalDeviceGrantBytes(p));
  const ok = await ed.verifyAsync(sig, digest, hexToBytes(p.sponsorDeviceId), { zip215: false });
  if (!ok) throw new Error('invalid grant signature');
  return p;
}

/** Resolve all valid secondary-device grants rooted in active roster members (collapses if root is kicked). */
export async function resolveVerifiedDeviceGrants(params: {
  expectedSpaceId: string;
  expectedKeyVersion: number;
  rosterMemberIds: ReadonlySet<string>;
  grants: readonly SignedCollabDeviceGrant[];
}): Promise<CollabDeviceGrantPayload[]> {
  const verifiedIds = new Set<string>(params.rosterMemberIds);
  const resolved: CollabDeviceGrantPayload[] = [];
  const pending = [...params.grants];

  for (let pass = 0; pass < 6 && pending.length > 0; pass++) {
    let progressed = false;
    for (let i = pending.length - 1; i >= 0; i--) {
      const g = pending[i]!;
      const devId = g?.payload?.deviceId;
      if (!devId || verifiedIds.has(devId)) {
        pending.splice(i, 1);
        continue;
      }
      if (!verifiedIds.has(g.payload.sponsorDeviceId)) continue;
      try {
        const ok = await verifyCollabDeviceGrant({
          signed: g,
          expectedSpaceId: params.expectedSpaceId,
          expectedKeyVersion: params.expectedKeyVersion,
          allowedSponsors: verifiedIds,
        });
        verifiedIds.add(ok.deviceId);
        resolved.push(ok);
        progressed = true;
      } catch {
        /* drop invalid grant */
      }
      pending.splice(i, 1);
    }
    if (!progressed) break;
  }
  return resolved;
}
