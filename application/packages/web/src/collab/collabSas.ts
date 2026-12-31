/**
 * Commit-reveal SAS state machine for Shared Spaces invites and device
 * approvals (GHSA-7rpf-vqx5-86pf). Locks peer keys and nonces in sealed
 * IndexedDB before revealing any device secret.
 */

import { HEX32_KEY } from '@notes/shared';
import {
  collabDeviceApprovalCommit,
  collabDeviceApprovalWords,
  collabInviteCommit,
  collabVerificationWords,
  generateCollabSasNonce,
  type CollabDeviceIdentity,
  type VaultCollabPendingInvite,
} from '@notes/shared/collab';
import type {
  ServerDeviceApprovalRow,
  ServerPendingJoinRow,
  ServerSharedInviteRow,
} from './collabClient';
import {
  deleteCollabSas,
  loadCollabSas,
  saveCollabSas,
  type StoredApprovalApproverSas,
  type StoredApprovalRequesterSas,
  type StoredInviteSas,
  type StoredJoinWaitSas,
} from './collabStore';
import type { ParsedJoinLink } from './joinLink';

export type VerifiedInviteSas =
  | { status: 'ready'; words: [string, string, string, string]; inviteeDeviceId: string; inviteeBoxHex: string }
  | { status: 'verifying' }
  | { status: 'other-device' }
  | { status: 'missing-local' }
  | { status: 'tampered' };

export type VerifiedApprovalSas =
  | { status: 'ready'; words: [string, string, string, string]; requesterDeviceId: string; requesterBoxHex: string }
  | { status: 'needs-challenge' }
  | { status: 'waiting-reveal' }
  | { status: 'other-device' }
  | { status: 'missing-local' }
  | { status: 'tampered' };

export type RequesterApprovalState =
  | { status: 'waiting-approver'; approvalId: string; words: null }
  | { status: 'ready'; approvalId: string; approverDeviceId: string; words: [string, string, string, string]; confirmedByUser: boolean }
  | { status: 'tampered' | 'denied'; approvalId: string; words: null };

export interface WaitingInviteJoin {
  inviteId: string;
  spaceId: string;
  inviterDeviceId: string;
  inviterBoxHex: string;
  inviterCommit: string;
  inviteeNonce: string;
  words: [string, string, string, string] | null;
  includesSeat: boolean;
}

export function prepareInviteCommitment(spaceId: string, selfDevice: CollabDeviceIdentity): {
  inviterNonce: string;
  inviterCommit: string;
} {
  const inviterNonce = generateCollabSasNonce();
  const inviterCommit = collabInviteCommit({
    spaceId,
    inviterDeviceId: selfDevice.deviceId,
    inviterBoxHex: selfDevice.boxPublicHex,
    inviterNonce,
  });
  return { inviterNonce, inviterCommit };
}

export async function persistCreatedInviteSas(params: {
  inviteId: string;
  spaceId: string;
  selfDevice: CollabDeviceIdentity;
  inviterNonce: string;
  inviterCommit: string;
  expiresAt: string;
}): Promise<void> {
  const expMs = Date.parse(params.expiresAt);
  await saveCollabSas({
    kind: 'invite',
    inviteId: params.inviteId,
    spaceId: params.spaceId,
    inviterDeviceId: params.selfDevice.deviceId,
    inviterBoxHex: params.selfDevice.boxPublicHex,
    inviterNonce: params.inviterNonce,
    inviterCommit: params.inviterCommit,
    expiresAt: Number.isFinite(expMs) ? expMs : Date.now() + 7 * 24 * 60 * 60 * 1000,
  });
}

export async function persistJoinWaitSas(params: {
  inviteId: string;
  spaceId: string;
  inviterDeviceId: string;
  inviterBoxHex: string;
  inviterCommit: string;
  inviteeNonce: string;
  includesSeat: boolean;
  words?: [string, string, string, string];
  expiresAt?: number;
}): Promise<void> {
  await saveCollabSas({
    kind: 'join-wait',
    inviteId: params.inviteId,
    spaceId: params.spaceId,
    inviterDeviceId: params.inviterDeviceId,
    inviterBoxHex: params.inviterBoxHex,
    inviterCommit: params.inviterCommit,
    inviteeNonce: params.inviteeNonce,
    ...(params.words ? { words: params.words } : {}),
    includesSeat: params.includesSeat,
    expiresAt: params.expiresAt ?? Date.now() + 7 * 24 * 60 * 60 * 1000,
  });
}

