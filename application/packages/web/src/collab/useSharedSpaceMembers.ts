/**
 * Server metadata polling, cross-device invite verification, member admission/removal/rename,
 * and encrypted shared-blob upload/download handlers for `SharedSpaceWorkspace`.
 */

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { useTranslation } from 'react-i18next';
import i18n from '../i18n';
import type { CollabRosterMember, VaultCollabPendingInvite } from '@notes/shared/collab';
import {
  collabServerClient,
  type ServerDepartedMemberRow,
  type ServerSharedInviteRow,
  type ServerVaultStateRow,
} from './collabClient';
import { MAX_SHARED_MEMBERS } from './collabConfig';
import { friendlyCollabError } from './collabErrors';
import {
  persistCreatedInviteSas,
  prepareInviteCommitment,
  processAcceptedInviteSas,
  type VerifiedInviteSas,
} from './collabSas';
import {
  deleteCollabSas,
  deleteSharedBlob,
  deleteStoredSharedSpace,
  loadLatestCollabSasForSpace,
  type StoredInviteSas,
} from './collabStore';
import { mutateSyncedVaultState, openSyncedVaultState } from './collabVaultState';
import type { ActiveInviteLink } from './SharedSpaceModals';
import { RELAY_LIMIT_ERROR, WAITING_FOR_SNAPSHOT } from './encryptedYjsSession';
import type { SharedSpaceSummary } from './sharedSpacesIndex';
import { countSharedBlobRefs, writeSharedMemberName } from './sharedSpaceModel';
import type { DeleteSharedBlob, UploadSharedBlob } from './useSharedItemActions';
import type { WorkspaceRuntime } from './useSharedSpaceRuntime';
import type { SharedBlobTransport } from './sharedChunkedBlob';
import { CollabEdgeError, downloadEncryptedBlob, uploadEncryptedBlob, type BlobTicket } from './wsRelay';

export function admissionBlocker(memberCount: number): string | null {
  return memberCount < MAX_SHARED_MEMBERS ? null : i18n.t('collab:errors.memberLimitReached', {
    max: MAX_SHARED_MEMBERS,
    defaultValue: 'This Space has reached its limit of {{max}} members. Remove someone before inviting another.',
  });
}

