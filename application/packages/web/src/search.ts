import MiniSearch from 'minisearch';
import { parseLinkBody } from './linkBody';
import { isKnownNoteType } from './noteTypes';
import type { LocalNote } from './db';
import { withoutArabicArticle } from './arabicFold';
import { hasCJK, segmentWords } from './cjkSegment';
import { foldText } from './textFold';
import {
  buildFoldedTermsPredicate,
  foldForMatch,
  parseSearchQuery,
  textMatcher,
  textTermsMatcher,
} from './textMatch';
import { perfSpan } from './perf';
import { contactSearchText, parseContactBody } from './contactBody';
import { parseScene, sceneText } from './drawing/scene';
import { canvasText } from './canvas/doc';
import { cardExtrasOf, identityExtrasOf, isPublicField, loginExtrasOf, personaExtrasOf, sshExtrasOf, wifiExtrasOf } from './loginExtras';
import { parsePersonaBody, personaSearchText } from './personaBody';
import { identitySearchText, parseIdentityBody } from './identityBody';
import { withoutDoodleData } from './doodle/doodleFence';
import { readLocation } from './noteLocation';
import { effectiveNoteTags } from './inlineTags';

/**
 * Client-side full-text search over decrypted notes.
 * Uses incremental updates after the initial full build.
 */

// MiniSearch's default tokenizer splits on whitespace and punctuation, which
// collapses a whole Japanese or Chinese sentence into one token. Route CJK text
// through Intl.Segmenter word segmentation instead; leave everything else on the
// exact default so Latin tokenization is unchanged. Used for both indexing and
// querying (see below) so documents and queries segment identically.
// Spec: docs/internal/specs/i18n-cjk-plan.md (CJK tokenization)
const defaultTokenize = MiniSearch.getDefault('tokenize') as (
  text: string,
  fieldName?: string,
) => string[];

function tokenize(text: string, fieldName?: string): string[] {
  if (!hasCJK(text)) return defaultTokenize(text, fieldName);
  return segmentWords(text);
}

type IndexedDoc = {
  id: string;
  title: string;
  body: string;
  tagsText: string;
  place: string;
};

let index: MiniSearch<IndexedDoc> | null = null;

/** Set of all IDs currently in the index, for fast has-checks. */
const indexedIds = new Set<string>();

/**
 * Every indexed note as folded text, one line each for the title, a body line
 * and a tag, made from the same copy the index read, so a note behind its PIN
 * holds its title and tags only. A line break keeps a phrase inside one line.
 * Built with the index, so a keystroke never folds a note.
 */
const foldedNotes = new Map<string, string>();

function foldedCopy(doc: IndexedDoc, tags: readonly string[]): string {
  return [doc.title, ...doc.body.split('\n'), ...tags, doc.place].map(foldForMatch).join('\n');
}

/**
 * The body text the index reads for a note: the markdown body, or for a
 * vault item the fields that are safe to search. A password is never in it,
 * and neither is a card number. Exported so the phrase check the list runs
 * on a hit (`noteSaysPhrase` in notesViewUtils) reads exactly what the index
 * read, and never more.
 */
