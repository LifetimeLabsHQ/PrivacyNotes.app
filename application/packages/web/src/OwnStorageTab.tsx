/**
 * Settings > Storage > Your own storage (docs/contrib/own-storage.md, PR 2a;
 * figs 1 to 5, 1b, 7 and 10 of own-storage-screens.html). Hidden behind the
 * flag of decision 8 (ownStorageRelease.ts). S3 only until PR 5 adds WebDAV.
 *
 * The record (ownStorageRecord.ts) says where the storage is; the secret is
 * never in it and never in this page in the apps: `beginStorage` opens the
 * system's own prompt (PR 4) and the native command signs every request. The
 * web dev build has no native side, so there the secret is a field held in
 * this component's memory only (4.4), cleared when the setup is left or saved,
 * and the signer of D6 signs.
 *
 * In the apps one storage is under test at a time (rule 2). The test runs on
 * it; a failed test drops it with its secret (rule 14), and so does leaving
 * the setup; Save commits it, and says so when the device did not keep it.
 * Save writes the storage the passing test ran against, never the fields as
 * they stand.
 *
 * Step 4 moves the files our storage holds into the person's (PR 3, fig 6;
 * ownStorageMove.ts), and the record turns `active` only once every file is
 * there, and the notes with them (step 3, below). The connected tab moves
 * them back (fig 13): O1's three fits first, then the record turns `leaving`
 * while the same copy runs in reverse, and `left` once it is done.
 *
 * Step 3 (section 8, PR 7a): the notes, their history and the settings move
 * with the files. A new setup runs the notes after the files' runs and turns
 * the record `active` with `notes: 'storage'` in one save, whether or not our
 * storage held a file: a new setup always moves everything (S1), so none ends
 * on files only. With no file to move, step 4 goes straight on to the notes.
 * An account already
 * on files only (set up before step 3) is offered the notes move on the card (S1), which leaves the
 * record `active` while it copies and adds `notes: 'storage'` at the end
 * (D1): until that save every device still saves to our server. A row this
 * device cannot open stops either before anything is copied (D8).
 *
 * Loaded on demand (StoragePane), never on the boot path.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ConfirmModal } from './ConfirmModal';
import { ArrowsClockwise, BookOpenText, ChartPieSlice, Check, CheckCircle, Circle, Cloud, Flask, FolderSimple, Globe, HardDrives, Key, PauseCircle, ShieldCheck, Warning, WarningCircle, XCircle } from './icons';
import { Badge, Button, Callout, Checkbox, CompareTiles, Disclosure, FeaturePitch, IconTile, ProgressBar, ProMark, SectionEyebrow, Spinner, StatusLine, TextField, useProGate } from './ui';
import { SETTINGS_HELP } from './settingsUI';
import { activeLocale, intlLocale } from './languages';
import { helpPath } from './localeRoutes';
import { siteHref } from './siteLinks';
import { openExternal } from './openExternal';
import { LocalOnlyNotice } from './LocalOnlyNotice';
import { useAuth } from './auth';
import { isDemoMode, proUnlocked } from './demo';
import { isUnsyncedLocalVault, useUnsyncedLocalVault } from './localOnly';
import { inNativeShell } from './appShell';
import { currentKeyEpoch, ringKeyCopies } from './keyRing';
import { zeroKeyRing } from './keyRingStore';
import { fetchQuotaUsage, listDevicesWithDistribution, recalculateQuota, type DeviceRow } from './devices';
import { db } from './db';
import { formatInstant, formatRelative } from './intlFormat';
import { ensureOwnStorageLoaded } from './i18n';
import { guardRecordCalls, loadRecord, RecordReadError, RecordSaveError, recordOver, recordPlain, removeRecord as removeRecordRow, resealIfStale, saveRecord, removeUnreadableRecord, type LoadedRecord, type RecordState } from './ownStorageRecord';
import { runDavTest } from './ownStorageDavTest';
import { FOLDER_FILE_LIMIT, FOLDER_WARN_AT, folderCount } from './webdavListing';
import { runStorageTest, STEP_TITLES, type Msg, type StepResult, type TestOutcome } from './ownStorageTest';
import { nativeS3Transport, type S3Transport } from './s3Transport';
import type { StorageRequest, StorageStatus } from './ownStorageNative';
import { storageSecretPromptHere } from './ownStoragePlatform';
import { awsButtonFields, devicesWithoutStorage, endpointForRegion, fieldErrors, isIpHost, nativeFieldError, pinIsRecord, promptLine, type Fields } from './ownStorageForm';
import { askToSendWaiting, bucketFor, hasWebStorageSecret, pinChanging, resetOwnStorage, setWebStorageSecret } from './ownStorageUse';
import { formatFileSize, perFileLimit } from './attachmentValidation';
import type { Fit, MoveCounts, MoveStop } from './ownStorageMove';
import type { NotesMoveCounts } from './ownStorageNotesMove';
import type { NotesStorageCheck, StorageCheck } from './ownStorageCheck';
import type { SupabaseClient } from '@notes/shared';

type View = 'intro' | 'before' | 'connect' | 'test' | 'move' | 'back' | 'notes' | 'connected' | 'newKey';
/** The views a move runs on: a load meanwhile keeps them while the move holds. */
const isMoveView = (v: View): boolean => v === 'move' || v === 'back' || v === 'notes';
/** `offline`: the server did not answer, which is not a record that does not open (T4). */
type Loaded = LoadedRecord | null | 'unreadable' | 'offline' | 'loading';
/** What the storage under test is: a transport, a line to show, or a field the command refused. */
type Opened = S3Transport | { line: Msg } | { field: keyof Fields; key: string };

/** What a sealed file carries beyond its bytes, its nonce and tag: our storage's cap counts them (`blob_rollout.max_file_bytes`, 0166). */
const SEALED_EXTRA = 40;
const short = (keyId: string) => (keyId.length > 10 ? `${keyId.slice(0, 4)}…${keyId.slice(-4)}` : keyId);
const isLoaded = (l: Loaded): l is LoadedRecord => typeof l === 'object' && l !== null;
/** How long the copies a move left behind stay (4.5; RETIRE_AFTER_MS in imageGC.ts). */
const RETIRE_WEEK_MS = 7 * 24 * 60 * 60 * 1000;
/**
 * The date the card gives after a move back: no device removes the storage's
 * copies before a week after the record was last written (the done screen's
 * own date). Null for a row read without its time: the line stays undated.
 */
const retireAfter = (r: LoadedRecord): string | null =>
  r.savedAt === undefined ? null : formatInstant(new Date(r.savedAt + RETIRE_WEEK_MS), 'date');
/**
 * The view a read that a failed switch or Cancel asked for goes to: the move's
 * own screen only while the record is still on its way that way (`moving` for
 * the move in; for the move back `leaving`, or `active` while it has not begun,
 * `started` false); a record another device finished, cancelled or removed goes
 * where it opens.
 */
/** A record of a kind this build reaches: S3, and a WebDAV folder in the apps (PR 5); another waits for the app that manages it. */
const reaches = (r: LoadedRecord): boolean => r.record.kind === 's3' || (r.record.kind === 'webdav' && inNativeShell());
/** S1: an account on files only, whose notes can still move (the record `active`, no `notes` yet). */
const notesCanMove = (r: LoadedRecord): boolean => r.record.state === 'active' && r.record.notes !== 'storage';
const viewAfterFailure = (r: LoadedRecord, v: View, started: boolean): View =>
  reaches(r) && ((v === 'move' && r.record.state === 'moving') || (v === 'back' && (r.record.state === 'leaving' || (r.record.state === 'active' && !started))) || (v === 'notes' && notesCanMove(r)))
    ? v
    : viewOf(r, 'connected');
/** The view a record opens on: a move in goes on at step 4, a move back that copies on its own screen, the notes move (S1) on its own while it is still to do. */
const viewOf = (r: LoadedRecord, v: View): View =>
  !reaches(r) ? 'connected'
    : r.record.state === 'moving' ? 'move'
      : r.record.state === 'leaving' || (r.record.state === 'active' && v === 'back') ? 'back'
        : v === 'notes' && notesCanMove(r) ? 'notes'
          : 'connected';
