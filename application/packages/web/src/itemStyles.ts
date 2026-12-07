/**
 * Folder and tag looks: an icon and a color per folder or per tag, kept in the
 * encrypted settings blob as `itemStyles`.
 *
 * Every value is a register, `{ v, at }`, and each register merges on its
 * own; registers.ts holds the rules.
 *
 * The map sits BESIDE the folder tree, never inside it: an older client
 * rebuilds each folder from the fields it knows and would strip a look on
 * every push, while it passes an unknown top-level key through untouched.
 * The validator keeps key kinds and register names it does not know for the
 * same reason, so a later version's additions survive this one.
 *
 * Spec: docs/internal/specs/folder-tag-icons.md (section 5)
 */
import { subtreeIds, type FolderDef, type FolderTombstone } from './folders';
import {
  mergeRegisterMaps,
  registerMapsEqual,
  stampAfter,
  validateRegisterMap,
  type RegisterMap,
} from './registers';
import { sortTags } from './tagOrder';

/** One register per attribute: an icon id, a color key, or `notes`. */
type ItemStyle = RegisterMap;
export type ItemStyles = Record<string, ItemStyle>;
/** `notes` is the switch "Show on notes" of a folder or a tag: `NOTES_ON`
 *  while on, a reset while off. Spec: docs/internal/specs/folder-tag-icons.md (section 4.11) */
export type LookAttr = 'icon' | 'color' | 'notes';
/** Every register an entry can hold. `space` sits on a root folder or a
 *  subscribed calendar (`spaces.ts`); `paused` sits on a subscribed calendar
 *  (`calendarFeeds.ts`). */
type StyleAttr = LookAttr | 'space' | 'paused';
export interface Look {
  icon: string | null;
  color: string | null;
  notes: string | null;
}

export const NOTES_ON = '1';

/**
 * The colors of the editor's text and highlight pickers, by key. A key
 * is stored, never a hex, and drawn through the `--pn-label-<key>-*` tokens in
 * index.css, so it reads in every theme. A key is permanent.
 */
export const LOOK_COLORS = [
  'gray',
  'red',
  'orange',
  'yellow',
  'lime',
  'green',
  'teal',
  'blue',
  'indigo',
  'purple',
  'grape',
  'pink',
] as const;
export type LookColor = (typeof LOOK_COLORS)[number];

/**
 * Pre-composited light-mode note background hex for each LookColor: the exact
 * `--pn-label-<color>-tint` (18% alpha) composited over `#ffffff`. Used by
 * standalone HTML exports, PDF/print stylesheets, and native print margin fills
 * so layered print surfaces (`@page`, `html`, `body`, `.pn-print-sheet`) never
 * double-blend a translucent wash.
 * Pinned against `packages/web/src/index.css` in `tests/labelContrast.test.ts`.
 */
export const NOTE_LIGHT_BG: Readonly<Record<LookColor, string>> = {
  gray: '#e9ebec',
  red: '#ffe4e4',
  orange: '#ffebd9',
  yellow: '#fef6d5',
  lime: '#eff9d7',
  green: '#d9f2e0',
  teal: '#d3f2f4',
  blue: '#daedfc',
  indigo: '#e2e7fe',
  purple: '#ece6fe',
  grape: '#f6e2fb',
  pink: '#fce3ec',
};

export function isLookColor(v: unknown): v is LookColor {
  return typeof v === 'string' && (LOOK_COLORS as readonly string[]).includes(v);
}

export function folderLookKey(id: string): string {
  return `f:${id}`;
}

export function tagLookKey(tag: string): string {
  return `t:${tag}`;
}

/** A note's own color and icon. A key kind older builds do not know, which
 *  their validator and merge pass through untouched. */
export function noteLookKey(id: string): string {
  return `n:${id}`;
}

/** A subscribed calendar's own registers (its space, #772). A key kind older
 *  builds do not know, which their validator and merge pass through. */
export function feedLookKey(feedId: string): string {
  return `c:${feedId}`;
}

