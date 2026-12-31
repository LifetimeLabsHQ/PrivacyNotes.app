import * as Y from 'yjs';
import { Awareness, applyAwarenessUpdate } from 'y-protocols/awareness';
import {
  generateSpaceKey, resolveVerifiedDeviceGrants, sameCollabRoster, sealCollabMessage,
  signCollabDeviceGrant, signCollabRoster, unwrapSpaceKey, verifyCollabDeviceGrant,
  verifyCollabRoster, wrapSpaceKey,
  type CollabDeviceGrantPayload, type CollabDeviceIdentity, type CollabRole, type CollabWriteReceipt,
  type CollabRosterMember, type CollabRosterPayload, type SignedCollabDeviceGrant,
  type SignedCollabRoster, type WrappedSpaceKey,
} from '@notes/shared/collab';
import type { CollabRelayTransport, RelayServerEvent } from './blindRelay';
import { BOUNDARY_ORIGIN, CollabDelivery, RELAY_LIMIT_ERROR } from './collabDelivery';
import type { SpaceTrustAnchor, StoredPendingOfflineState } from './collabStore';
import { adminIdsOfRoster, buildOwnerVaultBridge, ownerIdsOfRoster, verifyRosterWithBridge } from './collabVaultState';
import { encodeCleanSharedDocUpdate, sanitizeSharedDocInPlace } from './sharedBoundary';

const REMOTE_ORIGIN = 'pn-collab-remote';
export const HYDRATE_ORIGIN = 'pn-collab-hydrate';
export { RELAY_LIMIT_ERROR };
export const WAITING_FOR_SNAPSHOT = 'Waiting for the current Space snapshot';
const WAITING_FOR_ROSTER = 'Waiting for the current Space roster';

export interface AudiencePauseState { newMembers: readonly CollabRosterMember[]; pendingCount: number; }
export interface EncryptedYjsSessionStatus {
  connected: boolean; offline: boolean; revoked: boolean; needsKeyWrap: boolean; keyVersion: number; rosterRevision: number;
  members: readonly (CollabRosterMember & { grantOnly?: boolean })[];
  pendingOfflineUpdates: number; audiencePause: AudiencePauseState | null; lastError: string | null;
}
export interface RosterCommitArtifact {
  signedRoster: SignedCollabRoster; wrappedKey?: WrappedSpaceKey; wrappedKeys: WrappedSpaceKey[]; rosterRevision: number; keyVersion: number;
}
export interface PreparedRosterChange {
  artifact: RosterCommitArtifact;
  apply: () => Promise<void>;
  rollback?: () => Promise<void>;
}
export interface PreparedDeviceGrant { grant: SignedCollabDeviceGrant; wrappedKey: WrappedSpaceKey; keyVersion: number; apply: () => Promise<void>; }
export type SessionTrustSnapshot = Omit<SpaceTrustAnchor, 'spaceId' | 'updatedAt'>;
export type SessionPendingSnapshot = StoredPendingOfflineState;

function grantedMember({ deviceId, boxPublicHex, label }: CollabDeviceGrantPayload): CollabRosterMember {
  return { deviceId, boxPublicHex, label, role: 'member' };
}

export class EncryptedYjsSession {
  readonly doc: Y.Doc;
  readonly awareness: Awareness;
  readonly spaceId: string;
  readonly docId: string;
  readonly device: CollabDeviceIdentity;
  private readonly relay: CollabRelayTransport & { reconcile?(): void };
  private readonly onTrustAdvance?: (snap: SessionTrustSnapshot) => void;
  private readonly onPendingStateChange?: (snap: SessionPendingSnapshot | null) => void | Promise<void>;
  private readonly onDiscardReload?: () => void;

  private pinnedApprovers: Set<string>;
  private pinnedOwners?: { ownerDeviceId: string; ownerDeviceIds: string[] };
  private wrapSender: { deviceId: string; keyVersion: number } | null = null;
  private minRevision = 0;
  private minKeyVersion = 0;

  private spaceKey: Uint8Array | null = null;
  private keyVersion = 0;
  private readonly delivery: CollabDelivery;
  private roster: CollabRosterPayload | null = null;
  private ticketRosterRevision = 0;
  private ticketKeyVersion = 0;
  private ticketGrantDeviceIds: string[] = [];
  private deviceGrants = new Map<string, SignedCollabDeviceGrant>();
  private resolvedGrants: CollabDeviceGrantPayload[] = [];
  private allowedAuthors = new Set<string>();

  private disconnectRelay: (() => void) | null = null;
  private socketConnected = false;
  private replayComplete = false;
  private replayWaiters: Array<() => void> = [];

  private offline = false;
  private wasDisconnected = false;
  private revoked = false;
  private rosterRevisionWhenOffline = 0;
  private memberIdsWhenOffline = new Set<string>();
  private audiencePause: AudiencePauseState | null = null;
  private lastError: string | null = null;
  private listeners = new Set<() => void>();
  private inboundQueue: Promise<void> = Promise.resolve();
  private outboundQueue: Promise<void> = Promise.resolve();
  private cachedStatus: EncryptedYjsSessionStatus | null = null;
  private knownPeerClientIds = new Set<number>();
  private destroyed = false;

  constructor(params: {
    spaceId: string; docId: string; device: CollabDeviceIdentity; relay: CollabRelayTransport;
    trustedRootDeviceId: string; pinnedApprovers?: readonly string[];
    ownerDeviceId?: string; ownerDeviceIds?: string[]; wrapSender?: { deviceId: string; keyVersion: number };
    minRevision?: number; minKeyVersion?: number;
    onTrustAdvance?: (snap: SessionTrustSnapshot) => void;
    onPendingStateChange?: (snap: SessionPendingSnapshot | null) => void | Promise<void>;
    onDiscardReload?: () => void; user: { name: string; color: string }; doc?: Y.Doc;
  }) {
    this.spaceId = params.spaceId; this.docId = params.docId; this.device = params.device;
    this.relay = params.relay; this.delivery = new CollabDelivery(params.relay);
    this.pinnedApprovers = new Set([params.trustedRootDeviceId, ...(params.pinnedApprovers ?? [])].filter(Boolean));
    if (params.ownerDeviceId && params.ownerDeviceIds) {
      this.pinnedOwners = { ownerDeviceId: params.ownerDeviceId, ownerDeviceIds: params.ownerDeviceIds };
    }
    this.wrapSender = params.wrapSender ?? null;
    this.minRevision = Math.max(0, params.minRevision ?? 0); this.minKeyVersion = Math.max(0, params.minKeyVersion ?? 0);
    this.onTrustAdvance = params.onTrustAdvance; this.onPendingStateChange = params.onPendingStateChange;
    this.onDiscardReload = params.onDiscardReload; this.doc = params.doc ?? new Y.Doc();
    if (this.doc.clientID >= 0x8000_0000) this.doc.clientID = (this.doc.clientID & 0x7fff_ffff) || 1;
    this.awareness = new Awareness(this.doc);
    this.awareness.setLocalStateField('user', params.user);
    this.doc.on('update', this.handleLocalDocUpdate);
    this.awareness.on('update', this.handleLocalAwarenessUpdate);
  }

