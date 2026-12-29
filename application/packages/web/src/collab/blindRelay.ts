/**
 * Blind encrypted relay contract + in-memory room mirroring one Cloudflare DO.
 * Routes opaque signed ciphertexts only; never sees keys or plaintext.
 */

import type { CollabWireEnvelope, CollabWriteReceipt, SignedCollabDeviceGrant, SignedCollabRoster, WrappedSpaceKey } from '@notes/shared/collab';

export type RelayServerEvent =
  | CollabWriteReceipt
  | { type: 'connected' }
  | { type: 'disconnected' }
  | { type: 'replay-end'; rosterRevision: number; keyVersion: number; seq?: number; snapshotId?: string | null }
  | { type: 'resync'; reason: string }
  | { type: 'roster'; roster: SignedCollabRoster; wrappedKeys: WrappedSpaceKey[] }
  | { type: 'device-grant'; grant: SignedCollabDeviceGrant; wrappedKey?: WrappedSpaceKey }
  | { type: 'envelope'; envelope: CollabWireEnvelope; seq?: number }
  | { type: 'booted'; reason: string };

export interface RelayWireLogEntry {
  seq: number;
  at: number;
  kind: 'roster' | 'snapshot' | 'update' | 'ephemeral' | 'boot';
  actorDeviceId: string;
  keyVersion: number;
  bytes: number;
  ciphertextPreview: string;
  note: string;
}

export interface CollabRelayTransport {
  connect(deviceId: string, onEvent: (ev: RelayServerEvent) => void): () => void;
  publishRoster(params: {
    roster: SignedCollabRoster;
    wrappedKeys: WrappedSpaceKey[];
    revokeDeviceIds?: readonly string[];
  }): void;
  publishDeviceGrant?(params: { grant: SignedCollabDeviceGrant; wrappedKey: WrappedSpaceKey }): void;
  /** Returns true when transmitted immediately, false if the socket is not currently open. */
  publishEnvelope(envelope: CollabWireEnvelope): boolean;
  getWireLog(): readonly RelayWireLogEntry[];
  subscribeLog(fn: () => void): () => void;
  getSnapshotState(): {
    rosterRevision: number;
    keyVersion: number;
    snapshotId: string | null;
    bufferedUpdates: number;
    connectedCount: number;
    revokedCount: number;
  };
}

export const MAX_RELAY_UPDATES = 200;

/**
 * In-memory blind relay mirroring one Cloudflare Durable Object room.
 * Holds only opaque encrypted snapshots, delta updates, signed rosters,
 * and wrapped Space keys.
 */
export class InMemoryBlindRelay implements CollabRelayTransport {
  private latestRoster: SignedCollabRoster | null = null;
  private wrappedByRecipient = new Map<string, WrappedSpaceKey>();
  private deviceGrants = new Map<string, SignedCollabDeviceGrant>();
  private latestSnapshot: CollabWireEnvelope | null = null;
  private updates: CollabWireEnvelope[] = [];
  private sockets = new Map<string, (ev: RelayServerEvent) => void>();
  private revoked = new Set<string>();
  private wireLog: RelayWireLogEntry[] = [];
  private logListeners = new Set<() => void>();
  private seq = 0;
  private updateSeq = 0;

  private pushLog(entry: Omit<RelayWireLogEntry, 'seq' | 'at'>): void {
    this.wireLog.push({ ...entry, seq: ++this.seq, at: Date.now() });
    if (this.wireLog.length > 120) this.wireLog.shift();
    for (const fn of this.logListeners) fn();
  }

  subscribeLog(fn: () => void): () => void {
    this.logListeners.add(fn);
    return () => {
      this.logListeners.delete(fn);
    };
  }

  getWireLog(): readonly RelayWireLogEntry[] {
    return this.wireLog;
  }

  getSnapshotState() {
    return {
      rosterRevision: this.latestRoster?.payload.revision ?? 0,
      keyVersion: this.latestRoster?.payload.keyVersion ?? 0,
      snapshotId: this.latestSnapshot?.snapshotId ?? null,
      bufferedUpdates: this.updates.length,
      connectedCount: this.sockets.size,
      revokedCount: this.revoked.size,
    };
  }

