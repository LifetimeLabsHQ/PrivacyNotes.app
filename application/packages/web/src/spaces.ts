import { isStandaloneType } from './tasks/standaloneType';
/**
 * Spaces: up to 6 views of one vault (`personal`, `work`, `s1`-`s4`) that only
 * filter lists; sync, backup and export never drop an item by space. Unfiled
 * items are Personal, so an item made in another space files into a root folder.
 */
import type { TFunction } from 'i18next';
import { clipGraphemes } from './clipText';
import type { LocalNote } from './db';
import { isDemoMode } from './demo';
import type { FolderDef } from './folders';
import { feedLookKey, folderLookKey, renameTagLook, setItemLook, validateItemStyles, type ItemStyles } from './itemStyles';
import { mergeRegisterMaps, registerMapsEqual, stampAfter, validateRegisterMap, type RegisterMap } from './registers';
import { foldForMatch } from './textMatch';
import type { View } from './views';

import { ALL_SPACE_IDS, isSpaceId, SPACE_SLOTS, type SpaceId } from './spaceIds';
export { isSpaceId, SPACE_SLOTS, type SpaceId };
const SPARE_SLOTS = ['s1', 's2', 's3', 's4'] as const;
export type SpareSpaceId = (typeof SPARE_SLOTS)[number];
/** Content sections that can be toggled per Private or Shared Space. */
export const SPACE_SECTIONS = [
  'all',
  'tasks',
  'vault',
  'files',
  'calendar',
  'journal',
  'contacts',
  'bookmarks',
  'drawings',
] as const;
export type SpaceSection = (typeof SPACE_SECTIONS)[number];
const SPACE_SECTION_SET: ReadonlySet<string> = new Set(SPACE_SECTIONS);

export function isSpaceSection(v: unknown): v is SpaceSection {
  return typeof v === 'string' && SPACE_SECTION_SET.has(v);
}

/** Sentinel stored in `<slot>.hide` when a slot explicitly enables every section
 *  (distinct from `null`/absent, which inherits legacy `hiddenViews`). Non-empty
 *  so `validateRegisterMap` on older clients preserves it across sync round-trips. */
const SPACE_HIDE_NONE = 'none';

/** Parse a comma-separated list of hidden section keys in canonical order.
 *  Never hides all sections (falls back to empty if every section is listed). */
export function parseHiddenSpaceSections(raw: string | null | undefined): SpaceSection[] {
  if (!raw || typeof raw !== 'string' || raw === SPACE_HIDE_NONE) return [];
  const seen = new Set<SpaceSection>();
  for (const part of raw.split(',')) {
    const trimmed = part.trim();
    if (isSpaceSection(trimmed)) seen.add(trimmed);
  }
  if (seen.size === 0 || seen.size >= SPACE_SECTIONS.length) return [];
  return SPACE_SECTIONS.filter((s) => seen.has(s));
}
/** Alias kept for internal callers; prefer SpaceId everywhere. */
export type Space = SpaceId;
/** What the switch shows on this device: one space, or every item. All is a
 *  view only: an item made while it is open lands in Personal. */
export type SpaceView = SpaceId | 'all';
export const SPACE_NAME_MAX = 40;
export type SpaceDefaultIcon = 'house' | 'briefcase' | 'cube';

export interface ResolvedSpace {
  id: SpaceId;
  name: string;
  customName: string | null;
  icon: string | null;
  defaultIcon: SpaceDefaultIcon;
  on: boolean;
  fixed: boolean;
}

export interface HiddenSpace extends Omit<ResolvedSpace, 'id'> {
  id: SpareSpaceId;
  folderCount: number;
  feedCount: number;
  canRemove: boolean;
}

const SPARE_SLOT_SET: ReadonlySet<string> = new Set(SPARE_SLOTS);

export function isSpareSpaceId(v: unknown): v is SpareSpaceId {
  return typeof v === 'string' && SPARE_SLOT_SET.has(v);
}

function isSpaceView(v: unknown): v is SpaceView {
  return v === 'all' || isSpaceId(v);
}

export function isFixedSpace(id: SpaceId): id is 'personal' | 'work' {
  return id === 'personal' || id === 'work';
}