  subscribe(fn: () => void): () => void {
    this.listeners.add(fn);
    return () => { this.listeners.delete(fn); };
  }

  private emit(): void {
    this.cachedStatus = null;
    for (const fn of this.listeners) fn();
  }

  private notifyPending() {
    if (this.destroyed || !this.onPendingStateChange) return;
    return this.onPendingStateChange(this.delivery.pendingState(
      this.doc, this.rosterRevisionWhenOffline || this.roster?.revision || 0,
      this.memberIdsWhenOffline.size ? this.memberIdsWhenOffline : this.allowedAuthors,
    ));
  }

  private recordTrust(verified: CollabRosterPayload): void {
    const admins = adminIdsOfRoster(verified);
    this.pinnedApprovers = new Set(admins);
    this.pinnedOwners = { ownerDeviceId: verified.ownerDeviceId, ownerDeviceIds: [...ownerIdsOfRoster(verified)] };
    this.minRevision = Math.max(this.minRevision, verified.revision);
    this.minKeyVersion = Math.max(this.minKeyVersion, verified.keyVersion);
    this.onTrustAdvance?.({
      pinnedApprovers: admins, ...this.pinnedOwners,
      minRevision: this.minRevision, minKeyVersion: this.minKeyVersion,
      wrapSender: this.wrapSender ?? undefined,
    });
  }

  private resolveReplayWaiters(): void {
    for (const resolve of this.replayWaiters.splice(0)) resolve();
  }

  private waitForReplay(): Promise<void> {
    if (this.replayComplete || this.revoked || this.destroyed) return Promise.resolve();
    return new Promise(resolve => this.replayWaiters.push(resolve));
  }

  hydratePendingOfflineState(state: SessionPendingSnapshot): void {
    if (state.delta.byteLength === 0) return;
    // The pending row can be newer than the debounced document used for recovery snapshots.
    Y.applyUpdate(this.doc, state.delta, HYDRATE_ORIGIN);
    this.delivery.restore(state);
    this.rosterRevisionWhenOffline = state.lastKnownRevision;
    this.memberIdsWhenOffline = new Set(state.lastKnownMemberIds);
    this.wasDisconnected = true;
    this.emit();
  }

  private members(): EncryptedYjsSessionStatus['members'] {
    return [...(this.roster?.members ?? []), ...this.resolvedGrants.map(g => ({ ...grantedMember(g), grantOnly: true }))];
  }

  getStatus(): EncryptedYjsSessionStatus {
    if (!this.cachedStatus) {
      const needsKeyWrap = !this.revoked && !!this.roster && (!this.spaceKey || this.keyVersion < this.roster.keyVersion);
      this.cachedStatus = {
        connected: this.disconnectRelay !== null && this.socketConnected && this.replayComplete && !this.offline && !this.revoked && !needsKeyWrap && !this.behindTicket(),
        offline: this.offline, revoked: this.revoked, needsKeyWrap,
        keyVersion: this.keyVersion, rosterRevision: this.roster?.revision ?? 0,
        members: this.members(),
        pendingOfflineUpdates: this.delivery.pending.length || Number(this.delivery.snapshotPending || this.delivery.hasGap),
        audiencePause: this.audiencePause, lastError: this.lastError,
      };
    }
    return this.cachedStatus;
  }

  private async resolveSessionGrants(grants: Iterable<SignedCollabDeviceGrant>) {
    const roster = this.roster;
    const baseIds = new Set(roster?.members.map(m => m.deviceId));
    const candidates = new Map<string, SignedCollabDeviceGrant>();
    // Folded links can remove descendants, never admit one (collabRemoval.test.ts).
    const links = new Map([...this.deviceGrants].filter(([id]) => baseIds.has(id)));
    for (const grant of grants) {
      const p = grant?.payload;
      if (!p || p.deviceId === p.sponsorDeviceId) continue;
      if (!baseIds.has(p.deviceId) && !candidates.has(p.deviceId)) candidates.set(p.deviceId, grant);
    }
    const resolved = await resolveVerifiedDeviceGrants({
      expectedSpaceId: this.spaceId, expectedKeyVersion: roster?.keyVersion ?? this.keyVersion,
      rosterMemberIds: baseIds, grants: [...candidates.values()],
    });
    if (roster?.revision !== this.roster?.revision) throw new Error('roster changed during grant verification');
    for (const g of resolved) links.set(g.deviceId, candidates.get(g.deviceId)!);
    return { resolved, links };
  }

  private async refreshVerifiedGrants(incoming: readonly SignedCollabDeviceGrant[] = []): Promise<void> {
    const { resolved, links } = await this.resolveSessionGrants([...this.deviceGrants.values(), ...incoming]);
    this.deviceGrants = links;
    this.resolvedGrants = resolved;
    this.allowedAuthors = new Set((this.roster?.members ?? []).map((m) => m.deviceId));
    for (const g of resolved) this.allowedAuthors.add(g.deviceId);
    this.refreshAudiencePause();
  }

  async flush(): Promise<void> {
    // A local relay can deliver the next receipt while the previous queue drains.
    for (;;) {
      const incoming = this.inboundQueue, outgoing = this.outboundQueue;
      await Promise.all([incoming, outgoing]);
      if (incoming === this.inboundQueue && outgoing === this.outboundQueue) return;
    }
  }

