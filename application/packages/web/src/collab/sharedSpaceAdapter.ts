/**
 * Pure adapter between an encrypted Shared Space `Y.Doc` and PrivacyNotes'
 * canonical `LocalNote`, `FolderDef`, and pillar view model so Shared Spaces
 * run directly on the real app editors, rows, and sidebar with hard isolation.
 */

import * as Y from 'yjs';
import type { NoteType } from '@notes/shared';
import { escapeMarkdownText } from '../fileNames';
import { sharedPictureSource } from '../mediaRefs';
import { clampCoverY, coverOfBody } from '../noteCover';
import type { LocalNote } from '../db';
import { folderSearchPaths, type FolderDef } from '../folders';
import { effectiveNoteTags } from '../inlineTags';
import { toLocalIso } from '../intlFormat';
import i18n from '../i18n';
import { kanbanEmptyBody, matrixEmptyBody } from '../kanbanLayout';
import { spreadsheetEmptyBody } from '../spreadsheet/spreadsheetLayout';
import { dayAtNoon } from '../localDate';
import { newJournalTitle } from '../newItem';
import { loadLocalSettings } from '../userSettings';
import { calendarIndex, deriveDisplayTitle, noteMatchesStrictTerms, VAULT_EMPTY_BODIES, type DayIndex } from '../notesViewUtils';
import { serializeCustomBody } from '../customBody';
import type { CustomPresetId } from '../customPresets';
import { indexedBodyText, indexedPlaceText } from '../search';
import { hasAdvancedQuerySyntax, requestSearchQuery, searchQueryModule } from '../search/lazySearch';
import { queryMatchesFields } from '../textMatch';
import type { TaskItem } from '../tasks';
import { isVaultItemType } from '../vaultExpiry';
import { SPACE_SECTIONS, type SpaceSection } from '../spaces';
import type { View } from '../views';
import {
  bodyFragmentName,
  createSharedItem,
  isMarkdownSharedKind,
  listSharedFolders,
  listSharedItems,
  listSharedTrashedItems,
  readSharedBody,
  readSharedFields,
  type SharedItemKind,
  type SharedItemMeta,
} from './sharedSpaceModel';
import { inlineText, readXmlTaskItem } from './sharedTaskDoc';

export const SHARED_PILLAR_VIEWS: ReadonlySet<View> = new Set<View>([
  'home',
  ...SPACE_SECTIONS,
]);

const SHARED_NON_PILLAR_VIEWS: readonly View[] = ['dashboard', 'starred', 'archive', 'trash', 'markdown'];

/** Compute allowed sidebar views for a Shared Space given its hidden sections.
 *  Omits `home` ("All") when only a single section is enabled so focused rooms stay clean. */
export function sharedAllowedViewsForHidden(hidden: readonly SpaceSection[]): Set<View> {
  const hiddenSet = new Set<SpaceSection>(hidden);
  const enabled = SPACE_SECTIONS.filter((s) => !hiddenSet.has(s));
  if (enabled.length === 0) return new Set(SHARED_PILLAR_VIEWS);
  const allowed = new Set<View>(enabled);
  if (enabled.length > 1) allowed.add('home');
  return allowed;
}

/** Derive the `hiddenViews` array for `NotesList` / `ListNav` from a Shared Space's allowed views. */
export function sharedHiddenViewsForAllowed(allowed: ReadonlySet<View>): View[] {
  const out: View[] = [...SHARED_NON_PILLAR_VIEWS];
  if (!allowed.has('home')) out.push('home');
  for (const s of SPACE_SECTIONS) {
    if (!allowed.has(s)) out.push(s);
  }
  return out;
}

export function sharedKindToNoteType(kind: SharedItemKind): NoteType {
  if (kind === 'ssh') return 'ssh-key';
  return kind as NoteType;
}

export function noteTypeToSharedKind(type: NoteType): SharedItemKind {
  return type as SharedItemKind;
}

/** Extract readable plain text (preserving task checkboxes as `- [ ]` / `- [x]`)
 *  from a TipTap Y.XmlFragment for live list excerpts, search, WordCount, and TasksList. */
