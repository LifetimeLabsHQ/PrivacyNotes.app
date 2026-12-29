/**
 * Server metadata polling, member admission/role/removal, device approvals,
 * and encrypted shared-blob upload/download handlers for `SharedSpaceWorkspace`.
 */

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import i18n from '../i18n';
import type { CollabRole, CollabRosterMember } from '@notes/shared/collab';
import {
  collabServerClient,
  type ServerDepartedMemberRow,
  type ServerDeviceApprovalRow,
  type ServerSharedInviteRow,
} from './collabClient';
import { MAX_SHARED_MEMBERS } from './collabConfig';
import {
  challengeDeviceApprovalSas,
  confirmRequesterApprovalSas,
  persistCreatedInviteSas,
  persistRequestedApprovalSas,
  prepareDeviceApprovalCommitment,
  prepareInviteCommitment,
  processAcceptedInviteSas,
  processRequesterApprovalSas,
  verifyApproverApprovalSas,
  type RequesterApprovalState,
  type VerifiedApprovalSas,
  type VerifiedInviteSas,
} from './collabSas';
import {
  deleteCollabSas,
  deleteSharedBlob,
  deleteStoredSharedSpace,
  loadLatestCollabSasForSpace,
  saveSpaceTrustAnchor,
  type StoredApprovalRequesterSas,
} from './collabStore';
import type { ActiveInviteLink } from './SharedSpaceModals';
import { RELAY_LIMIT_ERROR, WAITING_FOR_SNAPSHOT } from './encryptedYjsSession';
import type { SharedSpaceSummary } from './sharedSpacesIndex';
import { countSharedBlobRefs } from './sharedSpaceModel';
import type { DeleteSharedBlob, UploadSharedBlob } from './useSharedItemActions';
import type { WorkspaceRuntime } from './useSharedSpaceRuntime';
import type { SharedBlobTransport } from './sharedChunkedBlob';
import { downloadEncryptedBlob, uploadEncryptedBlob, type BlobTicket } from './wsRelay';

