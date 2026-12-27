import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ConfirmModal } from '../ConfirmModal';
import { ArrowsClockwise, Key, PauseCircle } from '../icons';
import { Button, ButtonRow, Callout, ProgressBar, SectionEyebrow, Spinner, StatusLine } from '../ui';
import { SETTINGS_HELP } from '../settingsUI';
import { fetchQuotaUsage, recalculateQuota } from '../devices';
import { db } from '../db';
import { formatInstant } from '../intlFormat';
import type { LoadedRecord, RecordState } from '../ownStorageRecord';
import { bucketFor } from '../ownStorageUse';
import { FILE_SIZE_LIMIT_PRO_APP, formatFileSize } from '../attachmentValidation';
import type { Fit, MoveCounts, MoveStop } from '../ownStorageMove';
import type { NotesMoveCounts } from '../ownStorageNotesMove';
import type { SupabaseClient } from '@notes/shared';
import { CLOSED_OBJECTS, moveSessionEnded, RETIRE_WEEK_MS, SEALED_EXTRA } from './shared';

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
export function MovePanel({ direction, notesOnly = false, account, supabase, encryptionKey, isPro, loaded, switchTo, hold, onDone, onStale, onSecret, onCancel, onAbort, onBack }: {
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
  /** Abort a new setup's move-in (reverts any partial server state, removes the `moving` record and device pin). */
  onAbort?: (r: LoadedRecord) => Promise<'ok' | 'moved' | 'failed'>;
  /** Fig 6's Back on the move's offer, before anything moved: the save undone. */
  onBack?: () => void;
}) {
  const { t } = useTranslation(['ownStorage', 'common']);
  const back = direction === 'back';
  const [counts, setCounts] = useState<MoveCounts | null>(null);
  const [fits, setFits] = useState<{ files: Fit; all: Fit; largest: Fit; history?: Fit; fits: boolean } | null>(null);
  const [phase, setPhase] = useState<'loading' | 'offer' | 'running' | 'paused' | 'switchFailed' | 'done'>('loading');
  const [why, setWhy] = useState<MoveStop | 'closed' | 'unopenable' | null>(null);
  /** Short, safe storage status/code for the paused screen when a transfer fails. */
  const [failCode, setFailCode] = useState<string | null>(null);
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
  /** The plan, as the first look reads it: a change of it later (an auth refresh) must not offer a running move again. */
  const plan = useRef(isPro);
  plan.current = isPro;
  /** One run at a time: a Try now in the same turn as going back online starts none twice. */
  const running = useRef(false);
  /** A Cancel whose switch back or revert did not save, and one on its way. */
  const [cancelFailed, setCancelFailed] = useState(false);
  const [cancellingUi, setCancellingUi] = useState(false);
  const [stopping, setStopping] = useState<'pause' | 'cancel' | null>(null);
  const [askingCancel, setAskingCancel] = useState(false);
  const cancelling = useRef(false);
  const wantCancel = useRef(false);
  const cancelRef = useRef<() => Promise<void>>(async () => {});

  const pause = (w: MoveStop | 'closed' | 'unopenable', rows = 0, settingsToo = false, code?: string) => {
    setPhase('paused');
    setWhy(w);
    setFailCode(code ?? null);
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
      const [{ ourBlobBackend }, { listAll, fitsBack }] = await Promise.all([import('../blobStore'), import('../ownStorageMove')]);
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
        const { storedBackSizing } = await import('../ownStorageNotesMove');
        const sizing = await storedBackSizing(supabase, account, choice.objects).catch(() => null);
        if (!alive.current) return;
        if (!sizing || sizing.missingNotes > 0) return pause('from');
        notesBytes = usage.totalBytes + sizing.notesBytes;
        historyBytes = sizing.historyBytes;
      }
      setCounts({ total: theirs.length, totalBytes: theirs.reduce((n, e) => n + e.size, 0), copied: 0, copiedBytes: 0, copying: 0 });
      const { transferFit } = await import('../ownStorageMoveFiles');
      const transfer = await transferFit(choice.backend, ours, theirs, inOurs).catch(() => null);
      if (!alive.current) return;
      if (transfer === null) return pause('from');
      setFits(fitsBack(theirs, inOurs, waiting, {
        transfer,
        notesBytes,
        ...(historyBytes !== undefined ? { historyBytes } : {}),
        // As our storage counts a file: sealed. The listing's sizes are too.
        maxFileBytes: FILE_SIZE_LIMIT_PRO_APP + SEALED_EXTRA,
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
    const ended = moveSessionEnded(account, encryptionKey);
    running.current = true;
    let finished = false;
    try {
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
      wantCancel.current = false;
      setStopping(null);
      setCancelFailed(false);
      setFailCode(null);
      hold(true);
      setPhase('running');
      setWhy(null);
      setMinutesLeft(null);
      setNoteCounts(null);
      setInNotes(false);
      const choice = await bucketFor(account, r.record);
      if (!alive.current) return;
      if (choice.use !== 'bucket') return pause('closed');
      const stopped = () => stop.current || !alive.current || ended();
      const notesDeps = { supabase, pubkey: account, encryptionKey, objects: choice.objects };
      if (!back) {
        // D8: before the first copy, of a file too. A row this device cannot open would never come back, so nothing starts.
        const { unopenableForMoveIn } = await import('../ownStorageNotesMove');
        const rows = await unopenableForMoveIn({ ...notesDeps, stopped }).catch(() => null);
        if (!alive.current) return;
        if (rows === null) {
          // No count is no move: the notes' own line, since it is their read that failed.
          setInNotes(true);
          return pause(stop.current ? 'stopped' : 'from');
        }
        if (rows.count > 0 || rows.settings) return pause('unopenable', rows.count, rows.settings);
      }
      const [{ ourBlobBackend }, { moveRun }] = await Promise.all([import('../blobStore'), import('../ownStorageMove')]);
      const ours = ourBlobBackend(supabase, account);
      const [from, to] = back ? [choice.backend, ours] : [ours, choice.backend];
      // Back: a name our store lists is our good copy and stays, at any size the storage lists (ownStorageMove.ts).
      const keep = { replace: !back, sessionEnded: ended };
      copyBegan.current = true;
      // The move back has a state of its own while it copies: no device retires our copies meanwhile (4.5).
      if (back && r.record.state === 'active') {
        if (stopped()) return pause('stopped');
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
        if (stopped()) return pause('stopped');
        const end = await moveRun(from, to, onCounts, stopped, keep);
        if (!alive.current) return;
        setCounts(end.counts);
        if (!end.done) return pause(end.why, 0, false, end.code);
        if (back && r.record.notes === 'storage') {
          if (stopped()) return pause('stopped');
          const { moveNotesBackRun } = await import('../ownStorageNotesMove');
          const notesEnd = await moveNotesBackRun({
            supabase,
            pubkey: account,
            encryptionKey,
            objects: choice.objects,
            stopped,
          });
          if (!alive.current) return;
          if (!notesEnd.done) return pause(notesEnd.why, 0, false, notesEnd.why === 'unopenable' ? undefined : notesEnd.code);
        }
      }
      if (!back) {
        if (stopped()) return pause('stopped');
        // Step 3: the notes, their history and the settings, after the files. Until the save below every device
        // still saves to our server (the record is `moving`, or `active` with no notes yet, D1), so an edit made
        // meanwhile wins: its row moved on, the flip is refused, and the run takes that note again.
        const { moveNotesInRun } = await import('../ownStorageNotesMove');
        setInNotes(true);
        const notesEnd = await moveNotesInRun({ ...notesDeps, stopped, onCounts: (c) => { if (alive.current) setNoteCounts(c); } });
        if (!alive.current) return;
        setNoteCounts(notesEnd.counts);
        if (!notesEnd.done) return notesEnd.why === 'unopenable' ? pause('unopenable', notesEnd.count, notesEnd.settings === true) : pause(notesEnd.why, 0, false, notesEnd.code);
      }
      if (stopped()) return pause('stopped');
      // Only here, after a notes run that found no row left: the one save that sends every device to the storage.
      const switched = back ? await switchTo(r, 'left') : await switchTo(r, 'active', 'storage');
      if (!alive.current) return;
      if (!switched) return switchFailed();
      rec.current = switched;
      if (!back) {
        // D2: the week our copies stay starts at this save, at the row it wrote.
        const { startNotesCopyWeek, moveNotesInRun } = await import('../ownStorageNotesMove');
        await startNotesCopyWeek(supabase, account, switched.nonce).catch(() => undefined);
        // What reached our storage or our server between the last runs and the switch: one more run of each copies only that
        // (a note saved in between is a row of today, which the storage's readers still read from us until it is in).
        if (!notesOnly) await moveRun(from, to, () => {}, () => !alive.current || ended(), keep).catch(() => null);
        await moveNotesInRun({ ...notesDeps, stopped: () => !alive.current || ended() }).catch(() => null);
        if (!alive.current) return;
        finished = true;
        setAskingCancel(false);
        setPhase('done');
        return;
      }
      // What reached the store being left between the last listing and the switch: one more run copies only that.
      await moveRun(from, to, () => {}, () => !alive.current || ended(), keep).catch(() => null);
      if (r.record.notes === 'storage') {
        const { moveNotesBackRun } = await import('../ownStorageNotesMove');
        await moveNotesBackRun({
          supabase,
          pubkey: account,
          encryptionKey,
          objects: choice.objects,
          stopped: () => !alive.current || ended(),
        }).catch(() => null);
      }
      // The files and notes are ours again: our server counts the account's usage anew.
      void recalculateQuota(supabase).catch(() => false);
      if (!alive.current) return;
      finished = true;
      setAskingCancel(false);
      setPhase('done');
    } finally {
      running.current = false;
      if (alive.current) setStopping(null);
      if (wantCancel.current && alive.current) {
        wantCancel.current = false;
        if (!finished) void cancelRef.current();
      }
    }
  }, [account, back, notesOnly, encryptionKey, supabase, switchTo, hold, onStale]);
  runRef.current = run;

  /**
   * Cancel: a move back that began copying turns `active` again; an S1 notes
   * move reverts any flipped/split server rows; a new setup's move-in aborts
   * via `onAbort` (reverts partial server state, removes the `moving` record
   * and device pin). A cancel that cannot save leaves this screen and says so.
   */
  const cancel = async () => {
    if (cancelling.current || running.current) return;
    const ended = moveSessionEnded(account, encryptionKey);
    cancelling.current = true;
    setCancellingUi(true);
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
      } else if (notesOnly && copyBegan.current) {
        const choice = await bucketFor(account, r.record).catch(() => ({ use: 'closed' as const, why: 'no-answer' as const }));
        const { moveNotesBackRun } = await import('../ownStorageNotesMove');
        const backRes = await moveNotesBackRun({
          supabase,
          pubkey: account,
          encryptionKey,
          stopped: () => !alive.current || ended(),
          objects: choice.use === 'bucket' ? choice.objects : CLOSED_OBJECTS,
        }).catch(() => null);
        if (!alive.current) return;
        if (!backRes?.done || ended()) {
          setCancelFailed(true);
          return;
        }
      } else if (onAbort) {
        const res = await onAbort(r);
        if (!alive.current) return;
        if (res === 'failed') {
          setCancelFailed(true);
          return;
        }
        if (res === 'moved') {
          hold(true);
          onStale(false);
          return;
        }
        hold(false);
        return;
      }
      hold(false);
      onCancel?.();
    } finally {
      cancelling.current = false;
      if (alive.current) setCancellingUi(false);
    }
  };
  cancelRef.current = cancel;
  const canCancel = Boolean(onCancel || onAbort);
  const stopAndCancel = () => {
    if (running.current) {
      stop.current = true;
      wantCancel.current = true;
      setStopping('cancel');
      return;
    }
    void cancel();
  };
  const requestCancel = () => {
    if (cancelling.current || stopping === 'cancel') return;
    if (onAbort) {
      setAskingCancel(true);
      return;
    }
    stopAndCancel();
  };
  const confirmAbort = () => {
    setAskingCancel(false);
    stopAndCancel();
  };
  const cancelModal = askingCancel && (
    <ConfirmModal
      title={t('move.cancelTitle')}
      confirmLabel={t('move.cancelConfirm')}
      cancelLabel={t('move.keepMoving')}
      variant="warning"
      onConfirm={confirmAbort}
      onClose={() => setAskingCancel(false)}
    >
      {t('move.cancelBody')}
    </ConfirmModal>
  );
  const cancelBusy = cancellingUi || stopping === 'cancel';
  const cancelLine = cancelFailed && <StatusLine tone="danger">{t('saveFailed')}</StatusLine>;

  // Paused for the connection: it goes on by itself once the device is back online.
  useEffect(() => {
    if (phase !== 'paused' || why !== 'offline' || askingCancel || cancellingUi) return;
    const resume = () => { void run(); };
    window.addEventListener('online', resume, { once: true });
    return () => window.removeEventListener('online', resume);
  }, [phase, why, askingCancel, cancellingUi, run]);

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
        <ButtonRow>
          {canCancel && <Button action="cancel" disabled={cancelBusy} onClick={requestCancel}>{cancelBusy ? t('move.canceling') : undefined}</Button>}
          {why === 'closed' && <Button icon={<Key aria-hidden="true" />} disabled={cancelBusy} onClick={onSecret}>{t('app.enterSecret')}</Button>}
          <Button variant="primary" icon={<ArrowsClockwise aria-hidden="true" />} disabled={cancelBusy} onClick={() => { if (cancelling.current) return; setCancelFailed(false); setFailCode(null); setPhase('loading'); setListTick((n) => n + 1); }}>{t('move.tryNow')}</Button>
        </ButtonRow>
        {cancelModal}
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
        <ButtonRow>
          {onCancel && <Button className="w-full justify-center" action="cancel" onClick={() => void cancel()} />}
          <Button className="w-full justify-center" icon={<ArrowsClockwise aria-hidden="true" />} variant="primary" onClick={() => void run()}>{t('move.notesStart')}</Button>
        </ButtonRow>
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
        <ButtonRow>
          {onCancel && <Button className="w-full justify-center" action="cancel" onClick={() => void cancel()} />}
          {fits.fits && <Button className="w-full justify-center" icon={<ArrowsClockwise aria-hidden="true" />} variant="primary" onClick={() => void run()}>{t('back.start')}</Button>}
        </ButtonRow>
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
        <ButtonRow>
          {onBack && <Button className="w-full justify-center" action="back" onClick={onBack} />}
          <Button className="w-full justify-center" icon={<ArrowsClockwise aria-hidden="true" />} variant="primary" onClick={() => void run()}>{t('move.start')}</Button>
        </ButtonRow>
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
        <ButtonRow>
          {canCancel && (
            <Button className="w-full justify-center" action="cancel" disabled={stopping !== null || cancellingUi} onClick={requestCancel}>
              {stopping === 'cancel' ? t('move.canceling') : undefined}
            </Button>
          )}
          <Button className="w-full justify-center" icon={<PauseCircle aria-hidden="true" />} disabled={stopping !== null || cancellingUi} onClick={() => { stop.current = true; setStopping('pause'); }}>
            {stopping === 'pause' ? t('move.pausing') : t('move.pause')}
          </Button>
        </ButtonRow>
        {cancelModal}
      </div>
    );
  }
  if (phase === 'paused' || phase === 'switchFailed') {
    const showBack = Boolean(onBack && phase === 'paused' && why === 'unopenable' && !copyBegan.current);
    return (
      <div className="space-y-4">
        <section className="rounded-xl border border-divider bg-surface-2 p-4 space-y-3">
          {progress}
          <StatusLine tone={phase === 'switchFailed' || why === 'unopenable' ? 'danger' : undefined}>{pausedTitle}</StatusLine>
          {/* D8: notes and the settings together. Alone, the settings are the title above. */}
          {phase === 'paused' && why === 'unopenable' && unopenable > 0 && unopenableSettings && <StatusLine tone="danger">{t('move.unopenableSettings')}</StatusLine>}
          {phase === 'paused' && failCode && <p className={`${SETTINGS_HELP} text-pretty`}>{t('test.messages.other', { code: failCode })}</p>}
          {phase === 'paused' && <p className={`${SETTINGS_HELP} text-pretty`}>{t(why === 'unopenable' ? 'move.unopenableBody' : why === 'offline' ? 'move.pausedOfflineBody' : inNotes ? 'move.notesPausedBody' : 'move.pausedBody')}</p>}
          {cancelLine}
        </section>
        <ButtonRow>
          {/* D8 stopped a new setup before anything was copied: fig 6's Back still undoes the save. */}
          {showBack ? (
            <Button className="w-full justify-center" action="back" disabled={cancelBusy} onClick={onBack} />
          ) : canCancel ? (
            <Button className="w-full justify-center" action="cancel" disabled={cancelBusy} onClick={requestCancel}>
              {cancelBusy ? t('move.canceling') : undefined}
            </Button>
          ) : null}
          {phase === 'paused' && why === 'closed' && <Button className="w-full justify-center" icon={<Key aria-hidden="true" />} disabled={cancelBusy} onClick={onSecret}>{t('app.enterSecret')}</Button>}
          <Button className="w-full justify-center" variant="primary" icon={<ArrowsClockwise aria-hidden="true" />} disabled={cancelBusy} onClick={() => void run()}>{t('move.tryNow')}</Button>
        </ButtonRow>
        {cancelModal}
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
