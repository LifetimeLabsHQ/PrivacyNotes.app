import { isStandaloneType } from './tasks/standaloneType';
import { taskTextOf } from './tasks/standaloneProjection';
import { parseLinkBody } from './linkBody';
import { isKnownNoteType } from './noteTypes';
import type { LocalNote } from './db';
import { notesById } from './notesById';
import { arabicSpacing, withoutArabicArticle } from './arabicFold';
import { hasCJK, segmentWords } from './cjkSegment';
import { ASCII_ONLY, foldText } from './textFold';
import {
  buildFoldedTermsPredicate,
  foldForMatch,
  parseSearchQuery,
  textMatcher,
  textTermsMatcher,
} from './textMatch';
import { perfSpan } from './perf';
import { nextTask } from './nextTask';
import { onLockWipe } from './lockWipe';
import { contactSearchText, parseContactBody } from './contactBody';
import { parseScene, sceneText } from './drawing/scene';
import { canvasText } from './canvas/doc';
import { SIGN_IN_NAMES, cardExtrasOf, customExtrasOf, identityExtrasOf, isPublicField, loginExtrasOf, personaExtrasOf, sshExtrasOf, wifiExtrasOf } from './loginExtras';
import { detectCardNetwork } from './cardBody';
import { parsePersonaBody, personaSearchText } from './personaBody';
import { identitySearchText, parseIdentityBody } from './identityBody';
import { parseVaultObject } from './vaultBody';
import { customSearchText } from './customBody';
import i18n from './i18n';
import { withoutDoodleData } from './doodle/doodleFence';
import { readLocation } from './noteLocation';
import { effectiveNoteTags } from './inlineTags';

/**
 * Client-side full-text search over decrypted notes using a compact packed-uint32
 * inverted index (single-doc terms stored inline as SMI numbers, multi-doc terms
 * compacted into sorted Uint32Arrays, rare-term-first AND intersection).
 */

// Keep symbols searchable as their own tokens, including an emoji's modifiers
// and joined components. A leading icon must not hide the first word.
const SPACE_OR_PUNCTUATION = /[\s\p{P}]+/u;
const SYMBOL = /\p{S}/u;
const SYMBOL_RUN = /(\p{S}[\p{S}\ufe0f\u200d]*)/u;
const ASCII_DELIM = /[^A-Za-z0-9]+/;

function defaultTokenize(text: string): string[] {
  if (!text) return [];
  if (ASCII_ONLY.test(text)) return text.split(ASCII_DELIM);
  const words = text.split(SPACE_OR_PUNCTUATION);
  return SYMBOL.test(text) ? words.flatMap((word) => word.split(SYMBOL_RUN)) : words;
}

function tokenize(text: string): string[] {
  if (!text) return [];
  if (!hasCJK(text)) return defaultTokenize(text);
  return segmentWords(text, defaultTokenize);
}

type IndexedDoc = {
  id: string;
  title: string;
  body: string;
  tagsText: string;
  place: string;
};

// Field presence bitmask packed into the low 4 bits of each uint32 posting:
// `((docIdx << 4) | mask) >>> 0`. Supports up to 268M docs at 4 bytes/posting.
const F_BODY = 1;
const F_PLACE = 2;
const F_TAGS = 4;
const F_TITLE = 8;

type PostingList = number | number[] | Uint32Array;

interface CompactIndex {
  docIds: (string | null)[];
  // Redacted searchable body text only (indexedBodyText); never holds raw LocalNote or vault secrets.
  docBodies: (string | null)[];
  docFolded: (string | null)[];
  idToDoc: Map<string, number>;
  postings: Map<string, PostingList>;
  // Prefix-bucketed vocabulary (keyed by 2-char prefix, or 1-char for length-1 terms)
  // so first-query prefix lookup sorts only the ~1% matching bucket instead of all 200k terms.
  termBuckets: Map<string, string[]>;
  prefix1ToKeys: Map<string, Set<string>>;
  sortedBuckets: Set<string>;
  liveCount: number;
  tombstones: number;
}

let index: CompactIndex | null = null;
// Wipes and full builds supersede a pending snapshot. The sync hook replays
// incremental edits after the swap, so typing cannot starve the build.
let buildGen = 0;

// Free the volatile in-memory search index on lock, sign-out, or unmount.
onLockWipe(() => {
  buildGen++;
  index = null;
  scratchFieldMasks.clear();
});