export async function saveJoinWaitWords(
  waiting: WaitingInviteJoin,
  words: [string, string, string, string],
): Promise<void> {
  const existing = await loadCollabSas<StoredJoinWaitSas>('join-wait', waiting.inviteId);
  await persistJoinWaitSas({
    inviteId: waiting.inviteId,
    spaceId: waiting.spaceId,
    inviterDeviceId: waiting.inviterDeviceId,
    inviterBoxHex: waiting.inviterBoxHex,
    inviterCommit: waiting.inviterCommit,
    inviteeNonce: waiting.inviteeNonce,
    includesSeat: waiting.includesSeat,
    words,
    expiresAt: existing?.expiresAt,
  });
}

export async function processAcceptedInviteSas(params: {
  spaceId: string;
  selfDevice: CollabDeviceIdentity;
  invite: ServerSharedInviteRow;
  fallbackPending?: VaultCollabPendingInvite | null;
  onPurgeSyncedInvite?: (inviteId: string) => Promise<void>;
  onReveal: (inviterNonce: string) => Promise<void>;
}): Promise<VerifiedInviteSas> {
  const { spaceId, selfDevice, invite, fallbackPending, onPurgeSyncedInvite, onReveal } = params;
  if (invite.inviter_device_id !== selfDevice.deviceId) return { status: 'other-device' };

  let stored = await loadCollabSas<StoredInviteSas>('invite', invite.id);
  if (
    !stored &&
    fallbackPending &&
    fallbackPending.spaceId === spaceId &&
    fallbackPending.inviterDeviceId === selfDevice.deviceId &&
    fallbackPending.inviterBoxHex === selfDevice.boxPublicHex
  ) {
    stored = {
      kind: 'invite',
      inviteId: invite.id,
      spaceId,
      inviterDeviceId: fallbackPending.inviterDeviceId,
      inviterBoxHex: fallbackPending.inviterBoxHex,
      inviterNonce: fallbackPending.inviterNonce,
      inviterCommit: fallbackPending.inviterCommit,
      expiresAt: fallbackPending.expiresAt,
    };
  }
  if (
    !stored ||
    stored.spaceId !== spaceId ||
    stored.inviterDeviceId !== selfDevice.deviceId ||
    stored.inviterBoxHex !== selfDevice.boxPublicHex
  ) {
    return { status: 'missing-local' };
  }
  if (invite.inviter_commit !== stored.inviterCommit) return { status: 'tampered' };

  const inviteeDeviceId = invite.invitee_device_id ?? '';
  const inviteeBoxHex = invite.invitee_box_hex ?? '';
  const inviteeNonce = invite.invitee_nonce ?? '';
  if (!HEX32_KEY.test(inviteeDeviceId) || !HEX32_KEY.test(inviteeBoxHex) || !HEX32_KEY.test(inviteeNonce)) {
    return stored.lockedInvitee ? { status: 'tampered' } : { status: 'verifying' };
  }

  let locked = stored.lockedInvitee;
  if (!locked) {
    // Lock peer keys and challenge locally BEFORE purging synced state and revealing our nonce.
    locked = { inviteeDeviceId, inviteeBoxHex, inviteeNonce };
    await saveCollabSas({ ...stored, lockedInvitee: locked });
    await onPurgeSyncedInvite?.(invite.id);
    await onReveal(stored.inviterNonce);
  } else {
    if (
      inviteeDeviceId !== locked.inviteeDeviceId ||
      inviteeBoxHex !== locked.inviteeBoxHex ||
      inviteeNonce !== locked.inviteeNonce
    ) {
      return { status: 'tampered' };
    }
    if (!invite.inviter_nonce_reveal) {
      await onPurgeSyncedInvite?.(invite.id);
      await onReveal(stored.inviterNonce);
    } else if (invite.inviter_nonce_reveal !== stored.inviterNonce) {
      return { status: 'tampered' };
    }
  }

  const words = collabVerificationWords({
    spaceId,
    inviterDeviceId: selfDevice.deviceId,
    inviterBoxHex: selfDevice.boxPublicHex,
    inviteeDeviceId: locked.inviteeDeviceId,
    inviteeBoxHex: locked.inviteeBoxHex,
    inviterNonce: stored.inviterNonce,
    inviteeNonce: locked.inviteeNonce,
  });
  return { status: 'ready', words, inviteeDeviceId: locked.inviteeDeviceId, inviteeBoxHex: locked.inviteeBoxHex };
}

