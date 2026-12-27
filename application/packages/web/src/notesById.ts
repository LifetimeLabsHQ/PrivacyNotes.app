import type { LocalNote } from './db';

/** Keep the last row per ID in this caller's scope. A small selection should
 * not allocate a second index as large as the vault. */
export function notesById(notes: readonly LocalNote[], wanted?: ReadonlySet<string>): Map<string, LocalNote> {
  const found = new Map<string, LocalNote>();
  if (wanted?.size === 0) return found;
  for (const note of notes) {
    if (!wanted || wanted.has(note.id)) found.set(note.id, note);
  }
  return found;
}