export function indexedBodyText(n: LocalNote): string {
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
    return notes ? `${url} ${notes}` : url;
  }
  // A doodle block's text is stroke data, never words.
  if (n.type !== 'login' && n.type !== 'card' && n.type !== 'ssh-key' && n.type !== 'identity' && n.type !== 'wifi' && n.type !== 'persona') return withoutDoodleData(n.body);
  try {
    // A persona indexes its names, username, email, city and company, and its
    // custom fields' names; never the PIN or a security answer.
    // Spec: docs/contrib/personas.md (section 4.3)
    if (n.type === 'persona') {
      const extras = personaExtrasOf(n.trackers).fields.flatMap((f) => (isPublicField(f) ? [f.label, f.value] : [f.label]));
      return [personaSearchText(parsePersonaBody(n.body)), ...extras].filter(Boolean).join(' ');
    }
    if (n.type === 'identity') {
      const e = identityExtrasOf(n.trackers);
      const extras = e.fields.flatMap((f) => (isPublicField(f) ? [f.label, f.value] : [f.label]));
      return [identitySearchText(parseIdentityBody(n.body)), ...extras].filter(Boolean).join(' ');
    }
    const d = JSON.parse(n.body);
    if (n.type === 'login') {
      // Extra websites and custom field names are searchable; a field's
      // value only when the field is a text field. A site passkey never is:
      // the fields are named one by one, so `passkeys` stays out.
      // Spec: docs/contrib/passkeys.md (P26)
      const e = loginExtrasOf(n.trackers);
      const extras = [...e.extraUrls, ...e.fields.flatMap((f) => (isPublicField(f) ? [f.label, f.value] : [f.label]))];
      return [d.url ?? '', d.username ?? '', d.notes ?? '', ...extras].join(' ');
    }
    if (n.type === 'card') {
      const e = cardExtrasOf(n.trackers);
      const extras = e.fields.flatMap((f) => (isPublicField(f) ? [f.label, f.value] : [f.label]));
      return [d.cardholderName ?? '', d.notes ?? '', ...extras].join(' ');
    }
    if (n.type === 'wifi') {
      const e = wifiExtrasOf(n.trackers);
      const extras = e.fields.flatMap((f) => (isPublicField(f) ? [f.label, f.value] : [f.label]));
      return [d.ssid ?? '', d.security ?? '', d.notes ?? '', ...extras].join(' ');
    }
    const e = sshExtrasOf(n.trackers);
    const extras = e.fields.flatMap((f) => (isPublicField(f) ? [f.label, f.value] : [f.label]));
    return [d.label ?? '', d.host ?? '', d.publicKey ?? '', d.notes ?? '', ...extras].join(' ');
  } catch {
    return n.body;
  }
}

/**
 * The name the person gave the note's place ("Munich"), or empty: what the
 * index, the phrase check and the switcher's place line read, so the three
 * agree. Never the coordinates: a number finds too much (GitHub #753).
 */
export function indexedPlaceText(n: LocalNote): string {
  return readLocation(n.trackers)?.label ?? '';
}

/**
 * The copy of a note the index reads while the PIN guards it: its stored
 * title and its tags, never its body, and so never a name its body spells (a
 * contact's email or number, a bookmark's domain), and never its place. The view hands the index
 * this in place of the note, so a word from a guarded body finds nothing and
 * the find bar is never seeded from one; the whole note goes back in once its
 * gate opens. Tested in tests/lockGateReads.test.ts.
 */
export function gatedSearchCopy(n: LocalNote): LocalNote {
  // A login's custom fields and the place of any note live in its trackers,
  // so those go too.
  return { ...n, body: '', trackers: undefined };
}

function noteToDoc(n: LocalNote): IndexedDoc {
  // Tags are indexed for EVERY type. A tag is a label the user typed and the
  // app shows in the list; it is never a secret, and dropping it here meant a
  // tag on a task, a journal, a file, a bookmark or a vault item could not be
  // found by typing its name - only by clicking the tag rail. Bookmarks made
  // that plain: the pillar's own search box matched tags, this index did not,
  // which is one reason the pane grew a private search (2026-08-22).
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
    const terms = indexTerms(word);
    for (const term of typeof terms === 'string' ? [terms] : terms) out.push([term, word]);
  }
  return out;
}

function createIndex(): MiniSearch<IndexedDoc> {
  return new MiniSearch<IndexedDoc>({
    fields: ['title', 'body', 'tagsText', 'place'],
    // A hit carries the body text it was indexed from, so searchBodyTerms
    // can hand the find bar the note's own spelling of a folded word. It is
    // the indexedBodyText projection, so a vault password is never in it.
    storeFields: ['id', 'body'],
    tokenize,
    processTerm: indexTerms,
    searchOptions: {
      // Same tokenizer at query time, or CJK queries would split differently
      // from the indexed documents and never match.
      tokenize,
      processTerm: foldText,
      // No typo tolerance, in any script. One edit on a short word is another
      // word ("test" reaches "best", "100" reaches "10"), so a note was listed
      // for a word it does not hold and the find bar had nothing of the
      // reader's to show. Prefix matching covers a word as it is typed.
      fuzzy: false,
      prefix: true,
      // A place name is a label the person typed, like a tag.
      boost: { title: 3, tagsText: 2, place: 2 },
      // Every word of a query must match. A note that holds one word of
      // "encrypted on this device" is not what somebody typing that wants.
      // The phrase itself is the list's job (`noteSaysPhrase`), and this is
      // its cheap first cut: a note that says the phrase holds every word.
      combineWith: 'AND',
    },
  });
}

