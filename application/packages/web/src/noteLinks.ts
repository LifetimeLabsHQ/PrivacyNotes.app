/**
 * The `[[note-link]]` syntax, in one place: what a target may contain, how a
 * target resolves to a note, and how a rename carries every link with it.
 *
 * A note-link stores its target as the target note's TITLE, not its id,
 * because the title is the portable form: `[[Some note]]` is what an Obsidian
 * vault writes, what our markdown export prints, and what a markdown folder
 * holds on disk. Storing ids instead would break that round trip with every
 * other app, so a rename rewrites the links rather than the format (#238).
 *
 * Three call sites share this module and MUST stay in agreement, because the
 * failure when they drift is a link that looks right and goes nowhere:
 *   - the importers write targets with `noteLinkTarget`;
 *   - navigation resolves a target to a note with `noteLinkKey`;
 *   - a rename moves the links with `retargetNoteLinks`, which matches with
 *     that same key, so it moves exactly the links a click would have followed.
 *
 * A target can also name a HEADING in its note, `[[Note#Heading]]`, or in the
 * note that holds the link, `[[#Heading]]`: the Obsidian form, which the
 * parse rules already accept. `parseNoteLinkTarget` splits the two parts.
 *
 * Pure: no DOM, no I/O, one string in and one string out. `useNoteEditing.ts`
 * owns the rename call site and the rules about WHICH notes are rewritten.
 * The edge cases are pinned by `tests/noteLinks.test.ts`.
 */

/**
 * What counts as a note-link. Mirrors the paste rule in `NoteLink.tsx`, and
 * the two must agree: a shape the editor turns into a link but this pass does
 * not recognise is a link that silently stops following its target.
 *
 * The last branch is no link: it steps over a `[[` that opens none, up to the
 * next `]`, because a link opening at a later bracket before that `]` would
 * fail the same way. Without it a long run of `[` was rescanned from every
 * bracket (external report, 2026-10-24, bug report 23.1). A match from it has
 * no groups, and the loops below skip it.
 */
const NOTE_LINK_RE = /\[\[([^\]|]+?)(?:\|([^\]]+?))?\]\]|\[\[[^\]|][^\]]*/g;

/**
 * Marker appended after a note-link (`[[Note]]<!--suggested-->`) when it was
 * inserted from Suggested connections, so the editor and Connections panel can
 * show its sparkle mark after reload and sync while staying plain markdown.
 */
export const SUGGESTED_LINK_MARKER = '<!--suggested-->';

/**
 * Regions markdown treats as code, where `[[x]]` is literal text the editor
 * never renders as a link. Rewriting inside one would edit the user's content.
 * Same set and same reasoning as `linkify.ts`, including its known gap: an
 * INDENTED code block is not detected, because four spaces after a list item
 * is list continuation rather than code.
 */
