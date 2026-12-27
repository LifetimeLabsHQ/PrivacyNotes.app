/**
 * What changed in a vault version against the version before it, as rows the
 * History window marks. A secret row says it changed and never carries the
 * value it had before: the window keeps secrets out of the DOM until revealed.
 */
import type { NoteType } from '@notes/shared';
import i18n from './i18n';
import type { NoteVersion } from './noteVersions';
import { customExtrasOf } from './loginExtras';
import { vaultContent, type VaultField } from './vaultFields';

type ExtrasKey = 'login' | 'card' | 'ssh' | 'identity' | 'wifi' | 'persona' | 'custom';

/** Where a version records a vault type's extras (custom fields, more websites). */
const EXTRAS_KEY: Partial<Record<NoteType, ExtrasKey>> = {
  login: 'login',
  card: 'card',
  'ssh-key': 'ssh',
  identity: 'identity',
  wifi: 'wifi',
  persona: 'persona',
  custom: 'custom',
};

type RowChange = 'same' | 'changed' | 'added';

export type VaultVersionRow = VaultField & {
  change: RowChange;
  /** The value before, only for a changed row that is secret on neither side. */
  before?: string;
};

export type VaultVersionChanges = {
  rows: VaultVersionRow[];
  /** Labels of the rows only the version before had. Never values. */
  removed: string[];
  /** Labels of the changed, added and removed rows, in order. */
  changed: string[];
  titleChanged: boolean;
  tagsChanged: boolean;
  /** False for the oldest version: nothing before it to compare. */
  compared: boolean;
};

/** A version's rows as the History window shows them: the fields, then the
 *  notes as a secret row. `withExtras` false reads the body alone. */
export function versionRows(type: NoteType, v: NoteVersion, withExtras = true): VaultField[] {
  const key = EXTRAS_KEY[type];
  let trackers: Record<string, unknown> | undefined;
  if (withExtras && key && v[key] !== undefined) {
    trackers = { [key]: v[key] };
    if (type === 'custom' && v.vaultExpiry !== undefined) trackers.vaultExpiry = v.vaultExpiry;
  }
  const content = vaultContent({ type, body: v.body, trackers });
  const rows: VaultField[] = content ? [...content.fields] : [];
  if (content?.notes) rows.push({ label: content.notesLabel, value: content.notes, secret: true });
  if (type === 'custom' && content?.files?.length) {
    rows.push({ label: i18n.t('shell:tagsRail.files'), value: content.files.join(', ') });
  }
  return rows;
}

/** A row's key: its label and its place among the rows with that label, so
 *  the second website is its own row. */
function keyed(rows: VaultField[]): Array<[string, VaultField]> {
  const seen = new Map<string, number>();
  return rows.map((r) => {
    const n = seen.get(r.label) ?? 0;
    seen.set(r.label, n + 1);
    return [`${r.label}\u0000${n}`, r];
  });
}

function sameTags(a: string[], b: string[]): boolean {
  return [...a].sort().join('\n') === [...b].sort().join('\n');
}

export function vaultVersionChanges(type: NoteType, version: NoteVersion, before: NoteVersion | null): VaultVersionChanges {
  const shown = keyed(versionRows(type, version));
  if (!before) {
    return { rows: shown.map(([, r]) => ({ ...r, change: 'same' })), removed: [], changed: [], titleChanged: false, tagsChanged: false, compared: false };
  }
  // A side that did not record its extras (an older client) is read without
  // them on both sides, so a field it never recorded is not added or removed.
  const key = EXTRAS_KEY[type];
  const extras = !key || (version[key] !== undefined && before[key] !== undefined);
  const now = new Map(extras ? shown : keyed(versionRows(type, version, false)));
  const was = new Map(keyed(versionRows(type, before, extras)));
  const rows: VaultVersionRow[] = [];
  const changed: string[] = [];
  for (const [k, r] of shown) {
    const old = was.get(k);
    was.delete(k);
    // An extra that cannot be compared stays unmarked.
    if (!now.has(k)) {
      rows.push({ ...r, change: 'same' });
    } else if (!old) {
      rows.push({ ...r, change: 'added' });
      changed.push(r.label);
    } else if (old.value === r.value) {
      rows.push({ ...r, change: 'same' });
    } else {
      rows.push({ ...r, change: 'changed', ...(r.secret || old.secret ? {} : { before: old.value }) });
      changed.push(r.label);
    }
  }
  const removed = [...was.values()].map((r) => r.label);
  const allChanged = [...changed, ...removed];
  if (type === 'custom' && extras && allChanged.length === 0) {
    const nowOrder = customExtrasOf({ custom: version.custom }).fields.map((f) => f.id).join('\u0000');
    const wasOrder = customExtrasOf({ custom: before.custom }).fields.map((f) => f.id).join('\u0000');
    if (nowOrder !== wasOrder) {
      allChanged.push(i18n.t('common:customForm.fieldOrder'));
    }
  }
  return {
    rows,
    removed,
    changed: allChanged,
    titleChanged: version.title.trim() !== before.title.trim(),
    tagsChanged: !sameTags(version.tags, before.tags),
    compared: true,
  };
}
