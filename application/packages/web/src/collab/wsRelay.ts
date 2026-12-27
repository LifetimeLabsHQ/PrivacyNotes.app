/**
 * Production WebSocket relay (`collab.privacynotes.app`), signed R2 blob
 * upload/download helpers, and edge-function client. Never buffers envelopes
 * across disconnects so reconnects replay before flushing.
 */

import type { CollabRole, CollabWireEnvelope, SignedCollabDeviceGrant, SignedCollabRoster, WrappedSpaceKey } from '@notes/shared/collab';
import { isServerWriteBlocked, subscribeSyncPause } from '../syncPause';
import type { CollabRelayTransport, RelayServerEvent, RelayWireLogEntry } from './blindRelay';
import { COLLAB_ORIGIN } from './collabConfig';

const MAX_ROSTER_BUFFER = 16;

export interface RoomTicket {
  spaceId: string;
  deviceId: string;
  role: CollabRole;
  exp: number;
  mac: string;
}

export interface BlobTicket {
  spaceId: string;
  deviceId: string;
  blobId: string;
  sizeBytes?: number;
  exp: number;
  mac: string;
}

export class WebSocketRelayTransport implements CollabRelayTransport {
  private readonly spaceId: string;
  private readonly getTicket: () => Promise<RoomTicket>;
  private readonly origin: string;
  private ws: WebSocket | null = null;
  private listener: ((ev: RelayServerEvent) => void) | null = null;
  private closed = false;
  private openSeq = 0;
  private unsubPause: (() => void) | null = null;
  private reconnectTimer: number | null = null;
  private backoffMs = 500;
  /** Only signed roster frames wait here for initial WS open; envelopes never buffer across disconnects. */
  private rosterBuffer: string[] = [];
  private wireLog: RelayWireLogEntry[] = [];
  private logListeners = new Set<() => void>();
  private seq = 0;
  private state = {
    rosterRevision: 0,
    keyVersion: 0,
    snapshotId: null as string | null,
    bufferedUpdates: 0,
    connectedCount: 0,
    revokedCount: 0,
  };

  constructor(params: { spaceId: string; getTicket: () => Promise<RoomTicket>; origin?: string }) {
    this.spaceId = params.spaceId;
    this.getTicket = params.getTicket;
    this.origin = (params.origin ?? COLLAB_ORIGIN).replace(/^http/, 'ws').replace(/\/+$/, '');
  }

  private pushLog(entry: Omit<RelayWireLogEntry, 'seq' | 'at'>): void {
    this.wireLog.push({ ...entry, seq: ++this.seq, at: Date.now() });
    if (this.wireLog.length > 100) this.wireLog.shift();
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
    return { ...this.state };
  }

  connect(_deviceId: string, onEvent: (ev: RelayServerEvent) => void): () => void {
    this.closed = false;
    this.listener = onEvent;
    this.unsubPause?.();
    this.unsubPause = subscribeSyncPause(() => {
      if (this.closed) return;
      if (isServerWriteBlocked()) {
        this.suspendForWriteBlock();
        return;
      }
      if (!this.ws) {
        if (this.reconnectTimer !== null) {
          clearTimeout(this.reconnectTimer);
          this.reconnectTimer = null;
        }
        this.backoffMs = 500;
        void this.openSocket();
      }
    });
    void this.openSocket();
    return () => {
      this.closed = true;
      this.openSeq++;
      this.listener = null;
      this.rosterBuffer = [];
      this.unsubPause?.();
      this.unsubPause = null;
      if (this.reconnectTimer !== null) {
        clearTimeout(this.reconnectTimer);
        this.reconnectTimer = null;
      }
      const ws = this.ws;
      this.ws = null;
      this.state.connectedCount = 0;
      ws?.close(1000, 'disconnect');
    };
  }

  /** Tear down an open relay socket when server writes are blocked so reconnect replays and flushes queued edits (sharedSpaceWorkspace.test.ts). */
  private suspendForWriteBlock(): void {
    if (this.closed) return;
    this.openSeq++;
    const ws = this.ws;
    if (ws) {
      this.ws = null;
      this.state.connectedCount = 0;
      ws.close(1000, 'write-blocked');
      this.listener?.({ type: 'disconnected' });
    }
    this.scheduleReconnect();
  }