  async prepareInitAsOwner(ownerLabel: string): Promise<PreparedRosterChange> {
    const spaceKey = generateSpaceKey();
    const initialMember: CollabRosterMember = {
      deviceId: this.device.deviceId, boxPublicHex: this.device.boxPublicHex, label: ownerLabel, role: 'owner',
    };
    const rosterPayload: CollabRosterPayload = {
      v: 1, spaceId: this.spaceId, revision: 1, keyVersion: 1,
      ownerDeviceId: this.device.deviceId, members: [initialMember],
    };
    const signedRoster = await signCollabRoster(rosterPayload, this.device);
    const selfWrap = await wrapSpaceKey({
      spaceId: this.spaceId, keyVersion: 1, spaceKey, sender: this.device,
      recipientDeviceId: this.device.deviceId, recipientBoxHex: this.device.boxPublicHex,
    });
    return {
      artifact: { signedRoster, wrappedKey: selfWrap, wrappedKeys: [selfWrap], rosterRevision: 1, keyVersion: 1 },
      apply: async () => {
        if (this.destroyed) return;
        this.spaceKey = spaceKey;
        this.keyVersion = 1;
        this.roster = rosterPayload;
        this.wrapSender = { deviceId: this.device.deviceId, keyVersion: 1 };
        this.allowedAuthors = new Set([this.device.deviceId]);
        this.recordTrust(rosterPayload);
        this.delivery.snapshotRequest = 'required';
        this.relay.publishRoster({ roster: signedRoster, wrappedKeys: [selfWrap] });
        this.connectToRelay();
        await this.flush();
        this.emit();
      },
    };
  }

  async initAsOwner(ownerLabel: string): Promise<RosterCommitArtifact> {
    const prepared = await this.prepareInitAsOwner(ownerLabel);
    await prepared.apply();
    return prepared.artifact;
  }

  // The server cannot supply its own trust anchors (collabCrypto.test.ts).
  async initFromServer(params: {
    signedRoster: SignedCollabRoster; bridgeRoster?: SignedCollabRoster | null; wrappedKey: WrappedSpaceKey;
    deviceGrants?: readonly SignedCollabDeviceGrant[]; selfDeviceGrant?: SignedCollabDeviceGrant | null;
    pinnedApprovers?: readonly string[]; wrapSender?: { deviceId: string; keyVersion: number };
    minRevision?: number; minKeyVersion?: number;
  }): Promise<void> {
    const approvers = new Set<string>([...this.allowedApprovers(), ...(params.pinnedApprovers ?? [])]);
    const selfGrant = params.selfDeviceGrant?.payload?.deviceId === this.device.deviceId &&
      !params.signedRoster.payload.members.some((m) => m.deviceId === this.device.deviceId) ? params.selfDeviceGrant : null;
    if (selfGrant && approvers.has(selfGrant.payload.sponsorDeviceId)) {
      const vg = await verifyCollabDeviceGrant({
        signed: selfGrant, expectedSpaceId: this.spaceId, expectedKeyVersion: params.signedRoster.payload.keyVersion, allowedSponsors: approvers,
      });
      for (const adminId of vg.trustedAdminIds) approvers.add(adminId);
    }
    const chained = await verifyRosterWithBridge({
      signedRoster: params.signedRoster, bridgeRoster: params.bridgeRoster, expectedSpaceId: this.spaceId,
      approvers, minRevision: Math.max(this.minRevision, params.minRevision ?? 1),
      minKeyVersion: Math.max(this.minKeyVersion, params.minKeyVersion ?? 1),
      previousRoster: this.roster ?? undefined, pinnedOwners: this.pinnedOwners,
    });
    const verified = chained.verified;
    const unwrapApprovers = new Set<string>([...chained.approvers, ...adminIdsOfRoster(verified)]);
    const savedSender = params.wrapSender ?? this.wrapSender;
    if (savedSender?.keyVersion === params.wrappedKey.keyVersion) unwrapApprovers.add(savedSender.deviceId);
    const unwrapped = await unwrapSpaceKey({
      wrapped: params.wrappedKey, recipient: this.device, expectedSpaceId: this.spaceId, allowedSenders: unwrapApprovers,
    });
    if (unwrapped.keyVersion !== verified.keyVersion) throw new Error('wrapped key version does not match verified roster');
    this.roster = verified;
    await this.refreshVerifiedGrants(selfGrant ? [selfGrant, ...(params.deviceGrants ?? [])] : params.deviceGrants);
    if (!this.allowedAuthors.has(this.device.deviceId)) throw new Error('device not authorized in roster');
    this.wrapSender = { deviceId: params.wrappedKey.senderDeviceId, keyVersion: unwrapped.keyVersion };
    this.spaceKey = unwrapped.spaceKey; this.keyVersion = unwrapped.keyVersion;
    this.recordTrust(verified); this.connectToRelay(); this.emit();
  }

  /** Adopt a verified same-keyVersion server roster before signing revision + 1. */
  async syncFromServerRoster(signedRoster: SignedCollabRoster, bridgeRoster?: SignedCollabRoster | null): Promise<void> {
    if (this.destroyed || this.revoked || !this.roster) return;
    if (signedRoster.payload.keyVersion !== this.keyVersion || signedRoster.payload.revision <= this.roster.revision) return;
    const { verified } = await verifyRosterWithBridge({
      signedRoster, bridgeRoster, expectedSpaceId: this.spaceId, approvers: this.allowedApprovers(),
      minRevision: this.roster.revision, minKeyVersion: this.keyVersion, previousRoster: this.roster, pinnedOwners: this.pinnedOwners,
    });
    if (this.destroyed || this.revoked || !this.roster || verified.keyVersion !== this.keyVersion || verified.revision <= this.roster.revision) return;
    this.roster = verified; await this.refreshVerifiedGrants();
    if (this.destroyed || this.revoked) return;
    this.recordTrust(verified); if (!this.allowedAuthors.has(this.device.deviceId)) return this.revoke(); this.emit();
  }

  /** Sign a write-once bridge_roster transferring primary ownership from legacy device to vaultCollabId. */
  async prepareVaultUpgradeOwner(vaultDevice: CollabDeviceIdentity, ownerLabel: string): Promise<PreparedRosterChange> {
    this.assertOnlineForRosterChange();
    const roster = this.roster!;
    const { nextRoster, signedRoster, wrappedKey } = await buildOwnerVaultBridge({
      roster, spaceKey: this.spaceKey!, oldDevice: this.device, vaultDevice, ownerLabel,
    });
    return {
      artifact: { signedRoster, wrappedKey, wrappedKeys: [wrappedKey], rosterRevision: nextRoster.revision, keyVersion: this.keyVersion },
      apply: async () => {
        if (this.destroyed || this.revoked || this.roster?.revision !== roster.revision) return;
        this.roster = nextRoster; await this.refreshVerifiedGrants(); this.recordTrust(nextRoster); this.emit();
      },
    };
  }

  connectToRelay(): void {
    if (this.destroyed || this.revoked || this.disconnectRelay) return;
    this.socketConnected = false;
    this.replayComplete = false;
    this.disconnectRelay = this.relay.connect(this.device.deviceId, (ev) => {
      this.inboundQueue = this.inboundQueue
        .then(() => this.handleRelayEvent(ev))
        .catch((err) => { this.lastError = err instanceof Error ? err.message : String(err); this.emit(); });
    });
    this.emit();
  }

