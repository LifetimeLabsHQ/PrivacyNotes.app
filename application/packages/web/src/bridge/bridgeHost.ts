// Serialize local requests and enforce policy on the stored row inside the
// transaction. A caller's stale view must not authorize a protected write.
import { loadLocalSettings } from '../userSettings';
import { BRIDGE_FOLDER_ROUTES } from './bridgeFolderRoutes';
import {
  BridgeError,
  type BridgeHostCallbacks,
  type BridgeRouteHost,
  type CallCtx,
} from './bridgeHostShared';
import { BRIDGE_IMAGE_ROUTES } from './bridgeImageRoutes';
import {
  BRIDGE_FOLDER_CREATES_PER_MINUTE,
  BRIDGE_IMAGES_PER_10_MIN,
  BRIDGE_TRASH_PER_10_MIN,
  BRIDGE_WRITES_PER_MINUTE,
} from './bridgeLimits';
import {
  listenBridgePending,
  listenBridgeStopped,
  onBridgeStopping,
  replyBridgeRequest,
  startBridge,
  stopBridge,
  takeBridgeRequests,
  type BridgePendingRequest,
} from './bridgeNative';
import { BRIDGE_NOTE_WRITE_ROUTES } from './bridgeNoteWriteRoutes';
import {
  actionAllowed,
  buildBridgeRouter,
  effectiveBridgeSettings,
  type BridgeRoute,
} from './bridgePolicy';
import { BRIDGE_TASK_ROUTES } from './bridgeTaskRoutes';
import { BRIDGE_READ_ROUTES } from './bridgeReadRoutes';
import { appendBridgeLog, readBridgeSettings } from './bridgeStore';

export { bodyRev } from './bridgeHostShared';
export type { BridgeHostCallbacks } from './bridgeHostShared';

const ROUTES: readonly BridgeRoute<CallCtx>[] = [
  ...BRIDGE_READ_ROUTES,
  ...BRIDGE_TASK_ROUTES,
  ...BRIDGE_NOTE_WRITE_ROUTES,
  ...BRIDGE_FOLDER_ROUTES,
  ...BRIDGE_IMAGE_ROUTES,
];

const ROUTER = buildBridgeRouter(ROUTES);

/** Serialized request processor owned by a mounted `NotesView` (or unit test). */
export class BridgeHost implements BridgeRouteHost {
  private closed = false;
  private queue: Promise<void> = Promise.resolve();
  private writeStamps: number[] = [];
  private trashStamps: number[] = [];
  private folderCreateStamps: number[] = [];
  private attachmentChecks: number[] = [];
  private imageStamps: number[] = [];

  constructor(readonly cb: BridgeHostCallbacks) {}

  close(): void {
    this.closed = true;
  }

  isClosed(): boolean {
    return this.closed;
  }

  assertAlive(req: BridgePendingRequest): void {
    const now = this.cb.now?.() ?? Date.now();
    if (this.closed || now >= req.deadlineMs) {
      throw new BridgeError('closed');
    }
  }

  private checkWindowRate(stamps: number[], windowMs: number, limit: number, now: number, count: number): number[] {
    const cutoff = now - windowMs;
    const kept = stamps.filter((t) => t > cutoff);
    if (kept.length + count > limit) {
      const oldest = kept[0] ?? now;
      const retryAfter = Math.max(1, Math.ceil((oldest + windowMs - now) / 1000));
      throw new BridgeError('rate_limited', { retryAfter });
    }
    return kept;
  }

  checkWriteRate(now: number, count: number): void {
    this.writeStamps = this.checkWindowRate(this.writeStamps, 60_000, BRIDGE_WRITES_PER_MINUTE, now, count);
  }

  recordCommittedWrite(ctx: CallCtx): void {
    ctx.committed = true;
    this.writeStamps.push(ctx.now);
  }

  checkTrashRate(now: number, count: number): void {
    this.trashStamps = this.checkWindowRate(this.trashStamps, 10 * 60_000, BRIDGE_TRASH_PER_10_MIN, now, count);
  }

  recordTrashRate(now: number, count: number): void {
    for (let i = 0; i < count; i++) this.trashStamps.push(now);
  }

  checkFolderCreateRate(now: number, count: number): void {
    this.folderCreateStamps = this.checkWindowRate(
      this.folderCreateStamps,
      60_000,
      BRIDGE_FOLDER_CREATES_PER_MINUTE,
      now,
      count,
    );
  }

  recordFolderCreateRate(now: number, count: number): void {
    for (let i = 0; i < count; i++) this.folderCreateStamps.push(now);
  }

  checkImageRate(now: number, count: number): void {
    this.imageStamps = this.checkWindowRate(this.imageStamps, 10 * 60_000, BRIDGE_IMAGES_PER_10_MIN, now, count);
  }

  recordImageRate(now: number, count: number): void {
    for (let i = 0; i < count; i++) this.imageStamps.push(now);
  }

