/**
 * Server metadata polling, member admission/role/removal, device approvals,
 * and encrypted shared-blob upload/download handlers for `SharedSpaceWorkspace`.
 */

import { useCallback, useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { collabDeviceApprovalWords, type CollabRole, type CollabRosterMember } from '@notes/shared/collab';
import {
  collabServerClient,
  type ServerDepartedMemberRow,
  type ServerDeviceApprovalRow,
  type ServerSharedInviteRow,
} from './collabClient';
import { MAX_SHARED_MEMBERS } from './collabConfig';
import { deleteSharedBlob, deleteStoredSharedSpace, saveSpaceTrustAnchor } from './collabStore';
import type { ActiveInviteLink } from './SharedSpaceModals';
import type { SharedSpaceSummary } from './sharedSpacesIndex';
import type { WorkspaceRuntime } from './useSharedSpaceRuntime';
import { downloadEncryptedBlob, uploadEncryptedBlob } from './wsRelay';

export function useSharedSpaceMembers({
  space,
  runtime,
  members,
  selfRole,
  pollActive,
  skipPersistRef,
  onReloadRuntime,
  onDeleted,
  onCloseModals,
}: {
  space: SharedSpaceSummary;
  runtime: WorkspaceRuntime;
  members: readonly CollabRosterMember[];
  selfRole: CollabRole;
  pollActive: boolean;
  skipPersistRef: React.MutableRefObject<boolean>;
  onReloadRuntime: () => void;
  onDeleted: () => void;
  onCloseModals: () => void;
}) {
  const { t } = useTranslation(['collab', 'security']);
  const { session, liveMode, edgeCfg, selfPubkey, ownerPubkey, ownerDeviceId, partnerDevice, partnerSession } = runtime;
  const [partnerAdmitted, setPartnerAdmitted] = useState(false);
  const [activeInvite, setActiveInvite] = useState<ActiveInviteLink | null>(null);
  const [pendingInvites, setPendingInvites] = useState<ServerSharedInviteRow[]>([]);
  const [availableSeatIds, setAvailableSeatIds] = useState<string[]>([]);
  const [deviceApprovals, setDeviceApprovals] = useState<ServerDeviceApprovalRow[]>([]);
  const [departedMembers, setDepartedMembers] = useState<ServerDepartedMemberRow[]>([]);
  const [approvalReq, setApprovalReq] = useState<{ approvalId: string; words: [string, string, string, string] } | null>(null);
  const [approvalError, setApprovalError] = useState<string | null>(null);

  const refreshServerMeta = useCallback(async () => {
    if (!liveMode || !edgeCfg) return;
    try {
      const snap = await collabServerClient.list(edgeCfg);
      setPendingInvites(snap.invites.filter((i) => i.space_id === space.spaceId));
      setAvailableSeatIds(snap.seats.filter((s) => !s.assigned_pubkey).map((s) => s.id));
      setDeviceApprovals(snap.deviceApprovals.filter((a) => !a.space_id || a.space_id === space.spaceId));
      setDepartedMembers((snap.departedMembers ?? []).filter((d) => d.space_id === space.spaceId));

      if (runtime.needsDeviceApproval && approvalReq) {
        const found = snap.memberships.find(
          (m) => m.space_id === space.spaceId && m.device_id === session.device.deviceId,
        );
        if (found) {
          const serverSpace = snap.spaces.find((s) => s.id === space.spaceId);
          const grant = found.device_grant;
          const approvers = grant
            ? [grant.payload.sponsorDeviceId, ...grant.payload.trustedAdminIds]
            : [found.wrapped_key.senderDeviceId, ...(serverSpace?.owner_device_id ? [serverSpace.owner_device_id] : [])];
          await saveSpaceTrustAnchor({
            spaceId: space.spaceId,
            pinnedApprovers: approvers,
            wrapSender: { deviceId: found.wrapped_key.senderDeviceId, keyVersion: found.key_version },
            minRevision: 1,
            minKeyVersion: 1,
          });
          onReloadRuntime();
        }
      }
    } catch {
      /* ignore transient refresh failure */
    }
  }, [liveMode, edgeCfg, space.spaceId, runtime.needsDeviceApproval, approvalReq, session.device.deviceId, onReloadRuntime]);

  const shouldPoll = liveMode && (pollActive || (runtime.needsDeviceApproval && Boolean(approvalReq)));
  useEffect(() => {
    if (!shouldPoll) return;
    void refreshServerMeta();
    const timer = window.setInterval(() => void refreshServerMeta(), 3000);
    return () => window.clearInterval(timer);
  }, [shouldPoll, refreshServerMeta]);

  const activeDeparted = useMemo(
    () => departedMembers.filter((d) => members.some((m) => m.deviceId === d.device_id)),
    [departedMembers, members],
  );

  const handleCreateInvite = async (seatId?: string) => {
    if (!liveMode || !edgeCfg) return;
    setActiveInvite(await collabServerClient.createInvite(edgeCfg, {
      spaceId: space.spaceId,
      deviceId: session.device.deviceId,
      ...(seatId ? { seatId } : {}),
    }));
    await refreshServerMeta();
  };

  const handleAdmitServerInvite = async (invite: ServerSharedInviteRow, role: 'member' | 'backup') => {
    if (!liveMode || !edgeCfg || !invite.invitee_device_id || !invite.invitee_box_hex || members.length >= MAX_SHARED_MEMBERS) return;
    const prepared = await session.prepareAdmitMember({
      deviceId: invite.invitee_device_id,
      boxPublicHex: invite.invitee_box_hex,
      label: invite.invitee_label || t('defaults.collaborator'),
      role,
    });
    await collabServerClient.admitMember(edgeCfg, {
      spaceId: space.spaceId,
      inviteId: invite.id,
      deviceId: session.device.deviceId,
      signedRoster: prepared.artifact.signedRoster,
      wrappedKey: prepared.artifact.wrappedKey!,
      rosterRevision: prepared.artifact.rosterRevision,
      keyVersion: prepared.artifact.keyVersion,
      role,
    });
    await prepared.apply();
    await refreshServerMeta();
  };

  const handleRevokeInvite = async (inviteId: string) => {
    if (!liveMode || !edgeCfg) return;
    await collabServerClient.revokeInvite(edgeCfg, {
      spaceId: space.spaceId,
      deviceId: session.device.deviceId,
      inviteId,
    });
    await refreshServerMeta();
  };

  const handleAdmitDemoPartner = async () => {
    if (members.length >= MAX_SHARED_MEMBERS) return;
    await session.admitMember({
      deviceId: partnerDevice.deviceId,
      boxPublicHex: partnerDevice.boxPublicHex,
      label: 'Sara',
      role: 'member',
    });
    partnerSession?.connectToRelay();
    setPartnerAdmitted(true);
  };

  const handleSetRole = async (targetDeviceId: string, role: 'backup' | 'member') => {
    const prepared = await session.prepareSetMemberRole(targetDeviceId, role);
    if (liveMode && edgeCfg) {
      await collabServerClient.setRole(edgeCfg, {
        spaceId: space.spaceId,
        deviceId: session.device.deviceId,
        targetDeviceId,
        role,
        signedRoster: prepared.artifact.signedRoster,
        rosterRevision: prepared.artifact.rosterRevision,
      });
    }
    await prepared.apply();
  };

  const inSpace = (row: { space_id: string }) => row.space_id === space.spaceId;

  const handleRemoveMember = async (targetDeviceId: string) => {
    const snap = liveMode && edgeCfg ? await collabServerClient.list(edgeCfg) : null;
    const group = snap?.memberDeviceGroups?.find((g) => inSpace(g) && g.device_ids.includes(targetDeviceId));
    const ownGroup = group?.is_self && group.device_ids.includes(session.device.deviceId);
    const prepared = await session.prepareRemoveMember(targetDeviceId, snap ? {
      ownDeviceIds: ownGroup ? group.device_ids : snap.memberships.filter(inSpace).map((m) => m.device_id),
      siblingDeviceIds: group && !ownGroup ? group.device_ids : [],
      departedDeviceIds: (snap.departedMembers ?? []).filter(inSpace).map((m) => m.device_id),
      deviceGrants: (snap.deviceGrants ?? []).filter(inSpace).map((g) => g.device_grant),
    } : undefined);
    if (!prepared) return;
    if (liveMode && edgeCfg) {
      await collabServerClient.removeMember(edgeCfg, {
        spaceId: space.spaceId,
        deviceId: session.device.deviceId,
        targetDeviceId,
        signedRoster: prepared.artifact.signedRoster,
        wrappedKeys: prepared.artifact.wrappedKeys,
        rosterRevision: prepared.artifact.rosterRevision,
        keyVersion: prepared.artifact.keyVersion,
      });
    }
    await prepared.apply();
    if (liveMode) await refreshServerMeta();
    if (targetDeviceId === partnerDevice.deviceId) setPartnerAdmitted(false);
  };

  const handleApproveDevice = async (approval: ServerDeviceApprovalRow, rotateKey: boolean) => {
    if (selfRole === 'member') {
      const prepared = await session.prepareApproveOwnDevice({
        deviceId: approval.requester_device_id,
        boxPublicHex: approval.requester_box_hex,
        label: approval.requester_label || t('defaults.myDevice'),
      });
      if (liveMode && edgeCfg) {
        await collabServerClient.approveDevice(edgeCfg, {
          approvalId: approval.id,
          deviceId: session.device.deviceId,
          grants: [{
            spaceId: space.spaceId,
            deviceGrant: prepared.grant,
            wrappedKey: prepared.wrappedKey,
            keyVersion: prepared.keyVersion,
          }],
        });
      }
      await prepared.apply();
      if (liveMode) await refreshServerMeta();
      return;
    }

    const isSelfApproval = Boolean(selfPubkey && approval.pubkey === selfPubkey);
    const isOwnerRecovery = Boolean(rotateKey && ownerPubkey && approval.pubkey === ownerPubkey);
    const targetRole: CollabRole = approval.prior_role ?? (isSelfApproval ? selfRole : isOwnerRecovery ? 'owner' : 'member');
    const revokeOldDeviceId = rotateKey ? approval.prior_device_id ?? (isOwnerRecovery && ownerDeviceId ? ownerDeviceId : undefined) : undefined;
    const snap = rotateKey && liveMode && edgeCfg ? await collabServerClient.list(edgeCfg) : null;
    const prepared = await session.prepareApproveReplacementDevice({
      deviceId: approval.requester_device_id,
      boxPublicHex: approval.requester_box_hex,
      label: approval.requester_label || t('workspace.replacementDevice'),
      role: targetRole,
      rotateKey,
      revokeOldDeviceId,
      departedDeviceIds: snap?.departedMembers?.filter(inSpace).map((m) => m.device_id),
      deviceGrants: (snap?.deviceGrants ?? []).filter(inSpace).map((g) => g.device_grant),
    });
    if (liveMode && edgeCfg) {
      await collabServerClient.approveDevice(edgeCfg, {
        approvalId: approval.id,
        deviceId: session.device.deviceId,
        grants: [{
          spaceId: space.spaceId,
          signedRoster: prepared.artifact.signedRoster,
          wrappedKey: prepared.artifact.wrappedKey!,
          wrappedKeys: prepared.artifact.wrappedKeys,
          rosterRevision: prepared.artifact.rosterRevision,
          keyVersion: prepared.artifact.keyVersion,
          role: targetRole,
          rotateKey,
          revokeOldDeviceId,
        }],
      });
    }
    await prepared.apply();
    if (liveMode) await refreshServerMeta();
  };

  const handleDenyDevice = async (approvalId: string) => {
    if (!liveMode || !edgeCfg) return;
    await collabServerClient.denyDeviceApproval(edgeCfg, { approvalId, deviceId: session.device.deviceId });
    await refreshServerMeta();
  };

  const handleUploadBlob = useCallback(async (blobId: string, ciphertext: Uint8Array) => {
    if (!liveMode || !edgeCfg) return;
    const reg = await collabServerClient.registerBlob(edgeCfg, {
      spaceId: space.spaceId,
      deviceId: session.device.deviceId,
      blobId,
      sizeBytes: ciphertext.byteLength,
    });
    if (reg.uploadTicket) await uploadEncryptedBlob(reg.uploadTicket, ciphertext);
  }, [liveMode, edgeCfg, space.spaceId, session.device.deviceId]);

  const handleDownloadBlob = useCallback(async (blobId: string) => {
    if (!liveMode || !edgeCfg) return null;
    const { ticket } = await collabServerClient.blobTicket(edgeCfg, {
      spaceId: space.spaceId,
      deviceId: session.device.deviceId,
      blobId,
    });
    return downloadEncryptedBlob(ticket);
  }, [liveMode, edgeCfg, space.spaceId, session.device.deviceId]);

  const handleDeleteBlob = useCallback(async (blobId: string) => {
    await deleteSharedBlob(blobId);
    if (liveMode && edgeCfg) {
      await collabServerClient.deleteBlob(edgeCfg, {
        spaceId: space.spaceId,
        deviceId: session.device.deviceId,
        blobId,
      }).catch(() => {});
    }
  }, [liveMode, edgeCfg, space.spaceId, session.device.deviceId]);

  const exitAndForgetSpace = async (mode: 'leave' | 'close') => {
    if (liveMode && edgeCfg) {
      const payload = { spaceId: space.spaceId, deviceId: session.device.deviceId };
      if (mode === 'leave') await collabServerClient.leaveSpace(edgeCfg, payload);
      else await collabServerClient.closeSpace(edgeCfg, payload);
    }
    skipPersistRef.current = true;
    await deleteStoredSharedSpace(space.spaceId);
    onCloseModals();
    onDeleted();
  };

  const handleRequestDeviceApproval = async () => {
    if (!liveMode || !edgeCfg) return;
    setApprovalError(null);
    try {
      const res = await collabServerClient.requestDeviceApproval(edgeCfg, {
        deviceId: session.device.deviceId,
        boxPublicHex: session.device.boxPublicHex,
        label: t('security:custody.rowDevice'),
        spaceId: space.spaceId,
      });
      const words = collabDeviceApprovalWords({
        spaceId: space.spaceId,
        requesterDeviceId: session.device.deviceId,
        requesterBoxHex: session.device.boxPublicHex,
        approvalNonce: res.approvalNonce,
      });
      setApprovalReq({ approvalId: res.approvalId, words });
    } catch (err) {
      setApprovalError(err instanceof Error ? err.message : t('workspace.errorRequestApproval'));
    }
  };

  return {
    partnerAdmitted,
    activeInvite,
    pendingInvites,
    availableSeatIds,
    deviceApprovals,
    activeDeparted,
    approvalReq,
    approvalError,
    handleCreateInvite,
    handleAdmitServerInvite,
    handleRevokeInvite,
    handleAdmitDemoPartner,
    handleSetRole,
    handleRemoveMember,
    handleApproveDevice,
    handleDenyDevice,
    handleUploadBlob,
    handleDownloadBlob,
    handleDeleteBlob,
    handleLeaveSpace: () => exitAndForgetSpace('leave'),
    handleCloseSpace: () => exitAndForgetSpace('close'),
    handleRequestDeviceApproval,
  };
}