function createCompactIndex(): CompactIndex {
  return {
    docIds: [],
    docBodies: [],
    docFolded: [],
    idToDoc: new Map(),
    postings: new Map(),
    termBuckets: new Map(),
    prefix1ToKeys: new Map(),
    sortedBuckets: new Set(),
    liveCount: 0,
    tombstones: 0,
  };
}

function registerTermBucket(idx: CompactIndex, term: string): void {
  const bKey = term.length >= 2 ? term.slice(0, 2) : term;
  let bucket = idx.termBuckets.get(bKey);
  if (!bucket) {
    bucket = [term];
    idx.termBuckets.set(bKey, bucket);
    const p1 = term.charAt(0);
    let keys = idx.prefix1ToKeys.get(p1);
    if (!keys) {
      keys = new Set();
      idx.prefix1ToKeys.set(p1, keys);
    }
    keys.add(bKey);
  } else {
    bucket.push(term);
    idx.sortedBuckets.delete(bKey);
  }
}

function foldLineFast(s: string): string {
  if (!s) return '';
  if (ASCII_ONLY.test(s) && !s.includes('  ') && !s.includes('\t') && !s.includes('\r')) {
    return s.toLowerCase();
  }
  return foldForMatch(s);
}

function foldedCopy(doc: IndexedDoc, tags: readonly string[]): string {
  const parts: string[] = [foldLineFast(doc.title)];
  if (doc.body) {
    if (!doc.body.includes('\n')) {
      parts.push(foldLineFast(doc.body));
    } else {
      for (const line of doc.body.split('\n')) parts.push(foldLineFast(line));
    }
  } else {
    parts.push('');
  }
  for (const tag of tags) parts.push(foldLineFast(tag));
  parts.push(foldLineFast(doc.place));
  return parts.join('\n');
}

/** Tracker text shared by the full build and the incremental change detector. */
export function indexedVaultFields(n: LocalNote): string[] {
  const login = n.type === 'login' ? loginExtrasOf(n.trackers) : null;
  const extras = login ?? (n.type === 'identity' ? identityExtrasOf(n.trackers)
    : n.type === 'persona' ? personaExtrasOf(n.trackers)
    : n.type === 'custom' ? customExtrasOf(n.trackers)
    : n.type === 'card' ? cardExtrasOf(n.trackers)
    : n.type === 'wifi' ? wifiExtrasOf(n.trackers)
    : n.type === 'ssh-key' ? sshExtrasOf(n.trackers) : null);
  if (!extras) return [];
  // Allow only labels and public values so private fields stay out of the index.
  const fields = extras.fields.flatMap((f) => isPublicField(f) ? [f.label, f.value] : [f.label]);
  if (login) return [login.signIn ? SIGN_IN_NAMES[login.signIn] : '', ...(login.extraUsernames ?? []), ...login.extraUrls, ...fields];
  return fields;
}