  private assertOnlineForRosterChange(): void {
    if (this.destroyed || !this.roster || !this.spaceKey || this.keyVersion !== this.roster.keyVersion || this.behindTicket()) {
      throw new Error('session not initialized');
    }
    if (this.offline) throw new Error('Reconnect to the Shared Space before changing members or rotating keys.');
  }

  async prepareAdmitMember(member: { deviceId: string; boxPublicHex: string; label: string; role?: CollabRole }, deviceApproval = false): Promise<PreparedRosterChange> {
    this.assertOnlineForRosterChange();
    const roster = this.roster!;
    const spaceKey = this.spaceKey!;
    const role: CollabRole = member.role ?? 'member';
    const baseMembers = role === 'backup' && !deviceApproval
      ? roster.members.map((m) => (m.role === 'backup' ? { ...m, role: 'member' as CollabRole } : m))
      : roster.members;
    const filtered = baseMembers.filter((m) => m.deviceId !== member.deviceId);
    const nextRoster: CollabRosterPayload = {
      ...roster,
      revision: roster.revision + 1,
      members: [...filtered, { deviceId: member.deviceId, boxPublicHex: member.boxPublicHex, label: member.label, role }],
    };
    const signedRoster = await signCollabRoster(nextRoster, this.device);
    const wrapped = await wrapSpaceKey({
      spaceId: this.spaceId, keyVersion: this.keyVersion, spaceKey,
      sender: this.device, recipientDeviceId: member.deviceId, recipientBoxHex: member.boxPublicHex,
    });
    const artifact: RosterCommitArtifact = {
      signedRoster, wrappedKey: wrapped, wrappedKeys: [wrapped], rosterRevision: nextRoster.revision, keyVersion: this.keyVersion,
    };
    return {
      artifact,
      apply: async () => {
        if (this.destroyed || this.revoked) return;
        if (this.roster?.revision === roster.revision) {
          this.roster = nextRoster;
          await this.refreshVerifiedGrants();
          if (this.destroyed || this.revoked || this.roster !== nextRoster) return;
          this.recordTrust(nextRoster);
          this.relay.publishRoster({ roster: signedRoster, wrappedKeys: [wrapped] });
        } else if (!this.roster || !sameCollabRoster(this.roster, nextRoster)) return;
        await this.publishSquashSnapshot();
        this.emit();
      },
    };
  }

  /** Admit a verified member device after 4-word comparison and wrap the Space key. */
  async admitMember(member: { deviceId: string; boxPublicHex: string; label: string; role?: CollabRole }): Promise<RosterCommitArtifact> {
    const prepared = await this.prepareAdmitMember(member);
    await prepared.apply();
    return prepared.artifact;
  }

  async prepareSetMemberRole(targetDeviceId: string, role: 'backup' | 'member', targetDeviceIds?: readonly string[]): Promise<PreparedRosterChange> {
    this.assertOnlineForRosterChange();
    const roster = this.roster!;
    const target = roster.members.find(m => m.deviceId === targetDeviceId);
    if (!target || target.role === 'owner' || !ownerIdsOfRoster(roster).has(this.device.deviceId)) throw new Error('invalid role change');
    const targets = new Set([targetDeviceId, ...(targetDeviceIds ?? [])]);
    const nextMembers: CollabRosterMember[] = roster.members.map((m) => {
      if (m.role === 'owner') return m;
      if (targets.has(m.deviceId)) return { ...m, role };
      if (m.role === 'backup' && (role === 'backup' || target.role === 'backup')) return { ...m, role: 'member' };
      return m;
    });
    const nextRoster: CollabRosterPayload = { ...roster, revision: roster.revision + 1, members: nextMembers };
    const signedRoster = await signCollabRoster(nextRoster, this.device);
    const artifact: RosterCommitArtifact = { signedRoster, wrappedKeys: [], rosterRevision: nextRoster.revision, keyVersion: this.keyVersion };
    return {
      artifact,
      apply: async () => {
        if (this.destroyed || this.revoked || this.roster?.revision !== roster.revision) return;
        this.roster = nextRoster;
        this.recordTrust(nextRoster);
        this.relay.publishRoster({ roster: signedRoster, wrappedKeys: [] });
        this.emit();
      },
    };
  }

  async setMemberRole(targetDeviceId: string, role: 'backup' | 'member'): Promise<RosterCommitArtifact> {
    const prepared = await this.prepareSetMemberRole(targetDeviceId, role);
    await prepared.apply();
    return prepared.artifact;
  }

  private async prepareRotatedRoster(params: {
    nextMembers: CollabRosterMember[];
    nextOwnerId: string;
    targetDeviceId?: string;
    revokeDeviceIds?: readonly string[];
    grants?: readonly SignedCollabDeviceGrant[];
  }): Promise<PreparedRosterChange> {
    this.assertOnlineForRosterChange();
    const roster = this.roster!;
    const ready = () => this.canPublish() && this.delivery.settled && this.roster?.revision === roster.revision;
    if (!ready()) throw new Error(WAITING_FOR_SNAPSHOT);
    const nextKeyVersion = this.keyVersion + 1;
    const previous = await wrapSpaceKey({
      spaceId: this.spaceId, keyVersion: this.keyVersion, spaceKey: this.spaceKey!, sender: this.device,
      recipientDeviceId: this.device.deviceId, recipientBoxHex: this.device.boxPublicHex,
    });
    const nextKey = generateSpaceKey();
    const nextRoster: CollabRosterPayload = {
      ...roster, revision: roster.revision + 1, keyVersion: nextKeyVersion,
      ownerDeviceId: params.nextOwnerId, members: params.nextMembers,
    };
    const signedRoster = await signCollabRoster(nextRoster, this.device);
    const wrappedKeys = await Promise.all(params.nextMembers.map((m) => wrapSpaceKey({
      spaceId: this.spaceId, keyVersion: nextKeyVersion, spaceKey: nextKey,
      sender: this.device, recipientDeviceId: m.deviceId, recipientBoxHex: m.boxPublicHex,
    })));
    const targetWrap = wrappedKeys.find((w) => w.recipientDeviceId === params.targetDeviceId);
    const artifact: RosterCommitArtifact = {
      signedRoster, wrappedKey: targetWrap, wrappedKeys, rosterRevision: nextRoster.revision, keyVersion: nextKeyVersion,
    };
    if (!ready()) throw new Error(WAITING_FOR_SNAPSHOT);
    const priorDraft = await this.delivery.stageRotation(this.doc, previous, this.allowedAuthors, () => this.notifyPending());
    if (!ready()) throw new Error(WAITING_FOR_SNAPSHOT);

    return {
      artifact,
      rollback: async () => {
        if (this.destroyed || this.roster?.revision !== roster.revision) return;
        this.delivery.restoreDraft(priorDraft);
        await this.notifyPending();
        this.emit();
      },
      apply: async () => {
        if (this.destroyed || this.revoked) return;
        if (this.roster?.revision === roster.revision) {
          this.spaceKey = nextKey; this.keyVersion = nextKeyVersion; this.roster = nextRoster;
          this.wrapSender = { deviceId: this.device.deviceId, keyVersion: nextKeyVersion };
          this.adoptRotatedMembers(nextRoster, params.grants);
          this.recordTrust(nextRoster);
          this.relay.publishRoster({ roster: signedRoster, wrappedKeys, revokeDeviceIds: params.revokeDeviceIds });
        } else if (!this.roster || !sameCollabRoster(this.roster, nextRoster) || this.keyVersion !== nextKeyVersion) return;
        this.delivery.snapshotRequest = 'required';
        await this.publishSquashSnapshot();
        this.emit();
      },
    };
  }

