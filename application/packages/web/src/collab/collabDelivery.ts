import {
  openCollabMessage, sealCollabMessage, unwrapSpaceKey, type CollabDeviceIdentity, type CollabWireEnvelope,
  type CollabWriteReceipt, type WrappedSpaceKey,
} from '@notes/shared/collab';
import { encodeAwarenessUpdate, type Awareness } from 'y-protocols/awareness';
import * as Y from 'yjs';
import { InMemoryBlindRelay, MAX_RELAY_UPDATES, type CollabRelayTransport } from './blindRelay';
import type { StoredPendingOfflineState } from './collabStore';
import { encodeCleanSharedDocUpdate, sanitizeSharedDocInPlace } from './sharedBoundary';

// The relay counts Base64 characters, including the 16-byte tag (collabWorkerSecurity.test.ts).
const MAX_UPDATE_CHARS = 256 * 1024;
const MAX_SNAPSHOT_CHARS = 1536 * 1024;
const MAX_UPDATE_BYTES = MAX_UPDATE_CHARS / 4 * 3 - 16;
// A prepared rotation can race a full log. Keep each wire frame within one SQLite row.
const ROTATION_FRAME_CHARS = MAX_SNAPSHOT_CHARS + MAX_UPDATE_CHARS;
const MAX_ROTATION_CHARS = MAX_SNAPSHOT_CHARS + MAX_RELAY_UPDATES * MAX_UPDATE_CHARS;
const SQUASH_UPDATE_THRESHOLD = 40;
export const BOUNDARY_ORIGIN = 'pn-collab-boundary';
export const RELAY_LIMIT_ERROR = 'Shared Space message exceeds the relay limit';

type SnapshotReason = 'required' | 'periodic';
type Frame = CollabWireEnvelope & { chunk?: { offset: number; total: number } };
type Write = { envelope: Frame; remaining?: Frame[]; through?: Uint8Array; snapshot?: SnapshotReason };
type Completion = (accepted: boolean) => void;
type SnapshotDraft = NonNullable<StoredPendingOfflineState['snapshot']> & {
  previous?: { wrapped: WrappedSpaceKey; authors: string[] };
};

function compactPending(doc: Y.Doc, payload: Uint8Array): Uint8Array {
  // Keep local undo, but collect deleted text in a copy. Each writer's first pending
  // clock marks the end of its published prefix even after hydration.
  const synced = Y.decodeStateVector(Y.encodeStateVector(doc));
  for (const [client, clock] of Y.parseUpdateMeta(payload).from) synced.set(client, clock);
  const compact = new Y.Doc();
  try {
    Y.applyUpdate(compact, Y.encodeStateAsUpdate(doc));
    payload = Y.encodeStateAsUpdate(compact, Y.encodeStateVector(synced));
  } finally { compact.destroy(); }
  if (payload.byteLength > MAX_UPDATE_BYTES) throw new Error(RELAY_LIMIT_ERROR);
  return payload;
}

/** One durable frame at a time. Receipt handling must never wait on the inbound queue. */
export class CollabDelivery {
  snapshotId: string | null = null;
  throughSeq = 0;
  snapshotRequest?: SnapshotReason;
  private clean = false;
  pending: Uint8Array[] = [];
  private draft?: SnapshotDraft;
  private replay?: SnapshotDraft['previous'];
  private preparingSnapshot?: SnapshotReason;
  private nextCompaction = SQUASH_UPDATE_THRESHOLD;
  private covered = 0;
  private ahead = new Set<number>();
  private waiters: Completion[] = [];
  private sentWaiters: Completion[] = [];
  private deferred: Array<() => Promise<void>> = [];
  private deferredAwareness = new Set<number>();
  private ciphertext = '';
  flight: Write | null = null;
  retry: Write | null = null;

  constructor(private readonly relay: CollabRelayTransport) {}

  get hasGap() { return this.ahead.size > 0; }
  get hasUnsent() { return this.pending.length > 0 && this.flight?.through !== this.pending.at(-1); }
  get settled() { return !this.hasGap && !this.flight && !this.retry && !this.snapshotPending; }
  get snapshotPending() { return !!(this.snapshotRequest || this.preparingSnapshot || (this.flight ?? this.retry)?.snapshot); }

  /** Coalesce queued updates that fit safely in one relay frame while keeping oversized edits isolated. */
  nextBatchEnd(): Uint8Array | undefined {
    if (this.pending.length <= 1) return this.pending[0];
    let total = 0;
    let end = this.pending[0];
    for (const u of this.pending) {
      total += u.byteLength;
      if (total > MAX_UPDATE_BYTES / 2) break;
      end = u;
    }
    return end;
  }

