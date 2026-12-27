/**
 * Pending overlay and snapshot helpers for Custom Vault items.
 */
import { COPY_VERSION, type CopyEntry, type CustomCopyEntry, type InboxCustomItemField } from '@notes/shared/extension';
import type { CustomEditSet, CustomPendingBase, PendingFollowUp } from './pendingFollowUp';

export function applyCustomSet(
  e: CustomCopyEntry,
  set: CustomEditSet,
  setPreset?: string | null,
  upsertFields?: InboxCustomItemField[],
  removeFieldIds?: string[],
  fieldOrder?: string[],
  pinned?: boolean,
  setExpires?: string | null,
): CustomCopyEntry {
  const next: CustomCopyEntry = { ...e };
  if (set.name !== undefined) next.name = set.name;
  if (set.website !== undefined) {
    if (set.website) next.website = set.website;
    else delete next.website;
  }
  if (set.notes !== undefined) {
    if (set.notes) next.notes = set.notes;
    else delete next.notes;
  }
  if (setPreset !== undefined) {
    if (setPreset) next.preset = setPreset;
    else delete next.preset;
  }
  if (pinned !== undefined) next.pinned = pinned;
  if (setExpires !== undefined) {
    if (setExpires) next.expires = setExpires;
    else delete next.expires;
  }
  if (upsertFields?.length || removeFieldIds?.length || fieldOrder?.length) {
    const removed = new Set(removeFieldIds ?? []);
    const upserts = new Map((upsertFields ?? []).map((f) => [f.id, f] as const));
    const seen = new Set<string>();
    let fields: InboxCustomItemField[] = [];
    for (const f of e.fields ?? []) {
      if (removed.has(f.id)) continue;
      const rep = upserts.get(f.id);
      if (rep) {
        fields.push(rep);
        seen.add(f.id);
      } else {
        fields.push(f);
      }
    }
    for (const f of upsertFields ?? []) {
      if (!seen.has(f.id) && !removed.has(f.id)) fields.push(f);
    }
    if (fieldOrder?.length) {
      const idx = new Map(fieldOrder.map((id, i) => [id, i]));
      const ordered = fields.filter((f) => idx.has(f.id)).sort((a, b) => idx.get(a.id)! - idx.get(b.id)!);
      const rest = fields.filter((f) => !idx.has(f.id));
      fields = [...ordered, ...rest];
    }
    if (fields.length) next.fields = fields;
    else delete next.fields;
  }
  return next;
}

/** A copy custom item as a pending snapshot carries it. */
export function customEditBase(custom: CustomCopyEntry): CustomPendingBase {
  return {
    name: custom.name.slice(0, 500),
    ...(custom.preset ? { preset: custom.preset } : {}),
    ...(custom.website ? { website: custom.website } : {}),
    ...(custom.notes ? { notes: custom.notes } : {}),
    ...(custom.fields?.length ? { fields: custom.fields } : {}),
    ...(custom.expires ? { expires: custom.expires } : {}),
    pinned: custom.pinned,
  };
}

export function matchesCustomSnapshot(e: CustomCopyEntry, b: CustomPendingBase, renamed = false): boolean {
  if (!renamed && e.name !== b.name) return false;
  if ((e.preset ?? '') !== (b.preset ?? '')) return false;
  if ((e.website ?? '') !== (b.website ?? '')) return false;
  if ((e.notes ?? '') !== (b.notes ?? '')) return false;
  if ((e.expires ?? '') !== (b.expires ?? '')) return false;
  const fields = b.fields ?? [];
  if (renamed && (!fields.length || e.pinned !== (b.pinned ?? false))) return false;
  if ((e.fields?.length ?? 0) !== fields.length) return false;
  return fields.every((f, i) => {
    const other = e.fields![i]!;
    return f.id === other.id && (!renamed || (f.slot === other.slot && f.label === other.label &&
      f.type === other.type && f.value === other.value));
  });
}

/** Build the provisional `CustomCopyEntry` for a pending new custom item. */
export function buildPendingCustomEntry(
  id: string,
  b: CustomPendingBase,
  edit: {
    customSet?: CustomEditSet;
    setPreset?: string | null;
    upsertFields?: InboxCustomItemField[];
    removeFieldIds?: string[];
    fieldOrder?: string[];
    pinned?: boolean;
    setExpires?: string | null;
    followUp?: PendingFollowUp;
  },
  applyFollowUp: (entry: CopyEntry, f: PendingFollowUp) => CopyEntry,
): CopyEntry {
  const made: CustomCopyEntry = {
    v: COPY_VERSION,
    kind: 'custom',
    extrasV: 1,
    item: id,
    name: b.name,
    pinned: edit.pinned ?? b.pinned ?? false,
    ...(b.preset ? { preset: b.preset } : {}),
    ...(b.website ? { website: b.website } : {}),
    ...(b.notes ? { notes: b.notes } : {}),
    ...(b.fields?.length ? { fields: b.fields } : {}),
    ...(b.expires ? { expires: b.expires } : {}),
  };
  const baseEntry = applyCustomSet(
    made,
    edit.customSet ?? {},
    edit.setPreset,
    edit.upsertFields,
    edit.removeFieldIds,
    edit.fieldOrder,
    edit.pinned,
    edit.setExpires,
  );
  return edit.followUp ? applyFollowUp(baseEntry, edit.followUp) : baseEntry;
}

/** Apply an existing-item custom edit overlay; returns kept edit (if any) and updated entry (if any). */
export function overlayExistingCustomEdit<T extends {
  row: string;
  item: string | null;
  at: number;
  customSet?: CustomEditSet;
  setPreset?: string | null;
  upsertFields?: InboxCustomItemField[];
  removeFieldIds?: string[];
  fieldOrder?: string[];
  pinned?: boolean;
  setExpires?: string | null;
}>(
  edit: T,
  settled: boolean,
  queued: boolean,
  target: CopyEntry | undefined,
): { kept?: T; updated?: CopyEntry } {
  const customSet = settled ? {} : (edit.customSet ?? {});
  const setPreset = settled ? undefined : edit.setPreset;
  const upsertFields = settled ? undefined : edit.upsertFields;
  const removeFieldIds = settled ? undefined : edit.removeFieldIds;
  const fieldOrder = settled ? undefined : edit.fieldOrder;
  const pinned = settled ? undefined : edit.pinned;
  const setExpires = settled ? undefined : edit.setExpires;
  const hasVisible =
    Object.keys(customSet).length > 0 ||
    setPreset !== undefined ||
    !!upsertFields?.length ||
    !!removeFieldIds?.length ||
    !!fieldOrder?.length ||
    pinned !== undefined ||
    setExpires !== undefined;
  if (!hasVisible && !queued) return {};
  const left = { ...edit, customSet };
  if (setPreset === undefined) delete left.setPreset;
  if (upsertFields === undefined) delete left.upsertFields;
  if (removeFieldIds === undefined) delete left.removeFieldIds;
  if (fieldOrder === undefined) delete left.fieldOrder;
  if (pinned === undefined) delete left.pinned;
  if (setExpires === undefined) delete left.setExpires;
  if (!hasVisible || !target || target.kind !== 'custom') return { kept: left };
  return {
    kept: left,
    updated: applyCustomSet(target, customSet, setPreset, upsertFields, removeFieldIds, fieldOrder, pinned, setExpires),
  };
}