export function extractXmlFragmentText(frag: Y.XmlFragment): string {
  const lines: string[] = [];
  const first = frag.get(0);
  if (first instanceof Y.XmlElement && first.nodeName === 'image') {
    const { src, alt, cover } = first.getAttributes();
    const y = clampCoverY(cover);
    if (y !== null && typeof src === 'string' && sharedPictureSource(src)) {
      const label = typeof alt === 'string' ? escapeMarkdownText(alt.replace(/[\r\n]/g, ' ')) : '';
      lines.push(`![${label}](${src}){width=100 cover=${y}}`);
    }
  }
  const collect = (node: Y.XmlElement | Y.XmlText, depth = 0): void => {
    if (node instanceof Y.XmlText) {
      const text = String(node.toString()).trim();
      if (text) lines.push(text);
      return;
    }
    if (node.nodeName === 'taskList') {
      for (let i = 0; i < node.length; i++) {
        const child = node.get(i);
        if (child instanceof Y.XmlElement) collect(child, depth);
      }
      return;
    }
    if (node.nodeName === 'taskItem') {
      const { checked, text, nested } = readXmlTaskItem(node);
      const indent = '  '.repeat(depth);
      lines.push(`${indent}- [${checked ? 'x' : ' '}] ${text}`);
      for (const list of nested) collect(list, depth + 1);
      return;
    }
    if (node.nodeName === 'bulletList' || node.nodeName === 'orderedList') {
      for (let i = 0; i < node.length; i++) {
        const child = node.get(i);
        if (child instanceof Y.XmlElement) collect(child, depth);
      }
      return;
    }
    const text = inlineText(node).trim();
    if (text) lines.push(text);
  };
  for (let i = 0; i < frag.length; i++) {
    const child = frag.get(i);
    if (child instanceof Y.XmlElement || child instanceof Y.XmlText) {
      collect(child, 0);
    }
  }
  return lines.join('\n');
}

/** Convert legacy flat `fields` entries (if present) into the canonical JSON body real forms expect. */
function legacyFieldsToCanonicalBody(type: NoteType, fields: Record<string, string>): string | null {
  if (Object.keys(fields).length === 0) return null;
  if (type === 'login') {
    return JSON.stringify({
      url: fields.url ?? '',
      username: fields.username ?? '',
      password: fields.password ?? '',
      totp: fields.totp ?? '',
      notes: fields.notes ?? '',
    });
  }
  if (type === 'wifi') {
    return JSON.stringify({
      ssid: fields.ssid ?? '',
      password: fields.password ?? '',
      security: fields.security ?? 'WPA3',
      hidden: false,
      notes: fields.notes ?? '',
    });
  }
  if (type === 'card') {
    const [expMonth = '', expYear = ''] = (fields.expiry ?? '').split('/');
    return JSON.stringify({
      cardholderName: fields.holder ?? '',
      cardNumber: fields.number ?? '',
      expMonth: expMonth.trim(),
      expYear: expYear.trim(),
      cvv: fields.cvv ?? '',
      billingZip: fields.billingZip ?? '',
      notes: fields.notes ?? '',
    });
  }
  if (type === 'ssh-key') {
    return JSON.stringify({
      label: fields.username ?? '',
      host: fields.host ?? '',
      privateKey: fields.privateKey ?? '',
      publicKey: fields.publicKey ?? '',
      passphrase: fields.passphrase ?? '',
      notes: fields.notes ?? '',
    });
  }
  if (type === 'link') {
    return JSON.stringify({ url: fields.url ?? '', ...(fields.notes ? { notes: fields.notes } : {}) });
  }
  if (type === 'contact') {
    return JSON.stringify({
      firstName: fields.name ?? '',
      phones: fields.phone ? [{ label: 'mobile', value: fields.phone }] : [],
      emails: fields.email ? [{ label: 'home', value: fields.email }] : [],
      addresses: fields.address ? [{ label: 'home', street: fields.address }] : [],
      notes: fields.notes ?? '',
    });
  }
  return null;
}