const toneOf = (o: TestOutcome) => (!o.passed ? 'danger' : o.steps.some((s) => s.state === 'warn') ? 'warning' : 'success');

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
  /** D1 (2026-11-29): only a Pro account starts own storage; an account without Pro gets the upgrade window. */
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
  const switchState = useCallback(async (r: LoadedRecord, state: RecordState, notes?: 'storage'): Promise<LoadedRecord | null> => {
    if (!authed) return null;
    const next = recordOver(r.record, { ...r.record, state, ...(notes ? { notes } : {}) });
    try {
      const { nonce } = await saveRecord(supabase, account, next, { key: authed.encryptionKey, epoch: currentKeyEpoch() }, r);
      // From now on this account's files go where the record says (T3).
      resetOwnStorage(account);
      return { record: next, plain: recordPlain(next, r.plain), nonce, keyEpoch: currentKeyEpoch() };
    } catch {
      return null;
    }
  }, [authed, account, supabase]);
  /** A move's own switch: the card then shows the record it left (a move back that turned `leaving`, say). A load's and the setup's settle stay out of it. */
  const switchForMove = useCallback(async (r: LoadedRecord, state: RecordState, notes?: 'storage'): Promise<LoadedRecord | null> => {
    const switched = await switchState(r, state, notes);
    if (switched) setLoaded(switched);
    return switched;
  }, [switchState]);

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
      // A setup left at step 4 opens on the move again (viewOf), which goes on there: no load turns a record active
      // by itself any more, since a new setup switches only with its notes (S1). A record of a kind this build does
      // not reach waits for the app that manages it.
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
  // The web app cannot reach the storage yet (O9); its secret field is the web dev build's alone.
  // The hosted web app, and an app with no window for the secret (iPhone, Play, a Mac without the Apple option), get the line that says where it works.
  if ((!native && /* web developer build: stays at release B */ !import.meta.env.DEV) || (native && !storageSecretPromptHere())) return <div className="px-4 sm:px-6 py-5"><Callout tone="info">{t('before.platforms')}</Callout></div>;

  const record = isLoaded(loaded) && reaches(loaded) ? loaded.record : null;
  const leftDate = isLoaded(loaded) ? retireAfter(loaded) : null;
  // A record this build cannot reach: a WebDAV folder in the web dev build (the apps only), or a kind of a newer app.
  const otherKind = isLoaded(loaded) && !reaches(loaded);
  const davElsewhere = isLoaded(loaded) && otherKind && loaded.record.kind === 'webdav';
  const pinned = native && record !== null && pinIsRecord(status?.pinned, record, account);

  const request = (style: 'path' | 'host' = 'path'): StorageRequest => fields.kind === 'webdav'
    ? { kind: 'webdav', account, address: fields.address.trim(), user: fields.user.trim() }
    : { kind: 's3', account, endpoint: fields.endpoint.trim().replace(/\/+$/, ''), bucket: fields.bucket.trim(), region: fields.region.trim(), style, keyId: fields.keyId.trim() };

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
      if (req.kind !== 's3') return { line: promptLine('failed') };
      const { signedS3Transport } = await import('./s3SignedTransport');
      return signedS3Transport({ endpoint: req.endpoint, bucket: req.bucket, region: req.region, style: req.style, keyId: req.keyId }, fields.secret, account);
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
      const next = recordOver(prev?.record ?? null, tested.kind === 'webdav'
        ? { kind: 'webdav', address: tested.address, user: tested.user, state }
        : { kind: 's3', endpoint: tested.endpoint, bucket: tested.bucket, region: tested.region, style: tested.style, keyId: tested.keyId, state });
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

  /**
   * Fig 6's Back: while the move has only been offered nothing has moved, so
   * the save is undone over the row it wrote (a newer one from another device
   * stays, and the tab follows it). This device forgets the storage it
   * committed at the save, and the fields stay for another test, the secret
   * typed again.
   */
  async function undoSave(r: LoadedRecord) {
    if (busyRef.current) return;
    setWorking(true);
    setLine(null);
    try {
      if ((await removeRecordRow(supabase, account, r.nonce)) === 'moved') {
        setLine({ msg: { key: 'ownStorage:saveMoved' }, tone: 'danger' });
      } else {
        if (native) {
          const { removeStorage } = await import('./ownStorageNative');
          await removeStorage().catch(() => {});
        } else if (webDev) {
          setWebStorageSecret(account, '');
        }
        // A new setup starts only where the setting is open; elsewhere the first screen says what it is.
        go(canStart ? 'connect' : 'intro');
      }
      resetOwnStorage(account);
      await reload();
    } catch {
      setLine({ msg: { key: 'ownStorage:saveFailed' }, tone: 'danger' });
    } finally {
      setWorking(false);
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

  const seconds = (ms: number) => new Intl.NumberFormat(intlLocale(), { style: 'unit', unit: 'second', unitDisplay: 'narrow', minimumFractionDigits: 1, maximumFractionDigits: 1 }).format(ms / 1000);

  const stepIcon = (s: StepResult) =>
    s.state === 'running' ? <Spinner size={16} />
      : s.state === 'pass' ? <CheckCircle className="shrink-0 text-success" aria-hidden="true" />
        : s.state === 'warn' ? <WarningCircle className="shrink-0 text-warning" aria-hidden="true" />
          : s.state === 'fail' ? <XCircle className="shrink-0 text-danger" aria-hidden="true" />
            : <Circle className="shrink-0 text-pn-muted" aria-hidden="true" />;

  const STEP_ORDER = ['before', 'connect', 'test', 'move'] as const;
  const STEP_NAME = { before: 'steps.before', connect: 'shell:apps.stepConnect', test: 'steps.test', move: 'steps.move' } as const;
  const stepLine = (n: number, name: keyof typeof STEP_NAME) => (
    <ol
      aria-label={`${t('security:phraseChange.step', { step: n, total: 4 })} · ${t(STEP_NAME[name])}`}
      className="grid grid-cols-2 @md:grid-cols-4 gap-1 rounded-md bg-track p-1"
    >
      {STEP_ORDER.map((stepKey, idx) => {
        const num = idx + 1;
        const done = num < n;
        const current = num === n;
        return (
          <li
            key={stepKey}
            aria-current={current ? 'step' : undefined}
            className={`flex items-center gap-2 rounded px-2.5 py-1.5 text-small transition ${
              current
                ? 'bg-surface-2 text-pn font-semibold shadow-sm'
                : done
                  ? 'text-success font-medium'
                  : 'text-pn-muted'
            }`}
          >
            <span
              aria-hidden="true"
              className={`flex size-5 shrink-0 items-center justify-center rounded-full border text-meta font-semibold ${
                done
                  ? 'border-success bg-success text-surface-2'
                  : current
                    ? 'border-accent text-accent'
                    : 'border-divider text-pn-muted'
              }`}
            >
              {done ? <Check weight="bold" /> : num}
            </span>
            <span className="min-w-0 truncate">{t(STEP_NAME[stepKey])}</span>
          </li>
        );
      })}
    </ol>
  );

  const testList = steps && (
    <ol className="divide-y divide-divider" aria-live="polite">
      {steps.map((s) => (
        <li key={s.id} className="flex items-start gap-2.5 py-2 first:pt-0 last:pb-0">
          <span className="mt-0.5">{stepIcon(s)}</span>
          <span className="min-w-0 flex-1">
            <span className={`block text-body ${s.state === 'skipped' || s.state === 'pending' ? 'text-pn-muted' : 'text-pn'}`}>{t(s.title ?? STEP_TITLES[s.id])}</span>
            {s.message && s.state !== 'pass' && <span className={`block text-small ${s.state === 'fail' ? 'text-danger' : 'text-pn-soft'}`}>{say(s.message)}</span>}
          </span>
          {typeof s.ms === 'number' && s.state !== 'running' && <span className="text-meta text-pn-muted tabular-nums">{seconds(s.ms)}</span>}
        </li>
      ))}
    </ol>
  );

  const secretState = webDev ? (webHeld ? t('connected.secretMemory') : t('connected.secretNone'))
    : !native ? t('connected.secretWeb')
    : !pinned ? t('connected.secretNone')
      : status?.secret === 'device' ? t('connected.secretDevice')
        : status?.secret === 'memory' ? t('connected.secretMemory')
          : status?.secret === 'refused' ? t('connected.secretRefused')
            : status?.secret === 'unchecked' ? t('connected.secretUnchecked')
              : t('connected.secretNone');

  const secretTone: 'success' | 'warning' | 'danger' =
    (native && pinned && status?.secret === 'device') || (webDev && webHeld) ? 'success'
      : (native && pinned && (status?.secret === 'memory' || status?.secret === 'unchecked')) || !native ? 'warning'
        : 'danger';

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
      {noTable && <Callout tone="warning">{t('noTable')}</Callout>}
      {loaded === 'offline' && (
        <div className="space-y-3">
          <StatusLine tone="danger">{t('loadFailed')}</StatusLine>
          <Button action="retry" onClick={() => { setLoaded('loading'); void reload(); }}>{t('auth:signIn.tryAgain')}</Button>
        </div>
      )}

      {view === 'intro' && loaded !== 'unreadable' && loaded !== 'offline' && (
        <section className="space-y-5">
          <FeaturePitch
            banner={{
              tone: 'info',
              icon: <HardDrives aria-hidden="true" />,
              title: t('settings:ownStorage.title'),
              sub: t('settings:ownStorage.rowBody'),
              badge: (
                <span className="flex shrink-0 items-center gap-1.5">
                  <Badge tone="success" icon={<Flask aria-hidden="true" />}>{t('beta')}</Badge>
                  {!proUnlocked(isPro) && <ProMark />}
                </span>
              ),
            }}
            intro={t('pitch')}
            chips={[
              { icon: <Cloud aria-hidden="true" />, label: t('chipS3') },
              { icon: <FolderSimple aria-hidden="true" />, label: t('chipWebdav') },
            ]}
            chipsNote={t('chipsNote')}
            uses={[
              { icon: <HardDrives aria-hidden="true" />, label: t('useAll') },
              { icon: <ArrowsClockwise aria-hidden="true" />, label: t('useMove') },
              { icon: <Key aria-hidden="true" />, label: t('useSecret') },
            ]}
            facts={[
              { icon: <ShieldCheck className="text-success" aria-hidden="true" />, title: t('auth:chooseMode.trustEncrypted'), sub: t('good.encrypted') },
              { icon: <Warning className="text-warning" aria-hidden="true" />, title: t('before.riskTitle'), sub: t('factYoursSub') },
            ]}
            tagline={{
              icon: <Badge tone="neutral" icon={<span className="size-1.5 rounded-full bg-current" />}>{t('security:twoFactor.offBadge')}</Badge>,
              label: t('offBody'),
            }}
          />
          <div className={`grid gap-2 ${canStart ? 'grid-cols-1 @sm:grid-cols-2' : 'grid-cols-1'}`}>
            <Button
              className="w-full justify-center"
              icon={<BookOpenText aria-hidden="true" />}
              onClick={() => void openExternal(siteHref(`${helpPath(activeLocale())}/own-storage-supported`))}
            >
              {t('supportedGuide')}
            </Button>
            {canStart && (
              <Button
                className="w-full justify-center"
                variant={proUnlocked(isPro) ? 'primary' : 'secondary'}
                pro={!proUnlocked(isPro)}
                icon={<HardDrives aria-hidden="true" />}
                onClick={proGate(() => go('before'))}
              >
                {t('setUp')}
              </Button>
            )}
          </div>
          <div className="space-y-2.5 pt-1">
            <SectionEyebrow icon={Globe}>{t('where.title')}</SectionEyebrow>
            <div className="grid gap-2.5 @lg:grid-cols-3">
              <div className="rounded-xl border border-divider bg-surface-2 p-3.5 space-y-2.5">
                <div className="flex items-center gap-2.5">
                  <IconTile size="sm" tone="success"><HardDrives aria-hidden="true" /></IconTile>
                  <div className="min-w-0">
                    <p className="text-compact font-semibold text-pn leading-snug">{t('app.card')}</p>
                    <p className="text-meta text-pn-muted leading-snug">{t('where.filesWhere')}</p>
                  </div>
                </div>
                <ul className="space-y-1 text-small text-pn-soft list-disc ps-4">
                  <li>{t('where.notes')}</li>
                  <li>{t('where.files')}</li>
                  <li>{t('where.settings')}</li>
                </ul>
              </div>
              <div className="rounded-xl border border-divider bg-surface-2 p-3.5 space-y-2.5">
                <div className="flex items-center gap-2.5">
                  <IconTile size="sm" tone="info"><Cloud aria-hidden="true" /></IconTile>
                  <div className="min-w-0">
                    <p className="text-compact font-semibold text-pn leading-snug">{t('notes:settings.groupBrand')}</p>
                    <p className="text-meta text-pn-muted leading-snug">{t('where.syncSub')}</p>
                  </div>
                </div>
                <ul className="space-y-1 text-small text-pn-soft list-disc ps-4">
                  <li>{t('where.index')}</li>
                  <li>{t('where.recordShort')}</li>
                  <li>{t('where.account')}</li>
                </ul>
              </div>
              <div className="rounded-xl border border-divider bg-surface-2 p-3.5 space-y-2.5">
                <div className="flex items-center gap-2.5">
                  <IconTile size="sm" tone="warning"><Key aria-hidden="true" /></IconTile>
                  <div className="min-w-0">
                    <p className="text-compact font-semibold text-pn leading-snug">{t('where.secretWhere')}</p>
                    <p className="text-meta text-pn-muted leading-snug">{t('where.secretSub')}</p>
                  </div>
                </div>
                <ul className="space-y-1 text-small text-pn-soft list-disc ps-4">
                  <li>{t('where.secret')}</li>
                  <li>{t('good.secret')}</li>
                </ul>
              </div>
            </div>
            <p className={SETTINGS_HELP}>{t('good.metadata')}</p>
          </div>
        </section>
      )}

      {view === 'before' && (
        <div className="space-y-4">
          {stepLine(1, 'before')}
          <div className="grid gap-3 @lg:grid-cols-2">
            <div className="rounded-xl border border-divider bg-surface-2 p-4 space-y-2.5">
              <SectionEyebrow icon={Key}>{t('before.needTitle')}</SectionEyebrow>
              <ul className="space-y-2 text-small text-pn-soft list-disc ps-5 text-pretty">
                {(['needBucket', 'needKey', 'needSecret', 'needHttps'] as const).map((k) => <li key={k}>{t(`before.${k}`)}</li>)}
              </ul>
            </div>
            <div className="rounded-xl border border-divider bg-surface-2 p-4 space-y-2.5">
              <SectionEyebrow icon={ArrowsClockwise}>{t('before.changesTitle')}</SectionEyebrow>
              <ul className="space-y-2 text-small text-pn-soft list-disc ps-5 text-pretty">
                {(['changesNew', 'changesNotes', 'changesDevices'] as const).map((k) => <li key={k}>{t(`before.${k}`)}</li>)}
                {/* Honest server trade-off: extension, CLI and burn notes keep working on our server. */}
                <li>{t('move.staysOnServer')}</li>
              </ul>
            </div>
          </div>
          <Callout tone="warning" title={t('before.riskTitle')}>
            <p className="text-pretty">{t('before.riskBody')}</p>
          </Callout>
          <Callout tone="info">
            <p className="text-pretty">{t('before.platforms')}</p>
          </Callout>
          {affected.length > 0 && (
            <Callout tone="warning" title={t('before.devices', { count: affected.length })}>
              {affected.length <= 5 ? (
                <ul className="mt-1 space-y-0.5">
                  {affected.map((d) => <li key={d.device_id}>{t('before.deviceSeen', { name: d.device_name, when: formatRelative(d.last_seen_at) })}</li>)}
                </ul>
              ) : (
                <>
                  <ul className="mt-1 space-y-0.5">
                    {affected.slice(0, 3).map((d) => <li key={d.device_id}>{t('before.deviceSeen', { name: d.device_name, when: formatRelative(d.last_seen_at) })}</li>)}
                  </ul>
                  <Disclosure
                    className="mt-2"
                    label={t('before.showAllDevices', { count: affected.length })}
                    panelClassName="mt-1.5 max-h-44 overflow-y-auto rounded-md border border-warning/25 bg-surface-2/60 px-2.5 py-2"
                  >
                    <ul className="space-y-0.5 text-small text-pn-soft">
                      {affected.map((d) => <li key={d.device_id}>{t('before.deviceSeen', { name: d.device_name, when: formatRelative(d.last_seen_at) })}</li>)}
                    </ul>
                  </Disclosure>
                </>
              )}
            </Callout>
          )}
          <Checkbox card label={t('before.understand')} checked={understood} onChange={(e) => setUnderstood(e.currentTarget.checked)} />
          <div className="grid grid-cols-2 gap-2">
            <Button className="w-full justify-center" action="cancel" onClick={() => go('intro')} />
            <Button className="w-full justify-center" action="next" variant="primary" iconEnd disabled={!understood} onClick={() => go('connect')} />
          </div>
        </div>
      )}

      {(view === 'connect' || view === 'newKey') && (
        <div className="space-y-4">
          {view === 'connect' && stepLine(2, 'connect')}
          {view === 'connect' && native && (
            // PR 5 (figs 4 and 4b): the kind first. WebDAV runs only through the command, so the web dev build has S3 alone.
            <CompareTiles label={t('connect.kindGroup')} value={fields.kind} disabled={busy} onChange={(kind) => edit({ kind })} tiles={[
              { value: 's3', title: t('connected.kindS3'), rows: [{ label: t('connect.kindWhere'), text: t('connect.kindS3Body') }] },
              { value: 'webdav', title: t('connected.kindDav'), rows: [{ label: t('connect.kindWhere'), text: t('connect.kindDavBody') }] },
            ]} />
          )}
          <section className="rounded-xl border border-divider bg-surface-2 p-4 space-y-4">
            {view === 'connect' ? (
              <SectionEyebrow icon={fields.kind === 'webdav' ? FolderSimple : Cloud}>{t(fields.kind === 'webdav' ? 'connect.davTitle' : 'connect.title')}</SectionEyebrow>
            ) : (
              <SectionEyebrow icon={Key}>{t(fields.kind === 'webdav' ? 'connected.newPassword' : 'connected.newKey')}</SectionEyebrow>
            )}
            {view === 'connect' && fields.kind === 'webdav' && (
              <div className="grid grid-cols-1 @sm:grid-cols-3 gap-2">
                <Button className="w-full justify-center" icon={<Cloud aria-hidden="true" />} onClick={() => edit({ address: fields.address || t('connect.nextcloudAddress') })}>{t('connect.nextcloud')}</Button>
                <Button className="w-full justify-center" icon={<HardDrives aria-hidden="true" />} onClick={() => edit({ address: fields.address || t('connect.synologyAddress') })}>{t('connect.synology')}</Button>
                {/* Nothing to suggest: a template a preset left goes, for the address typed. */}
                <Button className="w-full justify-center" icon={<HardDrives aria-hidden="true" />} onClick={() => edit({ address: fields.address.includes('<') ? '' : fields.address })}>{t('connect.otherDav')}</Button>
              </div>
            )}
            {view === 'connect' && fields.kind === 's3' && (
              <div className="grid grid-cols-1 @sm:grid-cols-3 gap-2">
                <Button className="w-full justify-center" icon={<Cloud aria-hidden="true" />} onClick={() => edit({ endpoint: fields.endpoint || t('connect.r2Endpoint'), region: 'auto' })}>{t('connect.r2')}</Button>
                <Button className="w-full justify-center" icon={<Cloud aria-hidden="true" />} onClick={() => edit(awsButtonFields(fields.endpoint))}>{t('connect.aws')}</Button>
                <Button className="w-full justify-center" icon={<HardDrives aria-hidden="true" />} onClick={() => edit({ region: fields.region || 'us-east-1' })}>{t('connect.other')}</Button>
              </div>
            )}
            {fields.kind === 'webdav' ? (
              <div className="grid gap-4 @sm:grid-cols-2">
                <TextField label={t('connect.address')} hint={t('connect.addressHint')} value={fields.address} readOnly={view === 'newKey' || busy}
                  inputMode="url" autoComplete="off" spellCheck={false} placeholder={t('connect.addressExample')}
                  error={errors.address && t(errors.address)} onChange={(e) => edit({ address: e.currentTarget.value })} />
                <TextField label={t('connect.user')} hint={t('connect.userHint')} value={fields.user} readOnly={busy} autoComplete="off" spellCheck={false}
                  error={errors.user && t(errors.user)} onChange={(e) => edit({ user: e.currentTarget.value })} />
              </div>
            ) : (
            <div className="grid gap-4 @sm:grid-cols-2">
              <TextField label={t('connect.endpoint')} hint={t('connect.endpointHint')} value={fields.endpoint} readOnly={view === 'newKey' || busy}
                inputMode="url" autoComplete="off" spellCheck={false} placeholder={t('connect.endpointExample')}
                error={errors.endpoint && t(errors.endpoint)} onChange={(e) => edit({ endpoint: e.currentTarget.value })} />
              <TextField label={t('connect.bucket')} value={fields.bucket} readOnly={view === 'newKey' || busy} autoComplete="off" spellCheck={false}
                error={errors.bucket && t(errors.bucket)} onChange={(e) => edit({ bucket: e.currentTarget.value })} />
              {view === 'connect' && (
                <TextField label={t('connect.region')} hint={t('connect.regionHint')} value={fields.region} readOnly={busy} autoComplete="off" spellCheck={false}
                  error={errors.region && t(errors.region)} onChange={(e) => edit({ region: e.currentTarget.value, endpoint: endpointForRegion(fields.endpoint, e.currentTarget.value) })} />
              )}
              <TextField label={t('connect.keyId')} value={fields.keyId} readOnly={busy} autoComplete="off" spellCheck={false}
                error={errors.keyId && t(errors.keyId)} onChange={(e) => edit({ keyId: e.currentTarget.value })} />
              {webDev && (
                <TextField label={t('connect.secret')} hint={t('connect.secretHint')} type="password" value={fields.secret} readOnly={busy} autoComplete="off"
                  error={errors.secret && t(errors.secret)} onChange={(e) => edit({ secret: e.currentTarget.value })} />
              )}
            </div>
            )}
          </section>
          {/* The record's line holds everywhere; the secret's window is the apps' (the web dev build keeps it in this page's memory). */}
          {(view === 'newKey' || native) && <Callout tone="info">{view === 'newKey' ? t(fields.kind === 'webdav' ? 'newKey.davBody' : 'newKey.body') : t(fields.kind === 'webdav' ? 'connect.davNote' : 'connect.note')}</Callout>}
          {line && <StatusLine tone={line.tone}>{say(line.msg)}</StatusLine>}
          {view === 'newKey' && testList && (
            <section className="rounded-xl border border-divider bg-surface-2 p-4 space-y-3">
              <SectionEyebrow icon={CheckCircle}>{t('steps.test')}</SectionEyebrow>
              {testList}
            </section>
          )}
          {view === 'newKey' && outcome && <Callout tone={toneOf(outcome)}>{say(outcome.summary)}</Callout>}
          <div className="grid grid-cols-2 gap-2">
            {/* Not while a test or a save runs: its window and its storage under test belong to this view. */}
            <Button className="w-full justify-center" action={view === 'newKey' ? 'cancel' : 'back'} disabled={busy} onClick={() => {
              const back = view === 'newKey';
              leave(back ? 'connected' : 'before');
              // A load during the new key left the row it began from: the card reads it again.
              if (back) void reload();
            }} />
            {view === 'newKey' && outcome?.passed && tested ? (
              <Button className="w-full justify-center" action="save" variant="primary" disabled={busy} onClick={() => saveNewKey()} />
            ) : (
              <Button className="w-full justify-center" variant="primary" icon={<Key aria-hidden="true" />} disabled={busy} onClick={() => runTest()}>
                {view === 'newKey' ? t('newKey.save') : t('connect.test')}
              </Button>
            )}
          </div>
        </div>
      )}

      {view === 'test' && (
        <div className="space-y-4">
          {stepLine(3, 'test')}
          <section className="rounded-xl border border-divider bg-surface-2 p-4 space-y-3">
            <SectionEyebrow icon={CheckCircle}>{t('steps.test')}</SectionEyebrow>
            {busy && !steps && <StatusLine busy>{t('test.testing', { host: (() => { const typed = fields.kind === 'webdav' ? fields.address : fields.endpoint; try { return new URL(typed).host; } catch { return typed; } })() })}</StatusLine>}
            {testList}
            {line && <StatusLine tone={line.tone}>{say(line.msg)}</StatusLine>}
          </section>
          {outcome && <Callout tone={toneOf(outcome)}>{say(outcome.summary)}</Callout>}
          <div className={`grid gap-2 ${(outcome && !outcome.passed) || (outcome?.passed && tested) ? 'grid-cols-2' : 'grid-cols-1'}`}>
            {/* Back to the fields: the next test is a new storage under test, so this one goes (rule 2). */}
            <Button className="w-full justify-center" action="back" disabled={busy} onClick={() => { void dropPending(); go('connect'); setOutcome(null); setTested(null); setSteps(null); setLine(null); }} />
            {outcome && !outcome.passed && <Button className="w-full justify-center" variant="primary" icon={<Key aria-hidden="true" />} disabled={busy} onClick={() => runTest()}>{t('connect.test')}</Button>}
            {outcome?.passed && tested && <Button className="w-full justify-center" action="save" variant="primary" disabled={busy || noTable} onClick={() => finishSetup()}>{t('test.save')}</Button>}
          </div>
        </div>
      )}

      {view === 'move' && (
        <div className="space-y-4">
          {stepLine(4, 'move')}
          {notKept && <StatusLine tone="danger">{t('commitFailed')}</StatusLine>}
          {!line && isLoaded(loaded) && reaches(loaded) ? (
            <MovePanel direction="in" account={account} supabase={supabase} encryptionKey={authed.encryptionKey} isPro={authed.isPro} loaded={loaded} switchTo={switchForMove} hold={holdMove}
              onDone={() => void reload()} onStale={follow} onSecret={() => go('connected')} onBack={() => void undoSave(loaded)} />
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

      {view === 'connected' && otherKind && <Callout tone="info">{t(davElsewhere ? 'connected.davAppsOnly' : 'connected.otherKind')}</Callout>}

      {view === 'connected' && record && (
        <>
          <div
            className={`flex flex-wrap items-center gap-3.5 rounded-xl border p-4 ${
              record.state === 'active' ? 'border-success/30 bg-success/10' : 'border-accent/30 bg-accent/10'
            }`}
          >
            <span
              className={`flex size-11 shrink-0 items-center justify-center rounded-lg text-surface-2 [&>svg]:size-6 ${
                record.state === 'active' ? 'bg-success' : 'bg-accent-fill'
              }`}
              aria-hidden="true"
            >
              <HardDrives />
            </span>
            <div className="min-w-0 flex-1 space-y-1">
              <div className="flex flex-wrap items-center gap-2">
                <p className="text-title font-semibold leading-snug text-pn">{t('settings:ownStorage.title')}</p>
                <Badge
                  tone={record.state === 'active' ? 'success' : 'info'}
                  icon={<span className="size-1.5 rounded-full bg-current" />}
                >
                  {record.state === 'active' ? t('connected.status') : record.state === 'left' ? t('back.doneTitle') : record.state === 'leaving' ? t('back.title') : t('security:twoFactor.saved')}
                </Badge>
              </div>
              <p className="text-small leading-snug text-pn-soft">
                {record.state === 'active' ? t(record.notes === 'storage' ? 'connected.statusBodyAll' : 'connected.statusBody') : record.state === 'left' ? (leftDate === null ? t('back.left') : t('back.leftAfter', { date: leftDate })) : record.state === 'leaving' ? t('back.nothingYet') : t('move.nothingYet')}
              </p>
            </div>
            {/* A move either way that has not switched yet goes on from its own screen. */}
            {record.state === 'moving' && <Button icon={<ArrowsClockwise aria-hidden="true" />} variant="primary" disabled={busy} onClick={() => { setLine(null); go('move'); }}>{t('move.start')}</Button>}
            {record.state === 'leaving' && <Button icon={<ArrowsClockwise aria-hidden="true" />} variant="primary" disabled={busy} onClick={() => { setLine(null); go('back'); }}>{t('back.start')}</Button>}
          </div>
          {/* Fig 11b: a WebDAV folder is listed in one answer, which holds about FOLDER_FILE_LIMIT files; the last listing's count warns well before. */}
          {record.kind === 'webdav' && record.state === 'active' && (folderCount(account) ?? 0) >= FOLDER_WARN_AT && (
            <Callout tone="warning" title={t('connected.davLarge', { count: new Intl.NumberFormat(intlLocale()).format(folderCount(account) ?? 0) })}>
              <p>{t('connected.davLargeBody', { limit: new Intl.NumberFormat(intlLocale()).format(FOLDER_FILE_LIMIT) })}</p>
              <div className="mt-2 flex flex-wrap gap-2">
                {onShowLargest && <Button icon={<ChartPieSlice aria-hidden="true" />} disabled={busy} onClick={onShowLargest}>{t('connected.seeLargest')}</Button>}
                <Button icon={<ArrowsClockwise aria-hidden="true" />} disabled={busy} onClick={() => go('back')}>{t('back.title')}</Button>
              </div>
            </Callout>
          )}
          {/* S1: files only is no longer a mode of its own. The notes move is the person's step, offered on each device. */}
          {isLoaded(loaded) && notesCanMove(loaded) && (
            <Callout tone="info" title={t('move.notesOfferTitle')}>
              <p>{t('move.notesOffer')}</p>
              <Button className="mt-2" icon={<ArrowsClockwise aria-hidden="true" />} variant="primary" disabled={busy} onClick={() => { setLine(null); go('notes'); }}>{t('move.notesStart')}</Button>
            </Callout>
          )}
          <section className="space-y-3 rounded-xl border border-divider bg-surface-2 p-4">
            <SectionEyebrow icon={HardDrives}>{t('app.card')}</SectionEyebrow>
            <dl className="grid gap-x-6 gap-y-3 @md:grid-cols-2 text-small">
              {(record.kind === 'webdav' ? [
                [t('notes:graph.colorKind'), t('connected.kindDav'), false],
                [t('connect.address'), (() => { try { const u = new URL(record.address); return `${u.host}${u.pathname}`; } catch { return record.address; } })(), false],
                [t('connect.user'), record.user, false],
                [t('auth:loginForm.passwordLabel'), secretState, true],
              ] as const : [
                [t('notes:graph.colorKind'), t('connected.kindS3'), false],
                [t('connect.endpoint'), (() => { try { return new URL(record.endpoint).host; } catch { return record.endpoint; } })(), false],
                [t('connect.bucket'), record.bucket, false],
                [t('connect.region'), record.region, false],
                [t('connect.keyId'), short(record.keyId), false],
                [t('connect.secret'), secretState, true],
              ] as const).map(([k, v, isSecret]) => (
                <div key={k} className="min-w-0">
                  <dt className="text-meta text-pn-muted">{k}</dt>
                  <dd className="mt-0.5 font-medium text-pn break-all">
                    {isSecret ? <Badge tone={secretTone}>{v}</Badge> : v}
                  </dd>
                </div>
              ))}
            </dl>
          </section>
          {notKept && <StatusLine tone="danger">{t('commitFailed')}</StatusLine>}
          {line && <StatusLine tone={line.tone}>{say(line.msg)}</StatusLine>}
          <section className="space-y-3 rounded-xl border border-divider bg-surface-2 p-4">
            <SectionEyebrow icon={Key}>{t('connected.lookAfter')}</SectionEyebrow>
            <div className="grid gap-2 @sm:grid-cols-2">
              {native && (
                <Button className="w-full justify-center" icon={<Key aria-hidden="true" />} disabled={busy} onClick={async () => {
                  setWorking(true);
                  setLine(null);
                  const n = await import('./ownStorageNative');
                  const req: StorageRequest = record.kind === 'webdav'
                    ? { kind: 'webdav', account, address: record.address, user: record.user }
                    : { kind: 's3', account, endpoint: record.endpoint, bucket: record.bucket, region: record.region, style: record.style, keyId: record.keyId };
                  try {
                    // As before a commit: an older lookup must not take the pin that comes next for a stale one (rule 10).
                    pinChanging(account);
                    // The secret alone only for the storage this device holds; another one (a new key from another device, say) comes from the record.
                    await (pinned ? n.askStorageSecret() : n.adoptStorage(req));
                    setNotKept(false);
                    await reload();
                  } catch (err) {
                    const code = err instanceof n.StorageCommandError ? err.code : 'failed';
                    // A field the command refused (the record's address, say), in its own words.
                    const field = nativeFieldError(code, record.kind);
                    setLine({ msg: field ? { key: field.key } : promptLine(code), tone: 'danger' });
                  } finally {
                    setWorking(false);
                  }
                }}>{record.kind === 'webdav' ? (pinned ? t('connected.enterPassword') : t('app.enterPassword')) : pinned ? t('connected.enterSecret') : t('app.enterSecret')}</Button>
              )}
              {webDev && (
                // The web dev build after a reload: the secret again, for this page alone (4.4).
                <div className="col-span-full flex flex-wrap items-end gap-2">
                  <TextField label={t('connect.secret')} type="password" value={fields.secret} autoComplete="off" readOnly={busy}
                    onChange={(e) => { const secret = e.currentTarget.value; setFields((f) => ({ ...f, secret })); }} />
                  <Button icon={<Key aria-hidden="true" />} disabled={busy || !fields.secret} onClick={() => {
                    setWebStorageSecret(account, fields.secret);
                    clearSecret();
                    setWebHeld(true);
                    // What waits on this page goes up now, a secret typed wrong before included.
                    askToSendWaiting();
                    // A move that waited for the secret goes on where it stopped.
                    if (record.state === 'moving' || record.state === 'leaving') void reload();
                  }}>{t('connected.enterSecret')}</Button>
                </div>
              )}
              {/* Moved back, the storage only waits for its copies to retire: no new key for it. */}
              {record.state !== 'left' && <Button className="w-full justify-center" icon={<Key aria-hidden="true" />} disabled={busy} onClick={() => {
                setFields(record.kind === 'webdav'
                  ? { kind: 'webdav', endpoint: '', bucket: '', region: 'us-east-1', keyId: '', address: record.address, user: record.user, secret: '' }
                  : { kind: 's3', endpoint: record.endpoint, bucket: record.bucket, region: record.region, keyId: '', address: '', user: '', secret: '' });
                setErrors({});
                setOutcome(null);
                setTested(null);
                setSteps(null);
                setLine(null);
                go('newKey');
              }}>{record.kind === 'webdav' ? t('connected.newPassword') : t('connected.newKey')}</Button>}
              {record.state === 'active' && (
                <Button className="w-full justify-center" icon={<ArrowsClockwise aria-hidden="true" />} disabled={busy} onClick={() => go('back')}>{t('back.title')}</Button>
              )}
              {record.state === 'active' && (
                <CheckPanel account={account} loaded={loaded as LoadedRecord} />
              )}
            </div>
            {record.state === 'left' && (
              <div className="space-y-2 pt-1">
                <p className={SETTINGS_HELP}>{t('back.forgetHelp')}</p>
                <Button action="remove" disabled={busy} onClick={() => setForgetting(true)}>{t('back.forgetButton')}</Button>
              </div>
            )}
            <p className={SETTINGS_HELP}>{t('connected.help')}</p>
          </section>
        </>
      )}
      </div>
    </div>
  );
}

/** What waits on this device to upload: it goes to our storage once the account is back. */
async function waitingBytes(): Promise<number> {
  const rows = [
    ...(await db.imageDedup.filter((r) => r.pendingUpload === 1).toArray()),
    ...(await db.attachmentDedup.filter((r) => r.pendingUpload === 1).toArray()),
  ];
  return rows.reduce((n, r) => n + (r.encryptedSize ?? 0), 0);
}

/**
 * The move, either way (PR 3). In (fig 6): step 4 with files on our storage,
 * the numbers first. Back (fig 13): O1's three fits first, and nothing moves
 * until all three hold; the record then turns `leaving`, so no device retires
 * our copies while the files come back. Then the runs, which can pause and go
 * on where they stopped, and the switch once every file is where it goes:
 * `active` in, `left` back (and our storage counts the account again). A
 * second run finds what came to the store being left while the first ran (new
 * files go there until the switch, T3), and one more right after the switch
 * what came in between; a file that comes later still is copied by the next
 * daily pass of the reconcile (imageGC.ts). A switch that fails has the tab
 * read the record again, so a change from another device is not tried over
 * for ever. The move runs while the tab is open: leaving the tab pauses it,
 * and the next open offers it again; a load meanwhile (an auth refresh, say)
 * keeps its screen (`hold`). A device that cannot reach the storage says so,
 * with the way to its secret.
 *
 * Step 3 (PR 7a): the move in carries the notes, their history and the
 * settings (ownStorageNotesMove.ts). In a new setup they run after the
 * files' two runs, and the one switch says `active` and `notes: 'storage'`
 * together. A new setup with no file on our storage is not offered
 * anything: its move starts by itself, at the save and at each later open
 * of the tab, so no setup stops on files only (S1). With `notesOnly` (S1, an account on files only) the files are
 * where they are: only the notes run, the record stays `active` throughout,
 * and the save at the end adds `notes: 'storage'` (D1). Either way the save
 * comes only after a notes run that found no row left, the week our copies
 * stay starts at that save (D2), and a row this device cannot open stops the
 * move before anything is copied (D8).
 */
function MovePanel({ direction, notesOnly = false, account, supabase, encryptionKey, isPro, loaded, switchTo, hold, onDone, onStale, onSecret, onCancel, onBack }: {
  direction: 'in' | 'back';
  /** S1: the notes alone, over a record that stays `active`. */
  notesOnly?: boolean;
  account: string;
  supabase: SupabaseClient;
  encryptionKey: Uint8Array;
  /** The plan the fits read (O1). */
  isPro: boolean;
  loaded: LoadedRecord;
  switchTo: (r: LoadedRecord, state: RecordState, notes?: 'storage') => Promise<LoadedRecord | null>;
  hold: (on: boolean) => void;
  onDone: () => void;
  /** The record is read again after a save that failed or a run that would not start (`started`: this move back has been `leaving`). */
  onStale: (started: boolean) => void;
  onSecret: () => void;
  onCancel?: () => void;
  /** Fig 6's Back on the move's offer, before anything moved: the save undone. */
  onBack?: () => void;
}) {
  const { t } = useTranslation(['ownStorage', 'common']);
  const back = direction === 'back';
  const [counts, setCounts] = useState<MoveCounts | null>(null);
  const [fits, setFits] = useState<{ files: Fit; all: Fit; largest: Fit; history?: Fit; fits: boolean } | null>(null);
  const [phase, setPhase] = useState<'loading' | 'offer' | 'running' | 'paused' | 'switchFailed' | 'done'>('loading');
  const [why, setWhy] = useState<MoveStop | 'closed' | 'unopenable' | null>(null);
  /** The notes' numbers once their run began (step 3), and how many rows D8's count found. */
  const [noteCounts, setNoteCounts] = useState<NotesMoveCounts | null>(null);
  const [unopenable, setUnopenable] = useState(0);
  /** D8: the settings row is one this device cannot open, said by its own name. */
  const [unopenableSettings, setUnopenableSettings] = useState(false);
  /** The move in is at its notes (their count, their run): a pause there speaks of notes, not of files. */
  const [inNotes, setInNotes] = useState(false);
  const [minutesLeft, setMinutesLeft] = useState<number | null>(null);
  /** A first look that failed is taken again on Try now. */
  const [listTick, setListTick] = useState(0);
  const stop = useRef(false);
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      stop.current = true;
      hold(false);
    };
  }, [hold]);
  // The record as this panel last knew it: its own switches, or a newer one the tab read since.
  const rec = useRef(loaded);
  const fromTab = useRef(loaded.nonce);
  if (loaded.nonce !== fromTab.current) {
    fromTab.current = loaded.nonce;
    rec.current = loaded;
  }
  /** This move back has been `leaving` (its own switch, or a record the tab handed it): an `active` record since is another device's Cancel. */
  const wasLeaving = useRef(false);
  if (rec.current.record.state === 'leaving') wasLeaving.current = true;
  /**
   * A switch that did not save: the tab reads the record again (`onStale`).
   * The screen stays held until that read answers, so a server that does not
   * answer leaves this screen and its Try now; once it answers the view
   * follows the record, and a record still on its way keeps this screen,
   * whose Try now then goes over the row it found.
   */
  const switchFailed = () => {
    setPhase('switchFailed');
    onStale(wasLeaving.current);
  };
  /** The plan, as the first look reads it: a change of it later (an auth refresh) must not offer a running move again. */
  const plan = useRef(isPro);
  plan.current = isPro;
  /** One run at a time: a Try now in the same turn as going back online starts none twice. */
  const running = useRef(false);
  /** A Cancel whose switch back to `active` did not save, and one on its way. */
  const [cancelFailed, setCancelFailed] = useState(false);
  const cancelling = useRef(false);

  const pause = (w: MoveStop | 'closed' | 'unopenable', rows = 0, settingsToo = false) => {
    setPhase('paused');
    setWhy(w);
    setUnopenable(rows);
    setUnopenableSettings(settingsToo);
  };
  /** The first look found no file on our storage (a new setup): the screens then speak of the notes alone, unless a run meets a file after all. */
  const [noFiles, setNoFiles] = useState(false);
  /** The run as it stands now, for the first look, which is set up before it. */
  const runRef = useRef<() => Promise<void>>(async () => {});
  /** A copy began on this screen (a file's or a note's): the save can no longer be undone as if nothing had moved. */
  const copyBegan = useRef(false);

  // The first look: our listing for the move in; for the move back the person's, ours, what waits here and the plan.
  useEffect(() => {
    void (async () => {
      const [{ ourBlobBackend }, { listAll, fitsBack }] = await Promise.all([import('./blobStore'), import('./ownStorageMove')]);
      const ours = ourBlobBackend(supabase, account);
      if (notesOnly) {
        // S1: the files are in the storage already; the notes are counted when the run starts.
        if (!alive.current) return;
        setCounts({ total: 0, totalBytes: 0, copied: 0, copiedBytes: 0, copying: 0 });
        setPhase('offer');
        return;
      }
      if (!back) {
        const list = await listAll(ours).catch(() => null);
        if (!alive.current) return;
        if (!list) return pause('from');
        setCounts({ total: list.length, totalBytes: list.reduce((n, e) => n + e.size, 0), copied: 0, copiedBytes: 0, copying: 0 });
        // S1: a new setup always moves everything. With no file to move there is nothing to offer: the notes go now,
        // and the record turns active only with them. A run that pauses is taken up by Try now or the next open.
        if (list.length === 0) {
          setNoFiles(true);
          void runRef.current();
          return;
        }
        setNoFiles(false);
        setPhase('offer');
        return;
      }
      const choice = await bucketFor(account, rec.current.record);
      if (!alive.current) return;
      if (choice.use !== 'bucket') return pause('closed');
      // The notes' size as a recount has it, not a delta counter that may have drifted.
      await recalculateQuota(supabase).catch(() => false);
      const [theirs, inOurs, waiting, usage] = await Promise.all([
        listAll(choice.backend).catch(() => null),
        listAll(ours).catch(() => null),
        waitingBytes().catch(() => 0),
        fetchQuotaUsage(supabase, plan.current).catch(() => null),
      ]);
      if (!alive.current) return;
      if (!theirs) return pause('from');
      if (!inOurs || !usage) return pause('to');
      let notesBytes = usage.totalBytes;
      let historyBytes: number | undefined;
      if (rec.current.record.notes === 'storage') {
        const { storedBackSizing } = await import('./ownStorageNotesMove');
        const sizing = await storedBackSizing(supabase, account, choice.objects).catch(() => null);
        if (!alive.current) return;
        if (!sizing || sizing.missingNotes > 0) return pause('from');
        notesBytes = usage.totalBytes + sizing.notesBytes;
        historyBytes = sizing.historyBytes;
      }
      setCounts({ total: theirs.length, totalBytes: theirs.reduce((n, e) => n + e.size, 0), copied: 0, copiedBytes: 0, copying: 0 });
      setFits(fitsBack(theirs, inOurs, waiting, {
        notesBytes,
        ...(historyBytes !== undefined ? { historyBytes } : {}),
        // As our storage counts a file: sealed. The listing's sizes are too.
        maxFileBytes: perFileLimit(true, true) + SEALED_EXTRA,
        maxImageBytes: usage.maxImageBytes,
        maxTotalBytes: usage.maxTotalBytes,
      }));
      setPhase('offer');
    })();
    // Not on a newer record from the tab: a run that goes on must not be offered again.
  }, [supabase, account, back, notesOnly, listTick]);

  const run = useCallback(async () => {
    // One run at a time, and none while a Cancel is on its way: a Try now in the same turn as going back online starts none twice.
    if (running.current || cancelling.current) return;
    running.current = true;
    try {
      let r = rec.current;
      // A record another device took on since (finished, cancelled, moved back): no run over it, and the screen as it
      // was; the tab follows the record.
      // S1 starts only over a record still active with its notes on our server: one another device gave the notes, or moved back, is not this run's.
      const startsHere = back ? r.record.state === 'leaving' || (r.record.state === 'active' && !wasLeaving.current)
        : notesOnly ? r.record.state === 'active' && r.record.notes !== 'storage'
          : r.record.state === 'moving';
      if (!startsHere) {
        onStale(wasLeaving.current);
        return;
      }
      stop.current = false;
      setCancelFailed(false);
      hold(true);
      setPhase('running');
      setWhy(null);
      setMinutesLeft(null);
      setNoteCounts(null);
      setInNotes(false);
      const choice = await bucketFor(account, r.record);
      if (!alive.current) return;
      if (choice.use !== 'bucket') return pause('closed');
      const stopped = () => stop.current || !alive.current;
      const notesDeps = { supabase, pubkey: account, encryptionKey, objects: choice.objects };
      if (!back) {
        // D8: before the first copy, of a file too. A row this device cannot open would never come back, so nothing starts.
        const { unopenableForMoveIn } = await import('./ownStorageNotesMove');
        const rows = await unopenableForMoveIn({ ...notesDeps, stopped }).catch(() => null);
        if (!alive.current) return;
        if (rows === null) {
          // No count is no move: the notes' own line, since it is their read that failed.
          setInNotes(true);
          return pause(stop.current ? 'stopped' : 'from');
        }
        if (rows.count > 0 || rows.settings) return pause('unopenable', rows.count, rows.settings);
      }
      const [{ ourBlobBackend }, { moveRun }] = await Promise.all([import('./blobStore'), import('./ownStorageMove')]);
      const ours = ourBlobBackend(supabase, account);
      const [from, to] = back ? [choice.backend, ours] : [ours, choice.backend];
      copyBegan.current = true;
      // The move back has a state of its own while it copies: no device retires our copies meanwhile (4.5).
      if (back && r.record.state === 'active') {
        const leaving = await switchTo(r, 'leaving');
        if (!alive.current) return;
        if (!leaving) return switchFailed();
        rec.current = r = leaving;
        wasLeaving.current = true;
      }
      const start = { at: Date.now(), bytes: -1 };
      const onCounts = (c: MoveCounts) => {
        if (!alive.current) return;
        if (start.bytes < 0) start.bytes = c.copiedBytes;
        setCounts(c);
        const rate = (c.copiedBytes - start.bytes) / Math.max(1, Date.now() - start.at);
        setMinutesLeft(rate > 0 ? Math.max(1, Math.ceil((c.totalBytes - c.copiedBytes) / rate / 60_000)) : null);
      };
      for (let i = 0; i < (notesOnly ? 0 : 2); i++) {
        const end = await moveRun(from, to, onCounts, stopped);
        if (!alive.current) return;
        setCounts(end.counts);
        if (!end.done) return pause(end.why);
        if (back && r.record.notes === 'storage') {
          const { moveNotesBackRun } = await import('./ownStorageNotesMove');
          const notesEnd = await moveNotesBackRun({
            supabase,
            pubkey: account,
            encryptionKey,
            objects: choice.objects,
            stopped: () => stop.current || !alive.current,
          });
          if (!alive.current) return;
          if (!notesEnd.done) return pause(notesEnd.why);
        }
      }
      if (!back) {
        // Step 3: the notes, their history and the settings, after the files. Until the save below every device
        // still saves to our server (the record is `moving`, or `active` with no notes yet, D1), so an edit made
        // meanwhile wins: its row moved on, the flip is refused, and the run takes that note again.
        const { moveNotesInRun } = await import('./ownStorageNotesMove');
        setInNotes(true);
        const notesEnd = await moveNotesInRun({ ...notesDeps, stopped, onCounts: (c) => { if (alive.current) setNoteCounts(c); } });
        if (!alive.current) return;
        setNoteCounts(notesEnd.counts);
        if (!notesEnd.done) return notesEnd.why === 'unopenable' ? pause('unopenable', notesEnd.count, notesEnd.settings === true) : pause(notesEnd.why);
      }
      // Only here, after a notes run that found no row left: the one save that sends every device to the storage.
      const switched = back ? await switchTo(r, 'left') : await switchTo(r, 'active', 'storage');
      if (!alive.current) return;
      if (!switched) return switchFailed();
      rec.current = switched;
      if (!back) {
        // D2: the week our copies stay starts at this save, at the row it wrote.
        const { startNotesCopyWeek, moveNotesInRun } = await import('./ownStorageNotesMove');
        await startNotesCopyWeek(supabase, account, switched.nonce).catch(() => undefined);
        // What reached our storage or our server between the last runs and the switch: one more run of each copies only that
        // (a note saved in between is a row of today, which the storage's readers still read from us until it is in).
        if (!notesOnly) await moveRun(from, to, () => {}, () => !alive.current).catch(() => null);
        await moveNotesInRun({ ...notesDeps, stopped: () => !alive.current }).catch(() => null);
        if (!alive.current) return;
        setPhase('done');
        return;
      }
      // What reached the store being left between the last listing and the switch: one more run copies only that.
      await moveRun(from, to, () => {}, () => !alive.current).catch(() => null);
      if (back && r.record.notes === 'storage') {
        const { moveNotesBackRun } = await import('./ownStorageNotesMove');
        await moveNotesBackRun({
          supabase,
          pubkey: account,
          encryptionKey,
          objects: choice.objects,
          stopped: () => !alive.current,
        }).catch(() => null);
      }
      // The files and notes are ours again: our server counts the account's usage anew.
      if (back) void recalculateQuota(supabase).catch(() => false);
      if (!alive.current) return;
      setPhase('done');
    } finally {
      running.current = false;
    }
  }, [account, back, notesOnly, encryptionKey, supabase, switchTo, hold, onStale]);
  runRef.current = run;

  /**
   * Cancel: a move back that began copying turns `active` again, and the
   * copies it made retire with ours. A switch back that does not save leaves
   * this screen as it was, says so, and has the tab read the record again.
   */
  const cancel = async () => {
    if (cancelling.current || running.current) return;
    cancelling.current = true;
    stop.current = true;
    setCancelFailed(false);
    try {
      const r = rec.current;
      if (back && r.record.state === 'leaving') {
        const active = await switchTo(r, 'active');
        if (!alive.current) return;
        if (!active) {
          setCancelFailed(true);
          // Held until the read answers, as after a failed switch.
          hold(true);
          onStale(wasLeaving.current);
          return;
        }
        rec.current = active;
      }
      hold(false);
      onCancel?.();
    } finally {
      cancelling.current = false;
    }
  };
  const cancelLine = cancelFailed && <StatusLine tone="danger">{t('saveFailed')}</StatusLine>;

  // Paused for the connection: it goes on by itself once the device is back online.
  useEffect(() => {
    if (phase !== 'paused' || why !== 'offline') return;
    const resume = () => { void run(); };
    window.addEventListener('online', resume, { once: true });
    return () => window.removeEventListener('online', resume);
  }, [phase, why, run]);

  const pausedTitle = phase === 'switchFailed' ? t(notesOnly ? 'move.notesSwitchFailed' : 'move.switchFailed')
    : why === 'offline' ? t('move.pausedOffline')
      : why === 'unopenable' ? (unopenable > 0 || !unopenableSettings ? t('move.unopenable', { count: unopenable }) : t('move.unopenableSettings'))
        : why === 'to' ? t(back ? 'back.pausedTo' : inNotes ? 'move.notesPausedTo' : 'move.pausedTo')
          : why === 'from' ? t(back ? 'back.pausedFrom' : inNotes ? 'move.notesPausedFrom' : 'move.pausedFrom')
            : why === 'closed' ? t('move.pausedClosed')
              : t('move.pausedStopped');

  if (phase === 'loading' || !counts) {
    if (phase !== 'paused') return <Spinner />;
    return (
      <div className="space-y-4">
        <section className="rounded-xl border border-divider bg-surface-2 p-4 space-y-3">
          <StatusLine tone="danger">{pausedTitle}</StatusLine>
          {cancelLine}
        </section>
        <div className="grid grid-cols-1 @sm:grid-cols-2 gap-2">
          {onCancel && <Button className="w-full justify-center" action="cancel" onClick={() => void cancel()} />}
          {why === 'closed' && <Button className="w-full justify-center" icon={<Key aria-hidden="true" />} onClick={onSecret}>{t('app.enterSecret')}</Button>}
          <Button className="w-full justify-center" variant="primary" icon={<ArrowsClockwise aria-hidden="true" />} onClick={() => { if (cancelling.current) return; setCancelFailed(false); setPhase('loading'); setListTick((n) => n + 1); }}>{t('move.tryNow')}</Button>
        </div>
      </div>
    );
  }
  const size = (n: number) => formatFileSize(n);
  /** The files' numbers show only where files move: not for S1, nor for a new setup with none on our storage. */
  const withFiles = !notesOnly && (back || !noFiles || counts.total > 0);
  const progress = (
    <div className="space-y-2">
      {withFiles && (
        <div className="space-y-1.5">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <p className="text-body font-medium text-pn tabular-nums">{t('move.progress', { done: counts.copied, total: counts.total })}</p>
            <p className={`${SETTINGS_HELP} tabular-nums`}>
              {t('move.progressBytes', { done: size(counts.copiedBytes), total: size(counts.totalBytes) })}
              {phase === 'running' && minutesLeft !== null && ` · ${t('move.left', { count: minutesLeft })}`}
            </p>
          </div>
          <ProgressBar value={counts.totalBytes > 0 ? counts.copiedBytes / counts.totalBytes : counts.total > 0 ? counts.copied / counts.total : 1} label={t(back ? 'back.title' : 'move.title')} />
        </div>
      )}
      {noteCounts && (
        <div className="space-y-1.5">
          <p className="text-body font-medium text-pn tabular-nums">{t('move.notesProgress', { done: noteCounts.copied, total: noteCounts.total })}</p>
          <ProgressBar value={noteCounts.total > 0 ? noteCounts.copied / noteCounts.total : 1} label={t('move.notesOfferTitle')} />
        </div>
      )}
    </div>
  );
  if (phase === 'offer' && notesOnly) {
    return (
      <div className="space-y-4">
        <section className="rounded-xl border border-divider bg-surface-2 p-4 space-y-3">
          <SectionEyebrow icon={ArrowsClockwise}>{t('move.notesOfferTitle')}</SectionEyebrow>
          <p className={`${SETTINGS_HELP} text-pretty`}>{t('move.notesBody')}</p>
          <ul className="space-y-1.5 text-small text-pn-soft list-disc ps-5 text-pretty">
            <li>{t('move.staysOnServer')}</li>
            <li>{t('move.weekLater')}</li>
            <li>{t('move.keepOpen')}</li>
          </ul>
        </section>
        <div className={`grid gap-2 ${onCancel ? 'grid-cols-2' : 'grid-cols-1'}`}>
          {onCancel && <Button className="w-full justify-center" action="cancel" onClick={() => void cancel()} />}
          <Button className="w-full justify-center" icon={<ArrowsClockwise aria-hidden="true" />} variant="primary" onClick={() => void run()}>{t('move.notesStart')}</Button>
        </div>
      </div>
    );
  }
  if (phase === 'offer' && back && fits) {
    /** A check: what it holds, and when it fails by how much against which limit (fig 13). */
    const row = (label: string, fit: Fit, limit: string, over: string) => (
      <div className="flex flex-wrap justify-between gap-x-4 gap-y-1 py-2">
        <dt className="text-pn">{label}</dt>
        <dd className={fit.fits ? 'text-pn-soft' : 'text-danger font-medium'}>{fit.fits ? limit : t(over, { size: size(fit.used - fit.limit), limit: size(fit.limit) })}</dd>
      </div>
    );
    return (
      <div className="space-y-4">
        <section className="rounded-xl border border-divider bg-surface-2 p-4 space-y-3">
          <SectionEyebrow icon={ArrowsClockwise}>{t('back.title')}</SectionEyebrow>
          {fits.fits
            ? <p className={`${SETTINGS_HELP} text-pretty`}>{t('back.body', { count: counts.total, size: size(counts.totalBytes) })}</p>
            : <Callout tone="warning" title={t('back.noFit')}>{t('back.noFitBody')}</Callout>}
          <dl className="divide-y divide-divider text-small">
            {row(t('back.files', { size: size(fits.files.used) }), fits.files, t('back.filesLimit', { size: size(fits.files.limit) }), 'back.overFiles')}
            {row(t('back.all', { size: size(fits.all.used) }), fits.all, t('back.allLimit', { size: size(fits.all.limit) }), 'back.overAll')}
            {row(t('back.largest', { size: size(fits.largest.used) }), fits.largest, t('back.largestLimit', { size: size(fits.largest.limit) }), 'back.overFile')}
            {fits.history && row(t('back.history', { size: size(fits.history.used) }), fits.history, t('back.historyLimit', { size: size(fits.history.limit) }), 'back.overHistory')}
          </dl>
          {cancelLine}
          {fits.fits ? (
            <ul className="space-y-1.5 text-small text-pn-soft list-disc ps-5 text-pretty">
              <li>{t('back.weekLater')}</li>
              <li>{t('back.forget')}</li>
              <li>{t('move.keepOpen')}</li>
            </ul>
          ) : <p className={SETTINGS_HELP}>{t('back.makeRoom')}</p>}
        </section>
        <div className={`grid gap-2 ${onCancel && fits.fits ? 'grid-cols-2' : 'grid-cols-1'}`}>
          {onCancel && <Button className="w-full justify-center" action="cancel" onClick={() => void cancel()} />}
          {fits.fits && <Button className="w-full justify-center" icon={<ArrowsClockwise aria-hidden="true" />} variant="primary" onClick={() => void run()}>{t('back.start')}</Button>}
        </div>
      </div>
    );
  }
  if (phase === 'offer') {
    return (
      <div className="space-y-4">
        <section className="rounded-xl border border-divider bg-surface-2 p-4 space-y-3">
          <SectionEyebrow icon={ArrowsClockwise}>{t('move.title')}</SectionEyebrow>
          <p className="text-body font-medium text-pn">{t('move.count', { count: counts.total, size: size(counts.totalBytes) })}</p>
          <ul className="space-y-1.5 text-small text-pn-soft list-disc ps-5 text-pretty">
            <li>{t('move.asIs')}</li>
            <li>{t('move.notesWith')}</li>
            <li>{t('move.staysOnServer')}</li>
            <li>{t('move.switchesWhen')}</li>
            <li>{t('move.weekLater')}</li>
            <li>{t('move.keepOpen')}</li>
          </ul>
        </section>
        <div className={`grid gap-2 ${onBack ? 'grid-cols-2' : 'grid-cols-1'}`}>
          {onBack && <Button className="w-full justify-center" action="back" onClick={onBack} />}
          <Button className="w-full justify-center" icon={<ArrowsClockwise aria-hidden="true" />} variant="primary" onClick={() => void run()}>{t('move.start')}</Button>
        </div>
      </div>
    );
  }
  if (phase === 'running') {
    return (
      <div className="space-y-4">
        <section className="rounded-xl border border-divider bg-surface-2 p-4 space-y-3">
          <SectionEyebrow icon={ArrowsClockwise}>{t(back ? 'back.title' : notesOnly ? 'move.notesOfferTitle' : 'move.title')}</SectionEyebrow>
          {progress}
          {withFiles && <dl className="divide-y divide-divider text-small">
            {([[t('move.copied'), counts.copied], [t('move.copying'), counts.copying], [t('move.queued'), Math.max(0, counts.total - counts.copied - counts.copying)]] as const).map(([k, v]) => (
              <div key={k} className="flex justify-between gap-4 py-1.5">
                <dt className="text-pn-soft">{k}</dt>
                <dd className="text-pn font-medium tabular-nums">{v}</dd>
              </div>
            ))}
          </dl>}
          <p className={`${SETTINGS_HELP} text-pretty`}>{t(back ? 'back.nothingYet' : notesOnly ? 'move.notesNothingYet' : 'move.nothingYet')}</p>
        </section>
        <Button className="w-full justify-center" icon={<PauseCircle aria-hidden="true" />} onClick={() => { stop.current = true; }}>{t('move.pause')}</Button>
      </div>
    );
  }
  if (phase === 'paused' || phase === 'switchFailed') {
    const hasSecondary = Boolean(onCancel) || (Boolean(onBack) && phase === 'paused' && why === 'unopenable' && !copyBegan.current) || (phase === 'paused' && why === 'closed');
    return (
      <div className="space-y-4">
        <section className="rounded-xl border border-divider bg-surface-2 p-4 space-y-3">
          {progress}
          <StatusLine tone={phase === 'switchFailed' || why === 'unopenable' ? 'danger' : undefined}>{pausedTitle}</StatusLine>
          {/* D8: notes and the settings together. Alone, the settings are the title above. */}
          {phase === 'paused' && why === 'unopenable' && unopenable > 0 && unopenableSettings && <StatusLine tone="danger">{t('move.unopenableSettings')}</StatusLine>}
          {phase === 'paused' && <p className={`${SETTINGS_HELP} text-pretty`}>{t(why === 'unopenable' ? 'move.unopenableBody' : why === 'offline' ? 'move.pausedOfflineBody' : inNotes ? 'move.notesPausedBody' : 'move.pausedBody')}</p>}
          {cancelLine}
        </section>
        <div className={`grid gap-2 ${hasSecondary ? 'grid-cols-2' : 'grid-cols-1'}`}>
          {onCancel && <Button className="w-full justify-center" action="cancel" onClick={() => void cancel()} />}
          {/* D8 stopped a new setup before anything was copied: fig 6's Back still undoes the save. */}
          {onBack && phase === 'paused' && why === 'unopenable' && !copyBegan.current && <Button className="w-full justify-center" action="back" onClick={onBack} />}
          {phase === 'paused' && why === 'closed' && <Button className="w-full justify-center" icon={<Key aria-hidden="true" />} onClick={onSecret}>{t('app.enterSecret')}</Button>}
          <Button className="w-full justify-center" variant="primary" icon={<ArrowsClockwise aria-hidden="true" />} onClick={() => void run()}>{t('move.tryNow')}</Button>
        </div>
      </div>
    );
  }
  const retire = formatInstant(new Date(Date.now() + RETIRE_WEEK_MS), 'date');
  if (!withFiles) {
    return (
      <div className="space-y-4">
        <Callout tone="success" title={t('move.notesDoneTitle')}>{t('move.notesDone')}</Callout>
        <section className="rounded-xl border border-divider bg-surface-2 p-4">
          <ul className="space-y-1.5 text-small text-pn-soft list-disc ps-5 text-pretty">
            {/* A new setup that had no file to move: where new ones go from now on. */}
            {!notesOnly && <li>{t('move.doneNew')}</li>}
            <li>{t('move.notesDoneRetire', { date: retire })}</li>
            <li>{t('move.doneDevices')}</li>
          </ul>
        </section>
        <Button className="w-full justify-center" action="done" variant="primary" onClick={() => { hold(false); onDone(); }} />
      </div>
    );
  }
  return (
    <div className="space-y-4">
      <Callout tone="success" title={t(back ? 'back.doneTitle' : 'move.doneTitle')}>
        {t('move.doneCount', { count: counts.total, size: size(counts.totalBytes) })}
      </Callout>
      <section className="rounded-xl border border-divider bg-surface-2 p-4">
        <ul className="space-y-1.5 text-small text-pn-soft list-disc ps-5 text-pretty">
          <li>{t(back ? 'back.doneNew' : 'move.doneNew')}</li>
          {!back && <li>{t('move.notesDone')}</li>}
          {/* One line for the removal date: the notes moved with the files, and notesDoneRetire covers all our copies. */}
          <li>{back ? t('back.doneRetire', { date: retire }) : t('move.notesDoneRetire', { date: retire })}</li>
          {!back && <li>{t('move.doneDevices')}</li>}
        </ul>
      </section>
      <Button className="w-full justify-center" action="done" variant="primary" onClick={() => { hold(false); onDone(); }} />
    </div>
  );
}

/**
 * "Check my storage" (fig 11; ownStorageCheck.ts): the names the notes refer
 * to against the storage's listing, sizes where this device knows them, and
 * what it can upload again. Nothing is downloaded. For an account whose
 * notes are in the storage (step 3) the stored note versions are checked
 * too (8.11), and those this device holds can be put back.
 */
/**
 * What Put back answered: how many went back, how many were already in the
 * storage, how many could not; or that it stopped before the end (a throw),
 * when nothing says how many went.
 */
type NotesPutBack = { state: 'running' } | { state: 'done'; uploaded: number; skipped: number; failed: number } | { state: 'stopped' };
function CheckPanel({ account, loaded }: { account: string; loaded: LoadedRecord }) {
  const { t } = useTranslation(['ownStorage', 'common']);
  const { auth, supabase } = useAuth();
  const [result, setResult] = useState<StorageCheck | 'running' | 'failed' | null>(null);
  const [notes, setNotes] = useState<NotesStorageCheck | 'failed' | null>(null);
  const [putBack, setPutBack] = useState<NotesPutBack | null>(null);
  const [uploaded, setUploaded] = useState(false);
  const [uploading, setUploading] = useState<boolean | 'failed'>(false);
  const alive = useRef(true);
  // Each check and each Done starts a generation: what an older one answers later changes nothing.
  const generation = useRef(0);
  // The account this panel shows, as the app holds it now. A sign-out or another account unmounts the tab
  // (it reads its record again), which `alive` covers; the account half holds if a later change keeps it mounted.
  const current = useRef(auth);
  current.current = auth;
  const stillHere = (gen: number) =>
    alive.current && generation.current === gen && current.current?.status === 'authenticated' && current.current.pubkey === account;
  // Set again on each mount: StrictMode mounts twice, and the first unmount must not silence the second.
  useEffect(() => {
    alive.current = true;
    return () => { alive.current = false; };
  }, []);

  /** The account's store as it stands now, or null when it does not open or its code does not load. */
  const bucketNow = async () => {
    const choice = await bucketFor(account, loaded.record).catch(() => null);
    return choice?.use === 'bucket' ? choice : null;
  };

  const run = async () => {
    const gen = ++generation.current;
    setResult('running');
    setPutBack(null);
    setUploaded(false);
    setUploading(false);
    // A chunk that does not load is a check that did not run, never one that runs for good.
    const bucket = await bucketNow();
    const check = bucket ? await import('./ownStorageCheck').catch(() => null) : null;
    const found = bucket && check ? await check.checkStorage(bucket.backend).catch(() => null) : null;
    // Step 3: the stored note versions, only for an account whose notes are in the storage.
    const notesFound = bucket && check && found && loaded.record.notes === 'storage'
      ? (await check.checkNotesStorage(supabase, account, bucket.objects).catch(() => null)) ?? ('failed' as const)
      : null;
    if (!stillHere(gen)) return;
    setResult(found ?? 'failed');
    // Set on every answer, so a check never shows what an earlier one found.
    setNotes(found && notesFound ? notesFound : null);
  };

  const putNotesBack = async (missing: NotesStorageCheck['missingHere']) => {
    const gen = generation.current;
    const now = current.current;
    const key = now?.status === 'authenticated' ? now.encryptionKey : null;
    if (!key || !stillHere(gen)) return;
    setPutBack({ state: 'running' });
    // The store as it stands now: the record or this device's secret may have changed since the check.
    const bucket = await bucketNow();
    const answer = bucket
      ? await import('./ownStorageCheck').then((m) => m.reuploadMissingNotes(supabase, account, key, bucket.objects, missing)).catch(() => null)
      : null;
    if (!stillHere(gen)) return;
    setPutBack(answer ? { state: 'done', ...answer } : { state: 'stopped' });
  };
  const puttingBack = putBack?.state === 'running';

  if (result === null || result === 'running') {
    return <Button className="w-full justify-center" icon={<CheckCircle aria-hidden="true" />} disabled={result === 'running'} onClick={() => void run()}>{t('check.open')}</Button>;
  }
  if (result === 'failed') {
    return (
      <div className="col-span-full space-y-2">
        <StatusLine tone="danger">{t('check.failed')}</StatusLine>
        <Button className="w-full justify-center" icon={<CheckCircle aria-hidden="true" />} onClick={() => void run()}>{t('check.open')}</Button>
      </div>
    );
  }
  const missing = result.missingHere.length + result.missingElsewhere;
  return (
    <div className="col-span-full space-y-2 rounded-lg border border-divider bg-track/40 p-3" aria-live="polite">
      <p className="text-body font-medium text-pn">{t('check.open')}</p>
      <ul className={`${SETTINGS_HELP} space-y-1`}>
        <li>{t('check.expected', { count: result.expected, found: result.found })}</li>
        <li>{result.sizesWrong > 0 ? t('check.sizesWrong', { count: result.sizesWrong }) : t('check.sizesMatch')}</li>
        <li>{result.leftOver > 0 ? t('check.leftOver', { count: result.leftOver }) : t('check.nothingLeft')}</li>
      </ul>
      {missing > 0 && (
        <Callout tone="warning" title={t('check.missing', { count: missing })}>
          {result.missingHere.length > 0 && <span className="block">{t('check.here', { count: result.missingHere.length })}</span>}
          {result.missingElsewhere > 0 && <span className="block">{t('check.elsewhere', { count: result.missingElsewhere })}</span>}
        </Callout>
      )}
      {result.missingHere.length > 0 && !uploaded && (
        <Button icon={<ArrowsClockwise aria-hidden="true" />} variant="primary" disabled={uploading === true} onClick={() => {
          setUploading(true);
          void import('./ownStorageCheck').then((m) => m.uploadAgain(result.missingHere)).then(
            () => { if (alive.current) { setUploading(false); setUploaded(true); } },
            () => { if (alive.current) setUploading('failed'); },
          );
        }}>{t('check.upload', { count: result.missingHere.length })}</Button>
      )}
      {uploading === 'failed' && <StatusLine tone="danger">{t('check.uploadFailed')}</StatusLine>}
      {uploaded && <StatusLine tone="success">{t('check.uploaded')}</StatusLine>}
      {notes === 'failed' && <StatusLine tone="danger">{t('check.notesFailed')}</StatusLine>}
      {notes && notes !== 'failed' && (() => {
        // This device puts back what it holds, missing or at another size; the rest only another device can.
        const here = [...notes.missingHere, ...notes.sizesWrongHere];
        const elsewhere = notes.missingElsewhere + Math.max(0, notes.sizesWrong - notes.sizesWrongHere.length);
        const missingNotes = here.length + elsewhere;
        // After a put back that did not finish cleanly the next step is a fresh check: the old list still names what
        // went up, and only a new check says what is still missing.
        const unfinished = putBack?.state === 'stopped' || (putBack?.state === 'done' && putBack.failed > 0);
        return (
          <>
            <ul className={`${SETTINGS_HELP} space-y-1`}>
              <li>{t('check.notesExpected', { count: notes.expected, found: notes.found })}</li>
              <li>{notes.sizesWrong > 0 ? t('check.notesSizesWrong', { count: notes.sizesWrong }) : t('check.sizesMatch')}</li>
              {notes.leftOver > 0 && <li>{t('check.notesLeftOver', { count: notes.leftOver })}</li>}
            </ul>
            {missingNotes > 0 && (
              <Callout tone="warning" title={t('check.notesMissing', { count: missingNotes })}>
                {here.length > 0 && <span className="block">{t('check.notesHere', { count: here.length })}</span>}
                {elsewhere > 0 && <span className="block">{t('check.elsewhere', { count: elsewhere })}</span>}
              </Callout>
            )}
            {here.length > 0 && (putBack === null || puttingBack) && (
              <Button icon={<ArrowsClockwise aria-hidden="true" />} variant="primary" disabled={puttingBack} onClick={() => void putNotesBack(here)}>
                {t('check.notesPutBack', { count: here.length })}
              </Button>
            )}
            {unfinished && <Button icon={<CheckCircle aria-hidden="true" />} onClick={() => void run()}>{t('check.open')}</Button>}
            {putBack?.state === 'done' && putBack.uploaded > 0 && <StatusLine tone="success">{t('check.notesPutBackDone', { count: putBack.uploaded })}</StatusLine>}
            {putBack?.state === 'done' && putBack.skipped > 0 && <StatusLine>{t('check.notesAlreadyThere', { count: putBack.skipped })}</StatusLine>}
            {putBack?.state === 'done' && putBack.failed > 0 && <StatusLine tone="danger">{t('check.notesPutBackFailed', { count: putBack.failed })}</StatusLine>}
            {putBack?.state === 'stopped' && <StatusLine tone="danger">{t('check.notesPutBackStopped')}</StatusLine>}
          </>
        );
      })()}
      {putBack === null && <p className={SETTINGS_HELP}>{t('check.noDownload')}</p>}
      <Button action="done" disabled={puttingBack} onClick={() => { generation.current++; setResult(null); }} />
    </div>
  );
}
