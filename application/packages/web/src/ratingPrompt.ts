import { isDemoMode } from './demo';
import { RATING_TRIGGERS } from './milestones';
import type { UserSettings } from './userSettings';

/**
 * Whether the app may ask for a public rating now. The ask spends goodwill,
 * so every rule here is a reason NOT to ask. Free of React and i18n so it is
 * testable without a DOM.
 */

/**
 * No ask in the first two weeks, whatever the counter says: someone still
 * deciding whether to trust the app reads an ask as a sales pitch.
 */
const RATING_MIN_ACCOUNT_DAYS = 14;

const DAY_MS = 86_400_000;

/**
 * The rating milestones earned and not yet asked about; empty means do not
 * ask. Returns every met key, so crossing two thresholds between checks is
 * one ask, not two.
 */
export function pendingRatingMilestones(
  settings: UserSettings,
  isPro: boolean | null | undefined,
  now: number = Date.now()
): string[] {
  // Pro buyers already paid. Asking them as well reads as double-dipping.
  if (isPro) return [];
  // Demo has no account to rate from, and every session is a stranger's
  // first thirty seconds.
  if (isDemoMode()) return [];
  // They already went and did it. Never ask a second time.
  if (settings.ratingDone) return [];
  // No stamp yet means this run is the first: the 14-day clock starts now.
  if (!settings.firstSeenAt) return [];
  const age = now - new Date(settings.firstSeenAt).getTime();
  if (!Number.isFinite(age) || age < RATING_MIN_ACCOUNT_DAYS * DAY_MS) return [];

  const seen = new Set(settings.milestonesSeen);
  return [...RATING_TRIGGERS]
    .filter((key) => !seen.has(key))
    .filter((key) => settings.notesCreated >= thresholdOf(key));
}

/** The count a `notes:<n>` key stands for. Non-note keys never match. */
function thresholdOf(key: string): number {
  const n = Number(key.slice(key.indexOf(':') + 1));
  return Number.isFinite(n) ? n : Infinity;
}
