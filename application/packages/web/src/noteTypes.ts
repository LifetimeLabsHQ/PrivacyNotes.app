import type { NoteType } from '@notes/shared';
import type { AutoLocationType } from './autoLocation';

/** What a note type gets, answered once for every file that asks. */
export interface NoteTypeTraits {
  /** What the body holds: markdown the editor writes, or a JSON document a
   *  form owns (a bookmark's `{url}`, a contact, a login, a card, an SSH key,
   *  a drawing's scene). */
  body: 'markdown' | 'form';
  /** The day the item carries: a journal entry's own date ("Entry date"), a
   *  day the item may be given ("Schedule"), or none. The calendar, the "..."
   *  menu and the header's calendar button read it. */
  dated: 'entry' | 'schedule' | null;
  /** Whether the pane draws the tag row above the body: folder chip, tags
   *  and the place chip, with "Add location" in the "..." menu. */
  tagRow: boolean;
  /** The auto-place switch that fills in this type's place by itself, if any. */
  autoPlace: AutoLocationType | null;
  /** Whether Translate notes reads the body. */
  translate: boolean;
  /** The catalog key of the title field's placeholder. A bookmark shows its
   *  domain first, a contact the name being typed. */
  titleKey: string;
  /** The catalog key of this type's short singular name ("Note", "Bookmark", ...). */
  labelKey: string;
}

/**
 * The traits of each note type. Keyed by the whole `NoteType` union with every
 * field required, so a type added to the union does not build until each
 * trait has a value. Each row states every trait, with no shared default to
 * spread: a copied default would give a new type every trait undecided.
 */
const TYPE_TRAITS: Record<NoteType, NoteTypeTraits> = {
  note: { body: 'markdown', dated: 'schedule', tagRow: true, autoPlace: 'note', translate: true, titleKey: 'notes:editor.titlePlaceholder', labelKey: 'notes:newMenu.note' },
  task: { body: 'markdown', dated: 'schedule', tagRow: true, autoPlace: null, translate: true, titleKey: 'notes:editor.titlePlaceholder', labelKey: 'notes:newMenu.task' },
  taskItem: { body: 'form', dated: null, tagRow: false, autoPlace: null, translate: false, titleKey: 'notes:editor.titlePlaceholder', labelKey: 'notes:newMenu.task' },
  taskGroup: { body: 'form', dated: null, tagRow: false, autoPlace: null, translate: false, titleKey: 'notes:editor.titlePlaceholder', labelKey: 'notes:footerStats.lists_one' },
  journal: { body: 'markdown', dated: 'entry', tagRow: true, autoPlace: 'journal', translate: true, titleKey: 'notes:editor.titlePlaceholder', labelKey: 'notes:newMenu.journal' },
  event: { body: 'markdown', dated: 'schedule', tagRow: true, autoPlace: null, translate: false, titleKey: 'notes:editor.titlePlaceholder', labelKey: 'notes:newMenu.event' },
  file: { body: 'markdown', dated: null, tagRow: true, autoPlace: null, translate: false, titleKey: 'notes:editor.titlePlaceholder', labelKey: 'shell:fileTypes.file' },
  link: { body: 'form', dated: null, tagRow: false, autoPlace: null, translate: false, titleKey: 'notes:editor.titlePlaceholderLink', labelKey: 'notes:newMenu.bookmark' },
  contact: { body: 'form', dated: null, tagRow: false, autoPlace: null, translate: false, titleKey: 'shell:contacts.menuName', labelKey: 'notes:newMenu.contact' },
  login: { body: 'form', dated: null, tagRow: false, autoPlace: null, translate: false, titleKey: 'notes:editor.titlePlaceholderLogin', labelKey: 'notes:newMenu.login' },
  card: { body: 'form', dated: null, tagRow: false, autoPlace: null, translate: false, titleKey: 'notes:editor.titlePlaceholderCard', labelKey: 'shell:vaultItem.badgeCard' },
  'ssh-key': { body: 'form', dated: null, tagRow: false, autoPlace: null, translate: false, titleKey: 'common:sshKeyForm.labelPlaceholder', labelKey: 'notes:vaultNew.sshKey' },
  identity: { body: 'form', dated: null, tagRow: false, autoPlace: null, translate: false, titleKey: 'notes:editor.titlePlaceholderIdentity', labelKey: 'shell:vaultItem.badgeIdentity' },
  wifi: { body: 'form', dated: null, tagRow: false, autoPlace: null, translate: false, titleKey: 'notes:editor.titlePlaceholderWifi', labelKey: 'shell:vaultItem.badgeWifi' },
  // A made-up sign-up identity.
  persona: { body: 'form', dated: null, tagRow: false, autoPlace: null, translate: false, titleKey: 'notes:editor.titlePlaceholderPersona', labelKey: 'shell:vaultItem.badgePersona' },
  // Custom Vault item with editable named fields and optional preset.
  custom: { body: 'form', dated: null, tagRow: false, autoPlace: null, translate: false, titleKey: 'shell:listPrefs.title', labelKey: 'shell:vaultItem.badgeCustom' },
  drawing: { body: 'form', dated: null, tagRow: false, autoPlace: null, translate: false, titleKey: 'notes:editor.titlePlaceholder', labelKey: 'notes:newMenu.drawing' },
  canvas: { body: 'form', dated: null, tagRow: false, autoPlace: null, translate: false, titleKey: 'notes:editor.titlePlaceholder', labelKey: 'notes:newMenu.canvas' },
  doodle: { body: 'form', dated: null, tagRow: false, autoPlace: null, translate: false, titleKey: 'notes:editor.titlePlaceholder', labelKey: 'editor:doodle.title' },
  // Reusable markdown blueprint; isolated from regular pillars.
  template: { body: 'markdown', dated: null, tagRow: true, autoPlace: null, translate: false, titleKey: 'notes:templates.namePlaceholder', labelKey: 'notes:templates.label' },
};