/**
 * Sanitize `UserSettings.spaceSlots`. Unknown future subfields (e.g. `s1.color`)
 * survive round-trips so newer builds can extend slots without older clients
 * dropping them. `personal.on` and `work.on` are dropped because those two
 * fixed slots stay always on.
 */
export function validateSpaceSlots(raw: unknown, now = Date.now()): RegisterMap {
  const base = validateRegisterMap(raw, (k) => /^[a-z0-9]{1,8}\.[a-z]{1,16}$/.test(k), 64, now);
  const out: RegisterMap = {};
  for (const [key, reg] of Object.entries(base)) {
    const dot = key.indexOf('.');
    const slot = key.slice(0, dot);
    const attr = key.slice(dot + 1);
    if (attr === 'on') {
      if (isSpareSpaceId(slot) && (reg.v === '1' || reg.v === '0')) out[key] = reg;
      continue;
    }
    if (attr === 'name') {
      if (!isSpaceId(slot)) continue;
      if (reg.v === null) {
        out[key] = reg;
        continue;
      }
      const normalized = reg.v.trim().replace(/\s+/g, ' ');
      if (normalized.length >= 1 && normalized.length <= SPACE_NAME_MAX) {
        out[key] = { v: normalized, at: reg.at };
      }
      continue;
    }
    if (attr === 'icon') {
      if (isSpaceId(slot) && (reg.v === null || (reg.v.length >= 1 && reg.v.length <= 64))) {
        out[key] = reg;
      }
      continue;
    }
    if (attr === 'trackers') {
      if (isSpaceId(slot) && (reg.v === null || reg.v === '1' || reg.v === '0')) {
        out[key] = reg;
      }
      continue;
    }
    if (attr === 'hide') {
      if (!isSpaceId(slot)) continue;
      if (reg.v === null || reg.v === SPACE_HIDE_NONE) {
        out[key] = reg;
        continue;
      }
      const parts = reg.v.split(',').map((p) => p.trim()).filter(Boolean);
      const valid = parts.length > 0 && parts.every((p) => isSpaceSection(p));
      if (valid) {
        const canonical = parseHiddenSpaceSections(reg.v);
        if (canonical.length > 0) {
          out[key] = { v: canonical.join(','), at: reg.at };
        }
      }
      continue;
    }
    out[key] = reg;
  }
  return out;
}

export function mergeSpaceSlots(local: RegisterMap, remote: RegisterMap, now = Date.now()): RegisterMap {
  return mergeRegisterMaps(local, remote, now);
}

export const spaceSlotsEqual = registerMapsEqual;

/**
 * Merge `incoming` space slot settings during a full-backup restore:
 * only fills missing keys (`!(key in prev)`), skipping `null` resets and
 * `on: '0'` so a restore never hides or resets existing space customization.
 */
export function mergeSpaceSlotsRestore(
  prev: RegisterMap,
  incoming: RegisterMap,
): { next: RegisterMap; changed: boolean } {
  const added: RegisterMap = {};
  for (const [key, reg] of Object.entries(incoming)) {
    if (reg.v === null) continue;
    if (key.endsWith('.on') && reg.v === '0') continue;
    if (!(key in prev)) added[key] = reg;
  }
  if (Object.keys(added).length === 0) return { next: prev, changed: false };
  return { next: { ...prev, ...added }, changed: true };
}

export function isSpaceOn(slots: RegisterMap | undefined, id: SpaceId): boolean {
  if (id === 'personal' || id === 'work') return true;
  return slots?.[`${id}.on`]?.v === '1';
}

export function liveSpaceIds(slots: RegisterMap | undefined): SpaceId[] {
  return SPACE_SLOTS.filter((id) => isSpaceOn(slots, id));
}

/** Whether tracker visibility per private space has been customized. Once true,
 *  newly created spaces start hidden unless explicitly enabled. */
export function spaceTrackersCustomized(slots: RegisterMap | undefined, exclude?: SpaceId): boolean {
  if (!slots) return false;
  for (const id of SPACE_SLOTS) {
    if (id === exclude) continue;
    const v = slots[`${id}.trackers`]?.v;
    if (v === '1' || v === '0') return true;
  }
  return false;
}

/** Whether trackers are visible in one private space slot. Before any
 *  customization every space defaults to visible; after customization an unset
 *  slot starts hidden. */