/**
 * Full rebuild: the first pass and the many-changes fast path of
 * updateSearchIndex below, plus the seeding entry the search tests use.
 * At runtime the index has exactly one owner - the useSearchIndexSync
 * hook feeding this module from the notes state.
 */
export function buildSearchIndex(notes: LocalNote[]): void {
  const end = perfSpan('buildSearchIndex');
  index = createIndex();
  indexedIds.clear();
  foldedNotes.clear();
  const docs: IndexedDoc[] = [];
  for (const n of notes) {
    const doc = noteToDoc(n);
    docs.push(doc);
    indexedIds.add(doc.id);
    foldedNotes.set(doc.id, foldedCopy(doc, n.tags));
  }
  index.addAll(docs);
  end();
}

/** True once an index exists to answer queries. */
export function searchIndexReady(): boolean {
  return index !== null;
}

/** True when a change is big enough that one build beats per-note updates. */
export function wantsFullBuild(changed: { added: string[]; updated: string[] }): boolean {
  return !index || changed.added.length + changed.updated.length > indexedIds.size / 2;
}

const SLICE_MS = 12;
const yieldToMain = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

/**
 * The full build in slices of about SLICE_MS, yielding to the main thread
 * between them, so a large vault never blocks input for the whole build.
 * The index already in place keeps answering until the new one is complete,
 * then both the index and the folded copies are swapped in at once.
 */
export async function buildSearchIndexSliced(notes: LocalNote[]): Promise<void> {
  const end = perfSpan('buildSearchIndex');
  const next = createIndex();
  const ids = new Set<string>();
  const folded = new Map<string, string>();
  let sliceStart = performance.now();
  for (const n of notes) {
    const doc = noteToDoc(n);
    next.add(doc);
    ids.add(doc.id);
    folded.set(doc.id, foldedCopy(doc, n.tags));
    if (performance.now() - sliceStart > SLICE_MS) {
      await yieldToMain();
      sliceStart = performance.now();
    }
  }
  index = next;
  indexedIds.clear();
  for (const id of ids) indexedIds.add(id);
  foldedNotes.clear();
  for (const [id, text] of folded) foldedNotes.set(id, text);
  end();
}

/**
 * Incremental update - add/replace/remove only changed notes. Driven by
 * useSearchIndexSync (searchIndexSync.ts), which diffs the notes state,
 * so a note is searchable the moment it exists - no refresh needed.
 * When most of the index changed anyway (a full refresh replaces every
 * row reference), one rebuild beats per-row discard-and-add.
 */
export function updateSearchIndex(
  notes: LocalNote[],
  changed: { added: string[]; updated: string[]; removed: string[] },
): void {
  if (!index || wantsFullBuild(changed)) {
    buildSearchIndex(notes);
    return;
  }

  const notesById = new Map(notes.map((n) => [n.id, n]));

  // Remove deleted notes from index.
  for (const id of changed.removed) {
    if (indexedIds.has(id)) {
      index.discard(id);
      indexedIds.delete(id);
    }
    foldedNotes.delete(id);
  }

  // Update modified notes (remove + re-add).
  for (const id of changed.updated) {
    if (indexedIds.has(id)) {
      index.discard(id);
      indexedIds.delete(id);
    }
    foldedNotes.delete(id);
    const note = notesById.get(id);
    if (note) {
      const doc = noteToDoc(note);
      index.add(doc);
      indexedIds.add(id);
      foldedNotes.set(id, foldedCopy(doc, note.tags));
    }
  }

  // Add brand-new notes.
  for (const id of changed.added) {
    if (indexedIds.has(id)) continue;
    const note = notesById.get(id);
    if (note) {
      const doc = noteToDoc(note);
      index.add(doc);
      indexedIds.add(id);
      foldedNotes.set(id, foldedCopy(doc, note.tags));
    }
  }
}

/**
 * The notes whose folded copy holds every query term: a word-prefix index
 * cannot answer a match inside a word ("wagen" in "Einkaufswagen"), a katakana
 * word typed in hiragana, a Japanese word the segmenter cut another way, or a
 * compound word split across two words ("cleanup" for "Clean Up"). Quoted
 * phrases stay inside one line; unquoted multi-word queries match all terms in
 * any order. The notes list shows these after the index's ranked hits.
 */
