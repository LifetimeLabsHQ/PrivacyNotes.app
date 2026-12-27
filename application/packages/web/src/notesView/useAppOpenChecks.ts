import { useRef, useEffect, useEffectEvent } from 'react';
import { isPlaceholderTitle } from '../notesViewUtils';
import { updateNote } from '../notesRepo';
import { loadLocalSettings, mergeWritingDays, type UserSettings } from '../userSettings';
import { pendingRatingMilestones } from '../ratingPrompt';
import { isDemoMode } from '../demo';
import { isUnsyncedLocalVault } from '../localOnly';
import { watchWritingDays } from '../dayLedger';
import { signedOutSince, signInStamp } from '../liveSignIn';
import { fromLockedRead } from '../settingsSeal';
import { nextCelebration } from '../milestones';
import type { LocalNote } from '../db';
import type { Authed } from './shellTypes';
import type { useShellState, useSettingsState } from './useShellState';

/**
 * How long after an app open the rating ask may appear. Long enough that
 * the app has painted and the first sync has had its say, short enough
 * that the user is still in the same sitting.
 */
const RATING_ASK_DELAY_MS = 4000;

// After the rating ask has had its turn, so the toast and the modal never open together.
const CELEBRATION_DELAY_MS = RATING_ASK_DELAY_MS + 2000;

/**
 * At app open, start recording writing days and check for repairs, rating prompts and milestones.
 */
export function useAppOpenChecks(args: {
  shell: ReturnType<typeof useShellState>;
  settingsBag: ReturnType<typeof useSettingsState>;
  patchLocal: (id: string, patch: Partial<LocalNote>, nextUpdatedAt: string, opts?: { edit?: false; }) => void;
  scheduleSync: () => void;
  auth: Authed;
  mutateSettings: (updater: (prev: UserSettings) => UserSettings) => false | void;
}) {
  const { shell, settingsBag, patchLocal, scheduleSync, auth, mutateSettings } = args;
  const { setShowRate, showRate, setToast } = shell;
  const { notes, userSettings } = settingsBag;
  const locked = fromLockedRead(userSettings);
  const since = userSettings.writingDays?.since;
  useEffect(() => {
    if (locked) return;
    const stamp = signInStamp();
    return watchWritingDays(since, (start, dates) => {
      if (signedOutSince(stamp)) return false;
      return mutateSettings((prev) => {
        if (fromLockedRead(prev)) return prev;
        const writingDays = mergeWritingDays(prev.writingDays, { since: start, dates });
        return writingDays === prev.writingDays ? prev : { ...prev, writingDays };
      });
    });
  }, [auth.pubkey, locked, since, mutateSettings]);

  // Stored placeholders prevent forms from filling in real names.
  // Preserve updatedAt so the repair doesn't reset the Trash purge clock.
  const titleRepairRanRef = useRef(false);
  useEffect(() => {
    if (titleRepairRanRef.current) return;
    if (notes.length === 0) return;
    titleRepairRanRef.current = true;
    const stuck = notes.filter(isPlaceholderTitle);
    if (stuck.length === 0) return;
    void (async () => {
      for (const n of stuck) {
        patchLocal(n.id, { title: '' }, n.updatedAt);
        await updateNote(n.id, { title: '' }, n.updatedAt);
      }
      scheduleSync();
    })();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [notes]);

  /**
   * Skip the whole session if firstSeenAt is missing on open. Stamping a
   * synced vault before its first pull could overwrite account settings.
   * Read storage because createNote increments notesCreated outside React.
   * Every met milestone is spent on one ask, never back to back.
   */
  const ratingCheckedRef = useRef(false);
  const checkRatingOnOpen = useEffectEvent(() => {
    if (ratingCheckedRef.current) return;
    ratingCheckedRef.current = !userSettings.firstSeenAt;
    if (!userSettings.firstSeenAt || !userSettings.launchFirstSeenAt) {
      // Unsynced local-only vaults never run useSyncOrchestrator, so mint
      // their firstSeenAt / launchFirstSeenAt here. Synced vaults wait for pull.
      if (!isDemoMode() && isUnsyncedLocalVault()) {
        const stampedAt = new Date().toISOString();
        mutateSettings((prev) =>
          prev.firstSeenAt && prev.launchFirstSeenAt
            ? prev
            : {
                ...prev,
                firstSeenAt: prev.firstSeenAt ?? stampedAt,
                launchFirstSeenAt: prev.launchFirstSeenAt ?? stampedAt,
              },
        );
      }
      if (!userSettings.firstSeenAt) return;
    }
    const timer = window.setTimeout(() => {
      ratingCheckedRef.current = true;
      const fresh = loadLocalSettings();
      const earned = pendingRatingMilestones(fresh);
      if (earned.length === 0) return;
      // Spend every earned key, not just the one that opened the modal:
      // otherwise crossing both thresholds asks twice in a row.
      mutateSettings((prev) => ({
        ...prev,
        milestonesSeen: [...new Set([...prev.milestonesSeen, ...earned])],
      }));
      setShowRate(true);
    }, RATING_ASK_DELAY_MS);
    return () => window.clearTimeout(timer);
  });
  useEffect(() => {
    if (auth.status !== 'authenticated' || locked) return;
    return checkRatingOnOpen();
  }, [auth.status, locked]);

  /**
   * The milestone toast, for the two families whose numbers an import
   * cannot move: items created in the app and days with the app. Checked
   * after the rating ask has had its turn, and again whenever the note
   * count changes, which is when a note was just created. The keys it
   * spends are recorded on the account, so the second device stays quiet.
   * The rating keys are not its business.
   */
  useEffect(() => {
    if (auth.status !== 'authenticated' || isDemoMode()) return;
    const timer = window.setTimeout(() => {
      if (showRate) return;
      const fresh = loadLocalSettings();
      const { milestone, spend } = nextCelebration(fresh.notesCreated, fresh.firstSeenAt, fresh.milestonesSeen);
      if (spend.length === 0) return;
      mutateSettings((prev) => ({
        ...prev,
        milestonesSeen: [...new Set([...prev.milestonesSeen, ...spend])],
      }));
      if (milestone) setToast(milestone);
    }, CELEBRATION_DELAY_MS);
    return () => window.clearTimeout(timer);
  }, [auth.status, notes.length, showRate, mutateSettings]);
}