/** What a type this build does not know gets: nothing, and a form body. */
const UNKNOWN_TYPE: NoteTypeTraits = {
  body: 'form', dated: null, tagRow: false, autoPlace: null, translate: false, titleKey: 'notes:editor.titlePlaceholder', labelKey: 'notes:newMenu.note',
};

/**
 * The traits of a note type. A row with no type is a plain note. A type this
 * build does not know gets nothing: its body counts as a form, so the editor
 * never writes it (see `isKnownNoteType`).
 */
export function traitsOf(type: string | undefined): NoteTypeTraits {
  const key = type ?? 'note';
  return Object.hasOwn(TYPE_TRAITS, key) ? TYPE_TRAITS[key as NoteType] : UNKNOWN_TYPE;
}

/** The markdown pillars: the pillar note types whose body the editor writes
 *  (excludes non-pillar `'template'`). */
export const MARKDOWN_NOTE_TYPES: readonly NoteType[] = (Object.keys(TYPE_TRAITS) as NoteType[])
  .filter((type) => type !== 'template' && TYPE_TRAITS[type].body === 'markdown');

/** Whether the markdown editor owns this note type's body (includes `'template'`). */
export function isMarkdownEditorType(type: string | undefined): boolean {
  return traitsOf(type).body === 'markdown';
}

/**
 * Whether a body conflict on this type may merge line by line (bodyMerge.ts).
 * Only markdown bodies: a file note's body is its attachment card, a form
 * type's body is JSON, and an unknown type reads as a form.
 */
export function isTextMergeableType(type: string | undefined): boolean {
  return type !== 'file' && isMarkdownEditorType(type);
}

/**
 * Whether this build knows the note type. A newer build can add a pillar, and
 * its items reach this one through sync with their type intact; the editor
 * pane opens such an item as a notice, because this build cannot read its
 * body. A row with no type is a plain note.
 */
export function isKnownNoteType(type: string | undefined): boolean {
  return Object.hasOwn(TYPE_TRAITS, type ?? 'note');
}

/**
 * The types an item can be converted to from the "..." menu. A file is a
 * source and never a target: its body holds one attachment that the editor
 * draws as a file card, and a note with none or several has no such card.
 */
export const CONVERT_TARGETS = ['note', 'task', 'journal', 'event'] as const;
export type ConvertTarget = (typeof CONVERT_TARGETS)[number];

/** Whether the "..." menu offers Convert to: the editor writes the body (excluding templates). */
export function isConvertSource(type: string | undefined): boolean {
  return type !== 'template' && traitsOf(type).body === 'markdown';
}

/** Whether an item's creation date can be edited from Details. Journals already
 *  have Entry date, templates are blueprints, standalone tasks use task
 *  commands, and unknown types stay read-only. */
export function canEditCreatedAt(type: string | undefined): boolean {
  const key = type ?? 'note';
  return isKnownNoteType(key) && key !== 'journal' && key !== 'template' && key !== 'taskItem' && key !== 'taskGroup';
}

/**
 * An item with no day takes `today` (a local ISO day) when it becomes a journal
 * entry or event, not the UTC day of createdAt, which would file its tracker
 * values under the day it was made. A journal entry drops `repeat`: one diary day.
 */
export function convertPatch(
  trackers: Record<string, unknown> | undefined,
  target: ConvertTarget,
  today: string,
): { type: ConvertTarget; trackers?: Record<string, unknown> } {
  const existing = trackers ?? {};
  let next = existing;
  if ((target === 'journal' || target === 'event') && typeof existing.journalDate !== 'string') {
    next = { ...next, journalDate: today };
  }
  if (target === 'journal' && 'repeat' in next) {
    const { repeat: _repeat, ...rest } = next;
    next = rest;
  }
  return next === existing ? { type: target } : { type: target, trackers: next };
}
