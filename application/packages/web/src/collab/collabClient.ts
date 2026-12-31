/**
 * Typed client for the `shared-spaces` Supabase control-plane edge function.
 * Used only inside lazy-loaded Shared Space modules when live collab is enabled.
 */

import type {
  CollabDeviceIdentity,
  CollabRole,
  SignedCollabDeviceGrant,
  SignedCollabRoster,
  WrappedSpaceKey,
} from '@notes/shared/collab';
import { isServerWriteBlocked } from '../syncPause';
import { callSharedSpacesEdge, type BlobTicket, type RoomTicket } from './wsRelay';

interface ServerSharedSpaceRow {
  id: string;
  owner_pubkey: string;
  owner_device_id: string;
  roster_revision: number;
  key_version: number;
  signed_roster: SignedCollabRoster;
  bridge_roster?: SignedCollabRoster | null;
  created_at: string;
}

interface ServerSharedMembershipRow {
  space_id: string;
  device_id: string;
  role: CollabRole;
  wrapped_key: WrappedSpaceKey;
  device_grant?: SignedCollabDeviceGrant | null;
  key_version: number;
  joined_at: string;
  is_vault_identity?: boolean;
}

export interface ServerVaultStateRow {
  version: number;
  key_epoch: number;
  nonce: string;
  ciphertext: string;
}

interface ServerDeviceGrantRow {
  space_id: string;
  device_id: string;
  device_grant: SignedCollabDeviceGrant;
}

export interface ServerSharedInviteRow {
  id: string;
  space_id: string;
  inviter_device_id: string;
  inviter_box_hex?: string | null;
  inviter_commit: string | null;
  invitee_device_id: string | null;
  invitee_box_hex: string | null;
  invitee_label: string;
  invitee_nonce: string | null;
  inviter_nonce_reveal: string | null;
  seat_id?: string | null;
  status: 'pending' | 'accepted';
  expires_at: string;
}

export interface ServerPendingJoinRow {
  id: string;
  space_id: string;
  inviter_device_id: string;
  invitee_device_id: string | null;
  inviter_commit: string | null;
  invitee_nonce: string | null;
  inviter_nonce_reveal: string | null;
  expires_at: string;
}

export interface ServerDeviceApprovalRow {
  id: string;
  pubkey: string;
  space_id: string | null;
  requester_device_id: string;
  requester_box_hex: string;
  requester_label: string;
  requester_commit: string | null;
  approver_device_id?: string | null;
  approver_box_hex?: string | null;
  approver_nonce?: string | null;
  requester_nonce_reveal?: string | null;
  status: 'pending' | 'denied';
  expires_at: string;
}

export interface ServerDepartedMemberRow {
  space_id: string;
  device_id: string;
}

export interface ServerOrganizerSeatRow {
  id: string;
  purchase_ref: string;
  assigned_pubkey: string | null;
  assigned_label: string;
  assigned_at: string | null;
  created_at: string;
  claim_expires_at?: string | null;
  has_claim_link?: boolean;
}

export interface ServerSharedSpacesSnapshot {
  proCovered: boolean;
  spaces: ServerSharedSpaceRow[];
  memberships: ServerSharedMembershipRow[];
  invites: ServerSharedInviteRow[];
  pendingJoins?: ServerPendingJoinRow[];
  deviceApprovals: ServerDeviceApprovalRow[];
  departedMembers?: ServerDepartedMemberRow[];
  memberDeviceGroups?: Array<{ space_id: string; device_ids: string[]; is_self: boolean }>;
  deviceGrants?: ServerDeviceGrantRow[];
  seats: ServerOrganizerSeatRow[];
  vaultState?: ServerVaultStateRow | null;
}

export interface CollabEdgeConfig {
  supabaseUrl: string;
  anonKey: string;
  getToken: () => Promise<string>;
}

async function invoke<T>(cfg: CollabEdgeConfig, body: Record<string, unknown>, beforeSend?: () => void): Promise<T> {
  // Refuse before getToken() so blocked clients issue neither token refreshes nor control-plane writes.
  if (isServerWriteBlocked()) throw new Error('Sync is paused');
  const token = await cfg.getToken();
  beforeSend?.();
  return callSharedSpacesEdge<T>({
    supabaseUrl: cfg.supabaseUrl,
    anonKey: cfg.anonKey,
    token,
    body,
  });
}