const CODE_RE: RegExp[] = [
  /```[\s\S]*?```/g,
  /~~~[\s\S]*?~~~/g,
  /`[^`\n]*`/g,
];

/**
 * Turn a note title into a target that survives `[[...]]`.
 *
 * Every importer that writes a note-link runs its target through this. A title
 * really can hold a pipe ("Recipes | 2024" is an ordinary Evernote title), and
 * writing it raw produces `[[Recipes | 2024]]`, which the editor parses as a
 * link to "Recipes" displayed as "2024" - wrong target AND wrong text.
 *
 * The sanitized target no longer equals the note's title, which is why
 * `noteLinkKey` exists: resolution compares the two through the same rule, so
 * the link still finds its note and the note keeps the title the user gave it.
 * Change one of these two functions and you must change the other.
 */
export function noteLinkTarget(title: string): string {
  return title.replace(/[[\]|]/g, ' ').replace(/\s+/g, ' ').trim();
}

/**
 * The key a target and a title are compared on. Case-insensitive, because
 * `[[recipes]]` has always found the note titled "Recipes", and through
 * `noteLinkTarget` so a title the syntax cannot hold still resolves.
 *
 * Callers match on the exact title FIRST and fall back to this, so a note
 * whose real title is written out beats a near-miss.
 */
export function noteLinkKey(value: string): string {
  return noteLinkTarget(value).toLowerCase();
}

/**
 * Every live note a `[[link]]` could mean, in the order they were given.
 *
 * It returns a list rather than a note because the resolver must not choose
 * between two notes that carry the same title. It used to take the first
 * match from a newest-first list, and an import is how a stranger gets a
 * note into somebody's account: imported notes keep the timestamp their file
 * declares, and the starter notes ship fixed, published titles that link to
 * one another. No sort order fixes that, because every field the choice
 * could rank on comes out of the same file. The caller discloses the
 * ambiguity instead, which is the answer the rename path already gives to
 * the same question.
 *
 * The two passes are the ones the resolver always ran: the exact title
 * first, so a note whose real title is written out beats a near-miss, then
 * the key, so a title the syntax cannot hold verbatim still resolves.
 */
export function resolveNoteLinkMatches<T extends { title: string }>(
  notes: readonly T[],
  target: string,
  nameOf: (note: T) => string = (n) => n.title,
): T[] {
  const lower = target.toLowerCase();
  const exact = notes.filter((n) => nameOf(n).toLowerCase() === lower);
  if (exact.length > 0) return exact;
  const key = noteLinkKey(target);
  return key ? notes.filter((n) => noteLinkKey(nameOf(n)) === key) : [];
}

/**
 * The longest note part `parseNoteLinkTarget` asks `hasNote` about. Each
 * question costs its length, and asking at every `#` of a long run of them was
 * quadratic (external report, 2026-10-24, bug report 23.2). The title field
 * takes 200 characters; a longer part falls to the split from the left.
 */
const NOTE_PART_MAX = 1000;

/**
 * Split a target into the note it names and the heading inside that note.
 *
 * A title may hold a `#` ("C# tips", "Issue #42") and links to such notes
 * must keep working, so the whole target is tried as a title FIRST. Then
 * each `#` from right to left, so the longest note name wins: `[[C# tips#Setup]]`
 * is "C# tips" at Setup even when a note "C" exists. An empty note part
 * (`[[#Heading]]`) means the note that holds the link. When nothing
 * resolves, or no `hasNote` is given (an export that has no note list), the
 * first split from the left that looks like one is taken: a `#` with no
 * space on either side, or at the very start.
 *
 * `note` is '' for a link into the same note; `heading` is null for a plain
 * note-link.
 *
 * Both walks test a split by index, since `whole` is trimmed: the heading is
 * empty only at the last character, the note only at 0. Building both halves
 * at every `#` of a long run of them was quadratic.
 */
export function parseNoteLinkTarget(
  target: string,
  hasNote?: (name: string) => boolean,
): { note: string; heading: string | null } {
  const whole = target.trim();
  if (hasNote?.(whole)) return { note: whole, heading: null };
  const split = (i: number) => ({ note: whole.slice(0, i).trim(), heading: whole.slice(i + 1).trim() });
  const end = whole.length - 1;
  if (hasNote) {
    for (let i = whole.lastIndexOf('#', NOTE_PART_MAX); i >= 0; i = i > 0 ? whole.lastIndexOf('#', i - 1) : -1) {
      if (i === end) continue;
      if (i === 0 || hasNote(whole.slice(0, i).trim())) return split(i);
    }
  }
  for (let i = whole.indexOf('#'); i >= 0; i = whole.indexOf('#', i + 1)) {
    const after = whole[i + 1] ?? '';
    const before = i > 0 ? whole[i - 1]! : '';
    if (after.trim() && (i === 0 || before.trim())) return split(i);
  }
  return { note: whole, heading: null };
}

/**
 * The target of a text that is one whole note-link and nothing else,
 * `[[Note]]` or `[[Note|label]]`, or null. A drawing shape's link is such a
 * text when it points at a note (`drawing/DrawingItem.tsx`, the canvas import).
 */
export function wholeNoteLink(text: string): string | null {
  const m = /^\s*\[\[([^\]|]+?)(?:\|[^\]]*)?\]\]\s*$/.exec(text);
  return m?.[1]?.trim() || null;
}