export function isSpaceTrackersOn(slots: RegisterMap | undefined, id: SpaceId): boolean {
  const v = slots?.[`${id}.trackers`]?.v;
  if (v === '1') return true;
  if (v === '0') return false;
  return !spaceTrackersCustomized(slots);
}

/** Whether trackers are shown for `viewSpace`. `All spaces` is derived: it
 *  hides trackers whenever any active private space is excluded. */
export function areTrackersVisibleInView(
  slots: RegisterMap | undefined,
  viewSpace: SpaceView,
  spacesOn: boolean,
): boolean {
  if (!spacesOn) return true;
  if (viewSpace === 'all') {
    return liveSpaceIds(slots).every((id) => isSpaceTrackersOn(slots, id));
  }
  return isSpaceTrackersOn(slots, viewSpace);
}

/** Whether any active private space currently hides trackers while Spaces is on. */
export function areTrackersRestricted(slots: RegisterMap | undefined, spacesOn: boolean): boolean {
  return spacesOn && !areTrackersVisibleInView(slots, 'all', true);
}

/** Set tracker visibility for one private space slot. First customization stamps
 *  every live space explicitly so existing visible spaces stay visible while
 *  future spaces start hidden. */
export function writeSpaceTrackers(
  slots: RegisterMap,
  id: SpaceId,
  visible: boolean,
  liveIds: readonly SpaceId[] = liveSpaceIds(slots),
): RegisterMap {
  let next = slots;
  if (!spaceTrackersCustomized(slots)) {
    for (const liveId of liveIds) {
      if (liveId === id) continue;
      next = writeSlotRegister(next, `${liveId}.trackers`, '1');
    }
  }
  return writeSlotRegister(next, `${id}.trackers`, visible ? '1' : '0');
}

/** Sections hidden in one private space slot. Before a slot is customized, it
 *  inherits `fallbackHiddenViews` (keeping at least one section visible). */
export function spaceHiddenSections(
  slots: RegisterMap | undefined,
  id: SpaceId,
  fallbackHiddenViews: readonly View[] = [],
): SpaceSection[] {
  const reg = slots?.[`${id}.hide`];
  if (reg && reg.v !== null) return parseHiddenSpaceSections(reg.v);
  const inherited = SPACE_SECTIONS.filter((s) => fallbackHiddenViews.includes(s));
  return inherited.length >= SPACE_SECTIONS.length ? inherited.filter((s) => s !== 'all') : inherited;
}

/** Whether a content section is enabled in one private space slot. */
export function isSpaceSectionOn(
  slots: RegisterMap | undefined,
  id: SpaceId,
  section: SpaceSection,
  fallbackHiddenViews: readonly View[] = [],
): boolean {
  return !spaceHiddenSections(slots, id, fallbackHiddenViews).includes(section);
}

/** Effective hidden sidebar views for the active view space. When Spaces is off
 *  returns `globalHiddenViews`. When Spaces is on, `All spaces` shows any
 *  section enabled in at least one live Space. */
export function effectiveHiddenViewsForSpace(
  slots: RegisterMap | undefined,
  viewSpace: SpaceView,
  spacesOn: boolean,
  globalHiddenViews: readonly View[],
): View[] {
  if (!spacesOn) return [...globalHiddenViews];
  const out: View[] = globalHiddenViews.filter((v) => !isSpaceSection(v));
  const live = liveSpaceIds(slots);
  for (const sec of SPACE_SECTIONS) {
    const visible = viewSpace === 'all'
      ? live.some((id) => isSpaceSectionOn(slots, id, sec, globalHiddenViews))
      : isSpaceSectionOn(slots, viewSpace, sec, globalHiddenViews);
    if (!visible) out.push(sec);
  }
  return out;
}

/** Set the full hidden sections list for one private space slot. Refuses to
 *  hide every section so a space always keeps at least one visible section. */
export function writeSpaceHiddenSections(
  slots: RegisterMap,
  id: SpaceId,
  hidden: readonly SpaceSection[],
): RegisterMap {
  const unique = SPACE_SECTIONS.filter((s) => hidden.includes(s));
  if (unique.length >= SPACE_SECTIONS.length) return slots;
  return writeSlotRegister(slots, `${id}.hide`, unique.length === 0 ? SPACE_HIDE_NONE : unique.join(','));
}

