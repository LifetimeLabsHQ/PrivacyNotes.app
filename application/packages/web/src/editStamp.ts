import { isStandaloneType } from './tasks/standaloneType';
/**
 * What an edit is, for the "last edited" date (`LocalNote.editedAt`): a change to
 * the title, the body, or a tracker value. The journal day, the backfill mark and
 * metadata (flag, tag, folder, type) do not move it. The writers, the pull and the
 * merge (noteMerge.ts mergedEditedAt) share it.
 */
import { BOOKKEEPING_KEYS, trackersEqual } from './trackerTypes';
import { SCHEDULE_KEYS } from './schedule';
import { LOCATION_KEY } from './noteLocation';
import { TEMPLATE_KEY } from './templates/templateMeta';

/** What a person wrote into a note. */
interface Content {
  id?: string;
  type?: string;
  title: string;
  body: string;
  trackers?: Record<string, unknown>;
}

/** A journal entry's tracker values, without the bookkeeping keys. */
export function trackerContent(trackers: Record<string, unknown> | undefined): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(trackers ?? {})) {
    if (!BOOKKEEPING_KEYS.has(key)) out[key] = value;
  }
  return out;
}

/** `trackers` with its tracker values replaced by `values`: the entry's date,
 *  the backfill mark and its schedule (time, alerts) stay, since a restore
 *  brings back what was written, not the reminder the entry rings now. The
 *  place stays too: only journal entries keep tracker values in a version, so
 *  moving it would differ by type. */
export function withTrackerContent(
  trackers: Record<string, unknown> | undefined,
  values: Record<string, unknown>,
): Record<string, unknown> {
  const kept = (key: string) => BOOKKEEPING_KEYS.has(key) || SCHEDULE_KEY_SET.has(key) || key === LOCATION_KEY || key === TEMPLATE_KEY;
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(values)) {
    if (!kept(key)) out[key] = value;
  }
  for (const [key, value] of Object.entries(trackers ?? {})) {
    if (kept(key)) out[key] = value;
  }
  return out;
}

const SCHEDULE_KEY_SET: ReadonlySet<string> = new Set(SCHEDULE_KEYS);

/** Whether two versions hold the same content. */
export function sameContent(a: Content, b: Content): boolean {
  return (
    a.title === b.title &&
    (!(isStandaloneType(a.type) || isStandaloneType(b.type)) || a.type === b.type) &&
    a.body === b.body &&
    trackersEqual(trackerContent(a.trackers), trackerContent(b.trackers))
  );
}

/** Whether a patch changes the content of a note. */
export function changesContent(current: Content, patch: Partial<Content>): boolean {
  return (
    (patch.title !== undefined && patch.title !== current.title) ||
    (patch.body !== undefined && patch.body !== current.body) ||
    (patch.trackers !== undefined &&
      !trackersEqual(trackerContent(patch.trackers), trackerContent(current.trackers)))
  );
}