/** The text a link shows when it carries no label: "Note › Heading". */
export function noteLinkDisplayText(target: string, hasNote?: (name: string) => boolean): string {
  const { note, heading } = parseNoteLinkTarget(target, hasNote);
  if (heading === null) return target;
  return note ? `${note} \u203a ${heading}` : heading;
}

type Span = { start: number; end: number };

/** Merged spans of the body that are code. */
function codeSpans(body: string): Span[] {
  const found: Span[] = [];
  for (const re of CODE_RE) {
    for (const m of body.matchAll(re)) {
      const start = m.index ?? 0;
      found.push({ start, end: start + m[0].length });
    }
  }
  found.sort((a, b) => a.start - b.start);
  const merged: Span[] = [];
  for (const s of found) {
    const last = merged[merged.length - 1];
    if (last && s.start <= last.end) last.end = Math.max(last.end, s.end);
    else merged.push({ ...s });
  }
  return merged;
}

/**
 * Every note-link in `body`, in order, with its target (without label) and
 * whether it carries `SUGGESTED_LINK_MARKER`. Code regions and `![[embeds]]`
 * are skipped, by the same segmented walk `retargetNoteLinks` uses, so this
 * lists exactly the links the editor renders.
 */
export function noteLinkEntries(body: string): { target: string; suggested: boolean }[] {
  if (!body || !body.includes('[[')) return [];
  const out: { target: string; suggested: boolean }[] = [];
  const scan = (text: string, offset: number) => {
    NOTE_LINK_RE.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = NOTE_LINK_RE.exec(text)) !== null) {
      if (m[1] === undefined) continue;
      const abs = offset + m.index;
      if (abs > 0 && body[abs - 1] === '!') continue;
      const target = (m[1] ?? '').trim();
      if (!target) continue;
      const suggested = body.startsWith(SUGGESTED_LINK_MARKER, abs + m[0].length);
      out.push({ target, suggested });
    }
  };
  let cursor = 0;
  for (const span of codeSpans(body)) {
    if (cursor < span.start) scan(body.slice(cursor, span.start), cursor);
    cursor = span.end;
  }
  if (cursor < body.length) scan(body.slice(cursor), cursor);
  return out;
}

/**
 * Every note-link target in `body`, in order, as written between the
 * brackets and without its label.
 */
export function noteLinkTargets(body: string): string[] {
  return noteLinkEntries(body).map((e) => e.target);
}

export type NoteLinkSegment =
  | { kind: 'text'; text: string }
  | { kind: 'link'; target: string; label?: string };

function isEscaped(text: string, index: number): boolean {
  let slashes = 0;
  for (let i = index - 1; i >= 0 && text[i] === '\\'; i--) slashes++;
  return slashes % 2 === 1;
}

/**
 * Split a line (or short body) into text runs and `[[note-link]]` segments,
 * skipping code spans, `![[embeds]]`, and backslash-escaped `\[[`. Consumes
 * any trailing `SUGGESTED_LINK_MARKER` so callers never print it as text.
 */
export function splitNoteLinkSegments(body: string): NoteLinkSegment[] {
  if (!body) return [];
  if (!body.includes('[[')) return [{ kind: 'text', text: body }];
  const out: NoteLinkSegment[] = [];
  let emitted = 0;
  const pushText = (start: number, end: number) => {
    if (end <= start) return;
    const chunk = body.slice(start, end);
    const prev = out[out.length - 1];
    if (prev && prev.kind === 'text') prev.text += chunk;
    else out.push({ kind: 'text', text: chunk });
  };
  const scan = (text: string, offset: number) => {
    NOTE_LINK_RE.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = NOTE_LINK_RE.exec(text)) !== null) {
      if (m[1] === undefined) continue;
      const abs = offset + m.index;
      if (abs > 0 && body[abs - 1] === '!') continue;
      if (isEscaped(body, abs)) continue;
      const target = (m[1] ?? '').trim();
      if (!target) continue;
      const label = (m[2] ?? '').trim() || undefined;
      let end = abs + m[0].length;
      if (body.startsWith(SUGGESTED_LINK_MARKER, end)) end += SUGGESTED_LINK_MARKER.length;
      pushText(emitted, abs);
      out.push(label ? { kind: 'link', target, label } : { kind: 'link', target });
      emitted = end;
    }
  };
  let cursor = 0;
  for (const span of codeSpans(body)) {
    if (cursor < span.start) scan(body.slice(cursor, span.start), cursor);
    cursor = span.end;
  }
  if (cursor < body.length) scan(body.slice(cursor), cursor);
  pushText(emitted, body.length);
  return out;
}