/** Toggle one content section for one private space slot. Refuses to turn off
 *  the last remaining visible section. */
export function writeSpaceSection(
  slots: RegisterMap,
  id: SpaceId,
  section: SpaceSection,
  visible: boolean,
  fallbackHiddenViews: readonly View[] = [],
): RegisterMap {
  const current = spaceHiddenSections(slots, id, fallbackHiddenViews);
  const next = visible
    ? current.filter((s) => s !== section)
    : current.includes(section)
      ? current
      : [...current, section];
  return writeSpaceHiddenSections(slots, id, next);
}

export function defaultSpaceIcon(id: SpaceId): SpaceDefaultIcon {
  if (id === 'personal') return 'house';
  if (id === 'work') return 'briefcase';
  return 'cube';
}

export function defaultSpaceName(id: SpaceId, t: TFunction): string {
  if (id === 'personal') return t('shell:spaces.personal');
  if (id === 'work') return t('shell:spaces.work');
  return t('shell:spaces.spareName', { n: SPACE_SLOTS.indexOf(id) + 1 });
}

function resolveSpace(slots: RegisterMap | undefined, id: SpaceId, t: TFunction): ResolvedSpace {
  const customName = slots?.[`${id}.name`]?.v ?? null;
  const icon = slots?.[`${id}.icon`]?.v ?? null;
  return {
    id,
    name: customName || defaultSpaceName(id, t),
    customName,
    icon,
    defaultIcon: defaultSpaceIcon(id),
    on: isSpaceOn(slots, id),
    fixed: id === 'personal' || id === 'work',
  };
}

export function resolveSpaces(slots: RegisterMap | undefined, t: TFunction): ResolvedSpace[] {
  return liveSpaceIds(slots).map((id) => resolveSpace(slots, id, t));
}

export function spaceDisplayName(slots: RegisterMap | undefined, view: SpaceView, t: TFunction): string {
  return view === 'all' ? t('shell:spaces.all') : resolveSpace(slots, view, t).name;
}

export function isDefaultSpaceName(id: SpaceId, value: string, t: TFunction): boolean {
  return foldForMatch(value) === foldForMatch(defaultSpaceName(id, t));
}

export function validateSpaceName(
  name: string,
  slots: RegisterMap | undefined,
  editingId: SpaceId | null,
  t: TFunction,
): { ok: true; value: string } | { ok: false; error: 'empty' | 'taken' | 'reserved' } {
  const value = clipGraphemes(name.trim().replace(/\s+/g, ' '), SPACE_NAME_MAX).trim();
  if (!value) return { ok: false, error: 'empty' };
  const folded = foldForMatch(value);
  const reserved = [t('shell:spaces.all'), t('shell:spaces.allSpaces'), 'all', 'all spaces'].map(foldForMatch);
  if (reserved.includes(folded)) return { ok: false, error: 'reserved' };
  for (const id of SPACE_SLOTS) {
    if (id === editingId) continue;
    if (!isSpaceOn(slots, id) && (slots?.[`${id}.name`]?.v ?? null) === null) continue;
    if (foldForMatch(resolveSpace(slots, id, t).name) === folded) {
      return { ok: false, error: 'taken' };
    }
  }
  return { ok: true, value };
}

function writeSlotRegister(slots: RegisterMap, key: string, v: string | null): RegisterMap {
  const prev = slots[key];
  if (v === null && !prev) return slots;
  if (prev && prev.v === v) return slots;
  return { ...slots, [key]: { v, at: stampAfter(prev?.at) } };
}

export function writeSpaceOn(slots: RegisterMap, id: SpareSpaceId, on: boolean): RegisterMap {
  return writeSlotRegister(slots, `${id}.on`, on ? '1' : '0');
}

export function writeSpaceName(slots: RegisterMap, id: SpaceId, name: string | null): RegisterMap {
  if (name === null) return writeSlotRegister(slots, `${id}.name`, null);
  const clipped = clipGraphemes(name.trim().replace(/\s+/g, ' '), SPACE_NAME_MAX).trim();
  return writeSlotRegister(slots, `${id}.name`, clipped || null);
}

export function writeSpaceIcon(slots: RegisterMap, id: SpaceId, icon: string | null): RegisterMap {
  const next = icon && icon.length >= 1 && icon.length <= 64 ? icon : null;
  return writeSlotRegister(slots, `${id}.icon`, next);
}