  /** Approve another device of your own account as a regular member without touching signed_roster. */
  async prepareApproveOwnDevice(params: { deviceId: string; boxPublicHex: string; label: string }): Promise<PreparedDeviceGrant> {
    this.assertOnlineForRosterChange();
    const keyVersion = this.keyVersion;
    const grant = await signCollabDeviceGrant({
      v: 1, spaceId: this.spaceId, keyVersion, sponsorDeviceId: this.device.deviceId,
      deviceId: params.deviceId, boxPublicHex: params.boxPublicHex, label: params.label,
      trustedAdminIds: adminIdsOfRoster(this.roster!), issuedAt: Date.now(),
    }, this.device);
    const wrappedKey = await wrapSpaceKey({
      spaceId: this.spaceId, keyVersion, spaceKey: this.spaceKey!,
      sender: this.device, recipientDeviceId: params.deviceId, recipientBoxHex: params.boxPublicHex,
    });
    return {
      grant,
      wrappedKey,
      keyVersion,
      apply: async () => {
        if (this.destroyed || this.revoked || this.keyVersion !== keyVersion || this.roster?.keyVersion !== keyVersion) return;
        await this.refreshVerifiedGrants([grant]);
        if (this.destroyed || this.revoked || this.keyVersion !== keyVersion || this.deviceGrants.get(params.deviceId)?.payload.sponsorDeviceId !== this.device.deviceId) return;
        this.relay.publishDeviceGrant?.({ grant, wrappedKey });
        await this.publishSquashSnapshot();
        this.emit();
      },
    };
  }

  private adoptRotatedMembers(roster: CollabRosterPayload, grants: readonly SignedCollabDeviceGrant[] = [...this.deviceGrants.values()]): void {
    this.allowedAuthors = new Set(roster.members.map((m) => m.deviceId));
    this.resolvedGrants = [];
    this.refreshAudiencePause();
    this.deviceGrants.clear();
    for (const grant of grants) {
      const { deviceId, sponsorDeviceId } = grant.payload;
      if (this.allowedAuthors.has(deviceId) && this.allowedAuthors.has(sponsorDeviceId)) this.deviceGrants.set(deviceId, grant);
    }
  }

  private addDescendants(devices: Set<string>, links: ReadonlyMap<string, SignedCollabDeviceGrant>, owners: Set<string>): void {
    for (const id of devices) {
      for (const { payload: p } of links.values()) {
        if (p.sponsorDeviceId === id && p.deviceId !== this.device.deviceId && !owners.has(p.deviceId)) devices.add(p.deviceId);
      }
    }
  }

  async prepareApproveReplacementDevice(params: {
    deviceId: string; boxPublicHex: string; label: string; role: CollabRole; rotateKey?: boolean; revokeOldDeviceId?: string;
    departedDeviceIds?: readonly string[];
    deviceGrants?: readonly SignedCollabDeviceGrant[];
  }): Promise<PreparedRosterChange> {
    this.assertOnlineForRosterChange();
    const roster = this.roster!;
    const owners = ownerIdsOfRoster(roster);
    const self = this.device.deviceId;
    const old = params.revokeOldDeviceId;
    if (old === self || this.allowedAuthors.has(params.deviceId) ||
        (!owners.has(self) && (params.role === 'owner' || (old && owners.has(old))))) {
      throw new Error('invalid device replacement');
    }
    if (!params.rotateKey && !old) return this.prepareAdmitMember(params, true);
    const { resolved, links } = await this.resolveSessionGrants(params.deviceGrants ?? []);
    if (old && !roster.members.some(m => m.deviceId === old) && !resolved.some(g => g.deviceId === old)) {
      throw new Error('unknown device');
    }
    const excluded = new Set(params.departedDeviceIds?.filter(id => !owners.has(id) && id !== self));
    this.addDescendants(excluded, links, owners);
    if (old) excluded.add(old);
    excluded.add(params.deviceId);
    const nextMembers = [...roster.members, ...resolved.map(grantedMember)].filter(m => !excluded.has(m.deviceId));
    nextMembers.push({ deviceId: params.deviceId, boxPublicHex: params.boxPublicHex, label: params.label, role: params.role });
    return this.prepareRotatedRoster({
      nextMembers, grants: [...links.values()],
      nextOwnerId: params.role === 'owner' ? params.deviceId : roster.ownerDeviceId,
      targetDeviceId: params.deviceId,
      revokeDeviceIds: old ? [old] : undefined,
    });
  }

  async approveReplacementDevice(params: {
    deviceId: string; boxPublicHex: string; label: string; role: CollabRole; rotateKey?: boolean; revokeOldDeviceId?: string;
  }): Promise<RosterCommitArtifact> {
    const prepared = await this.prepareApproveReplacementDevice(params);
    await prepared.apply();
    return prepared.artifact;
  }

