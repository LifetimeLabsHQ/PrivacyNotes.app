import { useRef, useEffect } from 'react';
import { isPlaceholderTitle } from '../notesViewUtils';
import { updateNote } from '../notesRepo';
import { loadLocalSettings, type UserSettings } from '../userSettings';
import { pendingRatingMilestones } from '../ratingPrompt';
import { isDemoMode } from '../demo';
import { nextCelebration } from '../milestones';
import type { LocalNote } from '../db';
import type { Authed } from './shellTypes';
import type { useShellState, useSettingsState } from './useShellState';

/**
 * How long after an app open the rating ask may appear. Long enough that
 * the app has painted and the first sync has had its say, short enough
 * that the user is still in the same sitting.
 * Spec: docs/internal/specs/rating-prompt-handoff.md
 */
const RATING_ASK_DELAY_MS = 4000;

// After the rating ask has had its turn, so the toast and the modal never open together.
const CELEBRATION_DELAY_MS = RATING_ASK_DELAY_MS + 2000;

/**
 * What runs once per app open: the placeholder-title repair, the rating ask and the milestone toast.
 */
export function useAppOpenChecks(args: {
  shell: ReturnType<typeof useShellState>;
  settingsBag: ReturnType<typeof useSettingsState>;
  patchLocal: (id: string, patch: Partial<LocalNote>, nextUpdatedAt: string, opts?: { edit?: false; }) => void;
  scheduleSync: () => void;
  auth: Authed;
  mutateSettings: (updater: (prev: UserSettings) => UserSettings) => void;
}) {
  const { shell, settingsBag, patchLocal, scheduleSync, auth, mutateSettings } = args;
  const { setShowRate, showRate, setToast } = shell;
  const { notes, userSettings } = settingsBag;
  /**
   * Clear the placeholder titles a former version stored.
   *
   * Until v0.508.3 the derived-title commit above wrote whatever the list was
   * printing into the note's own title field, and for a structured note that
   * was a stand-in: the words "Unnamed contact", "Untitled login". A stand-in
   * is not a name, and a stored one is not empty, so it froze the step that
   * fills the real name in - a contact kept "Unnamed contact" on its card
   * after its owner typed one (GitHub #305). Clearing it changes nothing on
   * screen, because the same word is printed from the fallback, and it hands
   * the field back to the form.
   *
   * Once per app open, over the notes already loaded. The old updatedAt is
   * kept, for the reason the commit above keeps it and one more: it is the
   * age signal the trash auto-purge reads. Each device repairs its own copy,
   * and repairing an already-clean one is a no-op, so the pass is safe to
   * meet the same row twice.
   */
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
   * The rating ask.
   *
   * Runs ONCE per app open, never on reaching the threshold itself: an
   * ask that interrupts the sentence someone is typing is the version of
   * this feature everyone hates. Crossing 25 notes at 11pm means the
   * modal greets them at their next app open instead, which is also the
   * one moment in a session when nothing has failed yet (suppression
   * rule 6 - never ask right after the app let someone down).
   *
   * The first-run firstSeenAt stamp is NOT minted here anymore: it moved
   * to useSyncOrchestrator, behind the first successful settings pull.
   * Stamping at mount marked the settings blob dirty BEFORE that pull,
   * which made a fresh device push its default blob over the account's
   * real settings (the folder-wipe bug). The once-per-open ref still
   * latches BEFORE the null-stamp check, on purpose: a session that
   * boots without a stamp never asks, even after the pull brings an old
   * account's real one - so an existing user signing in on a fresh
   * device (the domain move) is not greeted by the rating modal minutes
   * into their first session there. That is exactly the timing the
   * stamp-first version of this effect enforced.
   *
   * `notesCreated` is read from storage rather than React state because
   * createNote bumps it outside React entirely.
   *
   * Every other reason not to ask lives in ratingPrompt.ts.
   * Spec: docs/internal/specs/rating-prompt-handoff.md (every met milestone is spent on one ask, never back to back)
   */
  const ratingCheckedRef = useRef(false);
  useEffect(() => {
    if (ratingCheckedRef.current) return;
    if (auth.status !== 'authenticated') return;
    ratingCheckedRef.current = true;
    if (!userSettings.firstSeenAt) return;
    const timer = window.setTimeout(() => {
      const fresh = loadLocalSettings();
      const earned = pendingRatingMilestones(fresh, auth.isPro);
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
  }, [auth.status, auth.isPro, userSettings.firstSeenAt, mutateSettings]);

  /**
   * The milestone toast, for the two families whose numbers an import
   * cannot move: items created in the app and days with the app. Checked
   * after the rating ask has had its turn, and again whenever the note
   * count changes, which is when a note was just created. The keys it
   * spends are recorded on the account, so the second device stays quiet.
   * The rating keys are not its business.
   * Spec: docs/internal/specs/wellness-statistics.md (section 21)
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