  deferAwareness(clients: readonly number[]) {
    for (const id of clients) this.deferredAwareness.add(id);
  }

  /** Consume deferred awareness clients when the current batch covers every local edit. */
  takeDeferredAwareness(batchEnd?: Uint8Array): number[] {
    if (!this.deferredAwareness.size) return [];
    const coversAll = batchEnd !== undefined ? batchEnd === this.pending.at(-1) : !this.hasUnsent;
    if (!coversAll) return [];
    const out = [...this.deferredAwareness];
    this.deferredAwareness.clear();
    return out;
  }

  /** Snapshot matching awareness synchronously when this batch covers every local edit. */
  prepareBatchTarget(awareness: Awareness, through?: Uint8Array): {
    batchEnd?: Uint8Array; clients: number[]; payload: Uint8Array | null;
  } {
    const clients = this.takeDeferredAwareness(through ?? this.pending.at(-1));
    return { batchEnd: through, clients, payload: clients.length ? encodeAwarenessUpdate(awareness, clients) : null };
  }

  /** Resolve a pre-encoded payload or encode client IDs when no unsent edits remain. */
  resolveAwarenessPayload(awareness: Awareness, target: number[] | Uint8Array): Uint8Array | null {
    if (target instanceof Uint8Array) return target;
    if (!target.length) return null;
    if (this.hasUnsent) { this.deferAwareness(target); return null; }
    return encodeAwarenessUpdate(awareness, target);
  }

  clearDeferredAwareness() {
    this.deferredAwareness.clear();
  }

  scheduleCompaction() {
    if (this.retry?.snapshot === 'required') return;
    const rows = this.throughSeq - this.covered + this.ahead.size;
    if (rows >= MAX_RELAY_UPDATES) this.snapshotRequest = 'required';
    else if (rows >= this.nextCompaction) this.snapshotRequest ??= 'periodic';
  }

  restore(state: StoredPendingOfflineState) {
    this.draft = state.snapshot;
    this.pending = this.draft?.previous && !state.pendingCount ? [] : [state.delta];
    this.clean = !!state.clean;
    if (this.clean || (this.draft && this.pending.length)) this.snapshotRequest = 'required';
    if (this.draft) {
      this.snapshotId = this.draft.baseSnapshotId;
      this.throughSeq = this.draft.throughSeq;
    }
  }

  pendingState(doc: Y.Doc, revision: number, members: Set<string>): StoredPendingOfflineState | null {
    if (!this.pending.length && !this.draft) return null;
    return {
      snapshot: this.draft, clean: this.clean,
      delta: this.draft ? Y.encodeStateAsUpdate(doc) : Y.mergeUpdates(this.pending),
      pendingCount: this.draft?.previous ? this.pending.length : this.pending.length || 1,
      lastKnownRevision: revision, lastKnownMemberIds: [...members],
    };
  }

  private saveHead(keyVersion: number, previous?: SnapshotDraft['previous']) {
    this.draft = { baseSnapshotId: this.snapshotId, throughSeq: this.throughSeq, keyVersion, previous };
  }

  async stageRotation(doc: Y.Doc, wrapped: WrappedSpaceKey, authors: Set<string>, save: () => void | Promise<void>) {
    this.snapshotPayload(doc);
    const prior = this.draft;
    this.saveHead(wrapped.keyVersion + 1, { wrapped, authors: [...authors] });
    try { await save(); }
    catch (error) {
      this.draft = prior;
      throw error;
    }
    return prior;
  }

  restoreDraft(prior: SnapshotDraft | undefined) {
    this.draft = prior;
  }

  beginReplay() { this.ciphertext = ''; this.replay = this.draft?.previous; }
  endReplay() { this.ciphertext = ''; this.replay = undefined; }