/** The color value of a note that shows no color even where its tag or
 *  folder has one. A missing or reset register means "take theirs". */
export const NOTE_NO_COLOR = 'none';
export type NoteOwnColor = LookColor | typeof NOTE_NO_COLOR;

/** The color set on the note itself, or null when it takes its tag's or
 *  folder's. */
export function noteOwnColor(styles: ItemStyles, noteId: string): NoteOwnColor | null {
  const v = styles[noteLookKey(noteId)]?.color?.v;
  return v === NOTE_NO_COLOR || isLookColor(v) ? v : null;
}

/** The icon set on the note itself, or null for its type icon. */
export function noteOwnIcon(styles: ItemStyles, noteId: string): string | null {
  return styles[noteLookKey(noteId)]?.icon?.v ?? null;
}

const KEY_PATTERN = /^[a-z]:[\s\S]{1,200}$/;
const NAME_PATTERN = /^[A-Za-z]{1,32}$/;
const VALUE_MAX = 64;
const nameOk = (name: string) => NAME_PATTERN.test(name);

/** Sanitize a raw map from a settings blob or a backup. Drops malformed
 *  shapes and aged-out resets, and nothing else. */
export function validateItemStyles(raw: unknown, now = Date.now()): ItemStyles {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const out: ItemStyles = {};
  for (const [key, entry] of Object.entries(raw as Record<string, unknown>)) {
    if (!KEY_PATTERN.test(key)) continue;
    const kept = validateRegisterMap(entry, nameOk, VALUE_MAX, now);
    if (Object.keys(kept).length > 0) out[key] = kept;
  }
  return out;
}

/** Ids of the folders a tree's tombstones delete, for `mergeItemStyles`. */
export function deletedFolderIds(tombstones: readonly FolderTombstone[]): Set<string> {
  return new Set(tombstones.map((t) => t.id));
}

/**
 * Merge two copies of the map, neither of which is authoritative. Union by
 * key and by register, the later stamp per register, and an entry for a
 * deleted folder dropped: the folder tombstone is final.
 */
export function mergeItemStyles(
  local: ItemStyles,
  remote: ItemStyles,
  deletedFolders: ReadonlySet<string> = new Set(),
  now = Date.now(),
): ItemStyles {
  const out: ItemStyles = {};
  for (const key of new Set([...Object.keys(remote), ...Object.keys(local)])) {
    if (key.startsWith('f:') && deletedFolders.has(key.slice(2))) continue;
    const merged = mergeRegisterMaps(local[key] ?? {}, remote[key] ?? {}, now);
    if (Object.keys(merged).length > 0) out[key] = merged;
  }
  return out;
}

/** Whether two maps hold the same registers. Decides whether a merge made
 *  a repair that has to be pushed back. */
export function itemStylesEqual(a: ItemStyles, b: ItemStyles): boolean {
  const keys = Object.keys(a);
  if (keys.length !== Object.keys(b).length) return false;
  for (const key of keys) {
    const eb = b[key];
    if (!eb || !registerMapsEqual(a[key]!, eb)) return false;
  }
  return true;
}

/**
 * The one writer. Sets each attribute the patch names; null resets it. An
 * unchanged value writes nothing, and a map with no change comes back as the
 * same object, so a settings write that changes nothing is a no-op. `at`
 * replaces the stamp, for a value that must lose to any pick (an import).
 */
export function setItemLook(
  styles: ItemStyles,
  key: string,
  patch: Partial<Record<StyleAttr, string | null>>,
  at?: string,
): ItemStyles {
  const entry = styles[key] ?? {};
  let next: ItemStyle | null = null;
  for (const name of Object.keys(patch) as StyleAttr[]) {
    const v = patch[name];
    if (v === undefined) continue;
    const prev = entry[name];
    if ((prev?.v ?? null) === v) continue;
    next = next ?? { ...entry };
    next[name] = { v, at: at ?? stampAfter(prev?.at) };
  }
  return next ? { ...styles, [key]: next } : styles;
}