  private flushRosterBuffer(ws: WebSocket): void {
    while (this.rosterBuffer.length > 0 && ws.readyState === WebSocket.OPEN) {
      if (isServerWriteBlocked()) {
        this.suspendForWriteBlock();
        return;
      }
      const next = this.rosterBuffer.shift();
      if (next) ws.send(next);
    }
  }

  private async openSocket(): Promise<void> {
    if (this.closed || this.ws) return;
    const seq = ++this.openSeq;
    // Refuse relay sockets while below release floor, paused, or DMS-held (sharedSpaceWorkspace.test.ts).
    if (isServerWriteBlocked()) {
      this.listener?.({ type: 'disconnected' });
      this.scheduleReconnect();
      return;
    }
    try {
      const t = await this.getTicket();
      if (this.closed || seq !== this.openSeq || this.ws) return;
      if (isServerWriteBlocked()) {
        this.listener?.({ type: 'disconnected' });
        this.scheduleReconnect();
        return;
      }
      const role = encodeURIComponent(t.role || 'member');
      const url = `${this.origin}/ws/${encodeURIComponent(this.spaceId)}?device=${encodeURIComponent(t.deviceId)}&role=${role}&exp=${t.exp}&mac=${encodeURIComponent(t.mac)}`;
      const ws = new WebSocket(url);
      this.ws = ws;

      ws.addEventListener('open', () => {
        if (this.closed || this.ws !== ws) return;
        if (isServerWriteBlocked()) {
          this.suspendForWriteBlock();
          return;
        }
        this.backoffMs = 500;
        this.state.connectedCount = 1;
        this.listener?.({ type: 'connected' });
        this.flushRosterBuffer(ws);
      });

      ws.addEventListener('message', (ev) => {
        if (this.closed || this.ws !== ws || typeof ev.data !== 'string') return;
        try {
          const msg = JSON.parse(ev.data) as RelayServerEvent;
          if (msg.type === 'roster') {
            this.state.rosterRevision = msg.roster.payload.revision;
            this.state.keyVersion = msg.roster.payload.keyVersion;
          } else if (msg.type === 'envelope' && msg.envelope.kind === 'snapshot') {
            this.state.snapshotId = msg.envelope.snapshotId;
            this.state.bufferedUpdates = 0;
          } else if (msg.type === 'envelope' && msg.envelope.kind === 'update') {
            this.state.bufferedUpdates++;
          }
          this.listener?.(msg);
        } catch {
          /* ignore malformed frame */
        }
      });

      ws.addEventListener('close', (ev) => {
        if (this.ws !== ws) return;
        this.state.connectedCount = 0;
        this.ws = null;
        if (ev.code === 4003) {
          this.closed = true;
          this.rosterBuffer = [];
          this.unsubPause?.();
          this.unsubPause = null;
          this.listener?.({ type: 'booted', reason: ev.reason || 'removed from Shared Space' });
          return;
        }
        if (!this.closed) {
          this.listener?.({ type: 'disconnected' });
          this.scheduleReconnect();
        }
      });
    } catch {
      if (!this.closed && seq === this.openSeq) {
        this.listener?.({ type: 'disconnected' });
        this.scheduleReconnect();
      }
    }
  }