export function sharedItemToLocalNote(doc: Y.Doc, item: SharedItemMeta, readOnly: boolean): LocalNote & { sharedFileMime?: string } {
  const type = sharedKindToNoteType(item.kind);
  const storedBody = readSharedBody(doc, item.id);
  const file = type === 'file' ? readSharedFields(doc, item.id) : null;
  let body: string;
  if (item.kind === 'template' && storedBody !== undefined) {
    // The list excerpt drops headings, marks and code fences needed by the token engine.
    body = storedBody;
  } else if (isMarkdownSharedKind(item.kind)) {
    const liveText = extractXmlFragmentText(doc.getXmlFragment(bodyFragmentName(item.id)));
    body = liveText || storedBody || '';
  } else if (storedBody !== undefined) {
    body = storedBody;
  } else {
    const legacy = legacyFieldsToCanonicalBody(type, file ?? readSharedFields(doc, item.id));
    body = legacy ?? VAULT_EMPTY_BODIES[type] ?? '';
  }

  // Plain text or a stale preview must never turn a private URI into a list thumbnail.
  const cover = coverOfBody(body);
  if (cover && !sharedPictureSource(cover.src)) body = '\\' + body;

  const createdIso = new Date(item.createdAt ?? item.updatedAt).toISOString();
  const updatedIso = new Date(item.updatedAt).toISOString();
  return {
    id: item.id,
    title: item.title,
    body,
    ...(file?.blobId && file.fileKeyB64 ? { sharedFileMime: file.mime || 'application/octet-stream' } : {}),
    tags: Array.isArray(item.tags) ? item.tags : [],
    createdAt: createdIso,
    updatedAt: updatedIso,
    editedAt: updatedIso,
    dirty: 0,
    deleted: item.deleted ? 1 : 0,
    trashed: item.trashed ? 1 : 0,
    ...(item.trashed && item.trashedAt ? { trashedAt: new Date(item.trashedAt).toISOString() } : {}),
    starred: item.starred ? 1 : 0,
    locked: readOnly || item.locked ? 1 : 0,
    pinProtected: 0,
    type,
    folderId: item.folderId ?? null,
    ...(item.trackers ? { trackers: item.trackers } : {}),
  };
}

export function listSharedLocalNotes(doc: Y.Doc, readOnly: boolean): LocalNote[] {
  return listSharedItems(doc).filter((it) => it.kind !== 'template').map((it) => sharedItemToLocalNote(doc, it, readOnly));
}

export function listSharedTemplateNotes(doc: Y.Doc, readOnly: boolean): LocalNote[] {
  return listSharedItems(doc).filter((it) => it.kind === 'template').map((it) => sharedItemToLocalNote(doc, it, readOnly));
}

export function listSharedTrashedNotes(doc: Y.Doc, readOnly: boolean): LocalNote[] {
  return listSharedTrashedItems(doc).map((it) => sharedItemToLocalNote(doc, it, readOnly));
}

export function listSharedFolderDefs(doc: Y.Doc): FolderDef[] {
  return listSharedFolders(doc).map((f, idx) => ({
    id: f.id,
    name: f.name,
    parentId: f.parentId,
    order: idx,
  }));
}

function matchesSharedView(note: LocalNote, view: View): boolean {
  switch (view) {
    case 'home':
    case 'trash':
      return true;
    case 'starred':
      return note.starred === 1;
    case 'all':
      return note.type === 'note';
    case 'tasks':
      return note.type === 'task';
    case 'drawings':
      return note.type === 'drawing' || note.type === 'canvas' || note.type === 'doodle';
    case 'vault':
      return isVaultItemType(note.type);
    case 'files':
      return note.type === 'file';
    case 'journal':
      return note.type === 'journal';
    case 'calendar':
      return note.type === 'event';
    case 'contacts':
      return note.type === 'contact';
    case 'bookmarks':
      return note.type === 'link';
    default:
      return true;
  }
}

export function sharedViewCounts(notes: readonly LocalNote[]): Partial<Record<View, number>> {
  const counts: Partial<Record<View, number>> = {
    home: notes.length,
    starred: 0,
    all: 0,
    tasks: 0,
    drawings: 0,
    vault: 0,
    files: 0,
    journal: 0,
    calendar: 0,
    contacts: 0,
    bookmarks: 0,
  };
  for (const n of notes) {
    if (n.starred === 1) counts.starred = (counts.starred ?? 0) + 1;
    if (n.type === 'note') counts.all = (counts.all ?? 0) + 1;
    else if (n.type === 'task') counts.tasks = (counts.tasks ?? 0) + 1;
    else if (n.type === 'drawing' || n.type === 'canvas' || n.type === 'doodle') counts.drawings = (counts.drawings ?? 0) + 1;
    else if (isVaultItemType(n.type)) counts.vault = (counts.vault ?? 0) + 1;
    else if (n.type === 'file') counts.files = (counts.files ?? 0) + 1;
    else if (n.type === 'journal') counts.journal = (counts.journal ?? 0) + 1;
    else if (n.type === 'event') counts.calendar = (counts.calendar ?? 0) + 1;
    else if (n.type === 'contact') counts.contacts = (counts.contacts ?? 0) + 1;
    else if (n.type === 'link') counts.bookmarks = (counts.bookmarks ?? 0) + 1;
  }
  return counts;
}