  async logAction(ctx: CallCtx, method: string, ids: string[], outcome: string, count?: number): Promise<void> {
    await appendBridgeLog(this.cb.account, {
      at: new Date(ctx.now).toISOString(),
      method,
      ids,
      ...(count !== undefined ? { count } : {}),
      outcome,
      client: ctx.req.client,
    });
    this.cb.onActivity?.();
  }

  async afterWrite(): Promise<void> {
    try {
      await this.cb.refresh();
    } finally {
      this.cb.scheduleSync();
    }
    this.cb.onActivity?.();
  }

  /** Wait until first local read + search index ready, within request deadline (5.2). */
  private async waitReady(req: BridgePendingRequest): Promise<boolean> {
    while (!this.cb.isReady()) {
      const now = this.cb.now?.() ?? Date.now();
      if (this.closed || now >= req.deadlineMs) return false;
      await new Promise((r) => setTimeout(r, 25));
    }
    return !this.closed && (this.cb.now?.() ?? Date.now()) < req.deadlineMs;
  }

  private stopAfterReply = false;

  async livePolicy(req: BridgePendingRequest) {
    const raw = await readBridgeSettings(this.cb.account);
    this.assertAlive(req);
    if (!this.cb.isPro()) throw new BridgeError('not_pro');
    const app = this.cb.readAppSettings ? this.cb.readAppSettings() : loadLocalSettings();
    const settings = effectiveBridgeSettings(raw, app.folders);
    // Send the refusal before closing a listener whose home disappeared (5.1).
    if (raw.on && !settings.on) this.stopAfterReply = true;
    const route = ROUTER.get(req.method);
    if (!route || !actionAllowed(route.needs, settings)) throw new BridgeError('not_allowed');
    return { app, settings };
  }

  /** Handle one request, returning the JSON line to send back (or null if closed/expired). */
  async handleOne(req: BridgePendingRequest): Promise<string | null> {
    if (!(await this.waitReady(req))) return null;
    const now = this.cb.now?.() ?? Date.now();
    const params = req.params && typeof req.params === 'object' && !Array.isArray(req.params) ? req.params : {};

    try {
      // Account check runs FIRST for `notes.create` (3.5 step 2) and any call that names an account.
      if (params.account !== undefined) {
        if (typeof params.account !== 'string') throw new BridgeError('bad_request');
        if (params.account !== this.cb.account) throw new BridgeError('wrong_account');
      }
      if (!this.cb.isPro()) {
        throw new BridgeError('not_pro');
      }
      const route = ROUTER.get(req.method);
      if (!route) throw new BridgeError('bad_request');

      const { app, settings } = await this.livePolicy(req);
      const ctx: CallCtx = { host: this, req, app, settings, now };
      const prepare = req.client === 'mcp' && req.method === 'status' && params.prepareAttachment === true;
      if (prepare) {
        this.attachmentChecks = this.checkWindowRate(this.attachmentChecks, 10 * 60_000, BRIDGE_IMAGES_PER_10_MIN, now, 1);
        this.attachmentChecks.push(now);
        const permitted = actionAllowed('attach', settings);
        await this.logAction(ctx, 'notes.attachImage', [], permitted ? 'attempt' : 'not_allowed');
        // Settings can change while the local activity entry commits.
        const current = await this.livePolicy(req);
        const status = await route.handler(params, { ...ctx, ...current });
        const attachmentReady = permitted && actionAllowed('attach', current.settings);
        this.assertAlive(req);
        return JSON.stringify({ ok: true, result: { ...status as object, attachmentReady } });
      }
      const result = await route.handler(params, ctx).catch((error: unknown) => {
        // A refusal after commit can trigger a duplicate save or attachment. Existing
        // clients check before retrying a timeout (bridgeProtectedWrites.test.ts).
        if (ctx.committed) throw new BridgeError('timeout');
        throw error;
      });
      if (this.closed || (this.cb.now?.() ?? Date.now()) >= req.deadlineMs) return null;
      return JSON.stringify({ ok: true, result });
    } catch (err) {
      if (err instanceof BridgeError && err.code === 'closed') return null;
      if (this.closed || (this.cb.now?.() ?? Date.now()) >= req.deadlineMs) return null;
      if (err instanceof BridgeError) {
        return JSON.stringify({ ok: false, error: { code: err.code, ...err.extra } });
      }
      return JSON.stringify({ ok: false, error: { code: 'internal' } });
    }
  }

  /** Enqueue a batch of requests to run strictly one at a time in FIFO order (5.2). */
  enqueueBatch(requests: BridgePendingRequest[], sendReply: (id: string, json: string) => Promise<void>): Promise<void> {
    const run = this.queue.then(async () => {
      for (const req of requests) {
        if (this.closed) return;
        const reply = await this.handleOne(req);
        if (reply !== null && !this.closed && (this.cb.now?.() ?? Date.now()) < req.deadlineMs) {
          await sendReply(req.id, reply);
        }
        if (this.stopAfterReply) {
          this.stopAfterReply = false;
          void stopBridge();
          return;
        }
      }
    });
    this.queue = run.catch(() => {});
    return run;
  }
}

export type BridgeRuntimeStatus = 'off' | 'on' | 'stopped' | 'error';

