import type { LocalNote } from './db';
import { effectiveNoteTags } from './inlineTags';
import { editedAtOf } from './notesViewUtils';
import { compareTagNames } from './tagOrder';
import type { View } from './views';

/**
 * Sidebar tag and folder counts follow the open section: a pillar shows only
 * its own items' tags; folders keep the whole tree (drop targets), only
 * counts follow. Tag pickers never read this. All/Pinned/Archive/Trash: global.
 */

/** The items a pillar is made of, before the tag and folder filters. `null`
 *  for a view whose rail stays global. Tasks and Files are not defined by
 *  note type: they hold every note with a task line or a picture or file. */
export function sectionNotes(
  view: View,
  listedNotes: LocalNote[],
  taskNoteIds: ReadonlySet<string>,
  fileNoteIds: ReadonlySet<string>,
  showNoteTasks: boolean,
): LocalNote[] | null {
  switch (view) {
    case 'all': return listedNotes.filter((n) => n.type === 'note');
    case 'journal': return listedNotes.filter((n) => n.type === 'journal');
    // Every vault type, whatever the Logins / Cards sub-filter says, so the
    // rail holds still while the user flips it.
    case 'vault': return listedNotes.filter((n) => n.type === 'login' || n.type === 'card' || n.type === 'identity' || n.type === 'ssh-key' || n.type === 'wifi' || n.type === 'persona' || n.type === 'custom');
    case 'bookmarks': return listedNotes.filter((n) => n.type === 'link');
    case 'contacts': return listedNotes.filter((n) => n.type === 'contact');
    case 'drawings': return listedNotes.filter((n) => n.type === 'drawing' || n.type === 'canvas' || n.type === 'doodle');
    case 'tasks': return listedNotes.filter((n) =>
      n.type === 'task' || ((showNoteTasks || n.type === 'taskItem') && taskNoteIds.has(n.id)));
    case 'files': return listedNotes.filter((n) => n.type === 'file' || fileNoteIds.has(n.id));
    default: return null;
  }
}

export type TagSortField = 'name' | 'modified' | 'entries';
export type TagSortDir = 'asc' | 'desc';
export interface TagCounts { tags: [string, number][]; untagged: number }

/** Whether a note belongs under Untagged: it carries no tag-bar tag and no
 *  typed `#tag` the sidebar lists, so a note shows under its tag rows or under
 *  Untagged, never both. A typed tag with no sidebar row leaves the note
 *  Untagged, and a locked note's body stays unread. The one rule for the
 *  rail's count (`countTags`) and the list filter (`useListScope`). */
export function isUntagged(note: LocalNote, listedTags: ReadonlySet<string>, isLocked = false): boolean {
  if (note.tags.length > 0) return false;
  if (listedTags.size === 0) return true;
  return !effectiveNoteTags(note, isLocked).some((t) => listedTags.has(t));
}

/** Tag counts in the user's sort order, plus the Untagged bucket.
 *  Lists only explicit note-level `note.tags` so inline-only `#tags` in note
 *  bodies never populate the sidebar, while counting every unlocked note that
 *  carries a listed tag (header or inline) so counts match the filtered list.
 *  `untagged` counts the notes `isUntagged` puts there. */
export function countTags(
  notes: LocalNote[],
  field: TagSortField,
  dir: TagSortDir,
  isLocked?: (note: LocalNote) => boolean,
): TagCounts {
  const manualTags = new Set<string>();
  for (const n of notes) {
    for (const t of n.tags) manualTags.add(t);
  }
  if (manualTags.size === 0) return { tags: [], untagged: notes.length };

  const counts = new Map<string, number>();
  // Numeric ms timestamps: local notes use "...Z" and server-synced notes may
  // use "...+00:00", so comparing the strings orders them wrongly. Only parsed
  // when sorting by last modified.
  const wantModified = field === 'modified';
  const lastModified = wantModified ? new Map<string, number>() : null;
  let untagged = 0;
  for (const n of notes) {
    const locked = isLocked ? isLocked(n) : false;
    const tags = effectiveNoteTags(n, locked);
    if (tags.length === 0) {
      untagged++;
      continue;
    }
    let matchedListed = n.tags.length > 0;
    const modTs = wantModified ? (Date.parse(editedAtOf(n)) || 0) : 0;
    for (const t of tags) {
      if (!manualTags.has(t)) continue;
      matchedListed = true;
      counts.set(t, (counts.get(t) ?? 0) + 1);
      if (lastModified && modTs > (lastModified.get(t) ?? 0)) lastModified.set(t, modTs);
    }
    if (!matchedListed) untagged++;
  }
  const entries = [...counts.entries()];
  entries.sort((a, b) => {
    let cmp: number;
    if (field === 'name') {
      cmp = compareTagNames(a[0], b[0]);
    } else {
      cmp = field === 'modified'
        ? (lastModified!.get(a[0]) ?? 0) - (lastModified!.get(b[0]) ?? 0)
        : a[1] - b[1];
      if (cmp === 0) cmp = compareTagNames(a[0], b[0]);
    }
    return dir === 'asc' ? cmp : -cmp;
  });
  return { tags: entries, untagged };
}