/**
 * Point every `[[oldTitle]]` and `[[oldTitle|label]]` in `body` at `newTitle`.
 * A display label is kept as the user wrote it; a link with no label follows
 * the new title, which is the "the text updates itself" half of #238.
 *
 * A heading link `[[oldTitle#Heading]]` moves too, and keeps its heading.
 * `hasOtherNote` names the OTHER live notes, so `[[C# tips]]` stays put when
 * "C" is renamed and "C# tips" is a note of its own: the same whole-title-
 * first rule a click follows.
 *
 * Returns the rewritten body and how many links moved, or `null` when nothing
 * changed - so the caller can skip the write instead of marking a note dirty
 * for no reason.
 */
export function retargetNoteLinks(
  body: string,
  oldTitle: string,
  newTitle: string,
  hasOtherNote: (name: string) => boolean = () => false,
): { body: string; count: number } | null {
  const from = noteLinkKey(oldTitle);
  const to = noteLinkTarget(newTitle);
  if (!body || !from || !to || from === to.toLowerCase()) return null;
  return mapNoteLinks(body, (target, label) => {
    // Match the way navigation resolves, so this moves exactly the links a
    // click would have followed - no more and no fewer.
    const { note, heading } = parseNoteLinkTarget(
      target,
      (name) => noteLinkKey(name) === from || hasOtherNote(name),
    );
    if (noteLinkKey(note) !== from) return null;
    const dest = heading === null ? to : `${to}#${heading}`;
    return label ? `[[${dest}|${label}]]` : `[[${dest}]]`;
  });
}

/**
 * Rewrite the note-links of `body` one at a time. `rewrite` gets each link's
 * target and label, as written, and returns the whole replacement link, or
 * `null` to leave that link as it is. Code regions and `![[embeds]]` are never
 * touched. Returns the new body and how many links changed, or `null` when
 * none did.
 */
export function mapNoteLinks(
  body: string,
  rewrite: (target: string, label: string | undefined) => string | null,
): { body: string; count: number } | null {
  // Cheap reject: most notes hold no note-link at all.
  if (!body || !body.includes('[[')) return null;

  const parts: string[] = [];
  let count = 0;

  /**
   * Rewrite one stretch of NON-code body. The scan has to be segmented rather
   * than filtered afterwards: the target pattern accepts `[` and a backtick,
   * so a match starting at the `[[` inside a code span runs on and swallows
   * the real link behind it. Filtering that match out then skips both, which
   * is exactly how ``type `[[`, try [[Some note]]`` - our own welcome note -
   * stopped following its target. Walking the gaps is what `linkify.ts` does,
   * and for the same reason.
   */
  function rewriteSegment(text: string, offset: number) {
    NOTE_LINK_RE.lastIndex = 0;
    let last = 0;
    let m: RegExpExecArray | null;
    while ((m = NOTE_LINK_RE.exec(text)) !== null) {
      if (m[1] === undefined) continue;
      const start = m.index;
      const abs = offset + start;
      // `![[x]]` is Obsidian's EMBED, a different thing from a note-link - the
      // same guard the editor's markdown-it rule carries.
      if (abs > 0 && body[abs - 1] === '!') continue;
      const next = rewrite(m[1] ?? '', m[2]?.trim() || undefined);
      if (next === null) continue;
      parts.push(text.slice(last, start));
      parts.push(next);
      last = start + m[0].length;
      count += 1;
    }
    parts.push(text.slice(last));
  }

  let cursor = 0;
  for (const span of codeSpans(body)) {
    if (cursor < span.start) rewriteSegment(body.slice(cursor, span.start), cursor);
    parts.push(body.slice(span.start, span.end));
    cursor = span.end;
  }
  if (cursor < body.length) rewriteSegment(body.slice(cursor), cursor);

  if (count === 0) return null;
  return { body: parts.join(''), count };
}