export function createSpareSpace(
  slots: RegisterMap,
  id: SpareSpaceId,
  name: string,
  icon?: string | null,
  opts?: { hiddenSections?: readonly SpaceSection[]; trackersVisible?: boolean },
): RegisterMap {
  // Reused slots must never inherit an older space's visibility. After any
  // customization a brand new space starts with trackers hidden; before
  // customization it resets to null so all spaces remain visible by default.
  const customized = spaceTrackersCustomized(slots, id);
  let next = writeSpaceOn(slots, id, true);
  next = writeSpaceName(next, id, name);
  if (icon !== undefined) next = writeSpaceIcon(next, id, icon);
  next = opts?.hiddenSections === undefined
    ? writeSlotRegister(next, `${id}.hide`, null)
    : writeSpaceHiddenSections(next, id, opts.hiddenSections);
  if (typeof opts?.trackersVisible === 'boolean') {
    next = writeSpaceTrackers(next, id, opts.trackersVisible, liveSpaceIds(next));
  } else {
    next = writeSlotRegister(next, `${id}.trackers`, customized ? '0' : null);
  }
  return next;
}

export function clearHiddenSpare(slots: RegisterMap, id: SpareSpaceId): RegisterMap {
  let next = writeSpaceName(slots, id, null);
  next = writeSpaceIcon(next, id, null);
  next = writeSlotRegister(next, `${id}.trackers`, null);
  next = writeSlotRegister(next, `${id}.hide`, null);
  return next;
}

/** The space stored in a root folder's own register, ignoring slot on/off. */
export function storedRootSpace(styles: ItemStyles, rootId: string): SpaceId {
  const v = styles[folderLookKey(rootId)]?.space?.v;
  return isSpaceId(v) ? v : 'personal';
}

function resolveFolderSpaces(
  folders: readonly FolderDef[],
  resolveRoot: (rootId: string) => SpaceId,
): Map<string, SpaceId> {
  const byId = new Map(folders.map((f) => [f.id, f]));
  const out = new Map<string, SpaceId>();
  const resolve = (f: FolderDef, depth: number): SpaceId => {
    const known = out.get(f.id);
    if (known) return known;
    const parent = f.parentId ? byId.get(f.parentId) : undefined;
    const space = parent && depth < 32 ? resolve(parent, depth + 1) : resolveRoot(f.id);
    out.set(f.id, space);
    return space;
  };
  for (const f of folders) resolve(f, 0);
  return out;
}

/** Stored space of every folder (all 6 slots treated as live). */
export function storedFolderSpaces(folders: readonly FolderDef[], styles: ItemStyles): Map<string, SpaceId> {
  return resolveFolderSpaces(folders, (rootId) => storedRootSpace(styles, rootId));
}

/** Count of root folders per stored space slot (ignoring on/off). */
export function storedRootCounts(folders: readonly FolderDef[], styles: ItemStyles): Map<SpaceId, number> {
  const ids = new Set(folders.map((f) => f.id));
  const counts = new Map<SpaceId, number>();
  for (const f of folders) {
    if (f.parentId && ids.has(f.parentId)) continue;
    const sp = storedRootSpace(styles, f.id);
    counts.set(sp, (counts.get(sp) ?? 0) + 1);
  }
  return counts;
}

/** Count of subscribed calendars assigned to each space slot (ignoring on/off).
 *  When `liveFeedIds` is given, orphaned `c:<id>` entries for removed feeds are skipped. */
export function storedFeedCounts(styles: ItemStyles, liveFeedIds?: ReadonlySet<string>): Map<SpaceId, number> {
  const counts = new Map<SpaceId, number>();
  for (const [key, entry] of Object.entries(styles)) {
    if (!key.startsWith('c:')) continue;
    if (liveFeedIds && !liveFeedIds.has(key.slice(2))) continue;
    const v = entry?.space?.v;
    if (isSpaceId(v)) counts.set(v, (counts.get(v) ?? 0) + 1);
  }
  return counts;
}

