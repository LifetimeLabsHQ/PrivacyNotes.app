import type { Stats } from './stats';
import i18n from './i18n';
import { intlLocale } from './languages';

/**
 * Progress toward thresholds, celebrated with a toast. Only `notes` and `age`
 * celebrate: an import cannot move them, but it inflates `streak` and `words`
 * on day one. Seen keys sync in `UserSettings.milestonesSeen`: once per account.
 */

type MilestoneFamily = 'notes' | 'streak' | 'words' | 'age';

const THRESHOLDS: Record<MilestoneFamily, readonly number[]> = {
  notes: [10, 25, 50, 100, 250, 500, 1000, 2500, 5000],
  streak: [3, 7, 14, 30, 100, 365],
  words: [1_000, 5_000, 10_000, 50_000, 100_000, 500_000, 1_000_000],
  age: [30, 365, 730, 1825],
};

/** The families whose number an import cannot move. Only these celebrate. */
const CELEBRATED_FAMILIES: readonly MilestoneFamily[] = ['notes', 'age'];

/**
 * The only two rating-modal milestones: 25 items written IN the app, then 50.
 * They read `notesCreated`, never `stats.totalNotes`, which an import inflates.
 * Low on purpose: a later ask wastes the goodwill of lighter users.
 */
export const RATING_TRIGGERS = new Set<string>(['notes:25', 'notes:50']);

export type NewMilestone = { key: string; label: string };

type MilestoneProgress = {
  family: MilestoneFamily;
  /** The family's number today: notes created, streak days, words, days with the app. */
  current: number;
  /** The thresholds at or below the number, ascending. */
  reached: number[];
  /** The next threshold, or null past the last one. */
  next: number | null;
  /** 0 to 1 of the way to `next`; 1 past the last threshold. */
  progress: number;
};

const DAY_MS = 86_400_000;

/** Whole days since the account was first seen; null without a stamp. */
export function accountAgeDays(firstSeenAt: string | null | undefined, now = Date.now()): number | null {
  if (!firstSeenAt) return null;
  const start = Date.parse(firstSeenAt);
  if (!Number.isFinite(start)) return null;
  return Math.max(0, Math.floor((now - start) / DAY_MS));
}

function ageLabel(days: number): string {
  if (days === 30) return i18n.t('stats:milestone.age30');
  if (days === 365) return i18n.t('stats:milestone.age365');
  if (days === 730) return i18n.t('stats:milestone.age730');
  if (days === 1825) return i18n.t('stats:milestone.age1825');
  return i18n.t('stats:milestone.ageDefault', { count: days });
}

/** The sentence for one threshold, in the language on screen. */
export function milestoneLabel(family: MilestoneFamily, threshold: number): string {
  switch (family) {
    case 'notes':
      return i18n.t('stats:milestone.notes', { count: threshold });
    case 'streak':
      return i18n.t('stats:milestone.streak', { count: threshold });
    case 'words':
      return i18n.t('stats:milestone.words', {
        count: threshold,
        formatted: threshold.toLocaleString(intlLocale()),
      });
    case 'age':
      return ageLabel(threshold);
  }
}

function progressOf(family: MilestoneFamily, current: number): MilestoneProgress {
  const all = THRESHOLDS[family];
  const reached = all.filter((t) => current >= t);
  const next = all.find((t) => current < t) ?? null;
  const progress = next === null ? 1 : Math.min(1, Math.max(0, current / next));
  return { family, current, reached, next, progress };
}

/**
 * Progress toward the next milestone of every family, in display order.
 * The age family is left out while the account carries no first-seen stamp.
 */
export function milestoneProgress(
  stats: Pick<Stats, 'currentStreak' | 'totalWords'>,
  notesCreated: number,
  firstSeenAt: string | null | undefined,
  now = Date.now(),
): MilestoneProgress[] {
  const rows = [
    progressOf('notes', notesCreated),
    progressOf('streak', stats.currentStreak),
    progressOf('words', stats.totalWords),
  ];
  const age = accountAgeDays(firstSeenAt, now);
  if (age !== null) rows.push(progressOf('age', age));
  return rows;
}

/**
 * `spend` is every new key but the rating keys, for the caller to record.
 * `milestone` is the one toast, or null: only a key that is the highest its
 * family has reached, so an account with 73 notes spends 10 quietly. A rating
 * key is never shown; when it is the highest, `ratingPrompt.ts` has its turn.
 */
export function nextCelebration(
  notesCreated: number,
  firstSeenAt: string | null | undefined,
  seen: readonly string[],
  now = Date.now(),
): { milestone: NewMilestone | null; spend: string[] } {
  const already = new Set(seen);
  const spend: string[] = [];
  let milestone: NewMilestone | null = null;
  const values: Partial<Record<MilestoneFamily, number>> = { notes: notesCreated };
  const age = accountAgeDays(firstSeenAt, now);
  if (age !== null) values.age = age;
  for (const family of CELEBRATED_FAMILIES) {
    const current = values[family];
    if (current === undefined) continue;
    const reached = THRESHOLDS[family].filter((t) => current >= t);
    const highest = reached[reached.length - 1];
    for (const threshold of reached) {
      const key = `${family}:${threshold}`;
      if (already.has(key) || RATING_TRIGGERS.has(key)) continue;
      spend.push(key);
      if (threshold === highest && milestone === null) {
        milestone = { key, label: milestoneLabel(family, threshold) };
      }
    }
  }
  return { milestone, spend };
}