/** The oldest stamp there is: an imported value loses to any pick or reset,
 *  on any device, including one this device has not pulled yet. */
const IMPORT_STAMP = new Date(0).toISOString();

/**
 * The icons the starter folders and tags come with. Stamped as old as an
 * import, so any pick or reset on any device wins, and a key that already
 * holds an icon register, a reset included, is left alone.
 */
export function seedIcons(styles: ItemStyles, icons: Record<string, string>): ItemStyles {
  let next = styles;
  for (const [key, icon] of Object.entries(icons)) {
    if (next[key]?.icon) continue;
    next = setItemLook(next, key, { icon }, IMPORT_STAMP);
  }
  return next;
}

/**
 * Tag colors that come with an import (Google Keep). A tag with any color
 * register, a reset included, keeps it: the person already decided.
 */
export function importTagColors(
  styles: ItemStyles,
  colors: ReadonlyMap<string, string>,
): ItemStyles {
  let next = styles;
  for (const [tag, color] of colors) {
    if (styles[tagLookKey(tag)]?.color) continue;
    next = setItemLook(next, tagLookKey(tag), { color }, IMPORT_STAMP);
  }
  return next;
}

export function lookOf(styles: ItemStyles, key: string): Look {
  const entry = styles[key];
  return { icon: entry?.icon?.v ?? null, color: entry?.color?.v ?? null, notes: entry?.notes?.v ?? null };
}

/** The looks of `keys` as they are now, for `restoreLooks`. */
export function snapshotLooks(styles: ItemStyles, keys: readonly string[]): Record<string, Look> {
  return Object.fromEntries(keys.map((key) => [key, lookOf(styles, key)]));
}

/**
 * Put the looks of a snapshot back: the picker's Cancel. Each value that
 * changed is written again with a new stamp, like any pick, so the undo
 * travels to every device; a value that did not change is not touched.
 */
export function restoreLooks(styles: ItemStyles, before: Record<string, Look>): ItemStyles {
  let next = styles;
  for (const [key, look] of Object.entries(before)) {
    next = setItemLook(next, key, { icon: look.icon, color: look.color, notes: look.notes });
  }
  return next;
}

/**
 * A tag rename carries its look to the new name, unless the new name has a
 * value of its own for that attribute: renaming INTO an existing tag merges
 * the two, and the target keeps what it already shows. The old name is reset.
 */
export function renameTagLook(styles: ItemStyles, oldTag: string, newTag: string, keepOld = false): ItemStyles {
  if (oldTag === newTag) return styles;
  const from = lookOf(styles, tagLookKey(oldTag));
  if (!from.icon && !from.color) return styles;
  const to = lookOf(styles, tagLookKey(newTag));
  const moved = setItemLook(styles, tagLookKey(newTag), {
    icon: to.icon ?? from.icon,
    color: to.color ?? from.color,
    notes: to.icon ? to.notes : from.notes,
  });
  return keepOld ? moved : setItemLook(moved, tagLookKey(oldTag), { icon: null, color: null, notes: null });
}

/** Drops the entries of folders that are gone for good. The merge drops them
 *  too, while their tombstones live; this keeps a delete from waiting for it. */
export function dropFolderLooks(styles: ItemStyles, ids: Iterable<string>): ItemStyles {
  let next: ItemStyles | null = null;
  for (const id of ids) {
    const key = folderLookKey(id);
    if (!(key in (next ?? styles))) continue;
    next = next ?? { ...styles };
    delete next[key];
  }
  return next ?? styles;
}

/**
 * A folder's color: the one set on it, and nothing a folder above it holds.
 * What the tree shows is what was set, so "No color" on a subfolder is plain.
 * `setSubfolderColors` gives a whole branch one color on request.
 */
export function folderColor(folderId: string | null | undefined, styles: ItemStyles): LookColor | null {
  const color = folderId ? styles[folderLookKey(folderId)]?.color?.v : undefined;
  return isLookColor(color) ? color : null;
}