/** Lowest spare slot (`s1`-`s4`) that is off and holds no custom name, icon, folders, or feeds. */
export function emptyOffSpare(
  slots: RegisterMap | undefined,
  folders: readonly FolderDef[],
  styles: ItemStyles,
  liveFeedIds?: ReadonlySet<string>,
  occupied?: ReadonlySet<SpaceId>,
): SpareSpaceId | null {
  const roots = storedRootCounts(folders, styles);
  const feeds = storedFeedCounts(styles, liveFeedIds);
  for (const id of SPARE_SLOTS) {
    if (isSpaceOn(slots, id)) continue;
    if ((slots?.[`${id}.name`]?.v ?? null) !== null) continue;
    if ((slots?.[`${id}.icon`]?.v ?? null) !== null) continue;
    if ((roots.get(id) ?? 0) > 0) continue;
    if (occupied?.has(id) || (feeds.get(id) ?? 0) > 0) continue;
    return id;
  }
  return null;
}

/** Hidden spare slots (`s1`-`s4`) that hold a name, icon, folder, or calendar feed. */
export function hiddenSpareSpaces(
  slots: RegisterMap | undefined,
  folders: readonly FolderDef[],
  styles: ItemStyles,
  t: TFunction,
  liveFeedIds?: ReadonlySet<string>,
  occupied?: ReadonlySet<SpaceId>,
): HiddenSpace[] {
  const roots = storedRootCounts(folders, styles);
  const feeds = storedFeedCounts(styles, liveFeedIds);
  const out: HiddenSpace[] = [];
  for (const id of SPARE_SLOTS) {
    if (isSpaceOn(slots, id)) continue;
    const resolved = resolveSpace(slots, id, t);
    const folderCount = roots.get(id) ?? 0;
    const feedCount = feeds.get(id) ?? 0;
    const canRemove = folderCount === 0 && feedCount === 0 && !occupied?.has(id);
    if (resolved.customName === null && resolved.icon === null && canRemove) continue;
    out.push({
      ...resolved,
      id,
      folderCount,
      feedCount,
      canRemove,
    });
  }
  return out;
}

/** True when a spare slot holds 0 root folders, 0 live subscribed feeds, and no tasks (including Archive/Trash). */
export function isSpareEmpty(
  id: SpareSpaceId,
  folders: readonly FolderDef[],
  styles: ItemStyles,
  liveFeedIds?: ReadonlySet<string>,
  occupied?: ReadonlySet<SpaceId>,
): boolean {
  if (occupied?.has(id)) return false;
  const folderCount = storedRootCounts(folders, styles).get(id) ?? 0;
  const feedCount = storedFeedCounts(styles, liveFeedIds).get(id) ?? 0;
  return folderCount === 0 && feedCount === 0;
}

/** True only when a spare slot is off and has 0 root folders and 0 live subscribed feeds. */
export function canRemoveHiddenSpare(
  slots: RegisterMap | undefined,
  id: SpareSpaceId,
  folders: readonly FolderDef[],
  styles: ItemStyles,
  liveFeedIds?: ReadonlySet<string>,
  occupied?: ReadonlySet<SpaceId>,
): boolean {
  if (isSpaceOn(slots, id)) return false;
  return isSpareEmpty(id, folders, styles, liveFeedIds, occupied);
}

/** Resolve which space view is open on this device cleanly across lock/setting boundaries. */
export function resolveViewSpace(
  storedSpace: SpaceView,
  spacesOn: boolean,
  liveIds: ReadonlySet<SpaceId>,
  lockedRead: boolean,
): SpaceView {
  if (lockedRead) return storedSpace;
  if (!spacesOn) return 'all';
  return storedSpace === 'all' || liveIds.has(storedSpace) ? storedSpace : 'personal';
}

/** The space view the switch key opens next: the live spaces in their order, then All. */
export function nextSpaceView(view: SpaceView, live: readonly SpaceId[]): SpaceView {
  const order: SpaceView[] = [...live, 'all'];
  return order[(order.indexOf(view) + 1) % order.length]!;
}

// Recoverable and shielded items reserve their stored slots too.
export function taskSpaceIds(notes: readonly LocalNote[]) {
  const ids = new Set<SpaceId>();
  for (const n of notes) {
    const id = n.trackers?.taskSpace;
    if (isStandaloneType(n.type) && isSpaceId(id)) ids.add(id);
  }
  return ids;
}

