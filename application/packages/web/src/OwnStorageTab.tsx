/**
 * Settings > Storage > Your own storage. The
 * secret is never in the record (ownStorageRecord.ts) nor in this page in the
 * apps; a failed test or leaving the setup drops the tested storage with it,
 * and Save writes the storage the passing test ran against, never the fields.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ConfirmModal } from './ConfirmModal';
import { Button, Callout, Spinner, StatusLine, useProGate } from './ui';
import { LocalOnlyNotice } from './LocalOnlyNotice';
import { useAuth } from './auth';
import { isDemoMode, proUnlocked } from './demo';
import { isUnsyncedLocalVault, useUnsyncedLocalVault } from './localOnly';
import { inNativeShell } from './appShell';
import { currentKeyEpoch, ringKeyCopies } from './keyRing';
import { zeroKeyRing } from './keyRingStore';
import { listDevicesWithDistribution, type DeviceRow } from './devices';
import { ensureOwnStorageLoaded } from './i18n';
import { guardRecordCalls, loadRecord, readRecordRow, RecordReadError, RecordSaveError, recordOver, recordPlain, removeRecord as removeRecordRow, resealIfStale, saveRecord, removeUnreadableRecord, type LoadedRecord, type RecordState } from './ownStorageRecord';
import { runDavTest } from './ownStorageDavTest';
import { runStorageTest, type Msg, type StepResult, type TestOutcome } from './ownStorageTest';
import { nativeS3Transport } from './s3Transport';
import { pageReaches, requestOf, s3Target, settingsOf, settingsOfFields } from './ownStorageKind';
import type { StorageRequest, StorageStatus } from './ownStorageNative';
import { storageSecretPromptHere } from './ownStoragePlatform';
import { devicesWithoutStorage, fieldErrors, isIpHost, nativeFieldError, pinIsRecord, promptLine, type Fields } from './ownStorageForm';
import { askToSendWaiting, bucketFor, hasWebStorageSecret, pinChanging, resetOwnStorage, setWebStorageSecret } from './ownStorageUse';
import { ConnectedView } from './ownStorageTab/ConnectedView';
import { MovePanel } from './ownStorageTab/MovePanel';
import { BeforeView, ConnectOrNewKeyView, IntroView, StepLine, TestView } from './ownStorageTab/SetupViews';
import { CLOSED_OBJECTS, moveSessionEnded, isLoaded, isMoveView, reaches, retireAfter, viewAfterFailure, viewOf, type Loaded, type Opened, type View } from './ownStorageTab/shared';

// The record's server calls take their demo and local-only check from the module that uses them (ownStorageRecord.ts says why).
guardRecordCalls(() => isDemoMode() || isUnsyncedLocalVault());

// One load at a time per account, across opens of the tab too: two at once
// (StrictMode's double effect, a reopen while the first is out) would both
// settle or reseal the same row, and the one that lost would show its older
// copy. The load of a tab that is gone stops at its next step, so a reopen
// waits for one request at most.
const reloading = new Map<string, Promise<void>>();

export default function OwnStorageTab({ onOpenSync, isPro, onUpgrade, onShowLargest, canStart = true }: {
  onOpenSync?: () => void;
  onShowLargest?: () => void;
  /**
   * Whether a setup may start here (OWN_STORAGE_ON, handed in by settingsCategories.tsx, which may read it: this
   * file imports the chooser). False in the release that carries the code with the setting hidden: the tab shows
   * there only for an account that has a record, and a record that goes leaves no way into a new setup.
   */
  canStart?: boolean;
  /** Only a Pro account starts own storage; an account without Pro gets the upgrade window. */
  isPro?: boolean | null;
  onUpgrade?: () => void;
}) {
  // The words it shares with other parts of the app come from their own namespaces.
  const { t } = useTranslation(['ownStorage', 'settings', 'shell', 'security', 'notes', 'billing', 'auth', 'common']);
  const { auth, supabase } = useAuth();
  const authed = auth.status === 'authenticated' ? auth : null;
  // A vault never synced, with Sync paused, is a local one too (localOnly.ts): no record, no server call.
  const unsyncedLocal = useUnsyncedLocalVault();
  const proGate = useProGate(proUnlocked(isPro), onUpgrade);
  const localOnly = !!authed?.localOnly || unsyncedLocal;
  const native = inNativeShell();
  // The secret in this page is a developer's tool of the web dev build (4.4).
  const webDev = !native && /* web developer build: stays at release B */ import.meta.env.DEV;
  const [loaded, setLoaded] = useState<Loaded>('loading');
  const [status, setStatus] = useState<StorageStatus | null>(null);
  const [view, setView] = useState<View>('intro');
  /** The view as last set, for a load that ends later: every change goes through `go`. */
  const viewRef = useRef<View>('intro');
  const go = useCallback((v: View) => {
    viewRef.current = v;
    setView(v);
  }, []);
  const [fields, setFields] = useState<Fields>({ kind: 's3', endpoint: '', bucket: '', region: 'us-east-1', keyId: '', address: '', user: '', secret: '' });
  const [errors, setErrors] = useState<Partial<Record<keyof Fields, string>>>({});
  const [understood, setUnderstood] = useState(false);
  const [devices, setDevices] = useState<DeviceRow[]>([]);
  const [steps, setSteps] = useState<StepResult[] | null>(null);
  const [outcome, setOutcome] = useState<TestOutcome | null>(null);
  /** The storage the passing test ran against, in the style it found: what Save writes. */
  const [tested, setTested] = useState<StorageRequest | null>(null);
  const [line, setLine] = useState<{ msg: Msg; tone?: 'danger' | 'success' } | null>(null);
  /** Saved, but this device did not keep the secret. */
  const [notKept, setNotKept] = useState(false);
  // The web dev build: whether this page holds the storage secret (4.4).
  const [webHeld, setWebHeld] = useState(false);
  const [busy, setBusy] = useState(false);
  /** The same, for the handlers: a field typed while a test runs is not taken. */
  const busyRef = useRef(false);
  const setWorking = (on: boolean) => {
    busyRef.current = on;
    setBusy(on);
  };
  const [words, setWords] = useState<boolean | 'failed'>(false);
  /** This server has no table for the record yet (0185 not applied): the setup shows, and says it cannot be saved here. */
  const [noTable, setNoTable] = useState(false);
  /** The question before a record this device cannot open is removed. */
  const [asking, setAsking] = useState(false);
  /** The question before a moved-back storage is forgotten. */
  const [forgetting, setForgetting] = useState(false);
  /** The question before an unfinished move-in is canceled from the card. */
  const [cancellingMove, setCancellingMove] = useState(false);
  /** A storage under test on the native side, neither committed nor dropped yet. */
  const pending = useRef(false);
  /** A move that runs, paused or done on its screen: a load meanwhile keeps its view (MovePanel). */
  const moving = useRef(false);
  /**
   * The reads a move's failed switch or Cancel asked for (counted, so a load
   * already on its way cannot answer a later one), and the last one a load
   * answered; one asked and not answered lets the view follow the record.
   */
  const followAsked = useRef(0);
  const followAnswered = useRef(0);
  /** The move back that asked the last follow had been `leaving`: a record back on our server is then another device's Cancel. */
  const followStarted = useRef(false);
  // A run that starts, or a move's screen that goes, ends a follow a failure asked for before.
  const holdMove = useCallback((on: boolean) => {
    moving.current = on;
    followAnswered.current = followAsked.current;
  }, []);

  const loadWords = useCallback(() => {
    setWords(false);
    void ensureOwnStorageLoaded().then(() => setWords(true), () => setWords('failed'));
  }, []);
  useEffect(loadWords, [loadWords]);

  const say = (m: Msg) => t(m.key, m.values ?? {});
  const account = authed?.pubkey ?? '';

  /** The key of a record's epoch: the current one, or a copy from the ring (zeroed after use). */
  const withKeyOf = useCallback(<T,>(run: (keyOf: (epoch: number) => Uint8Array | null) => Promise<T>): Promise<T> => {
    const ring = ringKeyCopies();
    return run((epoch) => (epoch === currentKeyEpoch() ? authed?.encryptionKey ?? null : ring.get(epoch)?.sync ?? null)).finally(() => zeroKeyRing(ring));
  }, [authed?.encryptionKey]);

  /** Drop the storage under test and its secret (rules 2 and 14). */
  const dropPending = useCallback(async () => {
    if (!pending.current) return;
    pending.current = false;
    const { cancelStorage } = await import('./ownStorageNative');
    await cancelStorage().catch(() => undefined);
  }, []);
  // Leaving the tab leaves the setup; a window answered after that runs nothing.
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      void dropPending();
    };
  }, [dropPending]);

  /**
   * A switch (T3): the record turns `active` (the files go to its storage from now on) or `left` (back to ours), over the row it read.
   * With `notes`, the same save says the notes are in the storage from now on (step 3, D1): the one save that turns every device to it.
   */
  const switchForMove = useCallback(async (r: LoadedRecord, state: RecordState, notes?: 'storage'): Promise<LoadedRecord | null> => {
    if (!authed) return null;
    const next = recordOver(r.record, { ...r.record, state, ...(notes ? { notes } : {}) });
    try {
      const { nonce } = await saveRecord(supabase, account, next, { key: authed.encryptionKey, epoch: currentKeyEpoch() }, r);
      // From now on this account's files go where the record says (T3).
      resetOwnStorage(account);
      const switched = { record: next, plain: recordPlain(next, r.plain), nonce, keyEpoch: currentKeyEpoch() };
      setLoaded(switched);
      return switched;
    } catch {
      return null;
    }
  }, [authed, account, supabase]);

  /** A load moves the view: a view that holds a storage under test drops it, and a typed secret with it (rules 2 and 14). */
  const moveTo = useCallback((to: View) => {
    const from = viewRef.current;
    if (to === from) return;
    if (from === 'connect' || from === 'test' || from === 'newKey') {
      void dropPending();
      setFields((f) => ({ ...f, secret: '' }));
      setOutcome(null);
      setTested(null);
      setSteps(null);
    }
    go(to);
  }, [dropPending, go]);

  const loadNow = useCallback(async () => {
    if (!authed || localOnly || !alive.current) return;
    // The record or this device's storage may have changed: the files look their store up again (ownStorageUse.ts).
    resetOwnStorage(account);
    // Only a follow asked before this load began is this load's to answer: one that was already on its way (an auth refresh) leaves it to the next.
    const ask = followAsked.current;
    setWebHeld(hasWebStorageSecret(account));
    // The demo makes no server call and has no storage of its own (own-storage.md, 7.2).
    if (isDemoMode()) {
      setLoaded(null);
      return;
    }
    let r: LoadedRecord | null | 'unreadable';
    try {
      r = await withKeyOf((keyOf) => loadRecord(supabase, account, keyOf));
      setNoTable(false);
    } catch (err) {
      if (err instanceof RecordReadError && err.code === 'no-table') {
        setNoTable(true);
        r = null;
      } else {
        setNoTable(false);
        const v = viewRef.current;
        // A move that runs keeps its view and the record it began from: it says itself when the connection is gone.
        if (isMoveView(v) && moving.current) return;
        setLoaded('offline');
        // The views that show the record go; the line and its button stand alone.
        moveTo(v === 'connected' || v === 'newKey' || isMoveView(v) ? 'intro' : v);
        return;
      }
    }
    // A tab that is gone writes nothing more: no reseal, no settle.
    if (!alive.current) return;
    if (isLoaded(r)) {
      // Under an earlier epoch's key (a first save that raced a phrase change): sealed again under the current one.
      r = await resealIfStale(supabase, account, r, { key: authed.encryptionKey, epoch: currentKeyEpoch() });
    }
    // This device's storage before the record shows, so the card never flashes "not on this device".
    if (native) {
      const { storageStatus } = await import('./ownStorageNative');
      setStatus(await storageStatus().catch(() => null));
    }
    const now = r;
    const v = viewRef.current;
    if (v === 'newKey' && isLoaded(now)) {
      // A load while a new key is typed (an auth refresh, say) leaves that view
      // and the row it began from as they are: Save goes over that row only, so
      // a change from another device meanwhile says so (saveMoved).
      return;
    }
    const follows = ask > followAnswered.current;
    if (isMoveView(v) && moving.current && !follows) {
      // An S1 move whose record another device turned away from active (a move back began) has nothing left to
      // run here: the view follows the record, never a screen with no panel.
      if (v === 'notes' && isLoaded(now) && now.record.state !== 'active') {
        moving.current = false;
        setLoaded(now);
        moveTo(viewOf(now, 'connected'));
        return;
      }
      // A move that runs keeps its view; it is handed the record as it stands now.
      if (isLoaded(now)) setLoaded(now);
      return;
    }
    // A read a failed switch or Cancel asked for answered: the view follows the
    // record (another device may have finished the move, cancelled it or
    // removed the record); a record still on its way keeps the move's screen,
    // and its hold.
    if (follows) {
      followAnswered.current = ask;
      const next = isLoaded(now) ? viewAfterFailure(now, v, followStarted.current) : 'intro';
      if (next !== v) moving.current = false;
      setLoaded(now);
      moveTo(next);
      return;
    }
    setLoaded(now);
    // A record still moving opens on step 4, where the move goes on, and one leaving on the move back (S3; another kind waits for the app that manages it).
    moveTo(isLoaded(now) ? viewOf(now, v) : v === 'connected' || v === 'newKey' || isMoveView(v) ? 'intro' : v);
  }, [authed, localOnly, account, native, supabase, withKeyOf, moveTo]);

  const reload = useCallback(() => {
    const next = (reloading.get(account) ?? Promise.resolve()).then(loadNow, loadNow);
    reloading.set(account, next);
    void next.finally(() => { if (reloading.get(account) === next) reloading.delete(account); });
    return next;
  }, [loadNow, account]);
  /** A move's switch or Cancel did not save: the record is read again, the screen held only until that read answers. */
  const follow = useCallback((started: boolean) => {
    followStarted.current = started;
    followAsked.current += 1;
    void reload();
  }, [reload]);

  useEffect(() => { void reload(); }, [reload]);
  useEffect(() => {
    if (view === 'before' && authed && !localOnly) void listDevicesWithDistribution(supabase, account).then(setDevices);
  }, [view, authed, localOnly, account, supabase]);

  const affected = useMemo(() => devicesWithoutStorage(devices), [devices]);

  if (!authed) return null;
  if (localOnly) return <div className="px-4 sm:px-6 py-5"><LocalOnlyNotice feature="ownStorage" onOpenSync={onOpenSync} /></div>;
  if (words === 'failed') {
    return (
      <div className="px-4 sm:px-6 py-5 space-y-3">
        <StatusLine tone="danger">{t('settings:ownStorage.loadFailed')}</StatusLine>
        <Button action="retry" onClick={loadWords}>{t('auth:signIn.tryAgain')}</Button>
      </div>
    );
  }
  if (loaded === 'loading' || !words) return <div className="px-4 sm:px-6 py-5"><Spinner label={t('settings:ownStorage.title')} /></div>;
  // The hosted web app cannot reach own storage (D2); its secret field is the web dev build's alone.
  // The hosted web app, and an app with no window for the secret (iPhone, Play, a Mac without the Apple option), get the line that says where it works.
  if ((!native && /* web developer build: stays at release B */ !import.meta.env.DEV) || (native && !storageSecretPromptHere())) return <div className="px-4 sm:px-6 py-5"><Callout tone="info">{t('before.platforms')}</Callout></div>;

  const record = isLoaded(loaded) && reaches(loaded) ? loaded.record : null;
  const leftDate = isLoaded(loaded) ? retireAfter(loaded) : null;
  // A record this build cannot reach: a WebDAV folder in the web dev build (the apps only), or a kind of a newer app.
  const otherKind = isLoaded(loaded) && !reaches(loaded);
  const davElsewhere = isLoaded(loaded) && otherKind && loaded.record.kind === 'webdav';
  const pinned = native && record !== null && pinIsRecord(status?.pinned, record, account);

  const request = (style: 'path' | 'host' = 'path'): StorageRequest => requestOf(settingsOfFields(fields, style), account);

  /** A field typed again: an earlier test says nothing about it any more. */
  const edit = (patch: Partial<Fields>) => {
    if (busyRef.current) return;
    // A storage an earlier test left is not what the fields say any more: it goes (rule 2).
    void dropPending();
    setFields((f) => ({ ...f, ...patch }));
    setOutcome(null);
    setTested(null);
    setSteps(null);
  };
  const clearSecret = () => setFields((f) => ({ ...f, secret: '' }));
  /** Leaving the setup: the storage under test goes, and a typed secret with it. */
  const leave = (to: View) => {
    void dropPending();
    clearSecret();
    setOutcome(null);
    setTested(null);
    setSteps(null);
    setLine(null);
    setErrors({});
    go(to);
  };

  /** The storage under test: the native prompt and command, or this page's signer. */
  async function pendingTransport(req: StorageRequest): Promise<Opened> {
    if (!native) {
      // WebDAV runs only through the command (PR 5): the web dev build never offers it.
      if (!pageReaches(req)) return { line: promptLine('failed') };
      const { signedS3Transport } = await import('./s3SignedTransport');
      return signedS3Transport(s3Target(req), fields.secret, account);
    }
    // No window for a tab that is gone.
    if (!alive.current) return { line: promptLine('cancelled') };
    const { beginStorage, StorageCommandError } = await import('./ownStorageNative');
    if (!alive.current) return { line: promptLine('cancelled') };
    try {
      await beginStorage(req);
      pending.current = true;
      if (!alive.current) {
        await dropPending();
        return { line: promptLine('cancelled') };
      }
      return nativeS3Transport(account, 'pending');
    } catch (err) {
      const code = err instanceof StorageCommandError ? err.code : 'failed';
      return nativeFieldError(code, req.kind) ?? { line: promptLine(code) };
    }
  }

  async function runTest() {
    const errs = fieldErrors(fields, webDev);
    setErrors(errs);
    if (Object.keys(errs).length > 0) return;
    // The test round trip makes no call in demo mode either (7.2).
    if (isDemoMode()) {
      setLine({ msg: { key: 'billing:cryptoCheckout.demoTitle' } });
      return;
    }
    const from: View = view === 'newKey' ? 'newKey' : 'connect';
    // A new key starts at the style the record keeps (T7).
    const style = from === 'newKey' && record?.kind === 's3' ? record.style : 'path';
    setWorking(true);
    setLine(null);
    setOutcome(null);
    setTested(null);
    setSteps(null);
    go(from === 'newKey' ? 'newKey' : 'test');
    try {
      const req = request(style);
      const opened = await pendingTransport(req);
      // No storage under test now: one an earlier test left goes too.
      if ('field' in opened || 'line' in opened) await dropPending();
      if ('field' in opened) {
        setErrors({ [opened.field]: opened.key });
        go(from);
        return;
      }
      if ('line' in opened) {
        setLine({ msg: opened.line, tone: 'danger' });
        return;
      }
      const result = req.kind === 'webdav' ? await runDavTest(opened, { account, onStep: setSteps }) : await runStorageTest(opened, {
        endpoint: req.endpoint,
        region: req.region,
        bucket: req.bucket,
        web: !native,
        style,
        onStep: setSteps,
        // Once, from the path style only; an address has no host name to put the bucket in front of (pin.rs, bad-style).
        hostStyle: style === 'path' && !isIpHost(req.endpoint)
          ? async () => {
            const other = await pendingTransport(request('host'));
            return 'send' in other ? other : null;
          }
          : undefined,
      });
      setOutcome(result);
      setSteps(result.steps);
      if (result.passed) setTested(req.kind === 'webdav' ? req : { ...req, style: result.style ?? style });
      // Rule 14: a failed step drops the storage under test and its secret.
      else await dropPending();
    } finally {
      setWorking(false);
    }
  }

  /** Save the storage the test passed, and commit it on this device: the row as written, or null. The caller holds the busy state. */
  async function save(state: RecordState): Promise<LoadedRecord | null> {
    if (!outcome?.passed || !tested || !authed) return null;
    setNotKept(false);
    try {
      const prev = isLoaded(loaded) ? loaded : null;
      // Over the record it replaces: a new key or password keeps where the notes are (recordOver says why).
      const next = recordOver(prev?.record ?? null, { ...settingsOf(tested), state });
      const { nonce } = await saveRecord(supabase, account, next, { key: authed.encryptionKey, epoch: currentKeyEpoch() }, prev);
      // Before the pin is committed: a lookup that began before the save found
      // no record, and must not take the pin that comes next for a stale one
      // (rule 10).
      pinChanging(account);
      if (native) {
        const { commitStorage } = await import('./ownStorageNative');
        const kept = await commitStorage().then(() => true, () => false);
        if (kept) {
          pending.current = false;
        } else {
          // Saved, but the device did not keep the secret (the window was long ago, say): the card offers it again.
          await dropPending();
          setNotKept(true);
        }
      } else if (webDev) {
        // The web dev build keeps the secret the test passed with for this page alone (4.4).
        setWebStorageSecret(account, fields.secret);
      }
      resetOwnStorage(account);
      clearSecret();
      return { record: next, plain: recordPlain(next, prev?.plain), nonce, keyEpoch: currentKeyEpoch() };
    } catch (err) {
      setLine({ msg: { key: err instanceof RecordSaveError && err.code === 'moved' ? 'ownStorage:saveMoved' : 'ownStorage:saveFailed' }, tone: 'danger' });
      return null;
    }
  }

  async function finishSetup() {
    setWorking(true);
    try {
      const saved = await save('moving');
      if (!saved) return;
      setLine(null);
      // The move takes step 4 from here (MovePanel), over the row as written. With files on our storage it offers the
      // move (fig 6); with none it goes straight on to the notes. Either way the record turns active only in the one
      // save that says the notes are in the storage too (S1: a new setup always moves everything).
      setLoaded(saved);
      go('move');
    } finally {
      setWorking(false);
    }
  }

  /**
   * A new key: saved, then the card again once the record and this device's
   * storage read back, so it never shows the old key or the old status first
   * (a load that fails goes to the start).
   */
  async function saveNewKey() {
    setWorking(true);
    setLine(null);
    try {
      const saved = await save(record?.state ?? 'moving');
      if (saved) {
        // This device's storage and the row as written first, so the card shows neither the old key nor the old status.
        if (native) {
          const { storageStatus } = await import('./ownStorageNative');
          setStatus(await storageStatus().catch(() => null));
        }
        setLoaded(saved);
        moveTo('connected');
        await reload();
        // What waits on this device goes up with the new key now, a key refused before included.
        askToSendWaiting();
      }
    } finally {
      setWorking(false);
    }
  }

  /** A record this device cannot open goes, on the person's word; the storage itself keeps every file. */
  async function removeRecord() {
    setWorking(true);
    setLine(null);
    try {
      const r = await withKeyOf((keyOf) => removeUnreadableRecord(supabase, account, keyOf));
      // Another device saved meanwhile: its record stays, and the tab reads it.
      if (r === 'moved') setLine({ msg: { key: 'ownStorage:saveMoved' }, tone: 'danger' });
      await reload();
    } catch {
      setLine({ msg: { key: 'ownStorage:saveFailed' }, tone: 'danger' });
    } finally {
      setWorking(false);
    }
  }

  /** Cancel an unfinished move-in: verify row nonce, revert any partial Step 3 server rows, drop record and device pin. */
  async function cancelMoveIn(r: LoadedRecord, returnTo: 'connect' | 'intro'): Promise<'ok' | 'moved' | 'failed'> {
    if (!authed || busyRef.current) return 'failed';
    const stopped = moveSessionEnded(account, authed.encryptionKey);
    setWorking(true);
    try {
      const current = await readRecordRow(supabase, account);
      if (!current || current.nonce !== r.nonce) return 'moved';
      const choice = await bucketFor(account, r.record).catch(() => ({ use: 'closed' as const, why: 'no-answer' as const }));
      const { moveNotesBackRun } = await import('./ownStorageNotesMove');
      const backRes = await moveNotesBackRun({
        supabase,
        pubkey: account,
        encryptionKey: authed.encryptionKey,
        stopped,
        objects: choice.use === 'bucket' ? choice.objects : CLOSED_OBJECTS,
      }).catch(() => null);
      if (!backRes?.done || stopped()) return 'failed';
      if ((await removeRecordRow(supabase, account, r.nonce)) === 'moved') return 'moved';
      if (stopped()) return 'failed';
      if (native) {
        const { removeStorage } = await import('./ownStorageNative');
        await removeStorage(account).catch(() => {});
      } else if (webDev) {
        setWebStorageSecret(account, '');
      }
      resetOwnStorage(account);
      if (returnTo === 'intro') {
        clearSecret();
        setOutcome(null);
        setTested(null);
        setSteps(null);
        setLine(null);
      }
      holdMove(false);
      // A new setup starts only where the setting is open; elsewhere the first screen says what it is.
      if (returnTo === 'connect') go(canStart ? 'connect' : 'intro');
      else go('intro');
      await reload();
      return 'ok';
    } catch {
      return 'failed';
    } finally {
      setWorking(false);
    }
  }

  // Back keeps the fields for another test. Cancel from the card clears the setup.
  async function undoSave(r: LoadedRecord, returnTo: 'connect' | 'intro') {
    if (returnTo === 'intro') setCancellingMove(false);
    setLine(null);
    const res = await cancelMoveIn(r, returnTo);
    if (res === 'moved') {
      setLine({ msg: { key: 'ownStorage:saveMoved' }, tone: 'danger' });
      resetOwnStorage(account);
      await reload();
    } else if (res === 'failed') {
      setLine({ msg: { key: 'ownStorage:saveFailed' }, tone: 'danger' });
    }
  }

  /**
   * After a move back, the record goes on the person's word when the copies
   * cannot retire (no device reaches the storage any more): over the row it
   * read, the storage's copies left in place, and each device forgets the
   * storage at its next lookup (rule 10).
   */
  async function forgetLeft(r: LoadedRecord) {
    setForgetting(false);
    setWorking(true);
    setLine(null);
    try {
      // Another device saved meanwhile: its record stays, and the tab reads it.
      if ((await removeRecordRow(supabase, account, r.nonce)) === 'moved') setLine({ msg: { key: 'ownStorage:saveMoved' }, tone: 'danger' });
      resetOwnStorage(account);
      await reload();
    } catch {
      setLine({ msg: { key: 'ownStorage:saveFailed' }, tone: 'danger' });
    } finally {
      setWorking(false);
    }
  }

  return (
    <div className="@container flex-1 min-h-0 overflow-y-auto px-4 sm:px-6 py-5">
      <div className="mx-auto max-w-3xl space-y-6">
      {loaded === 'unreadable' && (
        <div className="space-y-3">
          <Callout tone="warning">{t('unreadable')}</Callout>
          <Button action="remove" disabled={busy} onClick={() => setAsking(true)}>{t('remove.button')}</Button>
          {line && <StatusLine tone={line.tone}>{say(line.msg)}</StatusLine>}
        </div>
      )}
      {asking && (
        <ConfirmModal title={t('remove.title')} confirmLabel={t('common:actions.remove')} variant="danger" onConfirm={() => void removeRecord()} onClose={() => setAsking(false)}>
          {t('remove.body')}
        </ConfirmModal>
      )}
      {forgetting && isLoaded(loaded) && (
        <ConfirmModal title={t('back.forgetTitle')} confirmLabel={t('back.forgetButton')} variant="danger" onConfirm={() => void forgetLeft(loaded)} onClose={() => setForgetting(false)}>
          {t('back.forgetBody')}
        </ConfirmModal>
      )}
      {cancellingMove && isLoaded(loaded) && (
        <ConfirmModal title={t('move.cancelTitle')} confirmLabel={t('move.cancelConfirm')} cancelLabel={t('move.keepMoving')} variant="warning" onConfirm={() => void undoSave(loaded, 'intro')} onClose={() => setCancellingMove(false)}>
          {t('move.cancelBody')}
        </ConfirmModal>
      )}
      {noTable && <Callout tone="warning">{t('noTable')}</Callout>}
      {loaded === 'offline' && (
        <div className="space-y-3">
          <StatusLine tone="danger">{t('loadFailed')}</StatusLine>
          <Button action="retry" onClick={() => { setLoaded('loading'); void reload(); }}>{t('auth:signIn.tryAgain')}</Button>
        </div>
      )}

      {view === 'intro' && loaded !== 'unreadable' && loaded !== 'offline' && (
        <IntroView isPro={isPro} canStart={canStart} proGate={proGate} go={go} />
      )}

      {view === 'before' && <BeforeView affected={affected} understood={understood} setUnderstood={setUnderstood} go={go} />}

      {(view === 'connect' || view === 'newKey') && (
        <ConnectOrNewKeyView view={view} native={native} webDev={webDev} fields={fields} errors={errors} busy={busy} line={line} steps={steps} outcome={outcome} tested={tested}
          say={say} edit={edit} leave={leave} reload={reload} runTest={runTest} saveNewKey={saveNewKey} />
      )}

      {view === 'test' && (
        <TestView steps={steps} busy={busy} fields={fields} line={line} outcome={outcome} tested={tested} noTable={noTable} say={say} dropPending={dropPending} go={go}
          setOutcome={setOutcome} setTested={setTested} setSteps={setSteps} setLine={setLine} runTest={runTest} finishSetup={finishSetup} />
      )}

      {view === 'move' && (
        <div className="space-y-4">
          <StepLine n={4} name="move" />
          {notKept && <StatusLine tone="danger">{t('commitFailed')}</StatusLine>}
          {!line && isLoaded(loaded) && reaches(loaded) ? (
            <MovePanel direction="in" account={account} supabase={supabase} encryptionKey={authed.encryptionKey} isPro={authed.isPro} loaded={loaded} switchTo={switchForMove} hold={holdMove}
              onDone={() => void reload()} onStale={follow} onSecret={() => go('connected')} onAbort={(r) => cancelMoveIn(r, 'intro')} onBack={() => void undoSave(loaded, 'connect')} />
          ) : (
            <section className="rounded-xl border border-divider bg-surface-2 p-4 space-y-3">
              {line ? <StatusLine tone={line.tone}>{say(line.msg)}</StatusLine> : <Spinner />}
              {/* A line a failed Back left: the record reads again, and the move opens on it. */}
              <Button className="w-full justify-center" action="done" variant="primary" disabled={!line} onClick={() => { setLine(null); void reload(); }} />
            </section>
          )}
        </div>
      )}

      {/* S1: the notes move of an account on files only. The record stays active while it copies; the panel stays for its done screen after the save. */}
      {view === 'notes' && (isLoaded(loaded) && reaches(loaded) && loaded.record.state === 'active' ? (
        <MovePanel direction="in" notesOnly account={account} supabase={supabase} encryptionKey={authed.encryptionKey} isPro={authed.isPro} loaded={loaded} switchTo={switchForMove} hold={holdMove}
          onDone={() => void reload()} onStale={follow} onSecret={() => go('connected')}
          onCancel={() => { go('connected'); void reload(); }} />
      ) : <Spinner />)}

      {view === 'back' && isLoaded(loaded) && reaches(loaded) && (
        <MovePanel direction="back" account={account} supabase={supabase} encryptionKey={authed.encryptionKey} isPro={authed.isPro} loaded={loaded} switchTo={switchForMove} hold={holdMove}
          onDone={() => void reload()} onStale={follow} onSecret={() => go('connected')}
          onCancel={() => { go('connected'); void reload(); }} />
      )}

      {view === 'connected' && (
        <ConnectedView record={record} loaded={loaded} otherKind={otherKind} davElsewhere={davElsewhere} leftDate={leftDate} status={status} pinned={pinned} native={native} webDev={webDev}
          webHeld={webHeld} busy={busy} notKept={notKept} line={line} fields={fields} account={account} say={say} onShowLargest={onShowLargest} go={go} reload={reload}
          clearSecret={clearSecret} setWorking={setWorking} setLine={setLine} setNotKept={setNotKept} setFields={setFields} setWebHeld={setWebHeld} setErrors={setErrors}
          setOutcome={setOutcome} setTested={setTested} setSteps={setSteps} setForgetting={setForgetting} setCancellingMove={setCancellingMove} />
      )}
      </div>
    </div>
  );
}