/** The same safe projection feeds the index and the list's phrase check. */
export function indexedBodyText(n: LocalNote): string {
  if (isStandaloneType(n.type)) return taskTextOf(n);
  // A contact indexes its name, its numbers (as typed and as digits, so
  // "0176" finds "+49 176 ..."), its emails and its notes; never the uid,
  // the photo or the unmodelled extras.
  if (n.type === 'contact') return contactSearchText(parseContactBody(n.body));
  // A drawing indexes the words of its text boxes, never the scene JSON.
  if (n.type === 'drawing') {
    const scene = parseScene(n.body);
    return scene ? sceneText(scene) : '';
  }
  // A Canvas indexes readable node labels, cards, checklists, and links, never raw JSON.
  if (n.type === 'canvas') return canvasText(n.body);
  // A standalone Doodle holds freehand strokes with no text to search.
  if (n.type === 'doodle') return '';
  // A type this build does not know is opaque: its body is neither indexed
  // nor kept for the find bar, so a field a newer pillar keeps private is
  // not searchable on a build that cannot read it.
  if (!isKnownNoteType(n.type)) return '';
  // A bookmark indexes its URL and its notes, never the JSON around them.
  if (n.type === 'link') {
    const { url, notes } = parseLinkBody(n.body);
    return notes ? `${url}\n${notes}` : url;
  }
  // A doodle block's text is stroke data, never words.
  if (n.type !== 'login' && n.type !== 'card' && n.type !== 'ssh-key' && n.type !== 'identity' && n.type !== 'wifi' && n.type !== 'persona' && n.type !== 'custom') return withoutDoodleData(n.body);
  try {
    // A persona indexes its non-secret fields and its custom fields' names;
    // never the PIN, country, or a security answer.
    const extras = indexedVaultFields(n);
    if (n.type === 'persona') return [personaSearchText(parsePersonaBody(n.body)), ...extras].filter(Boolean).join('\n');
    if (n.type === 'identity') return [identitySearchText(parseIdentityBody(n.body)), ...extras].filter(Boolean).join('\n');
    if (n.type === 'custom') {
      if (!parseVaultObject(n.body)) return '';
      const bodyText = customSearchText(n.body, (k) => i18n.t(k));
      return [bodyText, ...extras].filter(Boolean).join('\n');
    }
    const d = JSON.parse(n.body);
    if (n.type === 'login') return [d.url ?? '', d.username ?? '', d.notes ?? '', ...extras].filter(Boolean).join('\n');
    if (n.type === 'card') return [d.cardholderName ?? '', typeof d.cardNumber === 'string' ? detectCardNetwork(d.cardNumber) : '', d.notes ?? '', ...extras].filter(Boolean).join('\n');
    if (n.type === 'wifi') return [d.ssid ?? '', d.security ?? '', d.notes ?? '', ...extras].filter(Boolean).join('\n');
    return [d.label ?? '', d.host ?? '', d.publicKey ?? '', d.notes ?? '', ...extras].filter(Boolean).join('\n');
  } catch {
    // Vault types hold raw JSON secrets; malformed JSON must never leak into search.
    return '';
  }
}

/**
 * The name the person gave the note's place ("Munich"), or empty: what the
 * index, the phrase check and the switcher's place line read, so the three
 * agree. Never the coordinates: a number finds too much.
 */
export function indexedPlaceText(n: LocalNote): string {
  return readLocation(n.trackers)?.label ?? '';
}

/**
 * The copy of a note the index reads while the PIN guards it: its stored title and tags, never its body
 * (so never a name the body spells, such as a contact's email or number) and never its place. The view
 * hands the index this in place of the note, so a guarded word finds nothing and the find bar is never
 * seeded from one; the whole note goes back in once its gate opens.
 */
export function gatedSearchCopy(n: LocalNote): LocalNote {
  // A login's custom fields and the place of any note live in its trackers,
  // so those go too.
  return { ...n, body: '', trackers: undefined };
}

function noteToDoc(n: LocalNote): IndexedDoc {
  // Tags are indexed for EVERY type: a tag is a label the user typed and the app shows in the list,
  // never a secret, so a tag on a task, journal, file, bookmark or vault item is found by typing its name.
  const tagsText = effectiveNoteTags(n).join(' ');
  return { id: n.id, title: n.title, body: indexedBodyText(n), tagsText, place: indexedPlaceText(n) };
}

/**
 * What the index stores for one token: its folded form, and beside it the
 * bare word when Arabic joined the definite article to it. A query is folded
 * but never stripped, so "امان" finds "الأمان", and a reader who types the
 * article still gets only the words that carry it.
 */
function indexTerms(term: string): string | string[] {
  const folded = foldText(term);
  const bare = withoutArabicArticle(folded);
  const joined = arabicSpacing(folded, '');
  if (joined !== folded) {
    const parts = arabicSpacing(folded, ' ').split(' ');
    return [joined, ...parts, ...(bare ? [arabicSpacing(bare, '')] : [])];
  }
  return bare ? [folded, bare] : folded;
}

/**
 * The terms the index stores for a text, each with the word it came from:
 * the same tokenizer and fold as the index, so the related notes of the
 * Connections panel (`relatedNotes.ts`) split and fold every language the
 * way search does, and can still show a shared word as the note spells it.
 */
export function termsWithWords(text: string): Array<[term: string, word: string]> {
  const out: Array<[string, string]> = [];
  for (const word of tokenize(text)) {
    if (!word) continue;
    const terms = indexTerms(word);
    for (const term of typeof terms === 'string' ? [terms] : terms) {
      if (term) out.push([term, word]);
    }
  }
  return out;
}

// Reused scratch map per document to avoid allocating 200k temporary Maps during builds.
const scratchFieldMasks = new Map<string, number>();