  private scheduleReconnect(): void {
    if (this.reconnectTimer !== null || this.closed) return;
    const delay = this.backoffMs;
    this.backoffMs = Math.min(this.backoffMs * 2, 15_000);
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      void this.openSocket();
    }, delay) as unknown as number;
  }

  publishRoster(params: {
    roster: SignedCollabRoster;
    wrappedKeys: WrappedSpaceKey[];
    revokeDeviceIds?: readonly string[];
  }): void {
    if (isServerWriteBlocked()) {
      this.suspendForWriteBlock();
      return;
    }
    // Evictions happen strictly via server-signed /internal/boot; strip revokeDeviceIds on WS.
    const frame = JSON.stringify({
      type: 'roster',
      roster: params.roster,
      wrappedKeys: params.wrappedKeys,
    });
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(frame);
    } else {
      if (this.rosterBuffer.length >= MAX_ROSTER_BUFFER) this.rosterBuffer.shift();
      this.rosterBuffer.push(frame);
    }
    this.pushLog({
      kind: 'roster',
      actorDeviceId: params.roster.signerDeviceId,
      keyVersion: params.roster.payload.keyVersion,
      bytes: frame.length,
      ciphertextPreview: params.wrappedKeys[0]?.ciphertext.slice(0, 24) ?? '(roster)',
      note: `Roster rev ${params.roster.payload.revision}`,
    });
  }

  publishDeviceGrant(params: { grant: SignedCollabDeviceGrant; wrappedKey: WrappedSpaceKey }): void {
    if (isServerWriteBlocked()) {
      this.suspendForWriteBlock();
      return;
    }
    const frame = JSON.stringify({ type: 'device-grant', grant: params.grant, wrappedKey: params.wrappedKey });
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(frame);
    } else {
      if (this.rosterBuffer.length >= MAX_ROSTER_BUFFER) this.rosterBuffer.shift();
      this.rosterBuffer.push(frame);
    }
  }

  publishEnvelope(envelope: CollabWireEnvelope): boolean {
    if (isServerWriteBlocked()) {
      this.suspendForWriteBlock();
      return false;
    }
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) {
      return false;
    }
    const frame = JSON.stringify({ type: 'envelope', envelope });
    this.ws.send(frame);
    this.pushLog({
      kind: envelope.kind,
      actorDeviceId: envelope.authorDeviceId,
      keyVersion: envelope.keyVersion,
      bytes: envelope.ciphertext.length,
      ciphertextPreview: envelope.ciphertext.slice(0, 24),
      note: `Sent ${envelope.kind} (key v${envelope.keyVersion})`,
    });
    return true;
  }
}

export async function uploadEncryptedBlob(
  ticket: BlobTicket,
  ciphertext: Uint8Array,
  origin = COLLAB_ORIGIN,
): Promise<void> {
  if (isServerWriteBlocked()) throw new Error('Sync is paused');
  const base = origin.replace(/\/+$/, '');
  const size = ticket.sizeBytes ?? ciphertext.byteLength;
  const url = `${base}/blob/${encodeURIComponent(ticket.spaceId)}/${encodeURIComponent(ticket.blobId)}?device=${encodeURIComponent(ticket.deviceId)}&size=${size}&exp=${ticket.exp}&mac=${encodeURIComponent(ticket.mac)}`;
  const body = new Uint8Array(ciphertext);
  const res = await fetch(url, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/octet-stream' },
    body,
  });
  if (!res.ok) throw new Error(`Shared file upload failed (HTTP ${res.status})`);
}

export async function downloadEncryptedBlob(
  ticket: BlobTicket,
  origin = COLLAB_ORIGIN,
): Promise<Uint8Array> {
  const base = origin.replace(/\/+$/, '');
  const url = `${base}/blob/${encodeURIComponent(ticket.spaceId)}/${encodeURIComponent(ticket.blobId)}?device=${encodeURIComponent(ticket.deviceId)}&exp=${ticket.exp}&mac=${encodeURIComponent(ticket.mac)}`;
  const res = await fetch(url, { method: 'GET' });
  if (!res.ok) throw new Error(`Shared file download failed (HTTP ${res.status})`);
  return new Uint8Array(await res.arrayBuffer());
}

export async function callSharedSpacesEdge<T>(params: {
  supabaseUrl: string;
  anonKey: string;
  token: string;
  body: Record<string, unknown>;
}): Promise<T> {
  if (isServerWriteBlocked()) throw new Error('Sync is paused');
  const res = await fetch(`${params.supabaseUrl.replace(/\/+$/, '')}/functions/v1/shared-spaces`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      apikey: params.anonKey,
      Authorization: `Bearer ${params.token}`,
    },
    body: JSON.stringify(params.body),
  });
  const data = (await res.json()) as T & { error?: string };
  if (!res.ok) {
    throw new Error(data.error ?? `shared-spaces HTTP ${res.status}`);
  }
  return data;
}