  connect(deviceId: string, onEvent: (ev: RelayServerEvent) => void): () => void {
    if (this.revoked.has(deviceId)) {
      onEvent({ type: 'booted', reason: 'device revoked' });
      return () => {};
    }
    this.sockets.set(deviceId, onEvent);
    onEvent({ type: 'connected' });
    if (this.latestRoster) {
      const wrap = this.wrappedByRecipient.get(deviceId);
      onEvent({
        type: 'roster',
        roster: this.latestRoster,
        wrappedKeys: wrap ? [wrap] : [],
      });
    }
    for (const grant of this.deviceGrants.values()) {
      const wrap = grant.payload.deviceId === deviceId ? this.wrappedByRecipient.get(deviceId) : undefined;
      onEvent({ type: 'device-grant', grant, wrappedKey: wrap });
    }
    if (this.latestSnapshot) {
      onEvent({ type: 'envelope', envelope: { ...this.latestSnapshot }, seq: this.updateSeq - this.updates.length });
    }
    let seq = this.updateSeq - this.updates.length;
    for (const upd of this.updates) {
      onEvent({ type: 'envelope', envelope: { ...upd }, seq: ++seq });
    }
    onEvent({
      type: 'replay-end', seq: this.updateSeq, snapshotId: this.latestSnapshot?.snapshotId ?? null,
      rosterRevision: this.latestRoster?.payload.revision ?? 0,
      keyVersion: this.latestRoster?.payload.keyVersion ?? 0,
    });
    return () => {
      if (this.sockets.get(deviceId) === onEvent) {
        this.sockets.delete(deviceId);
      }
    };
  }

  publishRoster(params: {
    roster: SignedCollabRoster;
    wrappedKeys: WrappedSpaceKey[];
    revokeDeviceIds?: readonly string[];
  }): void {
    const { roster, wrappedKeys, revokeDeviceIds = [] } = params;
    if (this.revoked.has(roster.signerDeviceId)) {
      throw new Error('revoked device cannot publish roster');
    }
    if (this.latestRoster && roster.payload.revision <= this.latestRoster.payload.revision) {
      throw new Error('roster revision must strictly increase');
    }

    this.latestRoster = roster;
    for (const w of wrappedKeys) {
      this.wrappedByRecipient.set(w.recipientDeviceId, w);
    }

    for (const id of revokeDeviceIds) {
      this.revoked.add(id);
      this.wrappedByRecipient.delete(id);
      this.deviceGrants.delete(id);
      for (const [gid, g] of this.deviceGrants) {
        if (g.payload.sponsorDeviceId === id) {
          this.deviceGrants.delete(gid);
          this.revoked.add(gid);
          this.wrappedByRecipient.delete(gid);
          const gsock = this.sockets.get(gid);
          if (gsock) {
            this.sockets.delete(gid);
            gsock({ type: 'booted', reason: 'removed from Shared Space' });
          }
        }
      }
      const sock = this.sockets.get(id);
      if (sock) {
        this.sockets.delete(id);
        sock({ type: 'booted', reason: 'removed from Shared Space' });
        this.pushLog({
          kind: 'boot',
          actorDeviceId: id,
          keyVersion: roster.payload.keyVersion,
          bytes: 0,
          ciphertextPreview: '(socket closed immediately)',
          note: `Booted revoked device ${id.slice(0, 8)}`,
        });
      }
    }

    this.pushLog({
      kind: 'roster',
      actorDeviceId: roster.signerDeviceId,
      keyVersion: roster.payload.keyVersion,
      bytes: JSON.stringify(roster).length + JSON.stringify(wrappedKeys).length,
      ciphertextPreview: wrappedKeys[0]?.ciphertext.slice(0, 28) ?? '(roster signed)',
      note: `Roster rev ${roster.payload.revision} (${roster.payload.members.length} devices, key v${roster.payload.keyVersion})`,
    });

    for (const [deviceId, listener] of this.sockets) {
      const wrap = this.wrappedByRecipient.get(deviceId);
      listener({
        type: 'roster',
        roster,
        wrappedKeys: wrap ? [wrap] : [],
      });
    }
  }