  async open(envelope: Frame, seq: number | undefined, device: CollabDeviceIdentity,
    context: Omit<Parameters<typeof openCollabMessage>[0], 'envelope'>) {
    // Verify the single signed message before applying any part to Yjs (collabTwoUserE2E.test.ts).
    if (envelope.chunk) {
      const { offset, total } = envelope.chunk;
      if (!offset) this.ciphertext = '';
      if (envelope.kind !== 'snapshot' || offset !== this.ciphertext.length || !Number.isSafeInteger(total) ||
          total <= ROTATION_FRAME_CHARS || total > MAX_ROTATION_CHARS ||
          envelope.ciphertext.length !== Math.min(ROTATION_FRAME_CHARS, total - offset)) return;
      this.ciphertext += envelope.ciphertext;
      if (this.ciphertext.length < total) return;
      envelope = { ...envelope, ciphertext: this.ciphertext };
      this.ciphertext = '';
    }
    if (envelope.keyVersion === context.expectedKeyVersion) return openCollabMessage({ envelope, ...context });
    // Replay a missing suffix or a replacement head with the previous verified
    // authors and device-local wrap. Never accept live old-key edits (collabTwoUserE2E.test.ts).
    const previous = this.replay;
    if (!previous || envelope.kind === 'ephemeral' || previous.wrapped.keyVersion !== envelope.keyVersion ||
        this.draft?.keyVersion !== context.expectedKeyVersion || seq === undefined || !Number.isSafeInteger(seq) || seq < 0) return;
    if (envelope.kind === 'snapshot' && !this.retry?.snapshot) this.snapshotRequest = 'required';
    if (envelope.snapshotId === this.snapshotId && seq <= this.throughSeq) return;
    if (envelope.kind === 'update' && envelope.snapshotId !== this.snapshotId) return;
    const { spaceKey, keyVersion } = await unwrapSpaceKey({
      wrapped: previous.wrapped, recipient: device, expectedSpaceId: context.expectedSpaceId,
      allowedSenders: new Set([device.deviceId]),
    });
    return openCollabMessage({
      ...context, envelope, spaceKey, expectedKeyVersion: keyVersion, allowedAuthors: new Set(previous.authors),
    });
  }

  private snapshotPayload(doc: Y.Doc, reason: SnapshotReason = 'required', keyVersion?: number): Uint8Array | undefined {
    const state = this.clean ? encodeCleanSharedDocUpdate(doc) : Y.encodeStateAsUpdate(doc);
    const rotating = this.draft?.previous && this.draft.keyVersion === keyVersion;
    const limit = rotating ? MAX_ROTATION_CHARS : MAX_SNAPSHOT_CHARS;
    if (state.byteLength <= limit / 4 * 3 - 16) return state;
    if (reason === 'required') throw new Error(RELAY_LIMIT_ERROR);
    // Keep the current head writable and avoid encoding the whole room on every keystroke.
    this.nextCompaction = this.throughSeq - this.covered + SQUASH_UPDATE_THRESHOLD;
    return undefined;
  }

  async prepare(doc: Y.Doc, context: {
    spaceId: string; docId: string; author: CollabDeviceIdentity; spaceKey: Uint8Array; keyVersion: number;
  }, through?: Uint8Array): Promise<Write | undefined> {
    const { snapshotId, throughSeq } = this;
    const retry = this.retry?.envelope;
    if (retry && (retry.keyVersion !== context.keyVersion ||
        (retry.snapshotId !== snapshotId && (retry.kind === 'update' || retry.baseSnapshotId !== snapshotId)))) {
      if (this.retry?.snapshot === 'required') this.snapshotRequest = 'required';
      this.retry = null;
    }
    if (this.retry) return this.retry;
    const count = through ? this.pending.indexOf(through) + 1 : this.pending.length;
    if (!this.snapshotRequest && !count) return;
    if (!through && sanitizeSharedDocInPlace(doc, BOUNDARY_ORIGIN)) this.requireCleanSnapshot();
    const reason = snapshotId ? this.snapshotRequest : 'required';
    if (reason && this.hasGap) return;
    const snapshot = reason && this.snapshotPayload(doc, reason, context.keyVersion);
    this.snapshotRequest = undefined;
    if (!snapshot && !count) return;
    let last = snapshot ? this.pending.at(-1) : this.pending[count - 1];
    let payload = snapshot ?? Y.mergeUpdates(this.pending.slice(0, count));
    if (!snapshot && payload.byteLength > MAX_UPDATE_BYTES) {
      // Compaction reads the entire document, including any later edit that removed a large paste.
      last = this.pending.at(-1);
      payload = compactPending(doc, count === this.pending.length ? payload : Y.mergeUpdates(this.pending));
    }
    if (snapshot) {
      if (this.clean) Y.applyUpdate(doc, payload, BOUNDARY_ORIGIN);
      // Requests arriving during async sealing belong to the next snapshot.
      this.preparingSnapshot = reason;
      this.sentWaiters = this.waiters.splice(0);
    }
    const envelope = await sealCollabMessage({
      ...context, kind: snapshot ? 'snapshot' : 'update',
      snapshotId: snapshot ? crypto.randomUUID() : snapshotId!, payload,
    });
    const write: Write = { envelope, through: last, snapshot: snapshot ? reason : undefined };
    if (snapshot) {
      envelope.baseSnapshotId = snapshotId;
      envelope.throughSeq = throughSeq;
      const total = envelope.ciphertext.length;
      if (total > ROTATION_FRAME_CHARS && !(this.relay instanceof InMemoryBlindRelay)) {
        const frames: Frame[] = [];
        for (let offset = 0; offset < total; offset += ROTATION_FRAME_CHARS) {
          const end = offset + ROTATION_FRAME_CHARS;
          frames.push({ ...envelope, chunk: { offset, total }, ciphertext: envelope.ciphertext.slice(offset, end),
            msgId: end < total ? envelope.msgId + '-' + offset : envelope.msgId });
        }
        write.envelope = frames.shift()!;
        write.remaining = frames;
      }
    }
    return write;
  }