export function spacesInUse(liveRootCounts: ReadonlyMap<SpaceId, number>): boolean {
  for (const [id, count] of liveRootCounts) if (id !== 'personal' && count > 0) return true;
  return false;
}

/** The live space a root folder resolves to (hidden spare slots fall back to Personal). */
function rootSpace(styles: ItemStyles, rootId: string, liveIds: ReadonlySet<SpaceId>): SpaceId {
  const stored = storedRootSpace(styles, rootId);
  return liveIds.has(stored) ? stored : 'personal';
}

/** The space of every folder, read from its root and clamped to `liveIds`. */
export function folderSpaces(
  folders: readonly FolderDef[],
  styles: ItemStyles,
  liveIds: ReadonlySet<SpaceId> = ALL_SPACE_IDS,
): Map<string, SpaceId> {
  const map = resolveFolderSpaces(folders, (rootId) => rootSpace(styles, rootId, liveIds));
  liveSpaces.set(map, liveIds);
  return map;
}

// Hidden slots affect the display of unfiled tasks too, including spaces without folders.
const liveSpaces = new WeakMap<ReadonlyMap<string, SpaceId>, ReadonlySet<SpaceId>>();
type LocatedItem = Pick<LocalNote, 'folderId'> & { type?: string; trackers?: LocalNote['trackers'] };
export function noteSpace(n: LocatedItem, spaces: ReadonlyMap<string, SpaceId>): SpaceId {
  const stored = n.trackers?.taskSpace;
  if (isStandaloneType(n.type) && isSpaceId(stored)) {
    return liveSpaces.get(spaces)?.has(stored) === false ? 'personal' : stored;
  }
  return (n.folderId ? spaces.get(n.folderId) : undefined) ?? 'personal';
}

/** Whether an item shows in a space. */
export function inSpace(
  n: LocatedItem,
  space: SpaceId,
  spaces: ReadonlyMap<string, SpaceId>,
): boolean {
  return noteSpace(n, spaces) === space;
}

/** The folders of one space, whole subtrees, in tree order. */
export function foldersIn(
  folders: FolderDef[],
  spaces: ReadonlyMap<string, SpaceId>,
  space: SpaceId,
): FolderDef[] {
  return folders.filter((f) => spaces.get(f.id) === space);
}

/** The first root folder of a space by sibling order, or null. */
export function firstRootIn(
  folders: readonly FolderDef[],
  spaces: ReadonlyMap<string, SpaceId>,
  space: SpaceId,
): string | null {
  const ids = new Set(folders.map((f) => f.id));
  const roots = folders
    .filter((f) => (!f.parentId || !ids.has(f.parentId)) && spaces.get(f.id) === space)
    .sort((a, b) => a.order - b.order);
  return roots[0]?.id ?? null;
}

/** Put a root folder in a space. Personal is a reset, so the map holds an
 *  entry only for non-Personal folders. */
export function setRootSpace(styles: ItemStyles, folderId: string, space: SpaceId): ItemStyles {
  const has = styles[folderLookKey(folderId)]?.space;
  if (space === 'personal' && !has) return styles;
  return setItemLook(styles, folderLookKey(folderId), { space: space === 'personal' ? null : space });
}

/** The space a subscribed calendar shows in: one space, or `all` (every space).
 *  No register, or an invalid value, is `all`; an off spare slot resolves to
 *  `personal` while that slot is hidden. */
export function feedSpace(
  styles: ItemStyles,
  feedId: string,
  liveIds: ReadonlySet<SpaceId> = ALL_SPACE_IDS,
): SpaceView {
  const v = styles[feedLookKey(feedId)]?.space?.v;
  if (!isSpaceId(v)) return 'all';
  return liveIds.has(v) ? v : 'personal';
}

/** Put a subscribed calendar in a space, or in all spaces with `all` (a reset). */
export function setFeedSpace(styles: ItemStyles, feedId: string, space: SpaceView): ItemStyles {
  return setItemLook(styles, feedLookKey(feedId), { space: space === 'all' ? null : space });
}

/**
 * Keep every folder in its space across a tree change. A folder that becomes
 * a root (dragged out, moved to root level, lifted by its parent's delete)
 * takes the STORED space of the root it was under (ignoring slot on/off so a
 * hidden extra space never loses lifted subfolders); a new root takes `active`.
 */