function isAsciiString(s: string): boolean {
  for (let i = 0; i < s.length; i++) {
    if (s.charCodeAt(i) > 127) return false;
  }
  return true;
}

function collectFieldTerms(text: string, bit: number): void {
  if (!text) return;
  // Fast zero-split ASCII path: scans alphanumeric runs by char code directly,
  // avoiding regex tests, split() arrays, foldText() and Arabic checks on 200k bookmarks.
  if (isAsciiString(text)) {
    const len = text.length;
    let start = -1;
    let hasUpper = false;
    for (let i = 0; i <= len; i++) {
      const c = i < len ? text.charCodeAt(i) : 0;
      const isLowerOrDigit = (c >= 97 && c <= 122) || (c >= 48 && c <= 57);
      const isUpper = c >= 65 && c <= 90;
      if (isLowerOrDigit || isUpper) {
        if (start === -1) {
          start = i;
          hasUpper = isUpper;
        } else if (isUpper) {
          hasUpper = true;
        }
      } else if (start !== -1) {
        const raw = text.slice(start, i);
        const term = hasUpper ? raw.toLowerCase() : raw;
        scratchFieldMasks.set(term, (scratchFieldMasks.get(term) ?? 0) | bit);
        start = -1;
      }
    }
    return;
  }
  const words = tokenize(text);
  for (let i = 0; i < words.length; i++) {
    const word = words[i]!;
    if (!word) continue;
    const terms = indexTerms(word);
    if (typeof terms === 'string') {
      if (terms) scratchFieldMasks.set(terms, (scratchFieldMasks.get(terms) ?? 0) | bit);
    } else {
      for (const term of terms) scratchFieldMasks.set(term, (scratchFieldMasks.get(term) ?? 0) | bit);
    }
  }
}

function addDocToIndex(idx: CompactIndex, n: LocalNote): void {
  const doc = noteToDoc(n);
  const docIdx = idx.docIds.length;
  idx.docIds.push(doc.id);
  idx.docBodies.push(doc.body);
  idx.docFolded.push(foldedCopy(doc, n.tags));
  idx.idToDoc.set(doc.id, docIdx);
  idx.liveCount++;

  scratchFieldMasks.clear();
  collectFieldTerms(doc.title, F_TITLE);
  collectFieldTerms(doc.tagsText, F_TAGS);
  collectFieldTerms(doc.place, F_PLACE);
  collectFieldTerms(doc.body, F_BODY);

  const postings = idx.postings;
  for (const [term, mask] of scratchFieldMasks) {
    const packed = ((docIdx << 4) | mask) >>> 0;
    const existing = postings.get(term);
    if (existing === undefined) {
      // Single-doc terms (~90% of bookmark URL slugs/IDs) store as a plain SMI number: 0 array overhead.
      postings.set(term, packed);
      registerTermBucket(idx, term);
    } else if (typeof existing === 'number') {
      postings.set(term, [existing, packed]);
    } else if (Array.isArray(existing)) {
      existing.push(packed);
    } else {
      // Incremental add onto a compacted Uint32Array: promote that single term to a mutable array.
      const next = Array.from(existing);
      next.push(packed);
      postings.set(term, next);
    }
  }
  scratchFieldMasks.clear();
}

function compactPostings(idx: CompactIndex): void {
  for (const [term, list] of idx.postings) {
    if (Array.isArray(list)) {
      idx.postings.set(term, Uint32Array.from(list));
    }
  }
}

function discardFromIndex(idx: CompactIndex, id: string): void {
  const docIdx = idx.idToDoc.get(id);
  if (docIdx === undefined) return;
  idx.idToDoc.delete(id);
  idx.docIds[docIdx] = null;
  idx.docBodies[docIdx] = null;
  idx.docFolded[docIdx] = null;
  idx.liveCount--;
  idx.tombstones++;
}

function getSortedBucket(idx: CompactIndex, bKey: string): string[] | undefined {
  const bucket = idx.termBuckets.get(bKey);
  if (!bucket) return undefined;
  if (!idx.sortedBuckets.has(bKey)) {
    bucket.sort();
    idx.sortedBuckets.add(bKey);
  }
  return bucket;
}

