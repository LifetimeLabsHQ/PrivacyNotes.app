import { useEffect, useState, useSyncExternalStore } from 'react';
import { Trans, useTranslation } from 'react-i18next';
import { useAuth } from '../auth';
import { NO_TEXT_ASSIST } from '../formFields';
import { countLocalNotes, getDmsWipe, subscribeDmsWipe } from '../dms';
import { Download, Hourglass } from '../icons';
import { formatInstant } from '../intlFormat';
import { describeOnlyHere, useOnlyOnThisDevice } from '../neverBackedUp';
import { Button, Callout, Modal, ModalFooter, Spinner, StatusLine, TextField } from '../ui';

/**
 * The answer a device owes after the dead man's switch wiped its account on
 * the server (dms.ts holds every server write until then). Two separate
 * buttons: a backup never deletes anything, because a cancelled save
 * resolves like a finished one. The delete is the Danger zone's door: it
 * names what exists only on this device and asks for the typed word, then
 * runs the same local wipe, and the reload signs in to the empty account.
 *
 * No close X and no Escape: it must be answered. Hidden while an export runs
 * so its progress window is on top; on the base layer, so a PIN prompt the
 * backup opens for a locked note stacks above it.
 *
 * Own storage step 3, a developer build only (docs/contrib/own-storage.md 8.2,
 * S10): the first device that sees the wipe empties the account's own storage
 * "at once ... Then it asks about its own copy". So the dialog asks the file
 * layer's chooser first (ownStorageUse.ts, `emptyingAfterWipe`) and waits for
 * that emptying: while it runs it says so and offers neither button; once it
 * is done it asks as before; when a pass left something it says the storage
 * still holds encrypted content, and offers Try again beside the two buttons.
 * A device with nothing to empty is asked as before, at once.
 * Spec: docs/internal/specs/dead-mans-switch.md (section 6, the dialog)
 */
/** S10's emptying as the chooser says it (ownStorageUse.ts, `StorageEmptying`). */
type Emptying = { phase: 'running' | 'left' | 'done'; left: number | null };

export function DmsReturnModal({ onBackup, hidden }: { onBackup: () => void; hidden: boolean }) {
  const { t } = useTranslation('notesChrome');
  const { auth, supabase } = useAuth();
  const wipe = useSyncExternalStore(subscribeDmsWipe, getDmsWipe, () => null);
  const [count, setCount] = useState<number | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [typed, setTyped] = useState('');
  const [busy, setBusy] = useState(false);
  const atStake = useOnlyOnThisDevice(confirming && !busy);
  /** S10: `asking` until the chooser said whether this device has a storage to empty; null when it has none (a release build never asks). */
  const [emptying, setEmptying] = useState<'asking' | Emptying | null>('asking');
  // Only for the account that is signed in: a hold found for another one is never answered here (below).
  const wipedAccount = wipe && auth.status === 'authenticated' && wipe.pubkey === auth.pubkey ? wipe.pubkey : null;

  useEffect(() => {
    if (!wipe) return;
    let cancelled = false;
    void countLocalNotes().then((n) => { if (!cancelled) setCount(n); });
    return () => { cancelled = true; };
  }, [wipe]);

  useEffect(() => {
    if (!wipedAccount) return;
    let gone = false;
    let off: (() => void) | undefined;
    setEmptying('asking');
    void import('../ownStorageUse').then(async (m) => {
      if (gone) return;
      off = m.onStorageEmptying(() => {
        const now = m.storageEmptyingNow(wipedAccount);
        if (!gone && now) setEmptying(now);
      });
      const first = await m.emptyingAfterWipe(wipedAccount);
      // A word the job said while the first answer was on its way is the newer one.
      if (!gone) setEmptying(m.storageEmptyingNow(wipedAccount) ?? first);
    }).catch(() => {
      // A chooser that cannot be asked never holds the dialog: it asks as before.
      if (!gone) setEmptying(null);
    });
    return () => {
      gone = true;
      off?.();
    };
  }, [wipedAccount]);

  // A hold found for another account is never answered from this one.
  if (!wipe || hidden || auth.status !== 'authenticated' || wipe.pubkey !== auth.pubkey) return null;
  const authed = auth;

  async function deleteHere() {
    if (getDmsWipe()?.pubkey !== authed.pubkey || typed.toUpperCase() !== 'DELETE') return;
    setBusy(true);
    try {
      // At click time: the Danger zone is not on the boot path.
      const { wipeThisDevice } = await import('../DangerZone');
      await wipeThisDevice(authed, supabase);
    } finally {
      window.location.replace('/');
    }
  }

  /** S10's Try again: the next pass now, and the dialog waits for it as it did for the first. */
  async function tryAgain() {
    setEmptying('asking');
    const next = await import('../ownStorageUse').then((m) => m.retryStorageEmptying(authed.pubkey)).catch((): Emptying => ({ phase: 'left', left: null }));
    setEmptying(next);
  }

  const onlyHere = describeOnlyHere(t, atStake);
  /** S10: the storage is being emptied, or it is not known yet whether it is: this device's copy is asked about after. */
  const waiting = emptying === 'asking' || emptying?.phase === 'running';
  const storageLeft = emptying !== 'asking' && emptying?.phase === 'left';

  return (
    <Modal title={t('dms.returnTitle')} icon={<Hourglass />} className="max-w-md p-6 space-y-4">
      <p className="text-body text-pn-muted leading-relaxed">
        {t('dms.returnBody', {
          count: count ?? 0,
          date: wipe.wipedAt ? formatInstant(wipe.wipedAt, 'date') : '',
        })}
      </p>
      {(emptying === 'asking') && <Spinner />}
      {(emptying !== 'asking') && emptying?.phase === 'running' && <StatusLine busy>{t('ownStorage:app.dmsReturnEmptying')}</StatusLine>}
      {storageLeft && <Callout tone="warning">{t('ownStorage:app.dmsReturnLeft')}</Callout>}
      {(emptying !== 'asking') && emptying?.phase === 'done' && <StatusLine tone="success">{t('ownStorage:app.dmsReturnEmptied')}</StatusLine>}
      {waiting ? null : confirming ? (
        <>
          {onlyHere && <p className="text-body text-danger leading-relaxed">{onlyHere}</p>}
          <TextField
            label={<Trans i18nKey="settings:danger.confirmPrompt" components={{ kbd: <span className="font-mono font-semibold text-danger" /> }} />}
            value={typed}
            onChange={(e) => setTyped(e.target.value)}
            disabled={busy}
            placeholder="DELETE"
            autoComplete="off"
            {...NO_TEXT_ASSIST}
          />
          <ModalFooter>
            <Button action="cancel" disabled={busy} onClick={() => { setConfirming(false); setTyped(''); }} />
            <Button action="delete" disabled={busy || typed.toUpperCase() !== 'DELETE'} onClick={() => void deleteHere()}>
              {t('settings:danger.deletePermanently')}
            </Button>
          </ModalFooter>
        </>
      ) : (
        <ModalFooter>
          {storageLeft && <Button action="retry" onClick={() => void tryAgain()}>{t('auth:signIn.tryAgain')}</Button>}
          <Button icon={<Download aria-hidden="true" />} onClick={onBackup}>
            {t('dms.returnBackup')}
          </Button>
          <Button action="delete" onClick={() => setConfirming(true)}>
            {t('dms.returnDelete')}
          </Button>
        </ModalFooter>
      )}
    </Modal>
  );
}