export function verifyInviteAcceptResponse(params: {
  parsed: ParsedJoinLink;
  response: {
    spaceId: string;
    inviterDeviceId: string;
    inviterBoxHex: string;
    inviterCommit: string;
  };
}): boolean {
  const { parsed, response } = params;
  return (
    response.spaceId === parsed.spaceId &&
    HEX32_KEY.test(response.inviterDeviceId) &&
    HEX32_KEY.test(response.inviterBoxHex) &&
    HEX32_KEY.test(response.inviterCommit) &&
    response.inviterCommit === parsed.inviterCommit
  );
}

export function verifyInviteReveal(params: {
  waiting: WaitingInviteJoin;
  selfDevice: CollabDeviceIdentity;
  joinRow: ServerPendingJoinRow | undefined;
}): { status: 'waiting' } | { status: 'tampered' } | { status: 'ready'; words: [string, string, string, string] } {
  const { waiting, selfDevice, joinRow } = params;
  if (!joinRow) return { status: 'waiting' };
  if (
    joinRow.space_id !== waiting.spaceId ||
    joinRow.inviter_device_id !== waiting.inviterDeviceId ||
    (joinRow.inviter_commit && joinRow.inviter_commit !== waiting.inviterCommit) ||
    (joinRow.invitee_nonce && joinRow.invitee_nonce !== waiting.inviteeNonce)
  ) {
    return { status: 'tampered' };
  }
  const reveal = joinRow.inviter_nonce_reveal;
  if (!reveal) return { status: 'waiting' };
  if (!HEX32_KEY.test(reveal)) return { status: 'tampered' };
  const recomputed = collabInviteCommit({
    spaceId: waiting.spaceId,
    inviterDeviceId: waiting.inviterDeviceId,
    inviterBoxHex: waiting.inviterBoxHex,
    inviterNonce: reveal,
  });
  if (recomputed !== waiting.inviterCommit) return { status: 'tampered' };

  const words = collabVerificationWords({
    spaceId: waiting.spaceId,
    inviterDeviceId: waiting.inviterDeviceId,
    inviterBoxHex: waiting.inviterBoxHex,
    inviteeDeviceId: selfDevice.deviceId,
    inviteeBoxHex: selfDevice.boxPublicHex,
    inviterNonce: reveal,
    inviteeNonce: waiting.inviteeNonce,
  });
  return { status: 'ready', words };
}

export function prepareDeviceApprovalCommitment(spaceId: string, selfDevice: CollabDeviceIdentity): {
  requesterNonce: string;
  requesterCommit: string;
} {
  const requesterNonce = generateCollabSasNonce();
  const requesterCommit = collabDeviceApprovalCommit({
    spaceId,
    requesterDeviceId: selfDevice.deviceId,
    requesterBoxHex: selfDevice.boxPublicHex,
    requesterNonce,
  });
  return { requesterNonce, requesterCommit };
}

export async function persistRequestedApprovalSas(params: {
  approvalId: string;
  spaceId: string;
  selfDevice: CollabDeviceIdentity;
  requesterNonce: string;
  requesterCommit: string;
  expiresAt: string;
}): Promise<void> {
  const expMs = Date.parse(params.expiresAt);
  await saveCollabSas({
    kind: 'approval-req',
    approvalId: params.approvalId,
    spaceId: params.spaceId,
    requesterDeviceId: params.selfDevice.deviceId,
    requesterBoxHex: params.selfDevice.boxPublicHex,
    requesterNonce: params.requesterNonce,
    requesterCommit: params.requesterCommit,
    expiresAt: Number.isFinite(expMs) ? expMs : Date.now() + 48 * 60 * 60 * 1000,
  });
}