export function useSharedSpaceMembers({
  space,
  runtime,
  members,
  pollActive,
  skipPersistRef,
  onReloadRuntime,
  onDeleted,
  onCloseModals,
}: {
  space: SharedSpaceSummary;
  runtime: WorkspaceRuntime;
  members: readonly CollabRosterMember[];
  pollActive: boolean;
  skipPersistRef: React.MutableRefObject<boolean>;
  onReloadRuntime: () => void;
  onDeleted: () => void;
  onCloseModals: () => void;
}) {
  const { t } = useTranslation('collab');
  const { session, liveMode, edgeCfg, selfPubkey, partnerDevice, partnerSession } = runtime;
  const [partnerAdmitted, setPartnerAdmitted] = useState(false);
  const [activeInvite, setActiveInvite] = useState<ActiveInviteLink | null>(null);
  const [pendingInvites, setPendingInvites] = useState<ServerSharedInviteRow[]>([]);
  const [verifiedInvites, setVerifiedInvites] = useState<Record<string, VerifiedInviteSas>>({});
  const [availableSeatIds, setAvailableSeatIds] = useState<string[]>([]);
  const [departedMembers, setDepartedMembers] = useState<ServerDepartedMemberRow[]>([]);
  const [memberDeviceGroups, setMemberDeviceGroups] = useState(runtime.memberDeviceGroups);
  const [hasOpenInvites, setHasOpenInvites] = useState(() =>
    Object.values(runtime.initialVaultState.pendingInvites).some(
      (p) => p.spaceId === space.spaceId && p.expiresAt > Date.now(),
    ),
  );
  const syncedPendingRef = useRef<Record<string, VaultCollabPendingInvite>>(runtime.initialVaultState.pendingInvites);
  const vaultStateRowRef = useRef<ServerVaultStateRow | null>(runtime.initialVaultStateRow);
  const defaultDisplayNameRef = useRef<string | undefined>(runtime.initialVaultState.defaultDisplayName);

  const liveKeyCopy = useCallback((): Uint8Array | null => runtime.getSyncKey?.() ?? null, [runtime]);

  const purgeSyncedPendingInvite = useCallback(async (inviteId: string) => {
    if (!liveMode || !edgeCfg || !selfPubkey) return;
    delete syncedPendingRef.current[inviteId];
    const key = liveKeyCopy();
    if (!key) return;
    try {
      const res = await mutateSyncedVaultState({
        edgeCfg,
        syncKey: key,
        pubkey: selfPubkey,
        initialRow: vaultStateRowRef.current,
        mutate: (cur) => {
          const rest = { ...cur.pendingInvites };
          delete rest[inviteId];
          return { next: { ...cur, pendingInvites: rest }, clearedInviteIds: new Set([inviteId]) };
        },
      });
      syncedPendingRef.current = res.state.pendingInvites;
      vaultStateRowRef.current = null;
    } catch {
      /* local lock in db.sas still protects against server substitution */
    } finally {
      key.fill(0);
    }
  }, [liveMode, edgeCfg, selfPubkey, liveKeyCopy]);

  const refreshServerMeta = useCallback(async (revealAllowed = false) => {
    if (!liveMode || !edgeCfg) return;
    try {
      const snap = await collabServerClient.list(edgeCfg);
      const { needsKeyWrap, keyVersion } = session.getStatus();
      if (needsKeyWrap && !runtime.needsOriginalDeviceUpgrade) {
        const row = snap.memberships.find((m) => m.space_id === space.spaceId && m.device_id === session.device.deviceId);
        if (row && row.key_version > keyVersion && row.wrapped_key.keyVersion === row.key_version) onReloadRuntime();
        return;
      }

      if (snap.vaultState && selfPubkey) {
        vaultStateRowRef.current = snap.vaultState;
        const key = liveKeyCopy();
        if (key) {
          try {
            const opened = await openSyncedVaultState(snap.vaultState, key, selfPubkey);
            if (opened) {
              syncedPendingRef.current = opened.state.pendingInvites;
              defaultDisplayNameRef.current = opened.state.defaultDisplayName;
            }
          } catch {
            /* ignore transient decrypt/rollback errors during background refresh */
          } finally {
            key.fill(0);
          }
        }
      }

      const spaceInvites = snap.invites.filter((i) => i.space_id === space.spaceId);
      setPendingInvites(spaceInvites);
      setAvailableSeatIds(snap.seats.filter((s) => !s.assigned_pubkey).map((s) => s.id));
      setDepartedMembers((snap.departedMembers ?? []).filter((d) => d.space_id === space.spaceId));
      setMemberDeviceGroups((snap.memberDeviceGroups ?? []).filter((g) => g.space_id === space.spaceId));

      const hasSyncedForSpace = Object.values(syncedPendingRef.current).some(
        (p) => p.spaceId === space.spaceId && p.expiresAt > Date.now(),
      );
      const localInvite = !hasSyncedForSpace
        ? await loadLatestCollabSasForSpace<StoredInviteSas>('invite', space.spaceId).catch(() => null)
        : null;
      setHasOpenInvites(hasSyncedForSpace || Boolean(localInvite) || spaceInvites.length > 0);

      // Manual-only reveal (GHSA-7rpf-vqx5-86pf): never reveal inviterNonce until Owner opens approval UI.
      if (!revealAllowed) return;

      const nextInvites: Record<string, VerifiedInviteSas> = {};
      for (const inv of spaceInvites) {
        if (inv.status !== 'accepted') continue;
        try {
          nextInvites[inv.id] = await processAcceptedInviteSas({
            spaceId: space.spaceId,
            selfDevice: session.device,
            invite: inv,
            fallbackPending: syncedPendingRef.current[inv.id] ?? null,
            onPurgeSyncedInvite: purgeSyncedPendingInvite,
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
    } catch {
      /* ignore transient refresh failure */
    }
  }, [liveMode, edgeCfg, space.spaceId, runtime.needsOriginalDeviceUpgrade, session, selfPubkey, liveKeyCopy, purgeSyncedPendingInvite, onReloadRuntime]);

  const needsKeyWrap = useSyncExternalStore(
    useCallback((fn: () => void) => session.subscribe(fn), [session]),
    () => session.getStatus().needsKeyWrap,
  );

  // Fast 3s poll with reveal ONLY while Invite/Members modal is open; scoped 10s check-only poll while an invite is open.
  useEffect(() => {
    if (!liveMode || runtime.needsOriginalDeviceUpgrade) return;
    if (!pollActive && !needsKeyWrap && !hasOpenInvites) return;
    const reveal = pollActive;
    const intervalMs = pollActive || needsKeyWrap ? 3000 : 10_000;
    void refreshServerMeta(reveal);
    const onFocus = !pollActive && !needsKeyWrap ? () => void refreshServerMeta(false) : null;
    if (onFocus) window.addEventListener('focus', onFocus);
    const timer = window.setInterval(() => void refreshServerMeta(reveal), intervalMs);
    return () => {
      if (onFocus) window.removeEventListener('focus', onFocus);
      window.clearInterval(timer);
    };
  }, [liveMode, runtime.needsOriginalDeviceUpgrade, pollActive, needsKeyWrap, hasOpenInvites, refreshServerMeta]);

  const activeDeparted = useMemo(
    () => departedMembers.filter((d) => members.some((m) => m.deviceId === d.device_id)),
    [departedMembers, members],
  );

  const inSpace = useCallback((row: { space_id: string }) => row.space_id === space.spaceId, [space.spaceId]);

  const uniqueMemberCount = useCallback((currentMembers: readonly CollabRosterMember[]) => {
    if (memberDeviceGroups.length > 0) return memberDeviceGroups.length;
    return currentMembers.length;
  }, [memberDeviceGroups]);

  const rotationError = (error: unknown): never => {
    if (error instanceof Error && error.message === WAITING_FOR_SNAPSHOT) {
      throw new Error(t('people.rotationPending', { defaultValue: 'Wait for this Space to finish syncing before changing members.' }));
    }
    if (error instanceof Error && error.message === RELAY_LIMIT_ERROR) {
      throw new Error(t('people.rotationTooLarge', { defaultValue: 'This Space is too large to refresh access. Reduce its size and try again.' }));
    }
    throw new Error(friendlyCollabError(error, t));
  };

  const syncFreshRosterBeforeMutation = async () => {
    if (!liveMode || !edgeCfg) return null;
    const snap = await collabServerClient.list(edgeCfg);
    const serverSpace = snap.spaces.find((s) => s.id === space.spaceId);
    if (serverSpace) {
      const cur = session.getStatus();
      if (serverSpace.key_version > cur.keyVersion) {
        onReloadRuntime();
        throw new Error(t('errors.spaceUpdatedRetry'));
      }
      if (serverSpace.roster_revision > cur.rosterRevision) {
        await session.syncFromServerRoster(serverSpace.signed_roster, serverSpace.bridge_roster ?? null);
      }
    }
    return snap;
  };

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
    const expMs = Date.parse(created.expiresAt);
    const pendingEntry: VaultCollabPendingInvite = {
      spaceId: space.spaceId,
      inviterDeviceId: session.device.deviceId,
      inviterBoxHex: session.device.boxPublicHex,
      inviterNonce,
      inviterCommit,
      expiresAt: Number.isFinite(expMs) ? expMs : Date.now() + 7 * 24 * 60 * 60 * 1000,
    };
    syncedPendingRef.current = { ...syncedPendingRef.current, [created.inviteId]: pendingEntry };
    setHasOpenInvites(true);
    const key = liveKeyCopy();
    if (key && selfPubkey) {
      try {
        const saved = await mutateSyncedVaultState({
          edgeCfg,
          syncKey: key,
          pubkey: selfPubkey,
          initialRow: vaultStateRowRef.current,
          mutate: (cur) => ({
            next: { ...cur, pendingInvites: { ...cur.pendingInvites, [created.inviteId]: pendingEntry } },
          }),
        });
        syncedPendingRef.current = saved.state.pendingInvites;
        vaultStateRowRef.current = null;
      } catch {
        /* local db.sas still allows approval on this device */
      } finally {
        key.fill(0);
      }
    }
    setActiveInvite({ ...created, inviterCommit });
    await refreshServerMeta(true);
  };

  const handleRemoveMember = async (targetDeviceId: string) => {
    const snap = await syncFreshRosterBeforeMutation();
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
      try {
        await collabServerClient.removeMember(edgeCfg, {
          spaceId: space.spaceId,
          deviceId: session.device.deviceId,
          targetDeviceId,
          signedRoster: prepared.artifact.signedRoster,
          wrappedKeys: prepared.artifact.wrappedKeys,
          rosterRevision: prepared.artifact.rosterRevision,
          keyVersion: prepared.artifact.keyVersion,
        });
      } catch (err) {
        // Roll back staged rotation draft ONLY on definite HTTP 4xx server refusals, never on timeouts.
        if (err instanceof CollabEdgeError && err.status >= 400 && err.status < 500) {
          await prepared.rollback?.();
        }
        throw new Error(friendlyCollabError(err, t));
      }
    }
    await prepared.apply();
    if (liveMode) await refreshServerMeta(pollActive);
    if (targetDeviceId === partnerDevice?.deviceId) setPartnerAdmitted(false);
  };

  const handleAdmitServerInvite = async (invite: ServerSharedInviteRow) => {
    if (!liveMode || !edgeCfg) return;
    const snap = await syncFreshRosterBeforeMutation();
    const currentGroups = (snap?.memberDeviceGroups ?? []).filter(inSpace);
    const count = currentGroups.length > 0 ? currentGroups.length : uniqueMemberCount(session.getStatus().members);
    const blocker = admissionBlocker(count);
    if (blocker) throw new Error(blocker);

    // Automatically rotate out departed members before admitting so validRoster never fails.
    const staleDeparted = (snap?.departedMembers ?? []).filter(
      (d) => inSpace(d) && session.getStatus().members.some((m) => m.deviceId === d.device_id),
    );
    if (staleDeparted.length > 0) {
      await handleRemoveMember(staleDeparted[0]!.device_id);
    }

    const verified = verifiedInvites[invite.id];
    if (!verified || verified.status !== 'ready') {
      throw new Error(t('errors.inviteVerificationFailed'));
    }
    const prepared = await session.prepareAdmitMember({
      deviceId: verified.inviteeDeviceId,
      boxPublicHex: verified.inviteeBoxHex,
      label: invite.invitee_label || t('defaults.collaborator'),
      role: 'member',
    });
    try {
      await collabServerClient.admitMember(edgeCfg, {
        spaceId: space.spaceId,
        inviteId: invite.id,
        deviceId: session.device.deviceId,
        signedRoster: prepared.artifact.signedRoster,
        wrappedKey: prepared.artifact.wrappedKey!,
        rosterRevision: prepared.artifact.rosterRevision,
        keyVersion: prepared.artifact.keyVersion,
        role: 'member',
      });
    } catch (err) {
      throw new Error(friendlyCollabError(err, t));
    }
    await deleteCollabSas('invite', invite.id);
    await purgeSyncedPendingInvite(invite.id);
    await prepared.apply();
    await refreshServerMeta(true);
  };

  const handleRevokeInvite = async (inviteId: string) => {
    if (!liveMode || !edgeCfg) return;
    await collabServerClient.revokeInvite(edgeCfg, {
      spaceId: space.spaceId,
      deviceId: session.device.deviceId,
      inviteId,
    });
    await deleteCollabSas('invite', inviteId);
    await purgeSyncedPendingInvite(inviteId);
    await refreshServerMeta(true);
  };

  const handleAdmitDemoPartner = async () => {
    if (!partnerDevice) return;
    const blocker = admissionBlocker(uniqueMemberCount(session.getStatus().members));
    if (blocker) throw new Error(blocker);
    await session.admitMember({
      deviceId: partnerDevice.deviceId,
      boxPublicHex: partnerDevice.boxPublicHex,
      label: 'Sara',
      role: 'member',
    });
    writeSharedMemberName(session.doc, partnerDevice.deviceId, 'Sara');
    partnerSession?.connectToRelay();
    setPartnerAdmitted(true);
  };

  const handleRenameMember = useCallback(async (deviceIds: readonly string[], nextName: string) => {
    const trimmed = nextName.trim();
    if (!trimmed || !deviceIds.length) return;
    session.doc.transact(() => {
      for (const id of deviceIds) writeSharedMemberName(session.doc, id, trimmed);
    });
    if (deviceIds.includes(session.device.deviceId) && !defaultDisplayNameRef.current && liveMode && edgeCfg && selfPubkey) {
      defaultDisplayNameRef.current = trimmed;
      const key = liveKeyCopy();
      if (key) {
        try {
          await mutateSyncedVaultState({
            edgeCfg,
            syncKey: key,
            pubkey: selfPubkey,
            initialRow: vaultStateRowRef.current,
            mutate: (cur) => ({ next: { ...cur, defaultDisplayName: trimmed }, explicitDisplayName: true }),
          });
          vaultStateRowRef.current = null;
        } catch {
          /* non-fatal; Y.Doc rename already committed */
        } finally {
          key.fill(0);
        }
      }
    }
  }, [session, liveMode, edgeCfg, selfPubkey, liveKeyCopy]);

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
      deleteUnpublished: (blobId) => handleDeleteBlob(blobId, 'unpublished'),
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
      const result = mode === 'leave'
        ? await collabServerClient.leaveSpace(edgeCfg, payload)
        : await collabServerClient.closeSpace(edgeCfg, payload);
      if (result?.ok !== true) throw new Error(t('errors.actionFailed'));
      const key = liveKeyCopy();
      if (key && selfPubkey) {
        try {
          await mutateSyncedVaultState({
            edgeCfg,
            syncKey: key,
            pubkey: selfPubkey,
            initialRow: vaultStateRowRef.current,
            mutate: (cur) => {
              const anchors = { ...cur.anchors };
              delete anchors[space.spaceId];
              return { next: { ...cur, anchors }, deletedSpaceIds: new Set([space.spaceId]) };
            },
          });
        } catch {
          /* non-fatal; server membership already revoked */
        } finally {
          key.fill(0);
        }
      }
    }
    skipPersistRef.current = true;
    session.destroy();
    await runtime.drainSaves?.();
    await deleteStoredSharedSpace(space.spaceId);
    onCloseModals();
    onDeleted();
  };

  return {
    partnerAdmitted,
    activeInvite,
    pendingInvites,
    verifiedInvites,
    availableSeatIds,
    activeDeparted,
    memberDeviceGroups,
    handleCreateInvite,
    handleAdmitServerInvite,
    handleRevokeInvite,
    handleAdmitDemoPartner,
    handleRemoveMember,
    handleRenameMember,
    blobTransport,
    handleUploadBlob,
    handleDownloadBlob,
    handleDeleteBlob,
    handleLeaveSpace: () => exitAndForgetSpace('leave'),
    handleCloseSpace: () => exitAndForgetSpace('close'),
  };
}
