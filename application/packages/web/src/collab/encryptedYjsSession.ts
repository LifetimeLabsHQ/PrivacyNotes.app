/**
 * Encrypted Yjs session binding one `Y.Doc` + `Awareness` to a blind relay,
 * with pinned trust anchors, DB-before-DO commits, replay-before-flush offline
 * audience pause, compaction, device approval, and key rotation.
 */

import * as Y from 'yjs';
import { Awareness, applyAwarenessUpdate, encodeAwarenessUpdate } from 'y-protocols/awareness';
import {
  generateSpaceKey, openCollabMessage, resolveVerifiedDeviceGrants, sealCollabMessage,
  signCollabDeviceGrant, signCollabRoster, unwrapSpaceKey, verifyCollabDeviceGrant,
  verifyCollabRoster, wrapSpaceKey,
  type CollabDeviceGrantPayload, type CollabDeviceIdentity, type CollabRole,
  type CollabRosterMember, type CollabRosterPayload, type SignedCollabDeviceGrant,
  type SignedCollabRoster, type WrappedSpaceKey,
} from '@notes/shared/collab';
import type { CollabRelayTransport, RelayServerEvent } from './blindRelay';
import type { SpaceTrustAnchor } from './collabStore';
import { encodeCleanSharedDocUpdate, sanitizeSharedDocInPlace } from './sharedBoundary';

const REMOTE_ORIGIN = 'pn-collab-remote';
export const HYDRATE_ORIGIN = 'pn-collab-hydrate';
const BOUNDARY_ORIGIN = 'pn-collab-boundary';
const SQUASH_UPDATE_THRESHOLD = 40;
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
export interface PreparedRosterChange { artifact: RosterCommitArtifact; apply: () => Promise<void>; }
export interface PreparedDeviceGrant { grant: SignedCollabDeviceGrant; wrappedKey: WrappedSpaceKey; keyVersion: number; apply: () => Promise<void>; }
export type SessionTrustSnapshot = Omit<SpaceTrustAnchor, 'spaceId' | 'updatedAt'>;
export interface SessionPendingSnapshot { delta: Uint8Array; pendingCount: number; lastKnownRevision: number; lastKnownMemberIds: string[]; }