export interface BridgeController {
  status: () => BridgeRuntimeStatus;
  lastError: () => string | null;
  syncListener: (opts?: { manual?: boolean }) => Promise<void>;
  dispose: () => void;
}

let nextGeneration = 0;

/** Mount a live desktop bridge host tied to `NotesView`'s lifetime (5.2). */
export function mountBridgeHost(cb: BridgeHostCallbacks, onStatusChange?: (status: BridgeRuntimeStatus, error: string | null) => void): BridgeController {
  let disposed = false;
  let stops = 0;
  let generation = 0;
  let host: BridgeHost | null = null;
  let status: BridgeRuntimeStatus = 'off';
  let lastError: string | null = null;
  let unlistenPending: (() => void) | null = null;
  let unlistenStopped: (() => void) | null = null;
  let pulling = false;
  let pullAgain = false;
  let syncInFlight: Promise<void> | null = null;
  let syncAgain = false;
  let syncAgainManual = false;

  const setStatus = (next: BridgeRuntimeStatus, err: string | null = null) => {
    status = next;
    lastError = err;
    onStatusChange?.(next, err);
  };

  const drain = async () => {
    const activeHost = host;
    if (disposed || !activeHost || activeHost.isClosed()) return;
    if (pulling) {
      pullAgain = true;
      return;
    }
    pulling = true;
    try {
      do {
        pullAgain = false;
        const reqs = await takeBridgeRequests();
        if (reqs.length > 0 && !disposed && host === activeHost && !activeHost.isClosed()) {
          await activeHost.enqueueBatch(reqs, replyBridgeRequest);
        }
      } while (pullAgain && !disposed && host === activeHost && !activeHost.isClosed());
    } finally {
      pulling = false;
    }
  };

  const onStopping = (ownRefresh: boolean) => {
    stops++;
    // A folder may have arrived since this refresh read its settings.
    if (!ownRefresh) syncAgain = syncAgainManual = false;
    host?.close();
    host = null;
  };
  const unsubStop = onBridgeStopping(onStopping);

  const runSyncOnce = async (manual: boolean) => {
    if (disposed) return;
    if (!cb.isPro()) {
      await stopBridge(onStopping);
      setStatus('off');
      return;
    }
    const app = cb.readAppSettings ? cb.readAppSettings() : loadLocalSettings();
    const before = stops;
    const raw = await readBridgeSettings(cb.account);
    if (disposed || before !== stops) return;
    const eff = effectiveBridgeSettings(raw, app.folders);
    if (!eff.on) {
      await stopBridge(onStopping);
      setStatus('off');
      return;
    }
    // After the three-timeout stop, nothing restarts the listener by itself;
    // only an explicit switch toggle (`manual: true`) restarts it (4.4).
    if (status === 'stopped' && !manual) return;
    if (status === 'on' && host && !host.isClosed()) return;
    if (!unlistenPending) {
      const fn = await listenBridgePending(() => {
        if (disposed) return;
        void drain();
      });
      if (disposed) {
        fn?.();
        return;
      }
      unlistenPending = fn;
    }
    if (!unlistenStopped) {
      const fn = await listenBridgeStopped((stopped) => {
        if (disposed || !host || (stopped !== undefined && stopped !== generation)) return;
        host?.close();
        host = null;
        setStatus('stopped');
        cb.onStopped?.();
      });
      if (disposed) {
        fn?.();
        return;
      }
      unlistenStopped = fn;
    }
    if (disposed || before !== stops) return;
    const nextHost = new BridgeHost(cb);
    host = nextHost;
    generation = ++nextGeneration;
    const res = await startBridge(generation);
    if (disposed || host !== nextHost) {
      // An explicit stop is already queued behind this start. A second
      // global stop could tear down a newly mounted account's listener.
      nextHost.close();
      return;
    }
    if (res.ok) {
      setStatus('on');
    } else {
      nextHost.close();
      host = null;
      setStatus('error', res.error);
    }
  };

  // Serialize syncListener calls so overlapping mount/effect/toggle calls never
  // clobber each other or issue a spurious global stopBridge().
  const syncListener = (opts?: { manual?: boolean }): Promise<void> => {
    if (disposed) return Promise.resolve();
    const manual = opts?.manual === true;
    if (syncInFlight) {
      syncAgain = true;
      if (manual) syncAgainManual = true;
      return syncInFlight;
    }
    syncInFlight = (async () => {
      let nextManual = manual;
      try {
        for (;;) {
          await runSyncOnce(nextManual);
          if (!syncAgain || disposed) break;
          syncAgain = false;
          nextManual = syncAgainManual;
          syncAgainManual = false;
        }
      } finally {
        syncInFlight = null;
      }
    })();
    return syncInFlight;
  };

  const dispose = () => {
    disposed = true;
    host?.close();
    host = null;
    unsubStop();
    unlistenPending?.();
    unlistenStopped?.();
    unlistenPending = null;
    unlistenStopped = null;
    void stopBridge();
  };

  return {
    status: () => status,
    lastError: () => lastError,
    syncListener,
    dispose,
  };
}