/**
 * Sets `color` on every folder below `folderId`, each as a pick of its own: a
 * copy can change or go on its own, and a subfolder made later starts plain.
 * With `onlyFrom`, only the subfolders that show that color change, which are
 * the copies, and never a color a subfolder chose for itself. The folder
 * itself and every other branch stay as they are.
 */
export function setSubfolderColors(
  styles: ItemStyles,
  folderId: string,
  folders: FolderDef[],
  color: LookColor | null,
  onlyFrom?: LookColor,
): ItemStyles {
  let next = styles;
  for (const id of subtreeIds(folders, folderId)) {
    if (id === folderId) continue;
    if (onlyFrom !== undefined && folderColor(id, next) !== onlyFrom) continue;
    next = setItemLook(next, folderLookKey(id), { color });
  }
  return next;
}

/**
 * The subfolder switch of the picker, read from the colors themselves rather
 * than stored: on when the folder has a color and every folder below shows
 * it. Nothing new to sync, and a subfolder given its own color turns it off.
 */
export function subfoldersFollow(styles: ItemStyles, folderId: string, folders: FolderDef[]): boolean {
  const own = folderColor(folderId, styles);
  if (!own) return false;
  const below = [...subtreeIds(folders, folderId)].filter((id) => id !== folderId);
  return below.length > 0 && below.every((id) => folderColor(id, styles) === own);
}

/** A folder's color. While the switch is on, the copies below follow it. */
export function setFolderColor(
  styles: ItemStyles,
  folderId: string,
  folders: FolderDef[],
  color: LookColor | null,
): ItemStyles {
  const own = folderColor(folderId, styles);
  const follow = subfoldersFollow(styles, folderId, folders);
  const next = setItemLook(styles, folderLookKey(folderId), { color });
  return follow && own ? setSubfolderColors(next, folderId, folders, color, own) : next;
}

/** The list filter a color follows: the tag and the folder the list is
 *  narrowed to, with every folder the folder filter takes in. */
export interface ColorFilter {
  tag: string | null;
  folderId: string | null;
  folderIds: ReadonlySet<string>;
}

/**
 * The one color a note takes, read by every surface that draws it. While the
 * list is filtered by a colored tag or folder, that filter's color: the list
 * is that tag's or folder's view, so every note in it wears its color. With
 * both filters colored, the tag wins, by the same rule as without a filter.
 * Otherwise the first colored tag in the order its tag chips show, else its
 * folder's own color. A tag comes first because it is a choice about this
 * note; a folder is the default for everything in it.
 * Spec: docs/internal/specs/folder-tag-icons.md (section 4.4)
 */
export function resolveItemColor(
  tags: readonly string[],
  folderId: string | null | undefined,
  styles: ItemStyles,
  filter?: ColorFilter,
): LookColor | null {
  return resolveItemColorSource(tags, folderId, styles, filter)?.color ?? null;
}

export interface ColorSource {
  color: LookColor;
  kind: 'tag' | 'folder';
  /** The tag, or the folder id. */
  id: string;
}

/** `resolveItemColor`, with the tag or folder the color comes from. */
export function resolveItemColorSource(
  tags: readonly string[],
  folderId: string | null | undefined,
  styles: ItemStyles,
  filter?: ColorFilter,
): ColorSource | null {
  if (filter?.tag && tags.includes(filter.tag)) {
    const color = styles[tagLookKey(filter.tag)]?.color?.v;
    if (isLookColor(color)) return { color, kind: 'tag', id: filter.tag };
  }
  if (filter?.folderId && folderId && filter.folderIds.has(folderId)) {
    const color = folderColor(filter.folderId, styles);
    if (color) return { color, kind: 'folder', id: filter.folderId };
  }
  for (const tag of sortTags([...tags])) {
    const color = styles[tagLookKey(tag)]?.color?.v;
    if (isLookColor(color)) return { color, kind: 'tag', id: tag };
  }
  const color = folderColor(folderId, styles);
  return color && folderId ? { color, kind: 'folder', id: folderId } : null;
}