  async prepareRemoveMember(targetDeviceId: string, fresh?: {
    ownDeviceIds: readonly string[];
    siblingDeviceIds?: readonly string[];
    departedDeviceIds: readonly string[];
    deviceGrants: readonly SignedCollabDeviceGrant[];
  }): Promise<PreparedRosterChange | null> {
    this.assertOnlineForRosterChange();
    const { resolved, links } = await this.resolveSessionGrants(fresh?.deviceGrants ?? []);
    const roster = this.roster!;
    const members = [...roster.members, ...resolved.map(grantedMember)];
    const roles = new Map(members.map((m) => [m.deviceId, m.role]));
    if (!roles.has(targetDeviceId) && !fresh?.departedDeviceIds.includes(targetDeviceId)) return null;

    const owners = ownerIdsOfRoster(roster);
    const selfRole = roles.get(this.device.deviceId);
    if (owners.has(targetDeviceId) && selfRole !== 'owner') return null;

    // Account grouping is a server hint. Only verified links or a matching admin role
    // can justify skipping the target's descendants (collabRemoval.test.ts).
    const own = new Set([this.device.deviceId]);
    this.addDescendants(own, links, owners);
    const sameAdminRole = (selfRole === 'owner' || selfRole === 'backup') && roles.get(targetDeviceId) === selfRole;
    const ownTarget = fresh?.ownDeviceIds.includes(targetDeviceId) && (own.has(targetDeviceId) || sameAdminRole);
    const removed = new Set([targetDeviceId]);
    if (!ownTarget) {
      for (const id of fresh?.siblingDeviceIds ?? []) {
        if (id !== this.device.deviceId && roles.has(id) && !owners.has(id)) removed.add(id);
      }
      this.addDescendants(removed, links, owners);
    }
    for (const id of fresh?.departedDeviceIds ?? []) if (!owners.has(id)) removed.add(id);
    if (!roles.has(this.device.deviceId) || removed.has(this.device.deviceId)) throw new Error('cannot leave Space empty');
    return this.prepareRotatedRoster({
      nextMembers: members.filter((m) => !removed.has(m.deviceId)),
      nextOwnerId: targetDeviceId === roster.ownerDeviceId ? this.device.deviceId : roster.ownerDeviceId,
      revokeDeviceIds: [...removed],
      grants: [...links.values()],
    });
  }

  async removeMember(targetDeviceId: string): Promise<RosterCommitArtifact | null> {
    const prepared = await this.prepareRemoveMember(targetDeviceId);
    if (!prepared) return null;
    await prepared.apply();
    return prepared.artifact;
  }

  async publishSquashSnapshot(): Promise<boolean> {
    if (!this.canPublish()) return false;
    const result = this.delivery.requestSnapshot();
    this.emit();
    void this.flushPendingOfflineUpdates();
    return result;
  }

  afterDurableWrite(run: () => Promise<void>) {
    if (this.delivery.pending.length && !this.destroyed && !this.revoked) this.delivery.afterAck(run);
  }

  async setOffline(nextOffline: boolean): Promise<void> {
    if (this.destroyed || this.revoked || nextOffline === this.offline) return;
    if (nextOffline) {
      this.offline = true;
      this.delivery.interrupt(true);
      this.captureOfflineBaseline();
      this.disconnectRelay?.();
      this.disconnectRelay = null;
      this.socketConnected = false;
      this.replayComplete = false;
      this.knownPeerClientIds.clear();
      this.emit();
      return;
    }

    this.offline = false;
    this.connectToRelay();
    await this.waitForReplay();
    await this.flush();
  }

  private captureOfflineBaseline(): void {
    if (this.wasDisconnected) return;
    this.wasDisconnected = true;
    this.rosterRevisionWhenOffline = this.roster?.revision ?? 0;
    this.memberIdsWhenOffline = new Set(this.allowedAuthors);
  }

  private refreshAudiencePause(): void {
    if (!this.wasDisconnected || !this.delivery.pending.length || !this.roster || !this.rosterRevisionWhenOffline) return;
    // Grants can expand the audience without changing the roster revision (collabClientSecurity.test.ts).
    const newMembers = this.members().filter(m => m.deviceId !== this.device.deviceId && !this.memberIdsWhenOffline.has(m.deviceId));
    this.audiencePause = newMembers.length ? { newMembers, pendingCount: this.delivery.pending.length } : null;
  }

  async confirmAudienceAndFlush(expectedMemberIds?: readonly string[]): Promise<void> {
    await this.inboundQueue;
    this.refreshAudiencePause();
    const current = this.audiencePause?.newMembers;
    if (!current || this.behindTicket() || !this.replayComplete || !this.spaceKey ||
        (expectedMemberIds && (expectedMemberIds.length !== current.length || current.some(m => !expectedMemberIds.includes(m.deviceId))))) {
      this.emit();
      return;
    }
    this.audiencePause = null;
    this.wasDisconnected = false;
    await this.flushPendingOfflineUpdates();
    await this.flush();
  }

  /** Discard queued offline updates and reload clean relay state so discarded text never leaks. */
  discardPausedOfflineUpdates(): void {
    if (this.destroyed) return;
    this.destroy();
    this.delivery.pending = [];
    this.delivery.retry = null;
    this.delivery.snapshotRequest = undefined;
    this.audiencePause = null;
    this.emit();
    this.onDiscardReload?.();
  }

  private behindTicket(): boolean {
    return this.ticketRosterRevision > (this.roster?.revision ?? 0) || this.ticketKeyVersion > (this.roster?.keyVersion ?? 0) ||
      this.ticketGrantDeviceIds.some(id => !this.allowedAuthors.has(id));
  }

  canEdit(): boolean {
    return !this.destroyed && !this.doc.isDestroyed && !this.revoked && !this.behindTicket() &&
      !!this.roster && !!this.spaceKey && this.keyVersion === this.roster.keyVersion && this.allowedAuthors.has(this.device.deviceId);
  }
  private canPublish(): boolean {
    return this.canEdit() && !this.offline && !this.audiencePause && !!this.disconnectRelay && this.socketConnected && this.replayComplete;
  }
  canRetireBlob(): boolean { return this.canPublish() && this.delivery.settled && !this.delivery.pending.length; }

  private receiveReceipt(receipt: CollabWriteReceipt) {
    const delivery = this.delivery;
    const sent = delivery.receive(receipt);
    if (!sent) return;
    if (receipt.type === 'reject') {
      this.lastError = receipt.reason === 'too_large' ? RELAY_LIMIT_ERROR : 'Shared Space write refused';
      if (receipt.reason === 'update_limit') void this.flushPendingOfflineUpdates(undefined, true);
      if (['stale_head', 'stale_snapshot', 'stale_key', 'unauthorized'].includes(receipt.reason)) {
        this.replayComplete = false;
        if (this.relay.reconcile) this.relay.reconcile();
        else {
          this.disconnectRelay?.();
          this.disconnectRelay = null;
          this.connectToRelay();
        }
      }
      return this.emit();
    }
    this.lastError = null;
    if (!delivery.pending.length) this.wasDisconnected = false;
    if (sent.pendingChanged) this.notifyPending();
    if (this.canRetireBlob()) delivery.drainDeferred();
    if (delivery.pending.length || delivery.snapshotRequest || delivery.retry) void this.flushPendingOfflineUpdates(delivery.nextBatchEnd());
    this.emit();
  }