function requesterWords(stored: StoredApprovalRequesterSas, locked: NonNullable<StoredApprovalRequesterSas['lockedApprover']>) {
  return collabDeviceApprovalWords({
    spaceId: stored.spaceId, requesterDeviceId: stored.requesterDeviceId, requesterBoxHex: stored.requesterBoxHex,
    requesterNonce: stored.requesterNonce, ...locked,
  });
}

export async function confirmRequesterApprovalSas(approvalId: string, displayedWords: readonly string[]): Promise<boolean> {
  const stored = await loadCollabSas<StoredApprovalRequesterSas>('approval-req', approvalId);
  if (!stored?.lockedApprover || requesterWords(stored, stored.lockedApprover).some((w, i) => w !== displayedWords[i])) return false;
  await saveCollabSas({ ...stored, confirmedByUser: true });
  return true;
}

export async function processRequesterApprovalSas(params: {
  spaceId: string;
  selfDevice: CollabDeviceIdentity;
  approvalId: string;
  row: ServerDeviceApprovalRow | undefined;
  onReveal: (requesterNonce: string) => Promise<void>;
}): Promise<RequesterApprovalState | null> {
  const { spaceId, selfDevice, approvalId, row, onReveal } = params;
  const stored = await loadCollabSas<StoredApprovalRequesterSas>('approval-req', approvalId);
  // Expired requests disappear from both the local store and the pending list.
  if (!stored || row?.status === 'denied' || (row && Date.parse(row.expires_at) <= Date.now())) {
    if (stored) await deleteCollabSas('approval-req', approvalId);
    return { status: 'denied', approvalId, words: null };
  }
  if (
    stored.spaceId !== spaceId ||
    stored.requesterDeviceId !== selfDevice.deviceId ||
    stored.requesterBoxHex !== selfDevice.boxPublicHex
  ) {
    return null;
  }

  const ready = (locked: NonNullable<typeof stored.lockedApprover>): RequesterApprovalState => ({
    status: 'ready', approvalId, approverDeviceId: locked.approverDeviceId,
    words: requesterWords(stored, locked), confirmedByUser: stored.confirmedByUser === true,
  });
  if (!row) return stored.lockedApprover ? ready(stored.lockedApprover) : { status: 'waiting-approver', approvalId, words: null };

  if (
    row.space_id !== spaceId ||
    row.requester_device_id !== selfDevice.deviceId ||
    row.requester_box_hex !== selfDevice.boxPublicHex ||
    row.requester_commit !== stored.requesterCommit
  ) {
    return { status: 'tampered', approvalId, words: null };
  }

  const approverDeviceId = row.approver_device_id ?? '';
  const approverBoxHex = row.approver_box_hex ?? '';
  const approverNonce = row.approver_nonce ?? '';
  if (!approverDeviceId && !approverBoxHex && !approverNonce) {
    return stored.lockedApprover
      ? { status: 'tampered', approvalId, words: null }
      : { status: 'waiting-approver', approvalId, words: null };
  }
  if (!HEX32_KEY.test(approverDeviceId) || !HEX32_KEY.test(approverBoxHex) || !HEX32_KEY.test(approverNonce)) {
    return { status: 'tampered', approvalId, words: null };
  }

  let locked = stored.lockedApprover;
  if (!locked) {
    // Lock approver keys and challenge locally BEFORE revealing our secret nonce.
    locked = { approverDeviceId, approverBoxHex, approverNonce };
    await saveCollabSas({ ...stored, lockedApprover: locked });
    await onReveal(stored.requesterNonce);
  } else {
    if (
      approverDeviceId !== locked.approverDeviceId ||
      approverBoxHex !== locked.approverBoxHex ||
      approverNonce !== locked.approverNonce
    ) {
      return { status: 'tampered', approvalId, words: null };
    }
    if (!row.requester_nonce_reveal) {
      await onReveal(stored.requesterNonce);
    } else if (row.requester_nonce_reveal !== stored.requesterNonce) {
      return { status: 'tampered', approvalId, words: null };
    }
  }

  return ready(locked);
}