  publishDeviceGrant(params: { grant: SignedCollabDeviceGrant; wrappedKey: WrappedSpaceKey }): void {
    const { grant, wrappedKey } = params;
    if (this.revoked.has(grant.payload.sponsorDeviceId)) throw new Error('revoked device cannot grant');
    this.deviceGrants.set(grant.payload.deviceId, grant);
    this.wrappedByRecipient.set(wrappedKey.recipientDeviceId, wrappedKey);
    for (const [deviceId, listener] of this.sockets) {
      listener({
        type: 'device-grant',
        grant,
        wrappedKey: deviceId === grant.payload.deviceId ? wrappedKey : undefined,
      });
    }
  }

  publishEnvelope(envelope: CollabWireEnvelope): boolean {
    if (this.revoked.has(envelope.authorDeviceId)) {
      throw new Error('revoked device denied by relay');
    }
    const sender = this.sockets.get(envelope.authorDeviceId);
    if (!sender) return false;

    const { msgId, kind } = envelope;
    const reject = (reason: string) => { sender({ type: 'reject', reason, msgId }); return true; };
    const byteSize = envelope.ciphertext.length;
    if (envelope.kind === 'snapshot') {
      if (this.latestSnapshot?.msgId === msgId && this.latestSnapshot.authorDeviceId === envelope.authorDeviceId) {
        if (JSON.stringify(this.latestSnapshot) !== JSON.stringify(envelope)) return reject('conflict');
        sender({ type: 'ack', msgId, kind: 'snapshot', seq: this.updateSeq - this.updates.length });
        return true;
      }
      if ((envelope.throughSeq ?? 0) !== this.updateSeq ||
          (envelope.baseSnapshotId ?? null) !== (this.latestSnapshot?.snapshotId ?? null)) return reject('stale_snapshot');
      const pruned = this.updates.length;
      this.latestSnapshot = { ...envelope };
      this.updates = [];
      this.pushLog({
        kind: 'snapshot',
        actorDeviceId: envelope.authorDeviceId,
        keyVersion: envelope.keyVersion,
        bytes: byteSize,
        ciphertextPreview: envelope.ciphertext.slice(0, 28),
        note: `Squash snapshot ${envelope.snapshotId.slice(0, 8)} (key v${envelope.keyVersion}, pruned ${pruned} updates)`,
      });
    } else if (envelope.kind === 'update') {
      if (envelope.snapshotId !== this.latestSnapshot?.snapshotId || envelope.keyVersion !== this.latestSnapshot.keyVersion) return reject('stale_head');
      const idx = this.updates.findIndex(u => u.msgId === msgId && u.authorDeviceId === envelope.authorDeviceId);
      if (idx !== -1) {
        if (JSON.stringify(this.updates[idx]) !== JSON.stringify(envelope)) return reject('conflict');
        sender({ type: 'ack', msgId, kind: 'update', seq: this.updateSeq - this.updates.length + idx + 1 });
        return true;
      }
      if (this.updates.length >= MAX_RELAY_UPDATES) return reject('update_limit');
      this.updates.push({ ...envelope });
      this.updateSeq++;
      this.pushLog({
        kind: 'update',
        actorDeviceId: envelope.authorDeviceId,
        keyVersion: envelope.keyVersion,
        bytes: byteSize,
        ciphertextPreview: envelope.ciphertext.slice(0, 28),
        note: `Encrypted Yjs delta #${this.updates.length} (key v${envelope.keyVersion})`,
      });
    } else {
      this.pushLog({
        kind: 'ephemeral',
        actorDeviceId: envelope.authorDeviceId,
        keyVersion: envelope.keyVersion,
        bytes: byteSize,
        ciphertextPreview: envelope.ciphertext.slice(0, 28),
        note: `Encrypted live cursor / presence (not stored)`,
      });
    }

    if (kind !== 'ephemeral') sender({ type: 'ack', msgId, seq: this.updateSeq, kind });
    for (const [deviceId, listener] of this.sockets) {
      if (deviceId === envelope.authorDeviceId) continue;
      listener({ type: 'envelope', envelope, seq: kind === 'ephemeral' ? undefined : this.updateSeq });
    }
    return true;
  }
}