export function carrySpaces(
  before: FolderDef[],
  after: FolderDef[],
  styles: ItemStyles,
  active: SpaceId,
  beforeStyles: ItemStyles = styles,
): ItemStyles {
  const prev = new Map(before.map((f) => [f.id, f]));
  const prevIds = new Set(before.map((f) => f.id));
  const nextIds = new Set(after.map((f) => f.id));
  const wasRoot = (f: FolderDef) => !f.parentId || !prevIds.has(f.parentId);
  let spaces: Map<string, SpaceId> | null = null;
  let next = styles;
  for (const f of after) {
    if (f.parentId && nextIds.has(f.parentId)) continue;
    const old = prev.get(f.id);
    if (old && wasRoot(old)) continue;
    let space = active;
    if (old) {
      spaces = spaces ?? storedFolderSpaces(before, beforeStyles);
      space = spaces.get(old.id) ?? 'personal';
    }
    next = setRootSpace(next, f.id, space);
  }
  return next;
}

/**
 * The tag look and the star after a rename (`newTag`) or a delete (null) of
 * a tag in one space. Both are keyed by name for the whole account, so the
 * old name keeps them while an item outside the space still carries it.
 */
export function tagAfterScopedChange<T extends { itemStyles: ItemStyles; favoriteTags: string[] }>(
  prev: T,
  oldTag: string,
  newTag: string | null,
  usedElsewhere: boolean,
): T {
  const itemStyles = newTag === null
    ? prev.itemStyles
    : renameTagLook(prev.itemStyles, oldTag, newTag, usedElsewhere);
  const starred = prev.favoriteTags.includes(oldTag);
  let favoriteTags = prev.favoriteTags;
  if (starred) {
    favoriteTags = usedElsewhere ? [...favoriteTags] : favoriteTags.filter((t) => t !== oldTag);
    if (newTag !== null && !favoriteTags.includes(newTag)) favoriteTags.push(newTag);
  }
  if (itemStyles === prev.itemStyles && !starred) return prev;
  return { ...prev, itemStyles, favoriteTags };
}

/** Compute per-space folder counts for the backup restore preview (`ImportModal.tsx`). */
export function previewSpaceTargets(
  prevSlots: RegisterMap | undefined,
  incomingSlots: unknown,
  incomingFolders: readonly FolderDef[],
  incomingItemStyles: unknown,
  t: TFunction,
  originalFolderIds?: ReadonlyMap<string, string>,
): { spaceId: SpaceId; label: string; count: number }[] {
  const validStyles = validateItemStyles(incomingItemStyles);
  const { next: mergedSlots } = mergeSpaceSlotsRestore(prevSlots ?? {}, validateSpaceSlots(incomingSlots));
  const live = new Set(liveSpaceIds(mergedSlots));
  const ids = new Set(incomingFolders.map((f) => f.id));
  const counts = new Map<SpaceId, number>();
  for (const f of incomingFolders) {
    if (f.parentId && ids.has(f.parentId)) continue;
    const stored = storedRootSpace(validStyles, originalFolderIds?.get(f.id) ?? f.id);
    if (stored === 'personal') continue;
    const target = live.has(stored) ? stored : 'personal';
    counts.set(target, (counts.get(target) ?? 0) + 1);
  }
  return SPACE_SLOTS
    .filter((id) => (counts.get(id) ?? 0) > 0)
    .map((spaceId) => ({
      spaceId,
      label: spaceDisplayName(mergedSlots, spaceId, t),
      count: counts.get(spaceId)!,
    }));
}

// The open view: per device, never synced. The demo shares its origin with
// a real install, so it keeps its own copy in sessionStorage. NotesView holds
// it in React state, so a switch lands in the same render as the selection
// that caused it.
const ACTIVE_KEY = 'privacynotes.ui.activeSpace';

function store(): Storage {
  return isDemoMode() ? sessionStorage : localStorage;
}

export function readActiveSpace(): SpaceView {
  try {
    const v = store().getItem(ACTIVE_KEY);
    return isSpaceView(v) ? v : 'personal';
  } catch {
    return 'personal';
  }
}

export function saveActiveSpace(space: SpaceView): void {
  try { store().setItem(ACTIVE_KEY, space); } catch { /* storage unavailable */ }
}
