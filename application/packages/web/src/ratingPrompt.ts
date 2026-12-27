import { isDemoMode } from './demo';
import { toLocalIso } from './localDate';
import { RATING_TRIGGERS } from './milestones';
import type { UserSettings } from './userSettings';

/**
 * Whether the app may ask for a public rating now. The ask spends goodwill,
 * so every rule here is a reason NOT to ask. Free of React and i18n so it is
 * testable without a DOM.
 */

/**
 * No ask in the first week, whatever the counter says: someone still
 * deciding whether to trust the app reads an ask as a sales pitch.
 */
const RATING_MIN_ACCOUNT_DAYS = 7;

/**
 * Require real multi-day writing activity, not a single day-one binge:
 * counts distinct local calendar days recorded in `writingDays.dates`
 * (imports never populate it).
 */
const RATING_MIN_ACTIVE_DAYS = 3;

/**
 * One-time milestone for existing pre-1.0 accounts after they have actively
 * used 1.0 for at least a week across 3+ writing days. Fires once regardless
 * of prior beta rating state, and is also spent whenever a 1.0 user rates or
 * receives a normal milestone ask so nobody is asked twice.
 */
export const V1_RATING_TRIGGER = 'release:1.0';

const DAY_MS = 86_400_000;

/** Record that the user rated or shared in 1.0 so neither the normal nor the
 *  one-time 1.0 prompt asks them again on any device. */
export function markRatingDone(prev: UserSettings): UserSettings {
  const milestonesSeen = prev.milestonesSeen.includes(V1_RATING_TRIGGER)
    ? prev.milestonesSeen
    : [...prev.milestonesSeen, V1_RATING_TRIGGER];
  return { ...prev, ratingDone: true, milestonesSeen };
}

/**
 * The rating milestones earned and not yet asked about; empty means do not
 * ask. Returns every met key, so crossing two thresholds between checks is
 * one ask, not two. Applies to both Free and Pro accounts.
 */
export function pendingRatingMilestones(
  settings: UserSettings,
  now: number = Date.now(),
): string[] {
  // Demo has no account to rate from, and every session is a stranger's
  // first thirty seconds.
  if (isDemoMode()) return [];
  // No stamp yet means this run is the first: the 7-day clock starts now.
  if (!settings.firstSeenAt) return [];
  const firstSeenMs = Date.parse(settings.firstSeenAt);
  if (!Number.isFinite(firstSeenMs)) return [];

  const seen = new Set(settings.milestonesSeen);
  const dates = settings.writingDays?.dates ?? [];
  const earned: string[] = [];

  // Standard item milestones (25, then 50): skipped once the user has rated.
  if (!settings.ratingDone) {
    const age = now - firstSeenMs;
    const activeDays = new Set(dates).size;
    if (age >= RATING_MIN_ACCOUNT_DAYS * DAY_MS && activeDays >= RATING_MIN_ACTIVE_DAYS) {
      for (const key of RATING_TRIGGERS) {
        if (!seen.has(key) && settings.notesCreated >= thresholdOf(key)) {
          earned.push(key);
        }
      }
    }
  }

  // One-time 1.0 ask for existing pre-1.0 accounts (any platform, Free or Pro,
  // even if they rated or dismissed during beta) after 7+ days and 3+ active
  // writing days on 1.0.
  if (settings.launchFirstSeenAt && !seen.has(V1_RATING_TRIGGER)) {
    const v1Ms = Date.parse(settings.launchFirstSeenAt);
    if (
      Number.isFinite(v1Ms) &&
      firstSeenMs < v1Ms &&
      now - v1Ms >= RATING_MIN_ACCOUNT_DAYS * DAY_MS
    ) {
      const v1Day = toLocalIso(new Date(v1Ms));
      const v1ActiveDays = new Set(dates.filter((d) => d >= v1Day)).size;
      if (v1ActiveDays >= RATING_MIN_ACTIVE_DAYS) {
        earned.push(V1_RATING_TRIGGER);
      }
    }
  }

  // Any rating ask shown on 1.0 also spends the 1.0 key so no one gets
  // prompted back-to-back for notes:25 and release:1.0.
  if (
    earned.length > 0 &&
    settings.launchFirstSeenAt &&
    !seen.has(V1_RATING_TRIGGER) &&
    !earned.includes(V1_RATING_TRIGGER)
  ) {
    earned.push(V1_RATING_TRIGGER);
  }

  return earned;
}

/** The count a `notes:<n>` key stands for. Non-note keys never match. */
function thresholdOf(key: string): number {
  const n = Number(key.slice(key.indexOf(':') + 1));
  return Number.isFinite(n) ? n : Infinity;
}
