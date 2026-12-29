import { useRef, useMemo, useEffect, useEffectEvent } from 'react';
import { folderLookKey } from '../itemStyles';
import type { LocalNote } from '../db';
import type { UserSettings } from '../userSettings';
import type { Authed } from './shellTypes';

/** Signature of every item and alias preference packed into `fill-copy.bin`. */
export function phoneFillCopySig(allNotes: readonly LocalNote[], pwGen?: UserSettings['pwGen']): string {
  const parts: string[] = [];
  for (const n of allNotes) {
    if (n.type === 'login' || n.type === 'card' || n.type === 'identity') {
      parts.push(`${n.id}:${n.type}:${n.updatedAt}:${n.trashed ? 1 : 0}:${n.deleted ? 1 : 0}:${n.archived ? 1 : 0}:${n.pinProtected ? 1 : 0}:${n.locked ? 1 : 0}:${n.starred ? 1 : 0}`);
    }
  }
  if (pwGen) {
    parts.push(`pwGen:${pwGen.aliasStyle}:${pwGen.aliasEmail}:${pwGen.aliasDomain}:${pwGen.aliasUseSite ? 1 : 0}:${pwGen.aliasRandom ? 1 : 0}`);
  }
  return parts.join('|');
}

/**
 * Phone autofill: drains the outbox of logins saved from OS autofill and keeps the offline copy fresh.
 * Moved out of NotesView.tsx as one unbroken run of statements; NotesView calls it where the run was, so hook and effect order hold.
 */
export function usePhoneAutofill(args: {
  allNotes: LocalNote[];
  auth: Authed;
  refresh: () => Promise<LocalNote[]>;
  runSync: () => Promise<void>;
  firstSyncDone: boolean;
  onNewRoot: () => void;
  userSettings?: UserSettings;
  sharedSpaceList?: readonly { spaceId: string; autofillDevice?: string }[];
}) {
  const { allNotes, auth, refresh, runSync, firstSyncDone, userSettings, sharedSpaceList, onNewRoot } = args;
  const pwGen = userSettings?.pwGen;
  // Drains the outbox of logins saved from OS autofill and refreshes the offline copy after clean sync
  // (at once in local-only / sync-paused vaults). Rapid login changes debounce (1.5 s).
  // `phoneFillSessionGenRef` is session/mount-scoped so adopting an outbox row
  // (which updates `allNotes`) never cancels an in-progress multi-row drain.
  const phoneFillImmediateSigRef = useRef<string>('');
  const phoneFillSessionGenRef = useRef(0);
  const phoneFillLoginsSig = useMemo(() => {
    const platform = typeof __PN_BUILD_PLATFORM__ === 'string' ? __PN_BUILD_PLATFORM__ : '';
    if (platform !== 'ios' && platform !== 'android') return '';
    return phoneFillCopySig(allNotes, pwGen) + JSON.stringify([
      userSettings?.spaceSlots, userSettings?.spaces,
      userSettings?.folders.map(f => [f.id, f.parentId, userSettings.itemStyles[folderLookKey(f.id)]?.space]),
      sharedSpaceList?.filter(s => s.autofillDevice),
    ]);
  }, [allNotes, pwGen, userSettings, sharedSpaceList]);
  const onAutofillRoot = useEffectEvent(onNewRoot);
  const onBrowserSync = useEffectEvent(() => { void runSync(); });
  useEffect(() => {
    window.addEventListener('pn-autofill-new-root', onAutofillRoot);
    window.addEventListener('pn-autofill-browser-sync', onBrowserSync);
    phoneFillSessionGenRef.current += 1;
    return () => {
      window.removeEventListener('pn-autofill-new-root', onAutofillRoot);
      window.removeEventListener('pn-autofill-browser-sync', onBrowserSync);
      phoneFillSessionGenRef.current += 1;
    };
  }, [auth.pubkey]);
  useEffect(() => {
    const platform = typeof __PN_BUILD_PLATFORM__ === 'string' ? __PN_BUILD_PLATFORM__ : '';
    if (platform !== 'ios' && platform !== 'android') return;
    let effectCancelled = false;
    const sessionGen = phoneFillSessionGenRef.current;
    const sessionActive = () => phoneFillSessionGenRef.current === sessionGen;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const runPass = () => {
      void Promise.all([
        import('../phoneFillCopy'),
        import('../useFillOutbox'),
        import('../localOnly'),
        import('../syncPause'),
        import('../pin'),
      ])
        .then(async ([fill, outbox, localOnlyMod, pauseMod, pinMod]) => {
          if (effectCancelled || !sessionActive()) return;
          const drain = async () =>
            outbox.drainPhoneFillOutbox({
              account: auth.pubkey,
              phrase: auth.phrase,
              isCurrent: sessionActive,
              onAdopted: async () => {
                await refresh();
                if (sessionActive()) void runSync();
              },
            });

          // Drain local outbox immediately on unlock (even before firstSyncDone) so
          // offline saves enter Dexie promptly and survive PIN recovery / sign-out.
          const drained = await drain().catch(() => ({ adopted: 0, removed: 0, kept: 1 }));
          if (!sessionActive()) return;

          // If PIN was cleared via LockScreen recovery (including local-only vaults),
          // drain-and-clear Phone autofill so stale copies never linger without a PIN.
          if (!pinMod.hasPin()) {
            const st = await fill.getPhoneFillStatus(auth.pubkey);
            // Another account's leftovers read as all-false flags (the native
            // status hides them), so an account mismatch clears too, without a
            // drain: this account cannot open that account's outbox.
            const otherAccount = Boolean(st?.account && st.account.toLowerCase() !== auth.pubkey.toLowerCase());
            if (sessionActive() && st && otherAccount) {
              await fill.clearPhoneAutofill({ mode: 'all' });
            } else if (sessionActive() && st && (st.enabled || st.hasSecretWrap || st.hasBiometricWrap || st.suspendedByPhraseChange || st.wipedByLockout)) {
              await fill.clearPhoneAutofill({ mode: 'all', drainFirst: drain });
            }
            return;
          }

          if (!firstSyncDone && !localOnlyMod.isLocalTruthOnly() && !pauseMod.isSyncPaused()) return;
          await fill.syncPhoneFillCopy({
            account: auth.pubkey,
            phrase: auth.phrase,
            isPro: auth.isPro,
            clearPending: drained.kept === 0,
            secretKind: pinMod.pinIsPasscode() ? 'passcode' : 'pin',
            onDrainOutbox: drain,
          });
        })
        .catch(() => {});
    };

    const changed = () => {
      if (timer) clearTimeout(timer);
      timer = setTimeout(runPass, 1500);
    };
    const immediateSig = `${firstSyncDone}|${auth.pubkey}|${auth.isPro}`;
    if (phoneFillImmediateSigRef.current !== immediateSig) {
      phoneFillImmediateSigRef.current = immediateSig;
      runPass();
    } else changed();

    const onVis = () => {
      if (document.visibilityState === 'visible') {
        if (timer) {
          clearTimeout(timer);
          timer = null;
        }
        runPass();
      }
    };
    window.addEventListener('pn-autofill-spaces', changed);
    document.addEventListener('visibilitychange', onVis);
    return () => {
      effectCancelled = true;
      if (timer) clearTimeout(timer);
      window.removeEventListener('pn-autofill-spaces', changed);
      document.removeEventListener('visibilitychange', onVis);
    };
  }, [firstSyncDone, phoneFillLoginsSig, auth.pubkey, auth.phrase, auth.isPro]);
}
