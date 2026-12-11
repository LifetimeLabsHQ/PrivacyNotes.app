import type { LocalNote } from '../db';
import type { ListPrefs } from '../listPrefs';
import { gatedSearchCopy, indexedBodyText, indexedPlaceText, isPhraseQuery, notesHolding, searchNotes } from '../search';
import { parseSearchQuery, queryMatchesFields, textMatcher } from '../textMatch';
import { effectiveNoteTags } from '../inlineTags';
import { noteSizeBytes } from './storageSize';
import { stripToPlainText } from './previewText';
import { entryDayOf } from './journalDates';
import { deriveDisplayTitle } from './titlesAndExcerpts';

/**
 * Whether `n` holds `phrase` as a contiguous match inside its title, place
 * name, tags, or one line of `indexedBodyText` (so a vault password is never
 * consulted). Case, runs of whitespace and inline markup do not count; the
 * raw line is tried too for strings the stripper would eat (underscores).
 */
function noteContainsExact(n: LocalNote, phrase: string): boolean {
  const says = textMatcher(phrase);
  if (says(n.title) || says(indexedPlaceText(n))) return true;
  for (const tag of effectiveNoteTags(n)) if (says(tag)) return true;
  for (const line of indexedBodyText(n).split(/\r?\n/)) {
    if (says(stripToPlainText(line)) || says(line)) return true;
  }
  return false;
}

/**
 * Whether a note says `query` as typed: several terms (`isPhraseQuery`), in that order, within one
 * line of the text the index reads (`indexedBodyText`, so a vault password is never consulted), in
 * its title, place name or tags. One term is never a phrase. Boosts exact phrase hits and enforces
 * quoted phrases and single punctuated tokens.
 */
export function noteSaysPhrase(n: LocalNote, query: string): boolean {
  if (!isPhraseQuery(query)) return false;
  return noteContainsExact(n, query);
}

/**
 * Check any strict contiguous terms in `query` against `n`: explicitly quoted
 * phrases (`"clean up"`, `"cleanup"`) and single whitespace tokens split by
 * punctuation or CJK segmentation (`encrypted-images`, `crypto.ts`). Plain
 * space-separated words pass unconditionally so they can match anywhere.
 */
export function noteMatchesStrictTerms(n: LocalNote, query: string): boolean {
  const terms = parseSearchQuery(query);
  for (const term of terms) {
    if (term.quoted || isPhraseQuery(term.raw)) {
      if (!noteContainsExact(n, term.raw)) return false;
    }
  }
  return true;
}

/**
 * Shared list search over a candidate array: ranked MiniSearch AND hits first, then multi-term
 * substring and compound-split matches (`notesHolding`) and optional date hits. Quoted phrases and
 * single punctuated tokens stay strict. Used by `NotesView` and the desktop bridge host.
 */
export function filterNotesByListSearch(
  query: string,
  list: readonly LocalNote[],
  opts?: {
    dated?: ReadonlySet<string>;
    isGated?: (n: LocalNote) => boolean;
    compareFallback?: (a: LocalNote, b: LocalNote) => number;
  },
): LocalNote[] {
  const terms = parseSearchQuery(query);
  const dated = opts?.dated;
  if (terms.length === 0 && !dated?.size) return [];

  const hitIds = searchNotes(query);
  const byId = new Map(list.map((n) => [n.id, n] as const));
  const ordered: LocalNote[] = [];
  for (const id of hitIds) {
    const hit = byId.get(id);
    if (hit) ordered.push(hit);
  }
  const ranked = new Set(hitIds);
  const holding = notesHolding(query);
  const extra = list.filter((n) => (holding.has(n.id) || Boolean(dated?.has(n.id))) && !ranked.has(n.id));
  if (opts?.compareFallback) extra.sort(opts.compareFallback);
  ordered.push(...extra);

  const isGated = opts?.isGated;
  const strictTerms = terms.filter((t) => t.quoted || isPhraseQuery(t.raw));
  const gatedMatch = isGated ? queryMatchesFields(query) : null;
  const filtered = ordered.filter((n) => {
    if (dated?.has(n.id)) return true;
    const gated = Boolean(isGated?.(n));
    if (gated && gatedMatch && !gatedMatch([n.title, ...n.tags])) return false;
    if (strictTerms.length > 0) {
      const safe = gated ? gatedSearchCopy(n) : n;
      for (const term of strictTerms) {
        if (!noteContainsExact(safe, term.raw)) return false;
      }
    }
    return true;
  });

  if (terms.length >= 2 && !terms.some((t) => t.quoted)) {
    const exact: LocalNote[] = [];
    const rest: LocalNote[] = [];
    for (const n of filtered) {
      const safe = isGated?.(n) ? gatedSearchCopy(n) : n;
      if (noteSaysPhrase(safe, query)) exact.push(n);
      else rest.push(n);
    }
    return [...exact, ...rest];
  }
  return filtered;
}

/**
 * The "last edited" date of a note: the last change to its title, its body or
 * a tracker value. A row written before the field reads its sync stamp.
 */
export function editedAtOf(n: Pick<LocalNote, 'editedAt' | 'updatedAt'>): string {
  return n.editedAt ?? n.updatedAt;
}

const titleCollator = new Intl.Collator(undefined, { sensitivity: 'base', numeric: true });

/**
 * The ordering rule for every notes surface: pinned (starred) notes float to the top regardless of
 * the user's choice, then the chosen sort field and direction. Every list that renders notes sorts
 * through this, so no pillar ignores pins or the sort pref.
 */
export function compareNotes(
  a: LocalNote,
  b: LocalNote,
  prefs: ListPrefs,
  /** The Journals pillar: the `created` sort orders by the day each entry is
   *  for, then by the time it was written. */
  entryDays = false,
  /** An item behind a shut gate sorts by the name its row shows, never by a
   *  name its content spells. */
  gated?: (n: LocalNote) => boolean,
): number {
  if (a.starred !== b.starred) return b.starred - a.starred;
  let cmp = 0;
  if (prefs.sortField === 'title') {
    // Sort on the displayed title so "Untitled (first body line)" notes
    // sort where the user sees them, not as blank strings.
    cmp = titleCollator.compare(deriveDisplayTitle(a, gated?.(a)), deriveDisplayTitle(b, gated?.(b)));
  } else if (prefs.sortField === 'size') {
    // The same measure the row displays - see `noteSizeBytes`.
    cmp = noteSizeBytes(a) - noteSizeBytes(b);
  } else if (prefs.sortField === 'created') {
    if (entryDays) {
      const da = entryDayOf(a);
      const db = entryDayOf(b);
      cmp = da < db ? -1 : da > db ? 1 : 0;
    }
    if (cmp === 0) cmp = a.createdAt < b.createdAt ? -1 : a.createdAt > b.createdAt ? 1 : 0;
  } else {
    const ea = editedAtOf(a);
    const eb = editedAtOf(b);
    cmp = ea < eb ? -1 : ea > eb ? 1 : 0;
  }
  // A tie never falls back to the order notes load in, which is `updatedAt`:
  // a read-only switch, a pin or a move bumps it, and a note sharing its date
  // with others (an import) would jump to the top. Creation,
  // then the id, never move.
  if (cmp === 0) cmp = a.createdAt < b.createdAt ? -1 : a.createdAt > b.createdAt ? 1 : 0;
  if (cmp === 0) cmp = a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
  return cmp * (prefs.sortDir === 'asc' ? 1 : -1);
}
