import { db, type LocalNote } from '../db';
import { clipGraphemes } from '../clipText';
import { MARKDOWN_NOTE_TYPES } from '../noteTypes';
import {
  effectiveNoteTags,
  extractInlineTags,
  noteHasInlineTag,
  noteHasTag,
  renameInlineTagInBody,
  stripInlineTagInBody,
} from '../inlineTags';
import { unescapeQuotes, unescapeSingleQuotes } from '../noteMarkdown';
import { nextStamp } from './writeCore';

/** Max characters allowed in a single tag. Prevents layout blowouts and abuse. */
export const TAG_MAX_LENGTH = 30;

/** The comma a keyboard types between tags: the Latin one, the Arabic one,
 *  and the ideographic and full-width ones of the ja and zh keyboards. */
export const TAG_COMMA = /[,،、，]/;
/** A run of tag separators: any of those commas, or the hash of an inline tag. */
export const TAG_SEPARATOR_RUN = /[,،、，#]+/;

/**
 * Normalize a tag string: trim, strip leading #, remove control chars and
 * delimiters, collapse whitespace, cap the length without cutting an emoji.
 * Case and most printable characters are kept so imported tags survive.
 */
export function normalizeTag(raw: string): string {
  const clean = raw
    .trim()
    .replace(/^#+/, '')
    .split(TAG_SEPARATOR_RUN).join('') // strip delimiters
    // eslint-disable-next-line no-control-regex -- strip ASCII control characters from tag
    .replace(/[\x00-\x1f\x7f]/g, '') // strip control chars
    .replace(/\s+/g, ' ')           // collapse whitespace runs
    .trim();                         // re-trim after stripping
  return clipGraphemes(clean, TAG_MAX_LENGTH);
}

function yamlListValue(raw: string): string {
  const quoted = /^(?:"((?:[^"\\]|\\.)*)"|'((?:[^']|'')*)')(?:[ \t]+#.*)?$/.exec(raw);
  if (quoted?.[1] !== undefined) return unescapeQuotes(quoted[1]);
  if (quoted?.[2] !== undefined) return unescapeSingleQuotes(quoted[2]);
  return raw.replace(/(?:^|(?<=[ \t]))#.*$/, '').trimEnd().replace(/^["']|["']$/g, '');
}

/**
 * Tags out of a YAML front-matter block, in the three shapes Obsidian writes:
 * `tags: [one, two]`, a `tags:` dash list, and `tag: one`. Shared by the
 * Obsidian importer and the Markdown folder adapter so the grammar cannot
 * drift. Takes the block WITHOUT its `---` fences; values are normalized.
 */
export function parseYamlTags(block: string): string[] {
  const tags: string[] = [];
  let inList = false;

  for (const line of block.split('\n')) {
    const trimmed = line.trim();

    // Continuation of a list under `tags:`.
    if (inList) {
      if (/^-[ \t]/.test(trimmed)) {
        const tag = normalizeTag(yamlListValue(trimmed.slice(2).trim()));
        if (tag) tags.push(tag);
        continue;
      }
      inList = false;
    }

    const colonIdx = line.indexOf(':');
    if (colonIdx < 0) continue;
    const key = line.slice(0, colonIdx).trim().toLowerCase();
    if (key !== 'tags' && key !== 'tag') continue;

    const rawVal = line.slice(colonIdx + 1).trim();
    if (!rawVal) {
      inList = true;
    } else if (rawVal.startsWith('[')) {
      for (const t of rawVal.replace(/^\[/, '').replace(/\]$/, '').split(',')) {
        const tag = normalizeTag(t.trim().replace(/^["']|["']$/g, ''));
        if (tag) tags.push(tag);
      }
    } else {
      const tag = normalizeTag(rawVal.replace(/^["']|["']$/g, ''));
      if (tag) tags.push(tag);
    }
  }
  return tags;
}

/**
 * Add a tag to every note in `ids` (idempotent - skips notes that
 * already have the tag). Returns the number of notes actually modified.
 */
export async function bulkAddTag(ids: string[], tag: string): Promise<number> {
  if (ids.length === 0 || !tag) return 0;
  const lower = tag.toLowerCase();
  let count = 0;
  await db.transaction('rw', db.notes, async () => {
    for (const id of ids) {
      const note = await db.notes.get(id);
      if (!note) continue;
      if (note.tags.some((t) => t.toLowerCase() === lower)) continue;
      await db.notes.update(id, {
        tags: [...note.tags, tag],
        updatedAt: nextStamp(note.updatedAt),
        editedAt: note.editedAt ?? note.updatedAt,
        dirty: 1,
      });
      count++;
    }
  });
  return count;
}

/**
 * Remove a tag from every note in `ids` (header tags case-insensitively, plus
 * inline `#tag` markers on unlocked, editable markdown notes - stripping only
 * `#` so prose keeps the word). Read-only notes (`locked === 1`) and notes
 * behind a closed PIN gate (`isLocked`) keep their body untouched.
 */
export async function bulkRemoveTag(
  ids: string[],
  tag: string,
  isLocked: (note: LocalNote) => boolean = (n) => n.pinProtected === 1,
): Promise<{ count: number; bodyChanged: boolean }> {
  if (ids.length === 0 || !tag) return { count: 0, bodyChanged: false };
  const lower = tag.toLowerCase();
  let count = 0;
  let anyBodyChanged = false;
  await db.transaction('rw', db.notes, async () => {
    for (const id of ids) {
      const note = await db.notes.get(id);
      if (!note) continue;
      const hasHeader = note.tags.some((t) => t.toLowerCase() === lower);
      const lockedPin = isLocked(note);
      // Read-only notes, PIN-locked notes, and non-markdown items keep their body untouched.
      const canStripInline =
        !lockedPin &&
        note.locked !== 1 &&
        MARKDOWN_NOTE_TYPES.includes(note.type ?? 'note') &&
        note.body.includes('#');
      const inlineMatches = canStripInline
        ? extractInlineTags(note.body).filter((t) => t.toLowerCase() === lower)
        : [];
      if (!hasHeader && inlineMatches.length === 0) continue;

      let nextBody = note.body;
      let bodyChanged = false;
      for (const inlineTag of inlineMatches) {
        const res = stripInlineTagInBody(nextBody, inlineTag);
        if (res.changed) {
          nextBody = res.body;
          bodyChanged = true;
        }
      }

      if (!hasHeader && !bodyChanged) continue;

      const patch: Partial<LocalNote> = {
        updatedAt: nextStamp(note.updatedAt),
        editedAt: note.editedAt ?? note.updatedAt,
        dirty: 1,
      };
      if (hasHeader) patch.tags = note.tags.filter((t) => t.toLowerCase() !== lower);
      if (bodyChanged) {
        patch.body = nextBody;
        anyBodyChanged = true;
      }

      await db.notes.update(id, patch);
      count++;
    }
  });
  return { count, bodyChanged: anyBodyChanged };
}

function eligibleForTagAction(note: LocalNote, inScope?: (note: LocalNote) => boolean): boolean {
  return note.type !== 'template' && note.trashed !== 1 && note.deleted !== 1 && (inScope?.(note) ?? true);
}

/** Use one spelling for the confirmation, row writes and sidebar state. */
export function tagRenameTarget(
  oldTag: string, requested: string, notes: readonly LocalNote[], isLocked: (note: LocalNote) => boolean,
) {
  const folded = requested.toLowerCase();
  const matches = new Set<string>();
  if (oldTag.toLowerCase() !== folded) {
    for (const note of notes) {
      for (const name of effectiveNoteTags(note, isLocked(note))) {
        if (name.toLowerCase() === folded) matches.add(name);
      }
    }
  }
  return { target: matches.size === 1 ? [...matches][0]! : requested, matches };
}

/**
 * Rename a tag on each live item carrying it; a note already holding the new one
 * just loses the old, so renaming onto an existing tag merges. `inScope` limits
 * the three sidebar writes to the confirmed items in the open space.
 */
export async function renameTagEverywhere(
  oldTag: string,
  requested: string | { target: string },
  inScope?: (note: LocalNote) => boolean,
  isLocked: (note: LocalNote) => boolean = (n) => n.pinProtected === 1,
): Promise<number> {
  let modifiedCount = 0;
  // Full table scan + filter in JS: `tags` isn't a multi-entry index
  // on the Dexie store, and we'd rather not bump the schema version
  // just for this. Hundreds of notes is instant in practice.
  await db.transaction('rw', db.notes, async () => {
    const eligible = (await db.notes.toArray()).filter((note) => eligibleForTagAction(note, inScope));
    // A confirmation covers only the source rows. Keep the destination the person saw.
    const { target: newTag } = typeof requested === 'string'
      ? tagRenameTarget(oldTag, requested, eligible, isLocked)
      : requested;
    for (const note of eligible) {
      const hasHeader = note.tags.includes(oldTag);
      const lockedPin = isLocked(note);
      const hasInline = noteHasInlineTag(note, oldTag, lockedPin);
      if (!hasHeader && !hasInline) continue;

      let nextBody = note.body;
      let bodyChanged = false;
      let demotedToHeader = false;
      // Read-only notes keep their body untouched.
      if (hasInline && note.locked !== 1) {
        const res = renameInlineTagInBody(note.body, oldTag, newTag);
        nextBody = res.body;
        bodyChanged = res.changed;
        demotedToHeader = res.demotedToHeader;
      }

      if (!hasHeader && !bodyChanged) continue;

      const nextTags: string[] = [];
      for (const t of note.tags) {
        if (t === oldTag) {
          // Collapse into the target slug, avoiding duplicates.
          if (!nextTags.includes(newTag)) nextTags.push(newTag);
        } else if (!nextTags.includes(t)) {
          nextTags.push(t);
        }
      }
      if (demotedToHeader && !nextTags.includes(newTag)) {
        nextTags.push(newTag);
      }

      const patch: Partial<LocalNote> = {
        updatedAt: nextStamp(note.updatedAt),
        editedAt: note.editedAt ?? note.updatedAt,
        dirty: 1,
      };
      if (hasHeader || demotedToHeader) patch.tags = nextTags;
      if (bodyChanged) patch.body = nextBody;

      await db.notes.update(note.id, patch);
      modifiedCount++;
    }
  });
  return modifiedCount;
}

/**
 * Trash every active note that carries the tag (note-level or inline on
 * unlocked notes), for the "Delete tag and notes" action. A read-only note
 * keeps the tag and stays where it is. Returns the number trashed.
 */
export async function trashNotesWithTag(
  tag: string,
  inScope?: (note: LocalNote) => boolean,
  isLocked: (note: LocalNote) => boolean = (n) => n.pinProtected === 1,
): Promise<number> {
  let trashedCount = 0;
  await db.transaction('rw', db.notes, async () => {
    const all = await db.notes.toArray();
    for (const note of all) {
      if (note.locked === 1) continue;
      if (!eligibleForTagAction(note, inScope)) continue;
      if (!noteHasTag(note, tag, isLocked(note))) continue;
      await db.notes.update(note.id, {
        trashed: 1,
        updatedAt: nextStamp(note.updatedAt),
        editedAt: note.editedAt ?? note.updatedAt,
        dirty: 1,
      });
      trashedCount++;
    }
  });
  return trashedCount;
}

/**
 * Strip a tag from every note that carries it (header tags and inline `#tag`
 * markers on unlocked, editable notes - stripping only `#` so prose keeps the
 * word). Does NOT trash or delete the notes themselves.
 * Returns the number of notes modified.
 */
export async function deleteTagEverywhere(
  tag: string,
  inScope?: (note: LocalNote) => boolean,
  isLocked: (note: LocalNote) => boolean = (n) => n.pinProtected === 1,
): Promise<number> {
  let modifiedCount = 0;
  await db.transaction('rw', db.notes, async () => {
    const all = await db.notes.toArray();
    for (const note of all) {
      if (!eligibleForTagAction(note, inScope)) continue;
      const hasHeader = note.tags.includes(tag);
      const lockedPin = isLocked(note);
      const hasInline = noteHasInlineTag(note, tag, lockedPin);
      if (!hasHeader && !hasInline) continue;

      let nextBody = note.body;
      let bodyChanged = false;
      if (hasInline && note.locked !== 1) {
        const res = stripInlineTagInBody(note.body, tag);
        nextBody = res.body;
        bodyChanged = res.changed;
      }

      if (!hasHeader && !bodyChanged) continue;

      const patch: Partial<LocalNote> = {
        updatedAt: nextStamp(note.updatedAt),
        editedAt: note.editedAt ?? note.updatedAt,
        dirty: 1,
      };
      if (hasHeader) patch.tags = note.tags.filter((t) => t !== tag);
      if (bodyChanged) patch.body = nextBody;

      await db.notes.update(note.id, patch);
      modifiedCount++;
    }
  });
  return modifiedCount;
}