/**
 * The color a note shows. Its own color wins over everything, a filter
 * included, because it is the one choice made about this note alone, and it
 * shows while the note-background switch is off, because someone picked it
 * for this note. Without one, the tag or folder color, and only while the
 * switch is on.
 */
export function resolveNoteColor(
  noteId: string,
  tags: readonly string[],
  folderId: string | null | undefined,
  styles: ItemStyles,
  tintNotes: boolean,
  filter?: ColorFilter,
): LookColor | null {
  const own = noteOwnColor(styles, noteId);
  if (own === NOTE_NO_COLOR) return null;
  if (own) return own;
  return tintNotes ? resolveItemColor(tags, folderId, styles, filter) : null;
}

/** How strongly a note shows its color: a light background on its row, tile,
 *  tab and open pane, or the ink on its icon and nothing else. */
export type NoteColorStyle = 'background' | 'accent';

export function isNoteColorStyle(v: unknown): v is NoteColorStyle {
  return v === 'background' || v === 'accent';
}

/** The three buttons of the "Note colors" control, over the two stored
 *  fields: Off is `tintNotes` false and leaves the style alone, so a return
 *  brings back the last strength. */
export type NoteColorChoice = NoteColorStyle | 'off';
export const NOTE_COLOR_CHOICES: readonly NoteColorChoice[] = ['background', 'accent', 'off'];
/** The `settings` namespace key of each button, for both places it shows. */
export const NOTE_COLOR_LABEL: Record<NoteColorChoice, string> = {
  background: 'settings:appearance.custom.seed.background',
  accent: 'appearance.noteColorsAccent',
  off: 'appearance.noteColorsOff',
};

export function noteColorChoice(tintNotes: boolean, style: NoteColorStyle): NoteColorChoice {
  return tintNotes ? style : 'off';
}

export function applyNoteColorChoice<T extends { tintNotes: boolean; noteColorStyle: NoteColorStyle }>(
  prev: T,
  choice: NoteColorChoice,
): T {
  const tintNotes = choice !== 'off';
  const noteColorStyle = choice === 'off' ? prev.noteColorStyle : choice;
  return prev.tintNotes === tintNotes && prev.noteColorStyle === noteColorStyle
    ? prev
    : { ...prev, tintNotes, noteColorStyle };
}

export interface NoteLook {
  color: LookColor;
  style: NoteColorStyle;
}

/**
 * `resolveNoteColor`, with the strength to draw it at. A tag or folder color
 * takes the chosen style. A note's own color is always a background, at every
 * choice: it is one deliberate pick for one note, made so that note stands
 * out, while Accent and Off exist to quiet the colors a folder or tag spreads
 * over many notes at once.
 * Spec: docs/internal/specs/note-color-style.md (decision N2)
 */
export function resolveNoteLook(
  noteId: string,
  tags: readonly string[],
  folderId: string | null | undefined,
  styles: ItemStyles,
  tintNotes: boolean,
  style: NoteColorStyle,
  filter?: ColorFilter,
): NoteLook | null {
  const own = noteOwnColor(styles, noteId);
  if (own && own !== NOTE_NO_COLOR) return { color: own, style: 'background' };
  const color = resolveNoteColor(noteId, tags, folderId, styles, tintNotes, filter);
  return color ? { color, style } : null;
}

/**
 * Background color a note shows in the editor (ignoring temporary list
 * filters), or null when the note sits on plain paper. Shared by HTML export,
 * PDF/print, and burn shares so every output matches the open note 1:1 (#1020).
 */
export function resolveNoteBackgroundColor(
  note: { id: string; tags: readonly string[]; folderId?: string | null },
  styles: ItemStyles,
  tintNotes: boolean,
  style: NoteColorStyle,
): LookColor | null {
  const look = resolveNoteLook(note.id, note.tags, note.folderId, styles, tintNotes, style);
  return look?.style === 'background' ? look.color : null;
}