export async function challengeDeviceApprovalSas(params: {
  spaceId: string;
  selfDevice: CollabDeviceIdentity;
  row: ServerDeviceApprovalRow;
  onChallenge: (approverNonce: string) => Promise<void>;
}): Promise<void> {
  const { spaceId, selfDevice, row, onChallenge } = params;
  const commit = row.requester_commit ?? '';
  if (
    !HEX32_KEY.test(row.requester_device_id) ||
    !HEX32_KEY.test(row.requester_box_hex) ||
    !HEX32_KEY.test(commit)
  ) {
    throw new Error('invalid device approval commitment');
  }

  const existing = await loadCollabSas<StoredApprovalApproverSas>('approval-app', row.id);
  if (existing) {
    if (
      existing.spaceId !== spaceId ||
      existing.requesterDeviceId !== row.requester_device_id ||
      existing.requesterBoxHex !== row.requester_box_hex ||
      existing.requesterCommit !== commit ||
      existing.approverDeviceId !== selfDevice.deviceId ||
      existing.approverBoxHex !== selfDevice.boxPublicHex
    ) {
      throw new Error('device approval commitment mismatch');
    }
    await onChallenge(existing.approverNonce);
    return;
  }

  // Lock requester keys and commitment locally BEFORE generating/sending challenge.
  const approverNonce = generateCollabSasNonce();
  const expMs = Date.parse(row.expires_at);
  await saveCollabSas({
    kind: 'approval-app',
    approvalId: row.id,
    spaceId,
    requesterDeviceId: row.requester_device_id,
    requesterBoxHex: row.requester_box_hex,
    requesterCommit: commit,
    approverDeviceId: selfDevice.deviceId,
    approverBoxHex: selfDevice.boxPublicHex,
    approverNonce,
    expiresAt: Number.isFinite(expMs) ? expMs : Date.now() + 48 * 60 * 60 * 1000,
  });
  await onChallenge(approverNonce);
}

export async function verifyApproverApprovalSas(params: {
  spaceId: string;
  selfDevice: CollabDeviceIdentity;
  row: ServerDeviceApprovalRow;
}): Promise<VerifiedApprovalSas> {
  const { spaceId, selfDevice, row } = params;
  const stored = await loadCollabSas<StoredApprovalApproverSas>('approval-app', row.id);
  if (!stored) {
    if (row.approver_device_id && row.approver_device_id !== selfDevice.deviceId) {
      return { status: 'other-device' };
    }
    if (!row.approver_nonce) return { status: 'needs-challenge' };
    return { status: 'missing-local' };
  }

  if (
    stored.spaceId !== spaceId ||
    stored.approverDeviceId !== selfDevice.deviceId ||
    stored.approverBoxHex !== selfDevice.boxPublicHex ||
    row.requester_device_id !== stored.requesterDeviceId ||
    row.requester_box_hex !== stored.requesterBoxHex ||
    row.requester_commit !== stored.requesterCommit ||
    (row.approver_device_id && row.approver_device_id !== selfDevice.deviceId) ||
    (row.approver_box_hex && row.approver_box_hex !== selfDevice.boxPublicHex) ||
    (row.approver_nonce && row.approver_nonce !== stored.approverNonce)
  ) {
    return { status: 'tampered' };
  }

  const reveal = row.requester_nonce_reveal;
  if (!reveal) return { status: 'waiting-reveal' };
  if (!HEX32_KEY.test(reveal)) return { status: 'tampered' };

  const recomputed = collabDeviceApprovalCommit({
    spaceId,
    requesterDeviceId: stored.requesterDeviceId,
    requesterBoxHex: stored.requesterBoxHex,
    requesterNonce: reveal,
  });
  if (recomputed !== stored.requesterCommit) return { status: 'tampered' };

  const words = collabDeviceApprovalWords({
    spaceId,
    requesterDeviceId: stored.requesterDeviceId,
    requesterBoxHex: stored.requesterBoxHex,
    approverDeviceId: selfDevice.deviceId,
    approverBoxHex: selfDevice.boxPublicHex,
    requesterNonce: reveal,
    approverNonce: stored.approverNonce,
  });
  return {
    status: 'ready',
    words,
    requesterDeviceId: stored.requesterDeviceId,
    requesterBoxHex: stored.requesterBoxHex,
  };
}
