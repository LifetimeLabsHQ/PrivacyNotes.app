import type { LocalNote } from './db';
import { noteLinkKey, retargetNoteLinks } from './noteLinks';
import { bulkRewriteBody } from './notesRepo';
import { hasStructuredBody, noteLinkName } from './notesViewUtils';
import { isStandaloneType } from './tasks/standaloneType';
import { retargetTasks } from './tasks/taskLinks';
import { formNotesText, withFormNotes } from './vaultBody';

// A heading such as C# tips resolves by the full name first. Neither a
// completed task nor a list is a possible destination for a title link.
export async function renameLinks(latest: LocalNote[], id: string, from: string, to: string,
  owner: string, live: () => boolean, hidden: (n: LocalNote) => boolean, locked: (n: LocalNote) => boolean) {
  const others = new Set(latest.filter(n => n.id !== id && !n.trashed && n.type !== 'template' && !hidden(n) && !isStandaloneType(n.type))
    .map(n => noteLinkKey(noteLinkName(n, locked(n)))));
  if (!live() || others.has(noteLinkKey(from))) return;
  const hasOtherNote = (name: string) => others.has(noteLinkKey(name));
  const gated = (n: LocalNote) => hidden(n) || locked(n);
  const tasks = latest.filter(n => n.type === 'taskItem' && !n.trashed &&
    !n.deleted && !n.locked && !gated(n) && n.body.includes('[['));
  let changed = new Map<string, LocalNote>();
  let count = 0;
  if (tasks.length) {
    const result = await retargetTasks({ owner, live, gated }, tasks, { target: id, from, to });
    changed = result.rows;
    count = result.count;
  }

  // Contact notes render links as plain text buttons, even inside backticks.
  const ambiguousDestination = hasOtherNote(to);
  const rewrite = (n: LocalNote) => {
    if (n.id === id || n.trashed !== 0 || n.deleted || n.type === 'template' || gated(n)) return null;
    if (n.type === 'contact') {
      if (n.locked || ambiguousDestination || !n.body.includes('[[')) return null;
      return retargetNoteLinks(formNotesText(n), from, to, hasOtherNote, 'plain');
    }
    return hasStructuredBody(n.type) ? null : retargetNoteLinks(n.body, from, to, hasOtherNote);
  };
  const candidates = latest.filter(n => rewrite(n) !== null);
  const written = await bulkRewriteBody(candidates.map(n => n.id), current => {
    if (!live()) return null;
    const next = rewrite(current);
    if (!next) return null;
    count += next.count;
    return current.type === 'contact' ? withFormNotes(current.body, next.body) : next.body;
  });
  if (!live() || (!written.length && !changed.size)) return;
  const now = new Date().toISOString();
  const byId = new Map(written.map(u => [u.id, u.body]));
  const earlier = new Map(tasks.map(n => [n.id, n]));
  return { count, update: (prev: LocalNote[]) => prev.map(n => {
    const next = changed.get(n.id);
    if (next) return n === earlier.get(n.id) ? next : n;
    const body = byId.get(n.id);
    return body === undefined ? n : { ...n, body, updatedAt: now, editedAt: n.editedAt ?? n.updatedAt, dirty: 1 };
  }) };
}