function randomId(): string {
  const bytes = new Uint8Array(8);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

function adminIdsOf(roster: CollabRosterPayload): string[] {
  const out = new Set<string>([roster.ownerDeviceId]);
  for (const m of roster.members) if (m.role === 'owner' || m.role === 'backup') out.add(m.deviceId);
  return [...out];
}

function ownerIdsOf(roster: CollabRosterPayload): Set<string> {
  return new Set([roster.ownerDeviceId, ...roster.members.filter((m) => m.role === 'owner').map((m) => m.deviceId)]);
}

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
  private readonly onPendingStateChange?: (snap: SessionPendingSnapshot | null) => void;
  private readonly onDiscardReload?: () => void;

  private pinnedApprovers: Set<string>;
  private pinnedOwners?: { ownerDeviceId: string; ownerDeviceIds: string[] };
  private wrapSender: { deviceId: string; keyVersion: number } | null = null;
  private minRevision = 0;
  private minKeyVersion = 0;

  private spaceKey: Uint8Array | null = null;
  private keyVersion = 0;
  private snapshotId: string | null = null;
  private roster: CollabRosterPayload | null = null;
  private ticketRosterRevision = 0;
  private ticketKeyVersion = 0;
  private ticketGrantDeviceIds: string[] = [];
  private deviceGrants = new Map<string, SignedCollabDeviceGrant>();
  private resolvedGrants: CollabDeviceGrantPayload[] = [];
  private allowedAuthors = new Set<string>();
  private updatesSinceSnapshot = 0;

  private disconnectRelay: (() => void) | null = null;
  private socketConnected = false;
  private replayComplete = false;
  private needsInitialSnapshot = false;
  private docHadBoundaryScrub = false;
  private replayWaiters: Array<() => void> = [];

  private offline = false;
  private wasDisconnected = false;
  private revoked = false;
  private pendingLocalUpdates: Uint8Array[] = [];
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
    spaceId: string;
    docId: string;
    device: CollabDeviceIdentity;
    relay: CollabRelayTransport;
    trustedRootDeviceId: string;
    pinnedApprovers?: readonly string[];
    ownerDeviceId?: string;
    ownerDeviceIds?: string[];
    wrapSender?: { deviceId: string; keyVersion: number };
    minRevision?: number;
    minKeyVersion?: number;
    onTrustAdvance?: (snap: SessionTrustSnapshot) => void;
    onPendingStateChange?: (snap: SessionPendingSnapshot | null) => void;
    onDiscardReload?: () => void;
    user: { name: string; color: string };
    doc?: Y.Doc;
  }) {
    this.spaceId = params.spaceId;
    this.docId = params.docId;
    this.device = params.device;
    this.relay = params.relay;
    this.pinnedApprovers = new Set([params.trustedRootDeviceId, ...(params.pinnedApprovers ?? [])].filter(Boolean));
    if (params.ownerDeviceId && params.ownerDeviceIds) {
      this.pinnedOwners = { ownerDeviceId: params.ownerDeviceId, ownerDeviceIds: params.ownerDeviceIds };
    }
    this.wrapSender = params.wrapSender ?? null;
    this.minRevision = Math.max(0, params.minRevision ?? 0);
    this.minKeyVersion = Math.max(0, params.minKeyVersion ?? 0);
    this.onTrustAdvance = params.onTrustAdvance;
    this.onPendingStateChange = params.onPendingStateChange;
    this.onDiscardReload = params.onDiscardReload;
    this.doc = params.doc ?? new Y.Doc();
    // Keep normal session clientIDs in the 31-bit range so boundary-scrub
    // snapshots (0xf000_0000+) always win LWW deterministically when needed.
    if (this.doc.clientID >= 0x8000_0000) {
      this.doc.clientID = (this.doc.clientID & 0x7fff_ffff) || 1;
    }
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

  private notifyPending(): void {
    if (this.destroyed || !this.onPendingStateChange) return;
    this.onPendingStateChange(this.pendingLocalUpdates.length ? {
      delta: Y.mergeUpdates(this.pendingLocalUpdates),
      pendingCount: this.pendingLocalUpdates.length,
      lastKnownRevision: this.rosterRevisionWhenOffline,
      lastKnownMemberIds: [...this.memberIdsWhenOffline],
    } : null);
  }

  private recordTrust(verified: CollabRosterPayload): void {
    const admins = adminIdsOf(verified);
    this.pinnedApprovers = new Set(admins);
    this.pinnedOwners = { ownerDeviceId: verified.ownerDeviceId, ownerDeviceIds: [...ownerIdsOf(verified)] };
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
    this.pendingLocalUpdates = [state.delta];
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
        connected: this.disconnectRelay !== null && this.socketConnected && !this.offline && !this.revoked && !needsKeyWrap && !this.behindTicket(),
        offline: this.offline,
        revoked: this.revoked,
        keyVersion: this.keyVersion,
        rosterRevision: this.roster?.revision ?? 0,
        members: this.members(),
        needsKeyWrap,
        pendingOfflineUpdates: this.pendingLocalUpdates.length,
        audiencePause: this.audiencePause,
        lastError: this.lastError,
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
    await this.inboundQueue; await this.outboundQueue;
    await this.inboundQueue; await this.outboundQueue;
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
        this.needsInitialSnapshot = true;
        this.relay.publishRoster({ roster: signedRoster, wrappedKeys: [selfWrap] });
        this.connectToRelay();
        await this.inboundQueue;
        if (this.socketConnected && this.replayComplete && !this.snapshotId) {
          await this.publishSquashSnapshot();
        }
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
    signedRoster: SignedCollabRoster;
    wrappedKey: WrappedSpaceKey;
    deviceGrants?: readonly SignedCollabDeviceGrant[];
    selfDeviceGrant?: SignedCollabDeviceGrant | null;
    pinnedApprovers?: readonly string[];
    wrapSender?: { deviceId: string; keyVersion: number };
    minRevision?: number;
    minKeyVersion?: number;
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
    const verified = await verifyCollabRoster({
      signed: params.signedRoster, expectedSpaceId: this.spaceId, allowedSigners: approvers,
      minRevision: Math.max(this.minRevision, params.minRevision ?? 1),
      minKeyVersion: Math.max(this.minKeyVersion, params.minKeyVersion ?? 1),
      previousRoster: this.roster ?? undefined, pinnedOwners: this.pinnedOwners,
    });
    const unwrapApprovers = new Set<string>([...approvers, ...adminIdsOf(verified)]);
    const savedSender = params.wrapSender ?? this.wrapSender;
    if (savedSender?.keyVersion === params.wrappedKey.keyVersion) unwrapApprovers.add(savedSender.deviceId);
    const unwrapped = await unwrapSpaceKey({
      wrapped: params.wrappedKey, recipient: this.device, expectedSpaceId: this.spaceId, allowedSenders: unwrapApprovers,
    });
    if (unwrapped.keyVersion !== verified.keyVersion) {
      throw new Error('wrapped key version does not match verified roster');
    }
    this.roster = verified;
    await this.refreshVerifiedGrants(selfGrant ? [selfGrant, ...(params.deviceGrants ?? [])] : params.deviceGrants);
    if (!this.allowedAuthors.has(this.device.deviceId)) throw new Error('device not authorized in roster');
    this.wrapSender = { deviceId: params.wrappedKey.senderDeviceId, keyVersion: unwrapped.keyVersion };
    this.spaceKey = unwrapped.spaceKey;
    this.keyVersion = unwrapped.keyVersion;
    this.recordTrust(verified);
    this.connectToRelay();
    this.emit();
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
        if (this.destroyed) return;
        this.roster = nextRoster;
        await this.refreshVerifiedGrants();
        this.recordTrust(nextRoster);
        this.relay.publishRoster({ roster: signedRoster, wrappedKeys: [wrapped] });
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
    if (!target || target.role === 'owner' || !ownerIdsOf(roster).has(this.device.deviceId)) throw new Error('invalid role change');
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
        if (this.destroyed) return;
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
    const nextKeyVersion = this.keyVersion + 1;
    const nextKey = generateSpaceKey();
    const nextRoster: CollabRosterPayload = {
      ...this.roster!, revision: this.roster!.revision + 1, keyVersion: nextKeyVersion,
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

    return {
      artifact,
      apply: async () => {
        if (this.destroyed) return;
        this.spaceKey = nextKey;
        this.keyVersion = nextKeyVersion;
        this.roster = nextRoster;
        this.wrapSender = { deviceId: this.device.deviceId, keyVersion: nextKeyVersion };
        this.adoptRotatedMembers(nextRoster, params.grants);
        this.recordTrust(nextRoster);
        this.snapshotId = null;
        this.needsInitialSnapshot = true;
        this.relay.publishRoster({ roster: signedRoster, wrappedKeys, revokeDeviceIds: params.revokeDeviceIds });
        await this.publishSquashSnapshot();
        this.emit();
      },
    };
  }

  /** Approve another device of your own account as a regular member without touching signed_roster. */
  async prepareApproveOwnDevice(params: { deviceId: string; boxPublicHex: string; label: string }): Promise<PreparedDeviceGrant> {
    this.assertOnlineForRosterChange();
    const grant = await signCollabDeviceGrant({
      v: 1, spaceId: this.spaceId, keyVersion: this.keyVersion, sponsorDeviceId: this.device.deviceId,
      deviceId: params.deviceId, boxPublicHex: params.boxPublicHex, label: params.label,
      trustedAdminIds: adminIdsOf(this.roster!), issuedAt: Date.now(),
    }, this.device);
    const wrappedKey = await wrapSpaceKey({
      spaceId: this.spaceId, keyVersion: this.keyVersion, spaceKey: this.spaceKey!,
      sender: this.device, recipientDeviceId: params.deviceId, recipientBoxHex: params.boxPublicHex,
    });
    return {
      grant,
      wrappedKey,
      keyVersion: this.keyVersion,
      apply: async () => {
        if (this.destroyed) return;
        await this.refreshVerifiedGrants([grant]);
        if (this.destroyed || this.deviceGrants.get(params.deviceId)?.payload.sponsorDeviceId !== this.device.deviceId) return;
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
    const owners = ownerIdsOf(roster);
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

    const owners = ownerIdsOf(roster);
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
    if (!this.canPublish() || !this.spaceKey) return false;
    if (sanitizeSharedDocInPlace(this.doc, BOUNDARY_ORIGIN)) this.docHadBoundaryScrub = true;
    const nextSnapshotId = randomId();
    // A clean projection drops stripped fields from CRDT history. Apply it locally too so
    // subsequent edits follow that same head (sharedSpaceBoundary.test.ts).
    const state = this.docHadBoundaryScrub ? encodeCleanSharedDocUpdate(this.doc) : Y.encodeStateAsUpdate(this.doc);
    if (this.docHadBoundaryScrub) Y.applyUpdate(this.doc, state, BOUNDARY_ORIGIN);
    const envelope = await sealCollabMessage({
      kind: 'snapshot', spaceId: this.spaceId, docId: this.docId, keyVersion: this.keyVersion,
      snapshotId: nextSnapshotId, spaceKey: this.spaceKey, author: this.device, payload: state,
    });
    if (!this.canPublish() || envelope.keyVersion !== this.keyVersion) return false;
    const sent = this.relay.publishEnvelope(envelope);
    if (!sent) return false;
    this.snapshotId = nextSnapshotId;
    this.updatesSinceSnapshot = 0;
    this.needsInitialSnapshot = false;
    this.emit();
    return true;
  }

  async setOffline(nextOffline: boolean): Promise<void> {
    if (this.destroyed || this.revoked || nextOffline === this.offline) return;
    if (nextOffline) {
      this.offline = true;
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
    await this.inboundQueue;
    await this.outboundQueue;
  }

  private captureOfflineBaseline(): void {
    if (this.wasDisconnected) return;
    this.wasDisconnected = true;
    this.rosterRevisionWhenOffline = this.roster?.revision ?? 0;
    this.memberIdsWhenOffline = new Set(this.allowedAuthors);
  }

  private refreshAudiencePause(): void {
    if (!this.wasDisconnected || !this.pendingLocalUpdates.length || !this.roster || !this.rosterRevisionWhenOffline) return;
    // Grants can expand the audience without changing the roster revision (collabClientSecurity.test.ts).
    const newMembers = this.members().filter(m => m.deviceId !== this.device.deviceId && !this.memberIdsWhenOffline.has(m.deviceId));
    this.audiencePause = newMembers.length ? { newMembers, pendingCount: this.pendingLocalUpdates.length } : null;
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
  }

  /** Discard queued offline updates and reload clean relay state so discarded text never leaks. */
  discardPausedOfflineUpdates(): void {
    if (this.destroyed) return;
    this.destroy();
    this.pendingLocalUpdates = [];
    this.audiencePause = null;
    this.emit();
    this.onDiscardReload?.();
  }

  private behindTicket(): boolean {
    return this.ticketRosterRevision > (this.roster?.revision ?? 0) || this.ticketKeyVersion > (this.roster?.keyVersion ?? 0) ||
      this.ticketGrantDeviceIds.some(id => !this.allowedAuthors.has(id));
  }

  private canPublish(): boolean {
    return !this.destroyed && !this.offline && !this.revoked && !this.audiencePause && !this.behindTicket() &&
      !!this.roster && !!this.spaceKey && this.keyVersion === this.roster.keyVersion &&
      !!this.disconnectRelay && this.socketConnected && this.replayComplete;
  }

  private isLiveWritable(): boolean {
    return this.canPublish() && !!this.snapshotId;
  }

  private queueOfflineUpdate(update: Uint8Array): void {
    if (this.destroyed) return;
    this.captureOfflineBaseline();
    this.pendingLocalUpdates.push(update);
    this.notifyPending();
  }

  private async publishPendingSnapshot(): Promise<void> {
    const count = this.pendingLocalUpdates.length;
    if (await this.publishSquashSnapshot() && count > 0) {
      this.pendingLocalUpdates.splice(0, count);
      this.notifyPending();
    }
    this.emit();
  }

  private async flushPendingOfflineUpdates(): Promise<void> {
    if (!this.pendingLocalUpdates.length || !this.canPublish()) return this.emit();
    if (sanitizeSharedDocInPlace(this.doc, BOUNDARY_ORIGIN)) this.docHadBoundaryScrub = true;
    if (!this.snapshotId || this.docHadBoundaryScrub) return this.publishPendingSnapshot();
    const merged = Y.mergeUpdates(this.pendingLocalUpdates);
    this.pendingLocalUpdates = [];
    this.notifyPending();
    await this.sendEncryptedUpdate(merged);
    this.emit();
  }

  private handleLocalDocUpdate = (update: Uint8Array, origin: unknown): void => {
    if (origin === REMOTE_ORIGIN || origin === BOUNDARY_ORIGIN || origin === HYDRATE_ORIGIN || this.destroyed || this.revoked) return;
    // Defense-in-depth: if any direct Y.Doc write bypassed sharedSpaceModel and
    // introduced forbidden private metadata, scrub in-place and publish a clean
    // snapshot/update without ever sealing the tainted delta onto the wire.
    const violated = sanitizeSharedDocInPlace(this.doc, BOUNDARY_ORIGIN);
    if (violated) this.docHadBoundaryScrub = true;
    const outbound = violated ? encodeCleanSharedDocUpdate(this.doc) : update;
    if (!this.isLiveWritable()) {
      this.queueOfflineUpdate(outbound);
      this.emit();
      return;
    }
    this.outboundQueue = this.outboundQueue
      .then(async () => {
        if (violated) await this.publishSquashSnapshot();
        else await this.sendEncryptedUpdate(outbound);
      })
      .catch((err) => { this.lastError = err instanceof Error ? err.message : String(err); this.emit(); });
  };

  private async sendEncryptedUpdate(update: Uint8Array): Promise<void> {
    if (!this.isLiveWritable()) { this.queueOfflineUpdate(update); return; }
    const envelope = await sealCollabMessage({
      kind: 'update', spaceId: this.spaceId, docId: this.docId, keyVersion: this.keyVersion,
      snapshotId: this.snapshotId!, spaceKey: this.spaceKey!, author: this.device, payload: update,
    });
    if (!this.isLiveWritable() || this.keyVersion !== envelope.keyVersion || !this.relay.publishEnvelope(envelope)) {
      this.queueOfflineUpdate(update);
      return;
    }
    this.updatesSinceSnapshot++;
    if (this.updatesSinceSnapshot >= SQUASH_UPDATE_THRESHOLD) await this.publishSquashSnapshot();
  }

  private broadcastAwareness(clients: number[]): void {
    if (!clients.length || !this.canPublish()) return;
    const encoded = encodeAwarenessUpdate(this.awareness, clients);
    this.outboundQueue = this.outboundQueue.then(async () => {
      if (!this.spaceKey || !this.canPublish()) return;
      const envelope = await sealCollabMessage({
        kind: 'ephemeral', spaceId: this.spaceId, docId: this.docId, keyVersion: this.keyVersion,
        snapshotId: '', spaceKey: this.spaceKey, author: this.device, payload: encoded,
      });
      if (this.canPublish() && this.keyVersion === envelope.keyVersion) this.relay.publishEnvelope(envelope);
    }).catch(() => {});
  }

  private handleLocalAwarenessUpdate = (changes: { added: number[]; updated: number[]; removed: number[] }, origin: unknown): void => {
    if (origin === REMOTE_ORIGIN) return;
    this.broadcastAwareness([...changes.added, ...changes.updated, ...changes.removed]);
  };

  private allowedApprovers(): Set<string> {
    const out = new Set<string>(this.pinnedApprovers);
    if (this.roster) for (const id of adminIdsOf(this.roster)) out.add(id);
    return out;
  }

  private revoke(): void {
    this.revoked = true;
    this.spaceKey = this.snapshotId = this.audiencePause = null;
    this.socketConnected = this.replayComplete = false;
    this.knownPeerClientIds.clear();
    this.pendingLocalUpdates = [];
    this.notifyPending();
    this.disconnectRelay?.();
    this.disconnectRelay = null;
    this.resolveReplayWaiters();
  }

  private async adoptRelayWrap(wrapped: WrappedSpaceKey, allowedSenders: Set<string>): Promise<void> {
    const key = await unwrapSpaceKey({ wrapped, recipient: this.device, expectedSpaceId: this.spaceId, allowedSenders });
    this.spaceKey = key.spaceKey;
    this.keyVersion = key.keyVersion;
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
    if (this.pendingLocalUpdates.length) await this.flushPendingOfflineUpdates();
    else if (this.snapshotId ? this.updatesSinceSnapshot >= SQUASH_UPDATE_THRESHOLD : this.needsInitialSnapshot) {
      await this.publishSquashSnapshot();
    }
    this.broadcastAwareness([this.doc.clientID]);
    this.emit();
  }

  private async handleRelayEvent(ev: RelayServerEvent & {
    ticketRosterRevision?: number; ticketKeyVersion?: number; ticketGrantDeviceIds?: string[];
  }): Promise<void> {
    if (this.destroyed) return;
    if (ev.type === 'connected') {
      this.ticketRosterRevision = Math.max(this.ticketRosterRevision, this.rosterRevisionWhenOffline, ev.ticketRosterRevision ?? 0);
      this.ticketKeyVersion = Math.max(this.ticketKeyVersion, ev.ticketKeyVersion ?? 0);
      this.ticketGrantDeviceIds = ev.ticketGrantDeviceIds ?? [];
      this.lastError = null;
      this.socketConnected = true;
      this.replayComplete = false;
      return this.emit();
    }
    if (ev.type === 'disconnected') { this.captureOfflineBaseline(); this.socketConnected = false; this.replayComplete = false; this.emit(); return; }
    if (ev.type === 'booted') {
      this.lastError = `Access ended: ${ev.reason}`;
      this.revoke();
      return this.emit();
    }
    if (ev.type === 'resync') {
      if (this.canPublish()) {
        this.outboundQueue = this.outboundQueue
          .then(() => this.publishPendingSnapshot())
          .catch((err) => { this.lastError = err instanceof Error ? err.message : String(err); this.emit(); });
      }
      return;
    }
    if (ev.type === 'replay-end') {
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
        this.snapshotId = null;
        this.wrapSender = null;
        this.adoptRotatedMembers(verified);
      } else await this.refreshVerifiedGrants();
      if (!this.allowedAuthors.has(this.device.deviceId)) {
        if (wasMemberBefore) this.revoke();
        return this.emit();
      }

      try {
        const myWrap = ev.wrappedKeys.find(w => w.recipientDeviceId === this.device.deviceId && w.keyVersion === verified.keyVersion);
        if (myWrap && verified.keyVersion > this.keyVersion) {
          await this.adoptRelayWrap(myWrap, new Set([...approvers, ...adminIdsOf(verified)]));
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
    if (env.keyVersion !== this.keyVersion) return;
    const plaintext = await openCollabMessage({
      envelope: env,
      expectedSpaceId: this.spaceId,
      expectedDocId: this.docId,
      expectedKeyVersion: this.keyVersion,
      spaceKey: this.spaceKey,
      allowedAuthors: this.allowedAuthors,
    });

    if (env.kind === 'snapshot') {
      this.snapshotId = env.snapshotId;
      this.updatesSinceSnapshot = 0;
      this.needsInitialSnapshot = false;
      Y.applyUpdate(this.doc, plaintext, REMOTE_ORIGIN);
      // Drain edits typed while waiting for the first snapshot once replay has completed.
      if (this.replayComplete && !this.offline && !this.audiencePause && this.pendingLocalUpdates.length > 0) {
        await this.flushPendingOfflineUpdates();
      }
      this.emit();
    } else if (env.kind === 'update') {
      this.updatesSinceSnapshot++;
      Y.applyUpdate(this.doc, plaintext, REMOTE_ORIGIN);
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
    this.destroyed = true; this.socketConnected = false; this.replayComplete = false;
    this.knownPeerClientIds.clear(); this.resolveReplayWaiters();
    this.disconnectRelay?.(); this.disconnectRelay = null;
    this.doc.off('update', this.handleLocalDocUpdate);
    this.awareness.off('update', this.handleLocalAwarenessUpdate);
    this.awareness.destroy(); this.doc.destroy();
  }
}
