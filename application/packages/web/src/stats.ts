import { isStandaloneType } from './tasks/standaloneType';
import type { LocalNote } from './db';
import { countWords } from './wordCountUtils';
import { editedAtOf, toLocalIso } from './notesViewUtils';
import { onLocalDataKeyCleared, onLocalDataKeyReplaced } from './localKey';
import { onLockWipe } from './lockWipe';
import { addDays } from './localDate';

/**
 * Library totals follow live notes. Writing dates arrive separately through encrypted settings.
 */

export type Stats = {
  totalNotes: number;
  totalWords: number;
  totalChars: number;
  /** Unique tag count across all non-trashed notes. */
  uniqueTags: number;
  currentStreak: number;
  longestStreak: number;
  writingDays: ReadonlySet<string>;
  firstNoteDate: string | null;
  heatmap: Record<string, number>; // YYYY-MM-DD -> edit count
  longestNote: LocalNote | null;
  ageDays: number;
};

/**
 * The LOCAL calendar day a stamp falls on. `iso.slice(0, 10)` is the UTC day,
 * but the heatmap grids walk local days: east of Greenwich a late note would
 * land in tomorrow's cell, away from the mood overlay (keyed by the local
 * `trackers.journalDate`).
 */
function dayKey(iso: string): string {
  return toLocalIso(new Date(iso));
}

const DAY_MS = 86_400_000;

/**
 * Word count per note, kept while the body is the same string: the footer
 * recounts on every list change and a refresh hands over new row objects with
 * the same bodies. It holds note text, so it is dropped with the local key.
 */
const wordMemo = new Map<string, { body: string; words: number }>();
const clearWordMemo = () => wordMemo.clear();
onLocalDataKeyCleared(clearWordMemo);
onLocalDataKeyReplaced(clearWordMemo);
onLockWipe(clearWordMemo);

export function wordsOf(n: LocalNote): number {
  const hit = wordMemo.get(n.id);
  if (hit && hit.body === n.body) return hit.words;
  const words = countWords(n.body);
  wordMemo.set(n.id, { body: n.body, words });
  return words;
}

const isAlive = (n: LocalNote) => n.deleted === 0 && n.trashed === 0 && n.type !== 'template' && !isStandaloneType(n.type);

/** The list footer's counts over the rows a view lists. Trash lists trashed
 *  notes, so only a hard-deleted tombstone is skipped here. A row behind a
 *  shut gate (`gated`) is counted, its words are not. */
export function footerCounts(notes: LocalNote[], gated?: (n: LocalNote) => boolean): { totalNotes: number; totalWords: number } {
  let totalNotes = 0;
  let totalWords = 0;
  for (const n of notes) {
    if (n.deleted !== 0) continue;
    totalNotes++;
    if (!gated?.(n)) totalWords += wordsOf(n);
  }
  return { totalNotes, totalWords };
}

/** A gated note contributes to the library size but never the word or character counts. */
export function computeStats(
  notes: LocalNote[], gated?: (n: LocalNote) => boolean,
  dates: readonly string[] = [], today = toLocalIso(new Date()),
): Stats {
  // Exclude both hard-deleted tombstones and trashed notes from writing stats.
  const alive = notes.filter(isAlive);

  let totalWords = 0;
  let totalChars = 0;
  let longestNote: LocalNote | null = null;
  // Track the longest note's word count: countWords runs the full stripMarkdown
  // regex pass, costly on a big HTML table, and this runs on every list change
  // (footer stats chip).
  let longestWords = -1;
  const heatmap: Record<string, number> = {};
  const tagSet = new Set<string>();

  for (const n of alive) {
    if (!gated?.(n)) {
      const w = wordsOf(n);
      totalWords += w;
      totalChars += n.body.length;
      if (w > longestWords) { longestWords = w; longestNote = n; }
    }

    for (const t of n.tags) tagSet.add(t);

    const c = dayKey(n.createdAt);
    const u = dayKey(editedAtOf(n));
    heatmap[c] = (heatmap[c] ?? 0) + 1;
    if (u !== c) heatmap[u] = (heatmap[u] ?? 0) + 1;
  }

  // A date from a device farther east counts once it arrives here.
  const writingDays = new Set(dates.filter((d) => d <= today).sort());
  let currentStreak = 0;
  let longestStreak = 0;
  let previous = NaN;
  for (const day of writingDays) {
    // Date-only ISO strings parse at UTC midnight, so DST cannot split a run.
    const ms = Date.parse(day);
    currentStreak = ms - previous === DAY_MS ? currentStreak + 1 : 1;
    longestStreak = Math.max(longestStreak, currentStreak);
    previous = ms;
  }
  if (!writingDays.has(today) && !writingDays.has(addDays(today, -1))) currentStreak = 0;

  const firstNoteDate =
    alive.length > 0
      ? alive.reduce(
          (min, n) => (n.createdAt < min ? n.createdAt : min),
          alive[0]!.createdAt
        )
      : null;

  const ageDays = firstNoteDate
    ? Math.max(0, Math.floor((Date.now() - new Date(firstNoteDate).getTime()) / DAY_MS))
    : 0;

  return {
    totalNotes: alive.length,
    totalWords,
    totalChars,
    uniqueTags: tagSet.size,
    currentStreak,
    longestStreak,
    writingDays,
    firstNoteDate,
    heatmap,
    longestNote,
    ageDays,
  };
}
