/**
 * Production WebSocket relay (`collab.privacynotes.app`), signed R2 blob
 * upload/download helpers, and edge-function client. Never buffers envelopes
 * across disconnects so reconnects replay before flushing.
 */

import type { CollabRole, CollabWireEnvelope, SignedCollabDeviceGrant, SignedCollabRoster, WrappedSpaceKey } from '@notes/shared/collab';
import { isServerWriteBlocked, subscribeSyncPause } from '../syncPause';
import type { CollabRelayTransport, RelayServerEvent, RelayWireLogEntry } from './blindRelay';
import { BlobError, readRangeBody } from '../blobStore';
import { FILE_SIZE_LIMIT_WHOLE } from '../attachmentLimits';
import { BlobDamagedError } from '../blobDamaged';
import { COLLAB_ORIGIN } from './collabConfig';

export interface RoomTicket {
  spaceId: string;
  deviceId: string;
  role: CollabRole;
  rosterRevision?: number;
  keyVersion?: number;
  activeGrantDeviceIds?: string[];
  exp: number;
  mac: string;
}

export interface BlobTicket {
  spaceId: string;
  deviceId: string;
  blobId: string;
  sizeBytes?: number;
  multipart?: boolean;
  exp: number;
  mac: string;
}

class RoomAccessEnded extends Error {}

export class CollabEdgeError extends Error {
  readonly status: number;
  readonly code: string;
  readonly data: Record<string, unknown>;

  constructor(status: number, code: string, data: Record<string, unknown>) {
    super(code);
    this.name = 'CollabEdgeError';
    this.status = status;
    this.code = code;
    this.data = data;
  }
}

export class WebSocketRelayTransport implements CollabRelayTransport {
  private readonly spaceId: string;
  private readonly getTicket: (reconcile?: boolean) => Promise<RoomTicket>;
  private readonly origin: string;
  private ws: WebSocket | null = null;
  private listener: ((ev: RelayServerEvent) => void) | null = null;
  private closed = false;
  private openSeq = 0;
  private unsubPause: (() => void) | null = null;
  private recoveryTimer: ReturnType<typeof setTimeout> | null = null;
  private pending: CollabWireEnvelope | null = null;
  private needsReconcile = false;
  private backoffMs = 500;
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

  constructor(params: { spaceId: string; getTicket: (reconcile?: boolean) => Promise<RoomTicket>; origin?: string }) {
    this.spaceId = params.spaceId;
    this.getTicket = params.getTicket;
    this.origin = (params.origin ?? COLLAB_ORIGIN).replace(/^http/, 'ws').replace(/\/+$/, '');
  }