// Descending rank order of the 15 non-zero 4-bit field masks (for O(N) counting sort on single-term queries).
const MASK_DESC_ORDER: readonly number[] = (() => {
  const masks: number[] = [];
  for (let m = 1; m <= 15; m++) masks.push(m);
  const weight = (m: number) =>
    ((m & F_TITLE) ? 3 : 0) + ((m & F_TAGS) ? 2 : 0) + ((m & F_PLACE) ? 2 : 0) + ((m & F_BODY) ? 1 : 0);
  masks.sort((a, b) => weight(b) - weight(a) || b - a);
  return masks;
})();

function lowerBound(arr: string[], target: string): number {
  let lo = 0;
  let hi = arr.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (arr[mid]! < target) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

function findPosting(list: PostingList, docIdx: number): number {
  if (typeof list === 'number') return (list >>> 4) === docIdx ? list : 0;
  let lo = 0;
  let hi = list.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >>> 1;
    const entry = list[mid]!;
    const cur = entry >>> 4;
    if (cur === docIdx) return entry;
    if (cur < docIdx) lo = mid + 1;
    else hi = mid - 1;
  }
  return 0;
}

function postingLen(list: PostingList): number {
  return typeof list === 'number' ? 1 : list.length;
}

function postingScore(mask: number, df: number, liveCount: number, exact: boolean): number {
  let w = 0;
  if (mask & F_TITLE) w += 3;
  if (mask & F_TAGS) w += 2;
  if (mask & F_PLACE) w += 2;
  if (mask & F_BODY) w += 1;
  const idf = Math.log(1 + liveCount / (df + 1)) + 1;
  return w * idf * (exact ? 1.5 : 1);
}

/**
 * Full rebuild: the first pass and the many-changes fast path of
 * updateSearchIndex below, plus the seeding entry the search tests use.
 * At runtime the index has exactly one owner - the useSearchIndexSync
 * hook feeding this module from the notes state.
 */
export function buildSearchIndex(notes: LocalNote[]): void {
  const end = perfSpan('buildSearchIndex');
  buildGen++;
  const next = createCompactIndex();
  for (let i = 0; i < notes.length; i++) {
    addDocToIndex(next, notes[i]!);
  }
  compactPostings(next);
  index = next;
  end();
}

/** True once an index exists to answer queries. */
export function searchIndexReady(): boolean {
  return index !== null;
}

/** True when a change is big enough that one build beats per-note updates. */
export function wantsFullBuild(changed: { added: string[]; updated: string[]; removed?: string[] }): boolean {
  if (!index) return true;
  if (changed.added.length + changed.updated.length > index.liveCount / 2) return true;
  return index.tombstones + (changed.removed?.length ?? 0) > Math.max(1000, index.docIds.length * 0.25);
}

/** Number of live documents currently in the volatile search index. */
export function searchIndexSize(): number {
  return index ? index.liveCount : 0;
}

const SLICE_MS = 12;

/**
 * The full build in slices of about SLICE_MS, yielding to the main thread
 * between them, so a large vault never blocks input for the whole build.
 * The index already in place keeps answering until the new one is complete,
 * then the new index is swapped in at once.
 */
export async function buildSearchIndexSliced(notes: LocalNote[]): Promise<boolean> {
  const end = perfSpan('buildSearchIndex');
  const gen = ++buildGen;
  const next = createCompactIndex();
  let sliceStart = performance.now();
  for (let i = 0; i < notes.length; i++) {
    addDocToIndex(next, notes[i]!);
    if ((i & 255) === 255 && performance.now() - sliceStart > SLICE_MS) {
      await nextTask();
      if (gen !== buildGen) {
        end();
        return false;
      }
      sliceStart = performance.now();
    }
  }
  if (gen !== buildGen) {
    end();
    return false;
  }
  compactPostings(next);
  if (gen !== buildGen) {
    end();
    return false;
  }
  index = next;
  end();
  return true;
}

/**
 * Incremental update: add, replace or remove only the changed notes. Driven by useSearchIndexSync
 * (searchIndexSync.ts), which diffs the notes state. When most of the index changed anyway (a full
 * refresh replaces every row reference), one rebuild beats per-row discard-and-add.
 */