  private flushPendingOfflineUpdates(through?: Uint8Array, snapshot = false): Promise<void> {
    const delivery = this.delivery;
    if (snapshot) delivery.snapshotRequest = 'required';
    this.outboundQueue = this.outboundQueue.then(async () => {
      if (delivery.flight) return;
      if (!this.canPublish()) return delivery.interrupt(false);
      const { batchEnd, clients, payload: awarenessPayload } = delivery.prepareBatchTarget(this.awareness, through);
      const write = await delivery.prepare(this.doc, {
        spaceId: this.spaceId, docId: this.docId, author: this.device, spaceKey: this.spaceKey!, keyVersion: this.keyVersion,
      }, batchEnd);
      if (!write) {
        if (clients.length) delivery.deferAwareness(clients);
        if (this.canRetireBlob()) delivery.drainDeferred();
        return this.emit();
      }
      const { envelope } = write;
      if (!this.canPublish() || envelope.keyVersion !== this.keyVersion) {
        if (clients.length) delivery.deferAwareness(clients);
        return delivery.interrupt(false);
      }
      if (delivery.start(write, this.doc)) this.notifyPending();
      this.emit();
      if (!this.relay.publishEnvelope(envelope)) throw new Error('Shared Space send failed');
      await this.sendAwarenessEnvelope(awarenessPayload ?? delivery.takeDeferredAwareness());
    }).catch((err) => {
      delivery.interrupt(false);
      this.lastError = err instanceof Error ? err.message : String(err);
      this.emit();
    });
    return this.outboundQueue;
  }

  private handleLocalDocUpdate = (update: Uint8Array, origin: unknown): void => {
    if (origin === REMOTE_ORIGIN || origin === BOUNDARY_ORIGIN || origin === HYDRATE_ORIGIN || this.destroyed || this.revoked) return;
    const violated = sanitizeSharedDocInPlace(this.doc, BOUNDARY_ORIGIN);
    if (violated) this.delivery.requireCleanSnapshot();
    const outbound = violated ? encodeCleanSharedDocUpdate(this.doc) : update;
    // Teardown can precede the first outbound microtask, even on a connected socket.
    this.captureOfflineBaseline();
    this.delivery.pending.push(outbound);
    this.notifyPending();
    this.emit();
    if (this.canPublish()) void this.flushPendingOfflineUpdates(outbound);
  };

  private async sendAwarenessEnvelope(target: number[] | Uint8Array): Promise<void> {
    if (!this.spaceKey || !this.canPublish()) return;
    const payload = this.delivery.resolveAwarenessPayload(this.awareness, target);
    if (!payload) return;
    const envelope = await sealCollabMessage({
      kind: 'ephemeral', spaceId: this.spaceId, docId: this.docId, keyVersion: this.keyVersion,
      snapshotId: '', spaceKey: this.spaceKey, author: this.device, payload,
    });
    if (this.canPublish() && this.keyVersion === envelope.keyVersion) this.relay.publishEnvelope(envelope);
  }
  private broadcastAwareness(clients: number[]): void {
    if (!clients.length || !this.canPublish()) return;
    if (this.delivery.hasUnsent) return this.delivery.deferAwareness(clients);
    this.outboundQueue = this.outboundQueue.then(() => this.sendAwarenessEnvelope(clients)).catch(() => {});
  }
  private handleLocalAwarenessUpdate = (c: { added: number[]; updated: number[]; removed: number[] }, origin: unknown): void => {
    if (origin !== REMOTE_ORIGIN) this.broadcastAwareness([...c.added, ...c.updated, ...c.removed]);
  };
  private allowedApprovers(): Set<string> {
    const out = new Set<string>(this.pinnedApprovers);
    if (this.roster) for (const id of adminIdsOfRoster(this.roster)) out.add(id);
    return out;
  }
  revoke(): void {
    this.revoked = true; this.spaceKey = this.audiencePause = null;
    this.delivery.interrupt(false); this.socketConnected = this.replayComplete = false;
    this.knownPeerClientIds.clear(); this.delivery.clearDeferredAwareness();
    this.disconnectRelay?.(); this.disconnectRelay = null;
    this.resolveReplayWaiters(); this.emit();
  }
  private async adoptRelayWrap(wrapped: WrappedSpaceKey, allowedSenders: Set<string>): Promise<void> {
    const key = await unwrapSpaceKey({ wrapped, recipient: this.device, expectedSpaceId: this.spaceId, allowedSenders });
    this.spaceKey = key.spaceKey; this.keyVersion = key.keyVersion;
    this.wrapSender = { deviceId: wrapped.senderDeviceId, keyVersion: key.keyVersion };
  }

  private async resumeAfterReplay(): Promise<void> {
    if (this.behindTicket()) {
      this.lastError = WAITING_FOR_ROSTER;
      this.relay.reconcile?.();
      return this.emit();
    }
    // These grants are verified. A later key rotation can revoke them.
    this.ticketGrantDeviceIds = [];
    if (this.lastError === WAITING_FOR_ROSTER) this.lastError = null;
    this.refreshAudiencePause();
    if (!this.canPublish()) return this.emit();
    this.wasDisconnected = false;
    this.delivery.scheduleCompaction();
    if (this.delivery.pending.length || this.delivery.snapshotPending || this.delivery.retry) void this.flushPendingOfflineUpdates();
    this.broadcastAwareness([this.doc.clientID]);
    this.emit();
  }