export function notesHolding(query: string): Set<string> {
  const found = new Set<string>();
  const matches = buildFoldedTermsPredicate(query);
  if (!matches) return found;
  for (const [id, folded] of foldedNotes) if (matches(folded)) found.add(id);
  return found;
}

export function searchNotes(query: string): string[] {
  if (!index || !query.trim()) return [];
  return index.search(query).map((r) => String(r.id));
}

/**
 * The words in one hit's body that made it a hit for `query`, as the note
 * spells them: "grow" reports "Growth", "securite" reports "Sécurité" and
 * "امان" reports "الأمان". MiniSearch resolves a query to the folded terms it
 * stores, and the find bar matches the text as written, so each matched term
 * goes back through the body's own words to the spellings that fold to it,
 * in query order. The body is read line by line, with the tokenizer the index
 * chose for the whole body, and only until every term has a spelling: this
 * runs on each query change, and a long note is paid for only up to the
 * words it needs. Empty when the note was a hit on its title or its tags
 * alone, which the editor has no text for. A note the index did not return,
 * listed because it holds the query inside a word or across a compound split
 * (`notesHolding`), gets the body's own text where the query matched. The find
 * bar tries these after the typed string (GitHub #288).
 */
export function searchBodyTerms(query: string, id: string): string[] {
  if (!index || !query.trim()) return [];
  const hit = index.search(query).find((r) => String(r.id) === id);
  if (!hit) {
    const terms = parseSearchQuery(query);
    const body = String(index.getStoredFields(id)?.body ?? '');
    if (!body) return [];
    const literal = terms.length === 1 && terms[0]!.quoted ? terms[0]!.raw : query;
    const match = terms.length === 1 && !terms[0]!.quoted ? textTermsMatcher(query) : textMatcher(literal);
    for (const line of body.split('\n')) {
      const found = match(line);
      if (found) return [line.slice(found.start, found.end)];
    }
    return [];
  }
  const spellings = new Map<string, Map<string, string>>();
  for (const term of hit.terms) {
    if (hit.match[term]?.includes('body')) spellings.set(term, new Map());
  }
  if (spellings.size === 0) return [];
  const body = String(hit.body ?? '');
  const tokenizeLine = hasCJK(body) ? segmentWords : defaultTokenize;
  let missing = spellings.size;
  for (const line of body.split('\n')) {
    for (const word of tokenizeLine(line)) {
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
 * Whether a query is a phrase: anything the tokenizer splits into more than
 * one term. A space, but also a hyphen, a dot or an apostrophe:
 * "encrypted-images" is two terms to the index and one string to the reader,
 * and the list and the bar both treat it as the string. A single term keeps
 * prefix matching.
 */
export function isPhraseQuery(query: string): boolean {
  return tokenize(query.trim()).length > 1;
}

/**
 * What the find bar tries for a hit, in order. A phrase goes in as typed and
 * nothing else: the bar matches a literal run of text, and a note that holds
 * the words scattered gets no bar rather than one term of it. A single quoted
 * phrase unwraps its quotes so `"encrypted on this device"` highlights inside
 * the note. A phrase typed without the accents the note writes is listed and
 * opens no bar, for the same reason. A single term goes in as typed first -
 * the reader's own string, and a prefix lights up inside every word it starts
 * - then the note's own spellings of the words the index matched, shortest
 * first, for the text the typed string cannot reach as written (a word typed
 * without its accents, its diacritics, its Arabic article, or a compound
 * split). A spelling that differs from the typed string only in case is
 * dropped: the bar ignores case, so it would repeat the first try. Empty when
 * nothing in the body matched.
 */
export function searchSeedCandidates(query: string, bodyTerms: string[]): string[] {
  if (bodyTerms.length === 0) return [];
  const terms = parseSearchQuery(query);
  const raw = terms.length === 1 && terms[0]!.quoted ? terms[0]!.raw : query;
  const typed = raw.trim().replace(/\s+/g, ' ');
  if (isPhraseQuery(typed)) return [typed];
  const lower = typed.toLowerCase();
  const resolved = bodyTerms.filter((t) => t.toLowerCase() !== lower).sort((a, b) => a.length - b.length);
  return [typed, ...resolved];
}