  requireCleanSnapshot() {
    this.clean = true;
    this.snapshotRequest = 'required';
  }

  requestSnapshot(): Promise<boolean> {
    this.snapshotRequest = 'required';
    return new Promise(resolve => this.waiters.push(resolve));
  }

  applySnapshot(env: CollabWireEnvelope, seq: number) {
    this.snapshotId = env.snapshotId;
    this.covered = this.throughSeq = seq;
    if (this.snapshotRequest === 'periodic') this.snapshotRequest = undefined;
    this.nextCompaction = SQUASH_UPDATE_THRESHOLD;
    this.ahead.clear();
    if (!this.draft?.previous || this.draft.keyVersion !== env.keyVersion || this.pending.length) return false;
    this.draft = undefined;
    return true;
  }

  applyUpdate(seq: number) {
    // An ack for our own write can arrive before an earlier peer delta (collabTwoUserE2E.test.ts).
    if (seq <= this.throughSeq) return;
    this.ahead.add(seq);
    while (this.ahead.delete(this.throughSeq + 1)) this.throughSeq++;
  }

  start(write: Write, doc: Y.Doc) {
    this.flight = write;
    this.retry = null;
    this.preparingSnapshot = undefined;
    if (write.snapshot !== 'required' || write.through || this.draft || !doc.store.clients.size) return false;
    this.saveHead(write.envelope.keyVersion);
    return true;
  }

  interrupt(retry: boolean) {
    if (retry && this.flight) this.retry = this.flight;
    if (this.preparingSnapshot === 'required' || (!retry && this.flight?.snapshot === 'required')) this.snapshotRequest = 'required';
    this.preparingSnapshot = undefined;
    this.flight = null;
    for (const resolve of this.sentWaiters.splice(0)) resolve(false);
    for (const resolve of this.waiters.splice(0)) resolve(false);
  }

  receive(receipt: CollabWriteReceipt): { pendingChanged: boolean } | null {
    const write = this.flight;
    if (!write || write.envelope.msgId !== receipt.msgId) return null;
    const env = write.envelope;
    if (receipt.type === 'reject') {
      this.interrupt(false);
      return { pendingChanged: false };
    }
    const { kind, seq } = receipt;
    if (kind !== env.kind || !Number.isSafeInteger(seq) || seq < 0) return null;
    const count = write.through ? this.pending.indexOf(write.through) + 1 : 0;
    const pendingChanged = count > 0 || !!this.draft;
    if (kind === 'snapshot') {
      if (seq !== env.throughSeq) return null;
      const next = write.remaining?.shift();
      if (next) {
        this.retry = { ...write, envelope: next };
        this.flight = null;
        return { pendingChanged: false };
      }
      // A replayed retry can confirm an earlier snapshot after later updates were applied.
      if (this.snapshotId !== env.snapshotId) this.applySnapshot(env, seq);
      if (env.keyVersion === this.draft?.keyVersion) this.draft = undefined;
    } else {
      if (!seq) return null;
      this.applyUpdate(seq);
      this.scheduleCompaction();
    }
    if (count) this.pending.splice(0, count);
    this.flight = null;
    for (const resolve of this.sentWaiters.splice(0)) resolve(true);
    return { pendingChanged };
  }

  afterAck(run: () => Promise<void>) { this.deferred.push(run); }

  drainDeferred() {
    if (this.hasGap) return;
    // A failed delete leaves the local copy intact. Retry on the next accepted edit.
    for (const run of this.deferred.splice(0)) void run().catch(() => this.afterAck(run));
  }
}