  private async handleRelayEvent(ev: RelayServerEvent & {
    ticketRosterRevision?: number; ticketKeyVersion?: number; ticketGrantDeviceIds?: string[];
  }): Promise<void> {
    if (this.destroyed || this.revoked) return;
    if (ev.type === 'ack' || ev.type === 'reject') return this.receiveReceipt(ev);
    if (ev.type === 'connected') {
      this.delivery.beginReplay();
      this.ticketRosterRevision = Math.max(this.ticketRosterRevision, this.rosterRevisionWhenOffline, ev.ticketRosterRevision ?? 0);
      this.ticketKeyVersion = Math.max(this.ticketKeyVersion, ev.ticketKeyVersion ?? 0);
      this.ticketGrantDeviceIds = ev.ticketGrantDeviceIds ?? [];
      this.lastError = null;
      this.socketConnected = true;
      this.replayComplete = false;
      return this.emit();
    }
    if (ev.type === 'disconnected') {
      this.delivery.interrupt(true);
      this.captureOfflineBaseline();
      this.socketConnected = this.replayComplete = false;
      return this.emit();
    }
    if (ev.type === 'booted') {
      this.lastError = `Access ended: ${ev.reason}`;
      return this.revoke();
    }
    if (ev.type === 'resync') {
      if (this.canPublish()) void this.flushPendingOfflineUpdates(undefined, true);
      return;
    }
    if (ev.type === 'replay-end') {
      this.delivery.endReplay();
      this.resolveReplayWaiters();
      if (this.revoked || this.offline) return this.emit();
      // A stale room silently drops updates for the newer key. Keep the draft
      // until the control plane repairs it (collabClientSecurity.test.ts).
      if (ev.rosterRevision < (this.roster?.revision ?? 0) || ev.keyVersion < this.keyVersion) {
        this.replayComplete = this.socketConnected = false;
        this.lastError = 'Waiting for the relay to catch up';
        this.relay.reconcile?.();
        return this.emit();
      }
      if (!Number.isSafeInteger(ev.seq)) {
        this.lastError = 'Waiting for relay upgrade';
        this.relay.reconcile?.();
        return this.emit();
      }
      if (ev.snapshotId !== this.delivery.snapshotId || ev.seq !== this.delivery.throughSeq) {
        this.lastError = WAITING_FOR_SNAPSHOT;
        return this.emit();
      }
      this.replayComplete = true;
      return this.resumeAfterReplay();
    }

    if (ev.type === 'device-grant') {
      if (ev.grant?.payload?.deviceId && ev.grant.payload.keyVersion === (this.roster?.keyVersion ?? this.keyVersion)) {
        const waitingForGrant = this.behindTicket();
        await this.refreshVerifiedGrants([ev.grant]);
        const { deviceId, sponsorDeviceId } = ev.grant.payload;
        if (this.deviceGrants.get(deviceId) !== ev.grant) return;
        if (deviceId === this.device.deviceId && ev.wrappedKey?.recipientDeviceId === deviceId &&
            ev.wrappedKey.senderDeviceId === sponsorDeviceId && ev.wrappedKey.keyVersion === this.roster?.keyVersion &&
            ev.wrappedKey.keyVersion > this.keyVersion) {
          await this.adoptRelayWrap(ev.wrappedKey, new Set([...this.allowedApprovers(), ...this.allowedAuthors]));
        }
        if (waitingForGrant && this.replayComplete) return this.resumeAfterReplay();
        this.emit();
      }
      return;
    }

    if (ev.type === 'roster') {
      // Ignore stale DO replays when we already hold a strictly newer Supabase-verified roster.
      if (this.roster && ev.roster.payload.revision < this.roster.revision) return;
      const approvers = this.allowedApprovers();
      const wasMemberBefore = this.allowedAuthors.has(this.device.deviceId);
      const waitingForRoster = this.behindTicket() || !this.spaceKey;
      const verified = await verifyCollabRoster({
        signed: ev.roster, expectedSpaceId: this.spaceId, allowedSigners: approvers,
        minRevision: Math.max(this.minRevision, this.roster?.revision ?? 0),
        minKeyVersion: Math.max(this.minKeyVersion, this.keyVersion),
        previousRoster: this.roster ?? undefined, pinnedOwners: this.pinnedOwners,
      });
      this.roster = verified;
      if (verified.keyVersion > this.keyVersion) {
        this.spaceKey = null;
        this.wrapSender = null;
        this.adoptRotatedMembers(verified);
      } else await this.refreshVerifiedGrants();
      if (!this.allowedAuthors.has(this.device.deviceId)) {
        if (wasMemberBefore) return this.revoke();
        return this.emit();
      }

      try {
        const myWrap = ev.wrappedKeys.find(w => w.recipientDeviceId === this.device.deviceId && w.keyVersion === verified.keyVersion);
        if (myWrap && verified.keyVersion > this.keyVersion) {
          await this.adoptRelayWrap(myWrap, new Set([...approvers, ...adminIdsOfRoster(verified)]));
        }
      } finally {
        this.recordTrust(verified);
      }
      if (waitingForRoster && this.replayComplete) return this.resumeAfterReplay();
      if (!this.behindTicket()) this.lastError = null;
      return this.emit();
    }

    if (!this.spaceKey) return;
    const env = ev.envelope;
    const plaintext = await this.delivery.open(env, ev.seq, this.device, {
      expectedSpaceId: this.spaceId, expectedDocId: this.docId, expectedKeyVersion: this.keyVersion,
      spaceKey: this.spaceKey, allowedAuthors: this.allowedAuthors,
    });
    if (!plaintext) return;

    if (env.kind === 'snapshot') {
      Y.applyUpdate(this.doc, plaintext, REMOTE_ORIGIN);
      if (this.delivery.applySnapshot(env, ev.seq ?? 0)) this.notifyPending();
      if (this.lastError === WAITING_FOR_SNAPSHOT) {
        this.lastError = null;
        this.replayComplete = true;
        return this.resumeAfterReplay();
      }
      // Drain edits typed while waiting for the first snapshot once replay has completed.
      if (this.canPublish()) {
        if (this.canRetireBlob()) this.delivery.drainDeferred();
        if (this.delivery.pending.length || this.delivery.snapshotRequest) void this.flushPendingOfflineUpdates();
      }
      this.emit();
    } else if (env.kind === 'update') {
      Y.applyUpdate(this.doc, plaintext, REMOTE_ORIGIN);
      this.delivery.applyUpdate(ev.seq ?? 0);
      if (!this.delivery.hasGap && this.canPublish()) {
        if (this.canRetireBlob()) this.delivery.drainDeferred();
        if (this.delivery.snapshotRequest) void this.flushPendingOfflineUpdates();
      }
      this.emit();
    } else {
      applyAwarenessUpdate(this.awareness, plaintext, REMOTE_ORIGIN);
      const states = this.awareness.getStates();
      let sawNewPeer = false;
      states.forEach((_st, cid) => {
        if (cid !== this.doc.clientID && !this.knownPeerClientIds.has(cid)) { this.knownPeerClientIds.add(cid); sawNewPeer = true; }
      });
      for (const cid of this.knownPeerClientIds) { if (!states.has(cid)) this.knownPeerClientIds.delete(cid); }
      if (sawNewPeer) this.broadcastAwareness([this.doc.clientID]);
    }
  }

  destroy(): void {
    if (this.destroyed) return;
    this.delivery.interrupt(false);
    this.destroyed = true; this.socketConnected = false; this.replayComplete = false;
    this.knownPeerClientIds.clear(); this.delivery.clearDeferredAwareness(); this.resolveReplayWaiters();
    this.disconnectRelay?.(); this.disconnectRelay = null;
    this.doc.off('update', this.handleLocalDocUpdate);
    this.awareness.off('update', this.handleLocalAwarenessUpdate);
    this.awareness.destroy(); this.doc.destroy();
  }
}