  private cancelRecovery() {
    if (this.recoveryTimer !== null) clearTimeout(this.recoveryTimer);
    this.recoveryTimer = null;
    this.pending = null;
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
        this.reconnect('write-blocked');
        return;
      }
      if (!this.ws) {
        this.cancelRecovery();
        this.backoffMs = 500;
        void this.openSocket();
      }
    });
    void this.openSocket();
    return () => {
      this.closed = true;
      this.cancelRecovery();
      this.openSeq++;
      this.listener = null;
      this.unsubPause?.();
      this.unsubPause = null;
      const ws = this.ws;
      this.ws = null;
      this.state.connectedCount = 0;
      ws?.close(1000, 'disconnect');
    };
  }

  reconcile(): void {
    this.needsReconcile = true;
    this.reconnect('stale-room');
  }

  private reconnect(reason: string): void {
    if (this.closed) return;
    this.openSeq++;
    this.cancelRecovery();
    const ws = this.ws;
    if (ws) {
      this.ws = null;
      this.state.connectedCount = 0;
      ws.close(1000, reason);
      this.listener?.({ type: 'disconnected' });
    }
    this.scheduleRecovery();
  }

  private async openSocket(): Promise<void> {
    if (this.closed || this.ws) return;
    const seq = ++this.openSeq;
    // Refuse relay sockets while below release floor, paused, or DMS-held (sharedSpaceWorkspace.test.ts).
    if (isServerWriteBlocked()) {
      this.listener?.({ type: 'disconnected' });
      this.scheduleRecovery();
      return;
    }
    try {
      const reconcile = this.needsReconcile;
      const t = await this.getTicket(reconcile || undefined);
      if (this.closed || seq !== this.openSeq || this.ws) return;
      if (isServerWriteBlocked()) {
        this.listener?.({ type: 'disconnected' });
        this.scheduleRecovery();
        return;
      }
      const role = encodeURIComponent(t.role || 'member');
      const url = `${this.origin}/ws/${encodeURIComponent(this.spaceId)}?device=${encodeURIComponent(t.deviceId)}&role=${role}&exp=${t.exp}&mac=${encodeURIComponent(t.mac)}`;
      const ws = new WebSocket(url);
      this.ws = ws;
      let opened = false;

      ws.addEventListener('open', () => {
        if (this.closed || this.ws !== ws) return;
        opened = true;
        if (isServerWriteBlocked()) {
          this.reconnect('write-blocked');
          return;
        }
        if (!reconcile) this.backoffMs = 500;
        this.needsReconcile = false;
        this.state.connectedCount = 1;
        const connected = {
          type: 'connected' as const, ticketRosterRevision: t.rosterRevision, ticketKeyVersion: t.keyVersion,
          ticketGrantDeviceIds: t.activeGrantDeviceIds,
        };
        this.listener?.(connected);
      });

      ws.addEventListener('message', (ev) => {
        if (this.closed || this.ws !== ws || typeof ev.data !== 'string') return;
        try {
          const msg = JSON.parse(ev.data) as RelayServerEvent;
          if (msg.type === 'connected' || msg.type === 'disconnected') return;
          if (msg.type === 'ack' || msg.type === 'reject') {
            const pending = this.pending;
            if (!pending || msg.msgId !== pending.msgId) return;
            if (msg.type === 'ack') {
              if (msg.kind !== pending.kind || !Number.isSafeInteger(msg.seq) ||
                  (msg.kind === 'snapshot' ? msg.seq !== pending.throughSeq : msg.seq <= 0)) return;
              if (msg.kind === 'snapshot') {
                this.state.snapshotId = pending.snapshotId;
                this.state.bufferedUpdates = 0;
              } else this.state.bufferedUpdates++;
            }
            this.cancelRecovery();
          } else if (msg.type === 'roster') {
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
        this.cancelRecovery();
        this.state.connectedCount = 0;
        this.ws = null;
        if (ev.code === 4003) {
          this.closed = true;
          this.unsubPause?.();
          this.unsubPause = null;
          this.listener?.({ type: 'booted', reason: ev.reason || 'removed from Shared Space' });
          return;
        }
        if (!this.closed) {
          // A pre-open close after a valid ticket usually means a dropped unrevoke on CollabRoom.
          if (!opened) this.needsReconcile = true;
          this.listener?.({ type: 'disconnected' });
          this.scheduleRecovery();
        }
      });
    } catch (error) {
      if (!this.closed && seq === this.openSeq) {
        if (error instanceof RoomAccessEnded) {
          this.closed = true;
          this.unsubPause?.();
          this.unsubPause = null;
          this.listener?.({ type: 'booted', reason: 'revoked' });
          return;
        }
        this.listener?.({ type: 'disconnected' });
        this.scheduleRecovery();
      }
    }
  }

  private scheduleRecovery(): void {
    if (this.recoveryTimer !== null || this.closed) return;
    // An open socket waits for its receipt. Only a disconnected socket needs backoff.
    const delay = this.pending ? 15_000 : this.backoffMs;
    if (!this.pending) this.backoffMs = Math.min(this.backoffMs * 2, 15_000);
    this.recoveryTimer = setTimeout(() => {
      this.recoveryTimer = null;
      if (this.pending) this.reconnect('receipt-timeout');
      else void this.openSocket();
    }, delay);
  }

  // Only the control plane can push committed membership changes (collabClientSecurity.test.ts).
  publishRoster(_params: { roster: SignedCollabRoster; wrappedKeys: WrappedSpaceKey[]; revokeDeviceIds?: readonly string[] }): void {}
  publishDeviceGrant(_params: { grant: SignedCollabDeviceGrant; wrappedKey: WrappedSpaceKey }): void {}

  publishEnvelope(envelope: CollabWireEnvelope): boolean {
    if (isServerWriteBlocked()) {
      this.reconnect('write-blocked');
      return false;
    }
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) {
      return false;
    }
    const frame = JSON.stringify({ type: 'envelope', envelope });
    if (envelope.kind !== 'ephemeral') {
      if (this.pending) return false;
      this.pending = envelope;
      this.scheduleRecovery();
    }
    try {
      this.ws.send(frame);
    } catch (error) {
      this.reconnect('send-failed');
      throw error;
    }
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
  if (Number(res.headers.get('Content-Length')) > FILE_SIZE_LIMIT_WHOLE) {
    await res.body?.cancel();
    throw new BlobDamagedError(ticket.blobId);
  }
  return readRangeBody(res, FILE_SIZE_LIMIT_WHOLE);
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
  const data = (await res.json().catch(() => ({}))) as T & { error?: string };
  if (!res.ok) {
    if (params.body.action === 'room-ticket' && res.status === 403 && (data.error === 'forbidden' || data.error === 'revoked')) {
      throw new RoomAccessEnded('revoked');
    }
    throw new CollabEdgeError(
      res.status,
      typeof data.error === 'string' && data.error ? data.error : `http_${res.status}`,
      data as Record<string, unknown>,
    );
  }
  return data;
}

export type SignedPart = { partNumber: number; etag: string; size: number; sig: string };

async function blobRequest(ticket: BlobTicket, path: string, init: RequestInit, token?: string) {
  if (init.method !== 'GET' && isServerWriteBlocked()) throw new Error('Sync is paused');
  const { spaceId, blobId, sizeBytes, deviceId, exp, mac } = ticket;
  const query = new URLSearchParams({ device: deviceId, exp: String(exp), mac });
  if (sizeBytes) query.set('size', String(sizeBytes));
  const route = init.method === 'GET' ? 'blob' : 'mp';
  const url = `${COLLAB_ORIGIN.replace(/\/+$/, '')}/${route}/${encodeURIComponent(spaceId)}/${encodeURIComponent(blobId)}${path}?${query}`;
  const headers = new Headers(init.headers);
  if (token) headers.set('X-Collab-Upload-Token', token);
  const res = await fetch(url, { ...init, headers }).catch(error => {
    init.signal?.throwIfAborted();
    throw new BlobError('transient', 'Shared file request failed', undefined, error);
  });
  if (!res.ok) throw new BlobError(res.status === 429 ? 'rate_limited' : 'transient', `Shared file request failed (HTTP ${res.status})`, res.status);
  return res;
}

export async function openMultipartBlob(ticket: BlobTicket, signal?: AbortSignal) {
  const res = await blobRequest(ticket, '', { method: 'POST', signal });
  const { uploadToken } = await res.json();
  if (typeof uploadToken !== 'string' || !uploadToken) throw new Error('Missing upload token');
  return uploadToken;
}

export async function uploadMultipartPart(ticket: BlobTicket, token: string, part: number, bytes: Uint8Array, signal?: AbortSignal): Promise<SignedPart> {
  const res = await blobRequest(ticket, '/' + part, { method: 'PUT', body: bytes as BodyInit, signal }, token);
  return res.json();
}

export async function completeMultipartBlob(ticket: BlobTicket, token: string, parts: SignedPart[], signal?: AbortSignal) {
  const res = await blobRequest(ticket, '/complete', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ parts }), signal,
  }, token);
  if ((await res.json()).size !== ticket.sizeBytes) throw new BlobDamagedError(ticket.blobId);
}

export async function abortMultipartBlob(ticket: BlobTicket, token: string) {
  await blobRequest(ticket, '', { method: 'DELETE' }, token);
}

export async function downloadEncryptedBlobRange(ticket: BlobTicket, start: number, length: number, signal?: AbortSignal) {
  const Range = start < 0 ? `bytes=-${length}` : `bytes=${start}-${start + length - 1}`;
  const res = await blobRequest(ticket, '', { method: 'GET', signal, headers: { Range } });
  const match = /^bytes (\d+)-(\d+)\/(\d+)$/.exec(res.headers.get('Content-Range') ?? '');
  const total = Number(match?.[3]);
  const offset = start < 0 ? total - length : start;
  if (res.status !== 206 || !match || !Number.isSafeInteger(total) || (ticket.sizeBytes != null && total !== ticket.sizeBytes)
    || Number(match[1]) !== offset || Number(match[2]) !== offset + length - 1 || total < offset + length) {
    await res.body?.cancel();
    throw new BlobDamagedError(ticket.blobId);
  }
  const bytes = await readRangeBody(res, length);
  if (bytes.length !== length) throw new BlobDamagedError(ticket.blobId);
  return { bytes, total };
}