/** The icon of a folder or tag whose "Show on notes" switch is on, else null. */
function iconOnNotes(styles: ItemStyles, key: string): string | null {
  const entry = styles[key];
  return entry?.notes?.v === NOTES_ON ? (entry.icon?.v ?? null) : null;
}

/**
 * The icon an item shows. Its own icon wins. Else the icon of its first tag
 * with the "apply to all items" switch on, in the order its tag chips show
 * (a tag is a choice about this item, as in `resolveItemColor`), then of the
 * nearest folder with the switch on, from its own folder up through its
 * parents. Else null: the type icon. Every item type takes it, as an own icon
 * replaces every type icon; the type's box color still tells the type.
 * `folderChain` is the item's folder followed by its ancestors, nearest first.
 * `isLiveIcon` skips references to deleted custom icons so inheritance still
 * applies instead of falling back to the type icon.
 * Spec: docs/internal/specs/folder-tag-icons.md (section 4.11)
 */
export function resolveNoteIcon(
  noteId: string,
  tags: readonly string[],
  folderChain: readonly string[],
  styles: ItemStyles,
  isLiveIcon?: (icon: string) => boolean,
): string | null {
  const usable = (icon: string | null) => (icon && (!isLiveIcon || isLiveIcon(icon)) ? icon : null);
  const own = usable(noteOwnIcon(styles, noteId));
  if (own) return own;
  for (const tag of sortTags([...tags])) {
    const icon = usable(iconOnNotes(styles, tagLookKey(tag)));
    if (icon) return icon;
  }
  for (const id of folderChain) {
    const icon = usable(iconOnNotes(styles, folderLookKey(id)));
    if (icon) return icon;
  }
  return null;
}

export interface OverriddenItemIcons {
  /** Note ids with a per-note icon that overrides this folder or tag. */
  noteIds: string[];
  /** Subfolder ids whose own "Apply to all items" switch overrides this folder. */
  subfolderIds: string[];
}

/**
 * Finds per-note icons and (for folders) subfolder `notes` switches inside
 * the target folder or tag that would override its "Apply to all items" icon.
 */
export function findOverriddenItemIcons(
  target: { kind: 'folder'; folderId: string } | { kind: 'tag'; tag: string },
  items: readonly { id: string; folderId: string | null; tags: readonly string[] }[],
  folders: FolderDef[],
  styles: ItemStyles,
  isLiveIcon?: (icon: string) => boolean,
): OverriddenItemIcons {
  const usable = (icon: string | null) => (icon && (!isLiveIcon || isLiveIcon(icon)) ? icon : null);
  const noteIds: string[] = [];
  const subfolderIds: string[] = [];

  if (target.kind === 'folder') {
    const scopeIds = subtreeIds(folders, target.folderId);
    for (const id of scopeIds) {
      if (id !== target.folderId && usable(iconOnNotes(styles, folderLookKey(id)))) {
        subfolderIds.push(id);
      }
    }
    for (const item of items) {
      if (item.folderId && scopeIds.has(item.folderId) && usable(noteOwnIcon(styles, item.id))) {
        noteIds.push(item.id);
      }
    }
  } else {
    for (const item of items) {
      if (item.tags.includes(target.tag) && usable(noteOwnIcon(styles, item.id))) {
        noteIds.push(item.id);
      }
    }
  }

  return { noteIds, subfolderIds };
}

/**
 * Clears per-note icons and (for folders) subfolder `notes` switches so every
 * item in the target folder or tag inherits its icon. Leaves note colors and
 * subfolder sidebar icons untouched.
 */
export function clearOverriddenItemIcons(
  styles: ItemStyles,
  overridden: Pick<OverriddenItemIcons, 'noteIds' | 'subfolderIds'>,
): ItemStyles {
  let next = styles;
  for (const id of overridden.noteIds) {
    next = setItemLook(next, noteLookKey(id), { icon: null });
  }
  for (const id of overridden.subfolderIds) {
    next = setItemLook(next, folderLookKey(id), { notes: null });
  }
  return next;
}