/** Build a room-scoped `DayIndex` for Calendar & Journals directly from this Space's live notes. */
export function buildSharedCalendarIndex(notes: readonly LocalNote[]): DayIndex {
  return calendarIndex(notes, {
    titleOf: (n) => deriveDisplayTitle(n),
    isGated: (n) => n.pinProtected === 1,
  });
}

export function sharedTagCounts(notes: readonly LocalNote[]): { tags: [string, number][]; untagged: number } {
  const map = new Map<string, number>();
  let untagged = 0;
  for (const n of notes) {
    if (!n.tags.length) {
      untagged++;
      continue;
    }
    for (const tag of n.tags) map.set(tag, (map.get(tag) ?? 0) + 1);
  }
  const tags = [...map.entries()].sort((a, b) => a[0].localeCompare(b[0]));
  return { tags, untagged };
}

export function sharedFolderCounts(notes: readonly LocalNote[]): { counts: Map<string, number>; unfiled: number } {
  const counts = new Map<string, number>();
  let unfiled = 0;
  for (const n of notes) {
    if (!n.folderId) {
      unfiled++;
      continue;
    }
    counts.set(n.folderId, (counts.get(n.folderId) ?? 0) + 1);
  }
  return { counts, unfiled };
}

export function filterSharedNotes(
  notes: readonly LocalNote[],
  opts: { view: View; folderId: string | null; tag: string | null; search: string; folders?: readonly FolderDef[] },
): LocalNote[] {
  const scoped = notes.filter((n) => {
    if (!matchesSharedView(n, opts.view)) return false;
    if (opts.folderId === '__unfiled__') {
      if (n.folderId !== null) return false;
    } else if (opts.folderId && n.folderId !== opts.folderId) {
      return false;
    }
    if (opts.tag === '__untagged__') {
      if (n.tags.length > 0) return false;
    } else if (opts.tag && !n.tags.includes(opts.tag)) {
      return false;
    }
    return true;
  });
  const q = opts.search.trim();
  if (!q) return scoped;
  if (hasAdvancedQuerySyntax(q)) {
    const engine = searchQueryModule();
    if (!engine) {
      requestSearchQuery();
      return [];
    }
    const folderPaths = opts.folders ? folderSearchPaths(opts.folders) : undefined;
    return engine.filterByQuery(q, scoped, { isGated: (n) => n.pinProtected === 1, folderPaths });
  }
  const match = queryMatchesFields(q);
  return scoped.filter((n) => (
    match([n.title, indexedBodyText(n), indexedPlaceText(n), ...effectiveNoteTags(n)])
    && noteMatchesStrictTerms(n, q)
  ));
}

/** Per-task Shared Space search using the same redacted/structured engine as
 *  `filterSharedNotes` so negated and boolean queries (`coffee -tea`, `(coffee OR tea) beans`)
 *  evaluate per task line rather than rejecting an entire checklist when sibling items match a negation. */
export function filterSharedTasks(
  tasks: readonly TaskItem[],
  notesById: ReadonlyMap<string, LocalNote>,
  search: string,
  folders?: readonly FolderDef[],
): TaskItem[] {
  const q = search.trim();
  if (!q) return [...tasks];
  const taskByKey = new Map<string, TaskItem>();
  const synthetic: LocalNote[] = [];
  tasks.forEach((t, i) => {
    const parent = notesById.get(t.noteId);
    if (!parent) return;
    const key = `${t.noteId}\0${i}`;
    taskByKey.set(key, t);
    synthetic.push({ ...parent, id: key, body: `${t.checked ? '- [x] ' : '- [ ] '}${t.text}` });
  });
  return filterSharedNotes(synthetic, { view: 'home', folderId: null, tag: null, search: q, folders })
    .map((n) => taskByKey.get(n.id)!);
}