export function updateSearchIndex(
  notes: LocalNote[],
  changed: { added: string[]; updated: string[]; removed: string[] },
): void {
  if (!index || wantsFullBuild(changed)) {
    buildSearchIndex(notes);
    return;
  }

  const wanted = new Set(changed.updated);
  for (const id of changed.added) wanted.add(id);
  const edits = notesById(notes, wanted);

  for (const id of changed.removed) {
    discardFromIndex(index, id);
  }

  for (const id of changed.updated) {
    discardFromIndex(index, id);
    const note = edits.get(id);
    if (note) addDocToIndex(index, note);
  }

  for (const id of changed.added) {
    if (index.idToDoc.has(id)) continue;
    const note = edits.get(id);
    if (note) addDocToIndex(index, note);
  }
}

/**
 * The notes whose folded copy holds every query term. A word-prefix index cannot answer a match inside a
 * word ("wagen" in "Einkaufswagen"), a katakana word typed in hiragana, a Japanese word the segmenter cut
 * another way, or a compound split across two words ("cleanup" for "Clean Up"). Quoted phrases stay inside
 * one line; unquoted multi-word queries match all terms in any order. The list shows these after the ranked hits.
 */
export function notesHolding(query: string, skipIds?: ReadonlySet<string>): Set<string> {
  const found = new Set<string>();
  if (!index) return found;
  const idx = index;
  const matches = buildFoldedTermsPredicate(query, (term) => {
    const list = idx.postings.get(term);
    return list === undefined ? 0 : postingLen(list);
  });
  if (!matches) return found;
  const { docIds, docFolded } = idx;
  for (let i = 0; i < docIds.length; i++) {
    const id = docIds[i];
    if (!id) continue;
    if (skipIds && skipIds.has(id)) continue;
    const folded = docFolded[i];
    if (folded && matches(folded)) found.add(id);
  }
  return found;
}

type QueryTermSlice = {
  qTerm: string;
  terms: string[];
  lists: PostingList[];
  totalPostings: number;
};

function resolveQuerySlices(idx: CompactIndex, query: string): QueryTermSlice[] | null {
  const rawWords = tokenize(query);
  const qTerms: string[] = [];
  const seen = new Set<string>();
  for (let i = 0; i < rawWords.length; i++) {
    const w = rawWords[i]!;
    if (!w) continue;
    const f = arabicSpacing(foldText(w), '');
    if (!f || seen.has(f)) continue;
    seen.add(f);
    qTerms.push(f);
  }
  if (qTerms.length === 0) return null;

  const slices: QueryTermSlice[] = [];
  for (const qTerm of qTerms) {
    const terms: string[] = [];
    const lists: PostingList[] = [];
    let totalPostings = 0;
    if (qTerm.length === 1) {
      const keys = idx.prefix1ToKeys.get(qTerm);
      if (keys) {
        for (const bKey of keys) {
          const bucket = idx.termBuckets.get(bKey);
          if (!bucket) continue;
          for (let i = 0; i < bucket.length; i++) {
            const term = bucket[i]!;
            const list = idx.postings.get(term)!;
            terms.push(term);
            lists.push(list);
            totalPostings += postingLen(list);
          }
        }
      }
    } else {
      const bucket = getSortedBucket(idx, qTerm.slice(0, 2));
      if (bucket) {
        const lo = lowerBound(bucket, qTerm);
        for (let i = lo; i < bucket.length; i++) {
          const term = bucket[i]!;
          if (!term.startsWith(qTerm)) break;
          const list = idx.postings.get(term)!;
          terms.push(term);
          lists.push(list);
          totalPostings += postingLen(list);
        }
      }
    }
    if (totalPostings === 0) return null;
    slices.push({ qTerm, terms, lists, totalPostings });
  }
  return slices;
}

