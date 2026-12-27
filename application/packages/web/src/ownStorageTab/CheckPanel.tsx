import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ArrowsClockwise, CheckCircle } from '../icons';
import { Button, Callout, StatusLine } from '../ui';
import { SETTINGS_HELP } from '../settingsUI';
import { useAuth } from '../auth';
import { readRecordRow, type LoadedRecord } from '../ownStorageRecord';
import { bucketFor, storageStillCurrent } from '../ownStorageUse';
import type { NotesStorageCheck, StorageCheck } from '../ownStorageCheck';

/**
 * What Put back answered: how many went back, how many were already in the
 * storage, how many could not; or that it stopped before the end (a throw),
 * when nothing says how many went.
 */
type NotesPutBack = { state: 'running' } | { state: 'done'; uploaded: number; skipped: number; failed: number } | { state: 'stopped' };
/**
 * "Check my storage" (fig 11; ownStorageCheck.ts): the names the notes refer
 * to against the storage's listing, sizes where known, and what this device
 * can upload again. Nothing is downloaded. With notes in the storage (step 3)
 * their stored versions are checked too (8.11) and can be put back.
 */
export function CheckPanel({ account, loaded }: { account: string; loaded: LoadedRecord }) {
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
    const check = bucket ? await import('../ownStorageCheck').catch(() => null) : null;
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
    const currentChoice = storageStillCurrent(account);
    const stopped = () => !stillHere(gen) || current.current?.status !== 'authenticated' ||
      current.current.encryptionKey !== key || !currentChoice();
    const same = async () => !stopped() && (await readRecordRow(supabase, account).catch(() => null))?.nonce === loaded.nonce && !stopped();
    const bucket = await same() ? await bucketNow() : null;
    const answer = bucket && !stopped()
      ? await import('../ownStorageCheck').then((m) => m.reuploadMissingNotes(supabase, account, key, bucket.objects, missing, { stopped, same, nonce: loaded.nonce })).catch(() => null)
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
          void import('../ownStorageCheck').then((m) => m.uploadAgain(result.missingHere)).then(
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
