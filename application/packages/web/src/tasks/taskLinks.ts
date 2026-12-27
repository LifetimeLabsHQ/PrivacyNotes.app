import { db, type LocalNote } from '../db';
import { noteLinkKey, retargetNoteLinks } from '../noteLinks';
import { noteLinkName } from '../notesViewUtils';
import { withFormNotes } from '../vaultBody';
import { changedRecord, writeRecord } from './recordCommand';
import { sameTaskRevision, standaloneOf } from './standaloneProjection';
import { isStandaloneType } from './standaloneType';

type Rename = { target: string; from: string; to: string };
type Access = { owner: string; live: () => boolean; gated: (n: LocalNote) => boolean };

function resolver(rename: Rename, items: LocalNote[], gated: Access['gated']) {
  const target = items.find(n => n.id === rename.target);
  if (!target || target.trashed || target.deleted || gated(target) || isStandaloneType(target.type) ||
    target.type === 'template' || noteLinkName(target, false) !== rename.to) return;
  const names = new Set(items.filter(n => !n.trashed && !n.deleted && n.type !== 'template' &&
    !isStandaloneType(n.type) && n.id !== target.id).map(n => noteLinkKey(noteLinkName(n, gated(n)))));
  if (!names.has(noteLinkKey(rename.from)) && !names.has(noteLinkKey(rename.to))) {
    return (title: string) => names.has(noteLinkKey(title));
  }
}

function rewrite(row: LocalNote, rename: Rename, other: (title: string) => boolean) {
  const d = standaloneOf(row);
  if (d.kind !== 'task' || !d.value.notes) return;
  const changed = retargetNoteLinks(d.value.notes, rename.from, rename.to, other);
  if (!changed) return;
  const value = withFormNotes(d.value, changed.body);
  return { count: changed.count, next: changedRecord(row, value, {}, true) };
}

export async function retargetTasks(access: Access, candidates: LocalNote[], rename: Rename) {
  return db.transaction('rw', db.notes, async () => {
    const rows = new Map<string, LocalNote>();
    let count = 0;
    if (!access.live()) return { rows, count };
    const all = await db.notes.where('deleted').equals(0).toArray();
    const other = resolver(rename, all, access.gated);
    if (!other) return { rows, count };
    const expected = new Map(candidates.map(c => [c.id, c]));
    for (const row of all) {
      const snapshot = expected.get(row.id);
      if (!snapshot || row.type !== 'taskItem' || row.trashed || row.locked || access.gated(row) ||
        !sameTaskRevision(row, snapshot)) continue;
      const update = rewrite(row, rename, other);
      if (update) {
        rows.set(row.id, await writeRecord(update.next));
        count += update.count;
      }
    }
    return { rows, count };
  });
}