export function searchNotes(query: string, unordered = false): string[] {
  if (!index || !query.trim()) return [];
  const slices = resolveQuerySlices(index, query);
  if (!slices) return [];

  const { docIds, liveCount } = index;
  // Fast path: single exact/prefix term with one posting list (e.g. "Benchmark" hitting 200k docs).
  // Every posting shares df and exactness, so 16-bucket counting sort by field mask avoids a 200k Map + sort.
  if (slices.length === 1 && slices[0]!.lists.length === 1) {
    const list = slices[0]!.lists[0]!;
    if (typeof list === 'number') {
      const id = docIds[list >>> 4];
      return id ? [id] : [];
    }
    if (unordered) {
      const ids: string[] = [];
      for (const entry of list) {
        const id = docIds[entry >>> 4];
        if (id) ids.push(id);
      }
      return ids;
    }
    const counts = new Int32Array(16);
    let total = 0;
    for (let j = 0; j < list.length; j++) {
      const entry: number = list[j]!;
      if (docIds[entry >>> 4] === null) continue;
      counts[entry & 0xf]!++;
      total++;
    }
    if (total === 0) return [];
    const offsets = new Int32Array(16);
    let cursor = 0;
    for (let k = 0; k < MASK_DESC_ORDER.length; k++) {
      const m = MASK_DESC_ORDER[k]!;
      offsets[m] = cursor;
      cursor += counts[m]!;
    }
    const out: string[] = [];
    out.length = total;
    for (let j = 0; j < list.length; j++) {
      const entry: number = list[j]!;
      const id = docIds[entry >>> 4];
      if (!id) continue;
      const m = entry & 0xf;
      out[offsets[m]!] = id;
      offsets[m] = offsets[m]! + 1;
    }
    return out;
  }

  // Rare-term-first AND intersection: seed candidates from the rarest query term,
  // then binary-search larger posting lists instead of scoring the whole vault.
  slices.sort((a, b) => a.totalPostings - b.totalPostings);
  let scores = new Map<number, number>();

  const first = slices[0]!;
  for (let t = 0; t < first.lists.length; t++) {
    const list = first.lists[t]!;
    const exact = first.terms[t] === first.qTerm;
    const df = postingLen(list);
    if (typeof list === 'number') {
      const docIdx = list >>> 4;
      if (docIds[docIdx] === null) continue;
      const s = unordered ? 0 : postingScore(list & 0xf, df, liveCount, exact);
      scores.set(docIdx, (scores.get(docIdx) ?? 0) + s);
    } else {
      for (let j = 0; j < list.length; j++) {
        const entry: number = list[j]!;
        const docIdx = entry >>> 4;
        if (docIds[docIdx] === null) continue;
        const s = unordered ? 0 : postingScore(entry & 0xf, df, liveCount, exact);
        scores.set(docIdx, (scores.get(docIdx) ?? 0) + s);
      }
    }
  }
  if (scores.size === 0) return [];

  for (let sIdx = 1; sIdx < slices.length; sIdx++) {
    const slice = slices[sIdx]!;
    const next = new Map<number, number>();
    if (slice.lists.length <= 8 && scores.size * 16 < slice.totalPostings) {
      for (const [docIdx, prevScore] of scores) {
        let added = 0;
        let matched = false;
        for (let t = 0; t < slice.lists.length; t++) {
          const list = slice.lists[t]!;
          const entry = findPosting(list, docIdx);
          if (entry === 0) continue;
          matched = true;
          if (!unordered) added += postingScore(entry & 0xf, postingLen(list), liveCount, slice.terms[t] === slice.qTerm);
        }
        if (matched) next.set(docIdx, prevScore + added);
      }
    } else {
      for (let t = 0; t < slice.lists.length; t++) {
        const list = slice.lists[t]!;
        const exact = slice.terms[t] === slice.qTerm;
        const df = postingLen(list);
        if (typeof list === 'number') {
          const docIdx = list >>> 4;
          const prev = scores.get(docIdx);
          if (prev === undefined) continue;
          const s = unordered ? 0 : postingScore(list & 0xf, df, liveCount, exact);
          next.set(docIdx, (next.get(docIdx) ?? prev) + s);
        } else {
          for (let j = 0; j < list.length; j++) {
            const entry: number = list[j]!;
            const docIdx = entry >>> 4;
            const prev = scores.get(docIdx);
            if (prev === undefined) continue;
            const s = unordered ? 0 : postingScore(entry & 0xf, df, liveCount, exact);
            next.set(docIdx, (next.get(docIdx) ?? prev) + s);
          }
        }
      }
    }
    scores = next;
    if (scores.size === 0) return [];
  }

  if (unordered) return Array.from(scores.keys(), (i) => docIds[i]!);
  const ranked = Array.from(scores.entries());
  ranked.sort((a, b) => b[1] - a[1]);
  const out: string[] = [];
  out.length = ranked.length;
  for (let i = 0; i < ranked.length; i++) out[i] = docIds[ranked[i]![0]]!;
  return out;
}