export function admissionBlocker(deviceCount: number): string | null {
  return deviceCount < MAX_SHARED_MEMBERS ? null : i18n.t('collab:errors.deviceLimit', {
    max: MAX_SHARED_MEMBERS,
    defaultValue: 'This Space has reached its limit of {{max}} devices. Remove a device before admitting another.',
  });
}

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
  const { session, liveMode, edgeCfg, selfPubkey, partnerDevice, partnerSession } = runtime;
  const [partnerAdmitted, setPartnerAdmitted] = useState(false);
  const [activeInvite, setActiveInvite] = useState<ActiveInviteLink | null>(null);
  const [pendingInvites, setPendingInvites] = useState<ServerSharedInviteRow[]>([]);
  const [verifiedInvites, setVerifiedInvites] = useState<Record<string, VerifiedInviteSas>>({});
  const [availableSeatIds, setAvailableSeatIds] = useState<string[]>([]);
  const [deviceApprovals, setDeviceApprovals] = useState<ServerDeviceApprovalRow[]>([]);
  const [verifiedApprovals, setVerifiedApprovals] = useState<Record<string, VerifiedApprovalSas>>({});
  const [departedMembers, setDepartedMembers] = useState<ServerDepartedMemberRow[]>([]);
  const [approvalReq, setApprovalReq] = useState<RequesterApprovalState | null>(null);
  const approvalId = approvalReq?.approvalId;
  const [approvalError, setApprovalError] = useState<string | null>(null);
  const autoChallengedRef = useRef<Set<string>>(new Set());

  const refreshServerMeta = useCallback(async () => {
    if (!liveMode || !edgeCfg) return;
    try {
      const snap = await collabServerClient.list(edgeCfg);
      const { needsKeyWrap, keyVersion } = session.getStatus();
      if (needsKeyWrap && !runtime.needsDeviceApproval) {
        const row = snap.memberships.find(m => m.space_id === space.spaceId && m.device_id === session.device.deviceId);
        if (row && row.key_version > keyVersion && row.wrapped_key.keyVersion === row.key_version) onReloadRuntime();
        return;
      }
      const spaceInvites = snap.invites.filter((i) => i.space_id === space.spaceId);
      const spaceApprovals = snap.deviceApprovals.filter((a) => a.status === 'pending' && (!a.space_id || a.space_id === space.spaceId));
      setPendingInvites(spaceInvites);
      setAvailableSeatIds(snap.seats.filter((s) => !s.assigned_pubkey).map((s) => s.id));
      setDeviceApprovals(spaceApprovals);
      setDepartedMembers((snap.departedMembers ?? []).filter((d) => d.space_id === space.spaceId));

      const nextInvites: Record<string, VerifiedInviteSas> = {};
      for (const inv of spaceInvites) {
        if (inv.status !== 'accepted') continue;
        try {
          nextInvites[inv.id] = await processAcceptedInviteSas({
            spaceId: space.spaceId,
            selfDevice: session.device,
            invite: inv,
            onReveal: async (inviterNonce) => {
              await collabServerClient.revealInvite(edgeCfg, {
                spaceId: space.spaceId,
                inviteId: inv.id,
                deviceId: session.device.deviceId,
                inviterNonce,
              });
            },
          });
        } catch {
          nextInvites[inv.id] = { status: 'verifying' };
        }
      }
      setVerifiedInvites(nextInvites);

      if (!runtime.needsDeviceApproval) {
        const nextApprovals: Record<string, VerifiedApprovalSas> = {};
        for (const req of spaceApprovals) {
          if (
            selfPubkey &&
            req.pubkey === selfPubkey &&
            !req.approver_nonce &&
            req.requester_device_id !== session.device.deviceId &&
            !autoChallengedRef.current.has(req.id)
          ) {
            autoChallengedRef.current.add(req.id);
            try {
              await challengeDeviceApprovalSas({
                spaceId: space.spaceId,
                selfDevice: session.device,
                row: req,
                onChallenge: async (approverNonce) => {
                  await collabServerClient.challengeDeviceApproval(edgeCfg, {
                    approvalId: req.id,
                    spaceId: space.spaceId,
                    deviceId: session.device.deviceId,
                    boxPublicHex: session.device.boxPublicHex,
                    approverNonce,
                  });
                },
              });
            } catch {
              autoChallengedRef.current.delete(req.id);
            }
          }
          nextApprovals[req.id] = await verifyApproverApprovalSas({
            spaceId: space.spaceId,
            selfDevice: session.device,
            row: req,
          });
        }
        setVerifiedApprovals(nextApprovals);
      }

      if (runtime.needsDeviceApproval && approvalId) {
        const ownRow = snap.deviceApprovals.find((a) => a.id === approvalId);
        const reqState = await processRequesterApprovalSas({
          spaceId: space.spaceId,
          selfDevice: session.device,
          approvalId,
          row: ownRow,
          onReveal: async (requesterNonce) => {
            await collabServerClient.revealDeviceApproval(edgeCfg, {
              approvalId,
              deviceId: session.device.deviceId,
              requesterNonce,
            });
          },
        });
        if (reqState?.status === 'denied' || reqState?.status === 'tampered') {
          if (reqState.status === 'tampered') await deleteCollabSas('approval-req', approvalId);
          setApprovalReq(null);
          setApprovalError(t(reqState.status === 'denied' ? 'errors.approvalDenied' : 'errors.approvalVerificationFailed'));
          return;
        }
        if (reqState?.status === 'ready') {
          setApprovalReq(reqState);
          if (!reqState.confirmedByUser) return;
          const found = snap.memberships.find(
            (m) => m.space_id === space.spaceId && m.device_id === session.device.deviceId,
          );
          if (found) {
            const grant = found.device_grant;
            if (
              found.wrapped_key.senderDeviceId !== reqState.approverDeviceId ||
              (grant && grant.payload.sponsorDeviceId !== reqState.approverDeviceId)
            ) {
              await deleteCollabSas('approval-req', approvalId);
              setApprovalReq(null);
              setApprovalError(t('errors.approvalVerificationFailed'));
              return;
            }
            // Pin strictly to the SAS-verified approver; initFromServer verifies any self device_grant from it.
            await saveSpaceTrustAnchor({
              spaceId: space.spaceId,
              pinnedApprovers: [reqState.approverDeviceId],
              wrapSender: { deviceId: reqState.approverDeviceId, keyVersion: found.key_version },
              minRevision: 1,
              minKeyVersion: 1,
            });
            await deleteCollabSas('approval-req', approvalId);
            onReloadRuntime();
          }
        }
      }
    } catch {
      /* ignore transient refresh failure */
    }
  }, [liveMode, edgeCfg, space.spaceId, runtime.needsDeviceApproval, approvalId, session, selfPubkey, onReloadRuntime, t]);

  const shouldPoll = liveMode && (pollActive || (runtime.needsDeviceApproval ? Boolean(approvalId) : session.getStatus().needsKeyWrap));
  useEffect(() => {
    let active = true;
    if (runtime.needsDeviceApproval && liveMode && !approvalId) {
      void loadLatestCollabSasForSpace<StoredApprovalRequesterSas>('approval-req', space.spaceId).then((stored) => {
        if (!active || !stored || stored.requesterDeviceId !== session.device.deviceId) return;
        setApprovalReq((prev) => prev ?? { status: 'waiting-approver', approvalId: stored.approvalId, words: null });
      });
    }
    if (!shouldPoll) return () => { active = false; };
    void refreshServerMeta();
    const timer = window.setInterval(() => void refreshServerMeta(), 3000);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [shouldPoll, refreshServerMeta, runtime.needsDeviceApproval, liveMode, approvalId, space.spaceId, session.device.deviceId]);

  const activeDeparted = useMemo(
    () => departedMembers.filter((d) => members.some((m) => m.deviceId === d.device_id)),
    [departedMembers, members],
  );

  const handleCreateInvite = async (seatId?: string) => {
    if (!liveMode || !edgeCfg) return;
    const { inviterNonce, inviterCommit } = prepareInviteCommitment(space.spaceId, session.device);
    const created = await collabServerClient.createInvite(edgeCfg, {
      spaceId: space.spaceId,
      deviceId: session.device.deviceId,
      inviterCommit,
      ...(seatId ? { seatId } : {}),
    });
    await persistCreatedInviteSas({
      inviteId: created.inviteId,
      spaceId: space.spaceId,
      selfDevice: session.device,
      inviterNonce,
      inviterCommit,
      expiresAt: created.expiresAt,
    });
    setActiveInvite({ ...created, inviterCommit });
    await refreshServerMeta();
  };

  const handleAdmitServerInvite = async (invite: ServerSharedInviteRow, role: 'member' | 'backup') => {
    if (!liveMode || !edgeCfg) return;
    const blocker = admissionBlocker(session.getStatus().members.length);
    if (blocker) throw new Error(blocker);
    const verified = verifiedInvites[invite.id];
    if (!verified || verified.status !== 'ready') {
      throw new Error(t('errors.inviteVerificationFailed'));
    }
    const prepared = await session.prepareAdmitMember({
      deviceId: verified.inviteeDeviceId,
      boxPublicHex: verified.inviteeBoxHex,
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
    await deleteCollabSas('invite', invite.id);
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
    await deleteCollabSas('invite', inviteId);
    await refreshServerMeta();
  };

  const handleAdmitDemoPartner = async () => {
    if (!partnerDevice) return;
    const blocker = admissionBlocker(session.getStatus().members.length);
    if (blocker) throw new Error(blocker);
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
    const snap = liveMode && edgeCfg ? await collabServerClient.list(edgeCfg) : null;
    const group = snap?.memberDeviceGroups?.find(g => inSpace(g) && g.device_ids.includes(targetDeviceId));
    const prepared = await session.prepareSetMemberRole(targetDeviceId, role, group?.device_ids);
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

  const rotationError = (error: unknown): never => {
    if (error instanceof Error && error.message === WAITING_FOR_SNAPSHOT) {
      throw new Error(t('people.rotationPending', { defaultValue: 'Wait for this Space to finish syncing before changing members.' }));
    }
    if (error instanceof Error && error.message === RELAY_LIMIT_ERROR) {
      throw new Error(t('people.rotationTooLarge', { defaultValue: 'This Space is too large to rotate its key. Reduce its size and try again.' }));
    }
    throw error;
  };

  const handleRemoveMember = async (targetDeviceId: string) => {
    const snap = liveMode && edgeCfg ? await collabServerClient.list(edgeCfg) : null;
    const group = snap?.memberDeviceGroups?.find((g) => inSpace(g) && g.device_ids.includes(targetDeviceId));
    const ownGroup = group?.is_self && group.device_ids.includes(session.device.deviceId);
    const prepared = await session.prepareRemoveMember(targetDeviceId, snap ? {
      ownDeviceIds: ownGroup ? group.device_ids : snap.memberships.filter(inSpace).map((m) => m.device_id),
      siblingDeviceIds: group && !ownGroup ? group.device_ids : [],
      departedDeviceIds: (snap.departedMembers ?? []).filter(inSpace).map((m) => m.device_id),
      deviceGrants: (snap.deviceGrants ?? []).filter(inSpace).map((g) => g.device_grant),
    } : undefined).catch(rotationError);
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
    if (targetDeviceId === partnerDevice?.deviceId) setPartnerAdmitted(false);
  };

  const handleChallengeDeviceApproval = async (approval: ServerDeviceApprovalRow) => {
    if (!liveMode || !edgeCfg) return;
    await challengeDeviceApprovalSas({
      spaceId: space.spaceId,
      selfDevice: session.device,
      row: approval,
      onChallenge: async (approverNonce) => {
        await collabServerClient.challengeDeviceApproval(edgeCfg, {
          approvalId: approval.id,
          spaceId: space.spaceId,
          deviceId: session.device.deviceId,
          boxPublicHex: session.device.boxPublicHex,
          approverNonce,
        });
      },
    });
    await refreshServerMeta();
  };

  const handleApproveDevice = async (approval: ServerDeviceApprovalRow, rotateKey: boolean, selectedDeviceId?: string) => {
    let targetDeviceId = approval.requester_device_id;
    let targetBoxHex = approval.requester_box_hex;
    if (liveMode) {
      const checked = await verifyApproverApprovalSas({
        spaceId: space.spaceId,
        selfDevice: session.device,
        row: approval,
      });
      if (checked.status !== 'ready') {
        throw new Error(t('errors.approvalVerificationFailed'));
      }
      targetDeviceId = checked.requesterDeviceId;
      targetBoxHex = checked.requesterBoxHex;
    }

    const isSelfApproval = Boolean(selfPubkey && approval.pubkey === selfPubkey);
    const snap = rotateKey && liveMode && edgeCfg ? await collabServerClient.list(edgeCfg) : null;
    const current = session.getStatus().members;
    const selected = current.find(m => m.deviceId === selectedDeviceId);
    const caller = current.find(m => m.deviceId === session.device.deviceId);
    if (!caller || caller.role !== selfRole || (caller.role === 'member' && (!isSelfApproval || rotateKey)) ||
        (rotateKey && !selected) || (selectedDeviceId && (!selected || selected.deviceId === caller.deviceId ||
          selected.role === 'owner' || selected.role !== members.find(m => m.deviceId === selectedDeviceId)?.role))) {
      throw new Error(t('errors.approvalVerificationFailed'));
    }
    if (caller.role === 'member') {
      const prepared = await session.prepareApproveOwnDevice({
        deviceId: targetDeviceId,
        boxPublicHex: targetBoxHex,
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
      await deleteCollabSas('approval-app', approval.id);
      await prepared.apply();
      if (liveMode) await refreshServerMeta();
      return;
    }

    const targetRole = isSelfApproval ? caller.role : selected?.role ?? 'member';
    const revokeOldDeviceId = rotateKey ? selected?.deviceId : undefined;
    const prepared = await session.prepareApproveReplacementDevice({
      deviceId: targetDeviceId,
      boxPublicHex: targetBoxHex,
      label: approval.requester_label || t('workspace.replacementDevice'),
      role: targetRole,
      rotateKey,
      revokeOldDeviceId,
      departedDeviceIds: snap?.departedMembers?.filter(inSpace).map((m) => m.device_id),
      deviceGrants: (snap?.deviceGrants ?? []).filter(inSpace).map((g) => g.device_grant),
    }).catch(rotationError);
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
    await deleteCollabSas('approval-app', approval.id);
    await prepared.apply();
    if (liveMode) await refreshServerMeta();
  };

  const handleDenyDevice = async (approvalId: string) => {
    if (!liveMode || !edgeCfg) return;
    await collabServerClient.denyDeviceApproval(edgeCfg, { approvalId, deviceId: session.device.deviceId });
    await deleteCollabSas('approval-app', approvalId);
    await refreshServerMeta();
  };

  const handleDownloadBlob = useCallback(async (blobId: string) => {
    if (!liveMode || !edgeCfg) return null;
    const { ticket } = await collabServerClient.blobTicket(edgeCfg, {
      spaceId: space.spaceId,
      deviceId: session.device.deviceId,
      blobId,
    });
    return downloadEncryptedBlob(ticket);
  }, [liveMode, edgeCfg, space.spaceId, session.device.deviceId]);

  const activeSession = useRef<typeof session | null>(null);
  useLayoutEffect(() => {
    activeSession.current = session;
    return () => { activeSession.current = null; };
  }, [session]);

  const handleDeleteBlob = useCallback<DeleteSharedBlob>(async (blobId, reason) => {
    // A closed room cannot see newly restored references. Only an unpublished upload
    // belongs exclusively to the operation that staged it (sharedSpaceIntegrity.test.ts).
    const unreferenced = () => (reason === 'unpublished' ||
      (activeSession.current === session && !skipPersistRef.current && session.canRetireBlob())) &&
      !countSharedBlobRefs(session.doc, blobId);
    if (!unreferenced()) return;
    if (liveMode) {
      if (!edgeCfg) throw new Error(t('errors.actionFailed'));
      const result = await collabServerClient.deleteBlob(edgeCfg, {
        spaceId: space.spaceId,
        deviceId: session.device.deviceId,
        blobId,
      }, () => {
        if (!unreferenced()) throw new Error(t('errors.actionFailed'));
      });
      if (result?.ok !== true) throw new Error(t('errors.actionFailed'));
    }
    if (unreferenced()) await deleteSharedBlob(blobId);
  }, [liveMode, edgeCfg, space.spaceId, session, skipPersistRef, t]);

  const blobTransport = useMemo<SharedBlobTransport | undefined>(() => {
    if (!liveMode || !edgeCfg) return;
    const spaceId = space.spaceId;
    const deviceId = session.device.deviceId;
    const scope = (blobId: string) => ({ spaceId, deviceId, blobId });
    const validate = (blobId: string, ticket?: BlobTicket) => {
      if (!ticket?.mac || ticket.spaceId !== spaceId || ticket.deviceId !== deviceId || ticket.blobId !== blobId ||
          !Number.isSafeInteger(ticket.exp) || ticket.exp <= Date.now() / 1000) throw new Error(t('workspace.errorUploadTicket'));
      return ticket;
    };
    return {
      async registerMultipart(blobId, sizeBytes) {
        const { uploadTicket } = await collabServerClient.registerBlob(edgeCfg, { ...scope(blobId), sizeBytes, multipart: true });
        try {
          const ticket = validate(blobId, uploadTicket);
          if (!ticket.multipart || ticket.sizeBytes !== sizeBytes) throw new Error(t('workspace.errorUploadTicket'));
          return ticket;
        } catch (error) {
          await handleDeleteBlob(blobId, 'unpublished');
          throw error;
        }
      },
      async refreshMultipart(blobId) {
        return validate(blobId, (await collabServerClient.blobMpTicket(edgeCfg, scope(blobId))).ticket);
      },
      async getDownloadTicket(blobId) {
        return validate(blobId, (await collabServerClient.blobTicket(edgeCfg, scope(blobId))).ticket);
      },
      deleteUnpublished: blobId => handleDeleteBlob(blobId, 'unpublished'),
    };
  }, [liveMode, edgeCfg, space.spaceId, session.device.deviceId, handleDeleteBlob, t]);

  const handleUploadBlob = useCallback<UploadSharedBlob>(async (blobId, ciphertext, current) => {
    if (!liveMode) return;
    if (!edgeCfg) throw new Error(t('workspace.errorUploadTicket'));
    const { uploadTicket } = await collabServerClient.registerBlob(edgeCfg, {
      spaceId: space.spaceId,
      deviceId: session.device.deviceId,
      blobId,
      sizeBytes: ciphertext.byteLength,
    });
    try {
      if (!current() || !uploadTicket?.mac || uploadTicket.spaceId !== space.spaceId || uploadTicket.deviceId !== session.device.deviceId ||
          uploadTicket.blobId !== blobId || uploadTicket.sizeBytes !== ciphertext.byteLength ||
          !Number.isSafeInteger(uploadTicket.exp) || uploadTicket.exp <= Date.now() / 1000) {
        throw new Error(t('workspace.errorUploadTicket'));
      }
      await uploadEncryptedBlob(uploadTicket, ciphertext);
    } catch (err) {
      await handleDeleteBlob(blobId, 'unpublished');
      throw err;
    }
  }, [liveMode, edgeCfg, space.spaceId, session, handleDeleteBlob, t]);

  const exitAndForgetSpace = async (mode: 'leave' | 'close') => {
    if (liveMode) {
      if (!edgeCfg) throw new Error(t('errors.actionFailed'));
      const payload = { spaceId: space.spaceId, deviceId: session.device.deviceId };
      const result = mode === 'leave' ? await collabServerClient.leaveSpace(edgeCfg, payload) : await collabServerClient.closeSpace(edgeCfg, payload);
      if (result?.ok !== true) throw new Error(t('errors.actionFailed'));
    }
    skipPersistRef.current = true;
    session.destroy();
    await runtime.drainSaves?.();
    await deleteStoredSharedSpace(space.spaceId);
    onCloseModals();
    onDeleted();
  };

  const handleRequestDeviceApproval = async () => {
    if (!liveMode || !edgeCfg) return;
    setApprovalError(null);
    try {
      const { requesterNonce, requesterCommit } = prepareDeviceApprovalCommitment(space.spaceId, session.device);
      const res = await collabServerClient.requestDeviceApproval(edgeCfg, {
        deviceId: session.device.deviceId,
        boxPublicHex: session.device.boxPublicHex,
        requesterCommit,
        label: t('security:custody.rowDevice'),
        spaceId: space.spaceId,
      });
      await persistRequestedApprovalSas({
        approvalId: res.approvalId,
        spaceId: space.spaceId,
        selfDevice: session.device,
        requesterNonce,
        requesterCommit,
        expiresAt: res.expiresAt,
      });
      setApprovalReq({ status: 'waiting-approver', approvalId: res.approvalId, words: null });
    } catch (err) {
      setApprovalError(err instanceof Error ? err.message : t('workspace.errorRequestApproval'));
    }
  };

  const handleConfirmApprovalWords = async () => {
    if (approvalReq?.status !== 'ready' || approvalReq.confirmedByUser) return;
    if (!await confirmRequesterApprovalSas(approvalReq.approvalId, approvalReq.words).catch(() => false)) {
      setApprovalError(t('errors.approvalVerificationFailed'));
      return;
    }
    setApprovalReq({ ...approvalReq, confirmedByUser: true });
    await refreshServerMeta();
  };

  return {
    partnerAdmitted,
    activeInvite,
    pendingInvites,
    verifiedInvites,
    availableSeatIds,
    deviceApprovals,
    verifiedApprovals,
    activeDeparted,
    approvalReq,
    approvalConfirmed: approvalReq?.status === 'ready' && approvalReq.confirmedByUser,
    handleConfirmApprovalWords,
    approvalError,
    handleCreateInvite,
    handleAdmitServerInvite,
    handleRevokeInvite,
    handleAdmitDemoPartner,
    handleSetRole,
    handleRemoveMember,
    handleChallengeDeviceApproval,
    handleApproveDevice,
    handleDenyDevice,
    blobTransport,
    handleUploadBlob,
    handleDownloadBlob,
    handleDeleteBlob,
    handleLeaveSpace: () => exitAndForgetSpace('leave'),
    handleCloseSpace: () => exitAndForgetSpace('close'),
    handleRequestDeviceApproval,
  };
}