export const collabServerClient = {
  registerDevice(cfg: CollabEdgeConfig, device: CollabDeviceIdentity, label: string) {
    return invoke<{ ok: true }>(cfg, {
      action: 'register-device',
      deviceId: device.deviceId,
      boxPublicHex: device.boxPublicHex,
      label,
    });
  },

  list(cfg: CollabEdgeConfig) {
    return invoke<ServerSharedSpacesSnapshot>(cfg, { action: 'list' });
  },

  createSpace(cfg: CollabEdgeConfig, params: {
    spaceId: string;
    deviceId: string;
    signedRoster: SignedCollabRoster;
    selfWrappedKey: WrappedSpaceKey;
    isVaultIdentity?: boolean;
  }) {
    return invoke<{ ok: true; spaceId: string }>(cfg, { action: 'create-space', ...params });
  },

  saveVaultState(cfg: CollabEdgeConfig, params: {
    expectedVersion: number;
    keyEpoch: number;
    nonce: string;
    ciphertext: string;
  }) {
    return invoke<{ ok: true; version: number }>(cfg, { action: 'save-vault-state', ...params });
  },

  upgradeVaultIdentity(cfg: CollabEdgeConfig, params: {
    spaceId: string;
    oldDeviceId: string;
    newDeviceId: string;
    boxPublicHex: string;
    wrappedKey: WrappedSpaceKey;
    signedRoster?: SignedCollabRoster;
    deviceGrant?: SignedCollabDeviceGrant;
  }) {
    return invoke<{ ok: true; idempotent?: boolean; kind?: 'owner' | 'member' }>(cfg, {
      action: 'upgrade-vault-identity',
      ...params,
    });
  },

  createInvite(cfg: CollabEdgeConfig, params: {
    spaceId: string;
    deviceId: string;
    inviterCommit: string;
    seatId?: string;
  }) {
    return invoke<{
      inviteId: string;
      inviteToken: string;
      expiresAt: string;
      seatId?: string | null;
    }>(cfg, {
      action: 'create-invite',
      ...params,
    });
  },

  revealInvite(cfg: CollabEdgeConfig, params: {
    spaceId: string;
    inviteId: string;
    deviceId: string;
    inviterNonce: string;
  }) {
    return invoke<{ ok: true }>(cfg, {
      action: 'reveal-invite',
      ...params,
    });
  },

  revokeInvite(cfg: CollabEdgeConfig, params: { spaceId: string; deviceId: string; inviteId: string }) {
    return invoke<{ ok: true }>(cfg, { action: 'revoke-invite', ...params });
  },

  acceptInvite(cfg: CollabEdgeConfig, params: {
    inviteToken: string;
    deviceId: string;
    boxPublicHex: string;
    inviteeNonce: string;
    label: string;
    isVaultIdentity?: boolean;
  }) {
    return invoke<{
      ok: true;
      inviteId: string;
      spaceId: string;
      inviterDeviceId: string;
      inviterBoxHex: string;
      inviterCommit: string;
      includesSeat?: boolean;
    }>(cfg, { action: 'accept-invite', ...params });
  },

  admitMember(cfg: CollabEdgeConfig, params: {
    spaceId: string;
    inviteId: string;
    deviceId: string;
    signedRoster: SignedCollabRoster;
    wrappedKey: WrappedSpaceKey;
    rosterRevision: number;
    keyVersion: number;
    role?: 'member' | 'backup';
  }) {
    return invoke<{ ok: true; seatAssigned?: boolean }>(cfg, { action: 'admit-member', ...params });
  },

  setRole(cfg: CollabEdgeConfig, params: {
    spaceId: string;
    deviceId: string;
    targetDeviceId: string;
    role: 'backup' | 'member';
    signedRoster: SignedCollabRoster;
    rosterRevision: number;
  }) {
    return invoke<{ ok: true }>(cfg, { action: 'set-role', ...params });
  },

  removeMember(cfg: CollabEdgeConfig, params: {
    spaceId: string;
    deviceId: string;
    targetDeviceId: string;
    signedRoster: SignedCollabRoster;
    wrappedKeys: WrappedSpaceKey[];
    rosterRevision: number;
    keyVersion: number;
  }) {
    return invoke<{ ok: true; keyVersion: number }>(cfg, { action: 'remove-member', ...params });
  },

  leaveSpace(cfg: CollabEdgeConfig, params: { spaceId: string; deviceId: string }) {
    return invoke<{ ok: true }>(cfg, { action: 'leave-space', ...params });
  },

  closeSpace(cfg: CollabEdgeConfig, params: { spaceId: string; deviceId: string }) {
    return invoke<{ ok: true }>(cfg, { action: 'close-space', ...params });
  },

  requestDeviceApproval(cfg: CollabEdgeConfig, params: {
    deviceId: string;
    boxPublicHex: string;
    requesterCommit: string;
    label: string;
    spaceId: string;
  }) {
    return invoke<{ approvalId: string; expiresAt: string }>(cfg, {
      action: 'request-device-approval',
      ...params,
    });
  },

  challengeDeviceApproval(cfg: CollabEdgeConfig, params: {
    approvalId: string;
    spaceId: string;
    deviceId: string;
    boxPublicHex: string;
    approverNonce: string;
  }) {
    return invoke<{ ok: true }>(cfg, {
      action: 'challenge-device-approval',
      ...params,
    });
  },

  revealDeviceApproval(cfg: CollabEdgeConfig, params: {
    approvalId: string;
    deviceId: string;
    requesterNonce: string;
  }) {
    return invoke<{ ok: true }>(cfg, {
      action: 'reveal-device-approval',
      ...params,
    });
  },

  approveDevice(cfg: CollabEdgeConfig, params: {
    approvalId: string;
    deviceId: string;
    grants: Array<{
      spaceId: string;
      signedRoster?: SignedCollabRoster;
      deviceGrant?: SignedCollabDeviceGrant;
      wrappedKey: WrappedSpaceKey;
      wrappedKeys?: WrappedSpaceKey[];
      rosterRevision?: number;
      keyVersion: number;
      role?: CollabRole;
      rotateKey?: boolean;
      revokeOldDeviceId?: string;
    }>;
  }) {
    return invoke<{ ok: true }>(cfg, { action: 'approve-device', ...params });
  },

  denyDeviceApproval(cfg: CollabEdgeConfig, params: { approvalId: string; deviceId?: string }) {
    return invoke<{ ok: true }>(cfg, { action: 'deny-device-approval', ...params });
  },

  registerBlob(cfg: CollabEdgeConfig, params: {
    spaceId: string;
    deviceId: string;
    blobId: string;
    sizeBytes: number;
    multipart?: boolean;
  }) {
    return invoke<{ ok: true; usedBytes: number; limitBytes: number; uploadTicket?: BlobTicket }>(cfg, {
      action: 'register-blob',
      ...params,
    });
  },

  blobMpTicket(cfg: CollabEdgeConfig, params: { spaceId: string; deviceId: string; blobId: string }) {
    return invoke<{ ticket: BlobTicket }>(cfg, { action: 'blob-mp-ticket', ...params });
  },

  blobTicket(cfg: CollabEdgeConfig, params: { spaceId: string; deviceId: string; blobId: string }) {
    return invoke<{ ticket: BlobTicket }>(cfg, { action: 'blob-ticket', ...params });
  },

  deleteBlob(cfg: CollabEdgeConfig, params: { spaceId: string; deviceId: string; blobId: string }, beforeSend: () => void) {
    return invoke<{ ok: true }>(cfg, { action: 'delete-blob', ...params }, beforeSend);
  },

  createSeatLink(cfg: CollabEdgeConfig, params: { seatId: string; label?: string }) {
    return invoke<{ seatId: string; seatToken: string; expiresAt: string }>(cfg, {
      action: 'create-seat-link',
      ...params,
    });
  },

  cancelSeatLink(cfg: CollabEdgeConfig, params: { seatId: string }) {
    return invoke<{ ok: true }>(cfg, { action: 'cancel-seat-link', ...params });
  },

  claimSeat(cfg: CollabEdgeConfig, params: { seatToken: string; label?: string }) {
    return invoke<{ ok: true; seatId: string }>(cfg, { action: 'claim-seat', ...params });
  },

  assignSeat(cfg: CollabEdgeConfig, params: { seatId: string; assigneePubkey: string; label: string }) {
    return invoke<{ ok: true }>(cfg, { action: 'assign-seat', ...params });
  },

  reclaimSeat(cfg: CollabEdgeConfig, params: { seatId: string }) {
    return invoke<{ ok: true }>(cfg, { action: 'reclaim-seat', ...params });
  },

  fetchRoomTicket(cfg: CollabEdgeConfig, params: { spaceId: string; deviceId: string; reconcile?: boolean }) {
    return invoke<{ ticket: RoomTicket } & RoomTicket>(cfg, { action: 'room-ticket', ...params });
  },
};