/**
 * The words in one hit's body that made it a hit, as the note spells them: "grow" reports "Growth".
 * The index stores folded terms and the find bar matches the text as written, so each term goes back
 * through the body's words, line by line and only until every term has a spelling (this runs on each
 * query change). Empty for a hit on title or tags alone. A note from `notesHolding` gets the body's text where the query matched.
 */
export function searchBodyTerms(query: string, id: string): string[] {
  if (!index || !query.trim()) return [];
  const docIdx = index.idToDoc.get(id);
  if (docIdx === undefined) return [];
  const body = index.docBodies[docIdx];
  if (body === null || body === undefined) return [];

  // Check ONLY this one document against the query slices (O(log df), never a full vault search).
  const slices = resolveQuerySlices(index, query);
  let isIndexHit = slices !== null;
  const bodyMatchedTerms: string[] = [];
  if (slices) {
    for (const slice of slices) {
      let matchedAnyField = false;
      for (let t = 0; t < slice.lists.length; t++) {
        const entry = findPosting(slice.lists[t]!, docIdx);
        if (entry === 0) continue;
        matchedAnyField = true;
        if ((entry & F_BODY) !== 0) bodyMatchedTerms.push(slice.terms[t]!);
      }
      if (!matchedAnyField) {
        isIndexHit = false;
        break;
      }
    }
  }

  if (!isIndexHit) {
    if (!body) return [];
    const terms = parseSearchQuery(query);
    const literal = terms.length === 1 && terms[0]!.quoted ? terms[0]!.raw : query;
    const match = terms.length === 1 && !terms[0]!.quoted ? textTermsMatcher(query) : textMatcher(literal, terms[0]?.quoted);
    for (const line of body.split('\n')) {
      const found = match(line);
      if (found) return [line.slice(found.start, found.end)];
    }
    return [];
  }

  if (bodyMatchedTerms.length === 0 || !body) return [];
  const spellings = new Map<string, Map<string, string>>();
  for (const term of bodyMatchedTerms) {
    if (!spellings.has(term)) spellings.set(term, new Map());
  }
  let missing = spellings.size;
  for (const line of body.split('\n')) {
    for (const word of tokenize(line)) {
      if (!word) continue;
      const terms = indexTerms(word);
      for (const term of typeof terms === 'string' ? [terms] : terms) {
        const found = spellings.get(term);
        if (!found || found.has(word.toLowerCase())) continue;
        if (found.size === 0) missing -= 1;
        found.set(word.toLowerCase(), word);
      }
    }
    if (missing === 0) break;
  }
  const words = new Map<string, string>();
  for (const found of spellings.values()) {
    for (const [key, word] of found) if (!words.has(key)) words.set(key, word);
  }
  return [...words.values()];
}

/**
 * Whether a query is a phrase: anything the tokenizer splits into more than one term, so a space but also
 * a hyphen, a dot or an apostrophe: "encrypted-images" is two terms to the index and one string to the
 * reader, and the list and the bar treat it as the string. A single term keeps prefix matching.
 */
export function isPhraseQuery(query: string): boolean {
  return tokenize(query.trim()).filter(Boolean).length > 1;
}

/**
 * What the find bar tries for a hit, in order. A phrase stays whole, including a Persian half-space. The bar matches
 * a literal run of text, so a note holding the words scattered, or a phrase typed without the note's accents,
 * opens no bar. A quoted phrase unwraps its quotes. A single term goes in as typed first (a prefix lights up
 * inside every word it starts), then the note's spellings of the matched words, shortest first, minus case-only repeats.
 */
export function searchSeedCandidates(query: string, bodyTerms: string[]): string[] {
  if (bodyTerms.length === 0) return [];
  const terms = parseSearchQuery(query);
  const raw = terms.length === 1 && terms[0]!.quoted ? terms[0]!.raw : query;
  const typed = raw.trim().replace(/\s+/g, ' ');
  if (isPhraseQuery(typed)) {
    if (terms.some((term) => term.quoted)) return [typed];
    // Find and replace stays literal. Only offer the entire source spelling
    // of the phrase, never its individual tokens.
    const folded = foldText(typed);
    return [typed, ...bodyTerms.filter((word) =>
      word.includes('\u200c') && arabicSpacing(foldText(word), ' ') === folded)];
  }
  const lower = typed.toLowerCase();
  const resolved = bodyTerms.filter((t) => t.toLowerCase() !== lower).sort((a, b) => a.length - b.length);
  return [typed, ...resolved];
}