/** Whether applying `patch` to the currently visible Shared Space item would
 *  evict it from the active view/folder/tag/search scope. */
export function willSharedNoteLeaveScope(
  note: LocalNote,
  patch: Partial<LocalNote>,
  scope: { view: View; folderId: string | null; tag: string | null; search: string; folders?: readonly FolderDef[]; tasks?: readonly TaskItem[] },
): boolean {
  const nowIso = Object.keys(patch).length > 0 ? new Date().toISOString() : undefined;
  const next: LocalNote = { ...note, ...(nowIso ? { updatedAt: nowIso, editedAt: nowIso } : {}), ...patch };
  if (scope.view === 'tasks') {
    if (filterSharedNotes([next], { view: 'home', folderId: scope.folderId, tag: scope.tag, search: '', folders: scope.folders }).length === 0) return true;
    if (!scope.search.trim()) return false;
    if (scope.tasks && filterSharedTasks(scope.tasks, new Map([[note.id, next]]), scope.search, scope.folders).length > 0) return false;
    return filterSharedNotes([next], { view: 'home', folderId: null, tag: null, search: scope.search, folders: scope.folders }).length === 0;
  }
  return filterSharedNotes([next], {
    view: scope.view,
    folderId: scope.view === 'trash' ? null : scope.folderId,
    tag: scope.view === 'trash' ? null : scope.tag,
    search: scope.search,
    folders: scope.folders,
  }).length === 0;
}

export function viewForSharedNoteType(type: NoteType): View {
  if (type === 'note') return 'all';
  if (type === 'task') return 'tasks';
  if (type === 'drawing' || type === 'canvas' || type === 'doodle') return 'drawings';
  if (type === 'file') return 'files';
  if (type === 'journal') return 'journal';
  if (type === 'event') return 'calendar';
  if (type === 'contact') return 'contacts';
  if (type === 'link') return 'bookmarks';
  return 'vault';
}

export function defaultSharedNoteTypeForView(view: View, allowedViews?: ReadonlySet<View>): NoteType {
  const effective: View = view === 'home' && allowedViews && !allowedViews.has('all')
    ? (SPACE_SECTIONS.find((s) => allowedViews.has(s)) ?? 'all')
    : view;
  if (effective === 'tasks') return 'task';
  if (effective === 'vault') return 'login';
  if (effective === 'drawings') return 'drawing';
  if (effective === 'files') return 'file';
  if (effective === 'journal') return 'journal';
  if (effective === 'calendar') return 'event';
  if (effective === 'contacts') return 'contact';
  if (effective === 'bookmarks') return 'link';
  return 'note';
}

export function createCanonicalSharedItem(
  doc: Y.Doc,
  type: NoteType,
  folderId: string | null,
  customPreset?: CustomPresetId,
  initialDay?: string,
  boardTemplate?: 'kanban' | 'matrix' | 'spreadsheet',
): SharedItemMeta {
  const kind = noteTypeToSharedKind(type);
  const board = type === 'task' && (boardTemplate === 'kanban' || boardTemplate === 'matrix') ? boardTemplate : undefined;
  const spreadsheet = type === 'note' && boardTemplate === 'spreadsheet';
  const emptyBody = board === 'kanban'
    ? kanbanEmptyBody((key) => i18n.t(key))
    : board === 'matrix'
    ? matrixEmptyBody((key) => i18n.t(key))
    : spreadsheet
    ? spreadsheetEmptyBody()
    : type === 'custom' && customPreset
    ? serializeCustomBody({ preset: customPreset, website: '', notes: '' })
    : VAULT_EMPTY_BODIES[type];
  const day = initialDay ?? toLocalIso(new Date());
  const trackers = type === 'journal' || type === 'event' ? { journalDate: day } : undefined;
  const title = board === 'kanban'
    ? i18n.t('notes:newMenu.kanban')
    : board === 'matrix'
    ? i18n.t('editor:callout.types.matrix')
    : type === 'journal'
    ? newJournalTitle(dayAtNoon(day), loadLocalSettings())
    : '';
  return createSharedItem(doc, {
    kind,
    title,
    allowEmptyTitle: true,
    folderId: folderId && folderId !== '__unfiled__' ? folderId : null,
    ...(emptyBody !== undefined ? { body: emptyBody } : {}),
    ...(trackers ? { trackers } : {}),
  });
}
