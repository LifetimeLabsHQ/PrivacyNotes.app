import { useMediaRevision } from './mediaWipe';
import { parsePersonaBody, personaFullName } from './personaBody';
import { parseCustomBody } from './customBody';
import { customPresetGlyph } from './customPresetIcons';
import { usePersonaOf, type PersonaChip } from './personaLinksContext';
import React, { lazy, Suspense, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { activeLocale } from './languages';
import type { LocalNote } from './db';
import type { ListPrefs } from './listPrefs';
import { deriveDisplayTitle, deriveExcerpt, editedAtOf, emptyExcerptLabel, entryDayOf, rowSizeLabel, fileCount, pictureCount, isCheckIn, noteLinkName, type DayKind } from './notesViewUtils';
import { CheckInUnitsContext, checkInSummary } from './checkIn';
import { useSpaces } from './SpacesContext';
import { CheckInGlyph } from './moodMark';
import type { JournalTrackerData } from './trackerTypes';
import { formatDay, formatInstant, toLocalIso, useDateFormatKey } from './intlFormat';
import { noteLinkTarget } from './noteLinks';
import { setItemDragImage, writeItemDrag, type ItemDragPayload } from './itemDrag';
import { Favicon } from './vaultItem/Favicon';
import { loginHasPasskey, parseLoginBody } from './loginBody';
import { vaultExpiryDay, vaultExpiryStatus, type VaultExpiryStatus } from './vaultExpiry';
import { hasVaultFiles, vaultFiles } from './vaultBody';
import { VaultExpiryBadge } from './VaultExpiryBadge';
import { domainFromUrlString } from './favicon';
import { parseLinkBody, linkDomain } from './linkBody';
import { contactHue, contactInitials, parseContactBody } from './contactBody';
import { loadEncryptedImageUrl } from './EncryptedImage';
import { Book, CalendarDots, CheckSquare, ClipboardText, File, Flag, IdentificationCard, Image, MusicNotes, Key, CreditCard, Lock, Globe, BookmarkSimple, Terminal, User, WifiHigh, Scribble, Shapes, SquaresFour, NEW_GLYPHS, type Icon, UserCircleDashed } from './icons';
import { CANVAS_KIND_META, canvasItemKindOf, canvasSubtitle } from './canvas/meta';
import { priorityOfTrackers, taskPriorityLabel, taskPriorityToneClass, type TaskPriority } from './taskPrioritySyntax';
import { useFolderName } from './folderNames';
import { ChipFilterContext } from './chipFilter';
import { sortTags } from './notesRepo';
import { usePushFailure } from './pushFailures';
import { FolderGlyph, PathGlyph, TagMark, itemLookDraw, useNoteIconPaths, useNoteLook } from './looks/LookGlyph';
import type { LookArt } from './looks/lookIconsLoader';
import { ChipsOneLineContext, ItemRow, ValueBadge, shownFlags, visiblePreview, type ItemFlag, type ItemRootProps, type ItemState, type ListItem } from './listItem';
import type { PillTone } from './trackerTone';
import { allowedImageSource } from './markdownFolder/assetSource';
import { isSameOriginPath } from './sameOriginPath';
import { attachmentLinks } from './fileNames';
import { scheduleOf } from './schedule';
import { coverOfBody } from './noteCover';
import { useIsTouchDevice } from './useIsMobile';
import { SwipeRowActionsContext } from './swipeRow';
import { ResultText, SearchHighlightContext } from './search/Highlights';
import { highlightedSnippet, noteSearchSnippet } from './searchSnippets';
import { meaningSearch } from './onDeviceAi';
import { attachmentSearch } from './search/attachmentSearch';

// The persona picture's drawing code loads only when a persona row shows.
const PersonaAvatar = lazy(() => import('./PersonaAvatar').then((m) => ({ default: m.PersonaAvatar })));
// The rolling 2FA row loads only when the Vault's 2FA codes filter is active.
const VaultTotpRow = lazy(() => import('./vaultItem/VaultTotpRow').then((m) => ({ default: m.VaultTotpRow })));


export interface NoteRowProps {
  rootRef?: React.RefCallback<HTMLElement>;
  note: LocalNote;
  isOpen: boolean;
  listPrefs: ListPrefs;
  isNoteLocked: boolean;
  onClick: (e: React.MouseEvent) => void;
  /** Optional keyboard support when rendered inside a standalone dialog grid (e.g. MobileTabsSheet). */
  tabIndex?: number;
  ariaLabel?: string;
  onKeyDown?: React.KeyboardEventHandler<HTMLElement>;

  /** Context menu handler - omit for simplified rows (e.g. task view). */
  onContextMenu?: (e: React.MouseEvent) => void;
  /** Long-press touch handlers - omit for simplified rows. */
  onTouchStart?: React.TouchEventHandler<HTMLElement>;
  onTouchEnd?: () => void;
  onTouchMove?: () => void;
  onTouchCancel?: () => void;

  /** Multi-select state. */
  selectionMode?: boolean;
  isMultiSelected?: boolean;
  onToggleSelect?: (e: React.MouseEvent) => void;

  /** True when this row is the target of an open context menu. */
  isContextTarget?: boolean;
  /** Show starred / note-type icons. Default false. */
  showTypeIcons?: boolean;
  /** Notes and Journals keep assigned icons regardless of the shared Icon switch. */
  singleTypeList?: boolean;
  /** The row sits under the Pinned header or in the Pinned view, where a pin
   *  on it only repeats the list. */
  underPinned?: boolean;
  /** Use sortField-aware date label. Default false (always "Modified"). */
  sortAwareDate?: boolean;
  /** The Journals pillar: the created sort shows the day an entry is for. */
  entryDays?: boolean;
  /** Tint the row icon amber (used in trash view). */
  trashTint?: boolean;
  /** Label an archived item "Archived": set wherever one can appear outside
   *  the Archive view, which is a search of All. */
  showArchived?: boolean;
  /**
   * Always-visible row actions rendered at the END of the title block,
   * inside the row's flex (so the text truncates before them instead of
   * running underneath). Bookmarks use it for their pencil/delete pair,
   * matching the derived-rows buttons exactly.
   */
  trailing?: ReactNode;
  /** The value of the tracker in focus in Journals, and its tone; primitives,
   *  so the memoized row skips a render when they do not change. */
  valueBadge?: string;
  valueTone?: PillTone;
  /** The focused tracker's icon and name, the same for every row (one reference). */
  valueIcon?: ReactNode;
  valueName?: string;
  /**
   * Lets the item be dragged: into an editor as a `[[note-link]]`, and onto
   * a sidebar folder or tag by its id. Opt-in, because the Markdown folder
   * list reuses these components for files, which are not notes.
   */
  itemDrag?: boolean;
  /** Render a live rolling 2FA code bar when the Vault's `2FA codes` filter is active. */
  showTotp?: boolean;
  /** In selection mode, what a selected item drags: the selected items the
   *  list shows. Read only at dragstart. */
  dragSelection?: () => ItemDragPayload;
}

/**
 * The adapter from a note to a `ListItem`, shared by `NoteRow` and `NoteCard`,
 * so the row and the tile of one note are built once. Every derivation is
 * memoized on the note object: NotesList hands every row fresh inline
 * callbacks, which defeats React.memo, so each row renders on every keystroke,
 * and without these memos the excerpt, title, date and size would be derived
 * again for every row each time. displayNotes keeps object identity for
 * unchanged notes, so keying on the note means a value is recomputed only
 * when that note changes.
 */
export function useNoteItem(p: NoteRowProps): ListItem {
  const {
    note: n,
    listPrefs,
    isNoteLocked: locked,
    showTypeIcons = false,
    sortAwareDate = false,
    entryDays = false,
    trashTint = false,
    showArchived = false,
    singleTypeList = false,
    underPinned = false,
  } = p;
  const { t } = useTranslation('notes');
  // Subscribed per item: the set changes once per pass at most, and only when
  // a note's verdict changes, so this costs nothing while idle.
  const pushFailure = usePushFailure(n.id);
  // The tag or folder color; never in the trash, which keeps its own look.
  const noteLook = useNoteLook(n.id, n.tags, n.folderId);
  const look = trashTint ? null : noteLook;
  // The icon set on the note wins over its type icon, its site icon and its
  // photo, in every layout; the trash keeps its amber type icons.
  const iconPaths = useNoteIconPaths(n.id, n);
  const ownIcon = trashTint ? null : iconPaths;
  const isVault = n.type === 'login' || n.type === 'card' || n.type === 'ssh-key' || n.type === 'identity' || n.type === 'wifi' || n.type === 'persona' || n.type === 'custom';
  // A linked login names its persona, unless the login is gated (the index never reads a gated login).
  const linkedPersona = usePersonaOf(n, locked || n.type !== 'login');
  const locale = activeLocale();
  const displayTitle = useMemo(() => deriveDisplayTitle(n, locked), [n, locked, locale]);
  const excerpt = useMemo(() => deriveExcerpt(n, listPrefs.longPreview), [n, listPrefs.longPreview, locale]);
  // While the list is searched, the body line that holds the words, marked:
  // worked out here, so only for the rows the list draws, and never behind a
  // lock or for a body that is data (a vault item, a contact).
  const highlight = useContext(SearchHighlightContext)?.query;
  const snippet = useMemo(() => {
    const s = highlight && listPrefs.showPreview ? noteSearchSnippet(n, highlight, locked) : null;
    return s ? highlightedSnippet(s) : null;
  }, [n, highlight, locked, listPrefs.showPreview]);
  // A note smart search found by meaning alone shows the passage that matched
  // (search/meaningMerge.tsx). Such a row mounts when its reply lands: a newer
  // query, gate or pool takes it out of the list until its own reply.
  const meaningLine = highlight ? meaningSearch()?.lineOf(n.id) : undefined;
  // A note found by the text of its files shows the file and the words, only in the searched list.
  const fileLine = highlight ? attachmentSearch()?.lineOf(n.id) : undefined;
  // Written entries keep their own preview. Only a check-in needs tracker text.
  const { trackersVisible } = useSpaces();
  const units = useContext(CheckInUnitsContext);
  const checkIn = useMemo(() => {
    if (!trackersVisible || locked || trashTint || !isCheckIn(n)) return null;
    return checkInSummary((n.trackers ?? {}) as JournalTrackerData, units);
  }, [trackersVisible, n, locked, trashTint, locale, units]);
  const mood = !trackersVisible
    ? null
    : singleTypeList
      ? (listPrefs.showMood && !locked && !trashTint && n.type === 'journal' ? n.trackers?.mood : null)
      : checkIn?.mood;
  /** One rule for when a size appears. `noteSizeBytes` memoizes per note, so
   *  this is a map lookup after the first call. */
  const sizeText = rowSizeLabel(n, listPrefs.sortField) || null;
  // What the note holds, on the date line. The files come from the body, so
  // none while it is behind the PIN; the reminders are the alerts of its
  // schedule. The pictures are the inline ones, apart from the files.
  // Spec: issues #627 and #759.
  const counts = useMemo(() => (listPrefs.showStatus ? {
    files: locked || n.type === 'file' ? 0 : (hasVaultFiles(n.type) ? vaultFiles(n.body).length : fileCount(n.body)),
    pictures: locked || n.type === 'file' || hasVaultFiles(n.type) ? 0 : pictureCount(n.body),
    reminders: scheduleOf(n.trackers, n.type)?.alerts?.length ?? 0,
  } : undefined), [n, locked, listPrefs.showStatus]);
  // The note's cover: read from the body, so none behind the PIN, and none in
  // the trash, which keeps its own look.
  const cover = useMemo(() => {
    if (!listPrefs.showCover || locked || trashTint) return null;
    const c = coverOfBody(n.body);
    return c ? { ...c, large: listPrefs.largeCover } : null;
  }, [n, locked, trashTint, listPrefs.showCover, listPrefs.largeCover]);
  /** Favicon for the mini glyph - bookmarks and logins only, never in trash
   *  (the boxed chip drops the favicon there too, for the amber icon), and
   *  never behind the PIN, where the address is the content the gate keeps. */
  const faviconDomain = useMemo(() => (trashTint || locked ? '' : noteFaviconDomain(n)), [n, trashTint, locked]);
  /** A login that holds a site passkey wears a small mark with the chips;
   *  never behind the PIN, which keeps the body to itself. */
  const hasPasskey = useMemo(() => !locked && loginHasPasskey(n), [n, locked]);
  /** Expired or expiring-soon vault item chip; never shown behind a closed PIN or in trash. */
  const expiryStatus = useMemo(() => {
    if (locked || trashTint || !isVault) return null;
    const day = vaultExpiryDay(n);
    if (!day) return null;
    const status = vaultExpiryStatus(day, toLocalIso(new Date()));
    return status.state === 'future' ? null : status;
  }, [n, locked, trashTint, isVault]);
  // In Journals the created sort is by the day each entry is for, and the
  // date line names that day.
  const created = sortAwareDate && listPrefs.sortField === 'created';
  const entryDay = entryDays && created && n.type === 'journal';
  // A note or a task list attached to a day names that day in place of the stamp.
  const noteSchedule = n.type === 'note' || n.type === 'task' ? scheduleOf(n.trackers, n.type) : null;
  const noteDay = noteSchedule?.day ?? null;
  const showDay = listPrefs.showDate && !!(noteDay || entryDay);
  const dateLabel = showDay && noteDay ? t('noteRow.date') : showDay && entryDay ? t('shell:noteOptionsMenu.entryDate') : created ? t('noteRow.created') : t('noteRow.modified');
  // A new date setting or language formats the date again without a remount.
  const dateFormatKey = useDateFormatKey();
  const dates = useMemo(() => {
    if (showDay) {
      const start = formatDay(noteDay ?? entryDayOf(n), 'tile');
      const day = noteSchedule?.end ? `${start} - ${formatDay(noteSchedule.end, 'tile')}` : start;
      return { row: day, tile: day };
    }
    const at = created ? n.createdAt : editedAtOf(n);
    const tileStyle = listPrefs.showDate && listPrefs.showTime ? 'tileTime' : listPrefs.showDate ? 'tile' : 'time';
    return { row: formatInstant(at, 'row'), tile: formatInstant(at, tileStyle) };
  }, [n, created, dateFormatKey, showDay, noteDay, noteSchedule?.end, listPrefs.showDate, listPrefs.showTime]);

  const folderName = useFolderName(n.folderId);
  const priority = !locked ? priorityOfTrackers(n.trackers as Record<string, unknown> | undefined) : null;
  const flags: ItemFlag[] = [];
  if (pushFailure) flags.push('notBackedUp');
  if (showTypeIcons && n.starred === 1 && !underPinned) flags.push('pinned');
  if (n.pinProtected === 1) flags.push('pinProtected');
  if (n.locked === 1) flags.push('readOnly');
  if (showArchived && n.archived === 1) flags.push('archived');
  if (hasPasskey) flags.push('passkey');

  const canvasKind = !locked ? canvasItemKindOf(n) : null;
  const canvasLine = canvasKind ? canvasSubtitle(n, t) : '';
  // The glyph names the kind where the type alone does not: a canvas item's
  // kind, a file's (picture, sound, document). Behind the PIN it reads neither.
  const cardOverride = canvasKind && n.type === 'canvas'
    ? CANVAS_KIND_META[canvasKind].Glyph
    : n.type === 'custom' && !locked
    ? customPresetGlyph(parseCustomBody(n.body).preset)
    : n.type === 'file' && !locked
    ? fileGlyph(fileMimeFromBody(n.body))
    : undefined;

  return {
    id: n.id,
    glyph: !singleTypeList && !listPrefs.showIcon
      ? null
      : ownIcon || typeof mood === 'number'
      ? <>
          {ownIcon && <CardGlyph type={n.type} paths={ownIcon} />}
          {typeof mood === 'number' && <CheckInGlyph mood={mood} />}
        </>
      : contactPhoto(n, trashTint || locked)
      ?? personaPicture(n, trashTint || locked)
      ?? (singleTypeList ? null : <CardGlyph type={n.type} domain={faviconDomain} override={cardOverride} trash={trashTint} />),
    title: displayTitle,
    preview: listPrefs.showPreview && !locked
      ? visiblePreview({ text: meaningLine ?? snippet ?? fileLine ?? (checkIn?.text || canvasLine || excerpt || emptyExcerptLabel(n)), long: listPrefs.longPreview, dir: 'auto' })
      : null,
    date: listPrefs.showDate || listPrefs.showTime ? { label: dateLabel, ...dates, long: !showDay && listPrefs.showDate && listPrefs.showTime } : null,
    size: sizeText,
    flags: shownFlags(flags, listPrefs.showStatus),
    counts,
    // Null when the row draws no chip at all, so the row knows its last line.
    chips: (listPrefs.showTags && (n.tags.length > 0 || folderName !== null)) || !!linkedPersona || expiryStatus !== null || priority !== null
      ? <TagChips tags={listPrefs.showTags ? n.tags : []} folderId={listPrefs.showTags ? n.folderId : null} persona={linkedPersona} expiry={expiryStatus} priority={priority} />
      : null,
    look: look ? { color: look.color, style: look.style, css: itemLookDraw(look).row } : null,
    cover,
  };
}

/** What a note row or tile hands its root besides the item: the handlers and
 *  the drag. */
export function noteRootProps(p: NoteRowProps): ItemRootProps {
  return {
    ref: p.rootRef,
    'data-window-item': p.rootRef ? true : undefined,
    onClick: p.onClick,
    tabIndex: p.tabIndex,
    'aria-label': p.ariaLabel,
    onKeyDown: p.onKeyDown,
    onContextMenu: p.onContextMenu,
    onTouchStart: p.onTouchStart,
    onTouchEnd: p.onTouchEnd,
    onTouchMove: p.onTouchMove,
    onTouchCancel: p.onTouchCancel,
    ...itemDragProps({
      note: p.note,
      isNoteLocked: p.isNoteLocked,
      itemDrag: p.itemDrag ?? false,
      selectionMode: p.selectionMode ?? false,
      isMultiSelected: p.isMultiSelected ?? false,
      trashTint: p.trashTint ?? false,
      dragSelection: p.dragSelection,
    }),
  };
}

export function noteItemState(p: NoteRowProps): ItemState {
  return {
    selectionMode: p.selectionMode ?? false,
    selected: p.isMultiSelected ?? false,
    open: p.isOpen,
    contextTarget: p.isContextTarget ?? false,
  };
}

/** The list row of a note. React.memo skips the render when only the active
 *  note's body changes: every other row keeps its props. Critical for
 *  large-note perf (#58, #64). */
export default React.memo(function NoteRow(props: NoteRowProps) {
  const item = useNoteItem(props);
  const isTouch = useIsTouchDevice();
  const swipeActionsFor = useContext(SwipeRowActionsContext);
  const swipeActions = isTouch && !props.selectionMode && swipeActionsFor ? swipeActionsFor(props.note) : undefined;
  return (
    <ItemRow
      item={item}
      state={noteItemState(props)}
      rootProps={noteRootProps(props)}
      onToggleSelect={props.onToggleSelect}
      trailing={props.trailing}
      badge={props.valueBadge ? <ValueBadge text={props.valueBadge} tone={props.valueTone ?? 'neutral'} icon={props.valueIcon} name={props.valueName} /> : undefined}
      extra={props.showTotp ? (
        <Suspense fallback={null}>
          <VaultTotpRow note={props.note} locked={props.isNoteLocked} selectionMode={Boolean(props.selectionMode)} />
        </Suspense>
      ) : undefined}
      swipeActions={swipeActions}
    />
  );
});

/* ── Unified 28px row icon ────────────────────────────────────────── */

/** Glyph size for the 28px row-icon boxes - favicon and type icons alike, so
 *  they all read the same size (a 20px glyph in the 28px box). */
const ROW_ICON_PX = 20;

/** Favicon size for the mini card glyph - the small-tile stand-in for the
 *  28px chip, matching the 16px type and look glyphs beside it. */
const MINI_FAVICON_PX = 16;

/**
 * Domain whose favicon stands in for this note's type icon, '' when it has
 * none - every type except bookmarks and vault logins, plus a login whose URL
 * is missing or unparseable. One derivation for both places the favicon
 * appears: the boxed `SiteChip` on rows and cards, and the inline `CardGlyph`
 * the mini card shows instead of that box.
 */
export function noteFaviconDomain(note: LocalNote): string {
  if (note.type === 'link') return linkDomain(parseLinkBody(note.body).url);
  if (note.type === 'login') {
    try {
      return domainFromUrlString(parseLoginBody(note.body).url);
    } catch {
      return '';
    }
  }
  return '';
}

/**
 * The note-links for a set of items, one per line, in the order given. The
 * target comes from `noteLinkName`, so an untitled note, and a bookmark's
 * domain behind a closed gate, are skipped rather than linked by a body line.
 */
function noteLinkText(notes: readonly LocalNote[], isLocked: (n: LocalNote) => boolean): string {
  return notes
    .map((n) => noteLinkTarget(noteLinkName(n, isLocked(n))))
    .filter(Boolean)
    .map((target) => `[[${target}]]`)
    .join('\n');
}

/** What a drag of these items carries, in the order given: every id, and the
 *  note-links of the ones that have a link name. */
export function itemDragSelection(picked: readonly LocalNote[], isLocked: (n: LocalNote) => boolean): ItemDragPayload {
  return { ids: picked.map((n) => n.id), linkText: noteLinkText(picked, isLocked) };
}

/**
 * The drag props for a row or tile, or none. Outside selection mode the item
 * drags itself; in selection mode a selected item drags the selection, and
 * an unselected one does not drag. An untitled item drags with no link text,
 * so it files onto a folder or tag and drops nothing into an editor. A
 * trashed item does not drag.
 */
function itemDragProps(
  p: Pick<NoteRowProps, 'note' | 'isNoteLocked' | 'itemDrag' | 'selectionMode' | 'isMultiSelected' | 'trashTint' | 'dragSelection'>,
) {
  if (!p.itemDrag || p.trashTint) return {};
  let payload: () => ItemDragPayload;
  if (p.selectionMode) {
    if (!p.isMultiSelected || !p.dragSelection) return {};
    payload = p.dragSelection;
  } else {
    const own = itemDragSelection([p.note], () => p.isNoteLocked);
    payload = () => own;
  }
  return {
    draggable: true,
    onDragStart: (e: React.DragEvent) => {
      const { ids, linkText } = payload();
      if (ids.length === 0) {
        e.preventDefault();
        return;
      }
      writeItemDrag(e.dataTransfer, ids, linkText);
      setItemDragImage(e.dataTransfer, e.currentTarget, ids.length);
    },
  };
}

/** Extract the MIME type from a file note's single pn:file link. */
function fileMimeFromBody(body: string): string {
  return (attachmentLinks(body, { acrossLines: true, anyId: true })[0]?.mime ?? '').toLowerCase();
}

/** The glyph of a file's kind: a picture, a sound, or a document. */
export function fileGlyph(mime: string): Icon {
  const m = (mime || '').toLowerCase();
  return m.startsWith('image/') ? Image : m.startsWith('audio/') ? MusicNotes : File;
}

// theme-ok: a light tile keeps dark favicons readable in every theme
const FAVICON_TILE = 'bg-[#f0efec] border border-black/[0.06] dark:border-white/[0.08]';

/**
 * Favicon chip shared by vault logins, bookmark rows and the bookmark
 * editor's URL field. Two sizes:
 *   - compact (28px box, 22px favicon) for one-line contexts,
 *   - tall (36px box, 28px favicon) when the chip spans the title + sub-line
 *     pair, so the tile is exactly as tall as the text block beside it.
 * The favicon fills most of the box on purpose - the old 18px-in-28px
 * rendering read as a dot in a frame. Fallback, also while a site's icon is
 * missing: Globe for bookmarks, Lock for logins, on the accent tint; amber in
 * trash.
 */
export function SiteChip({ domain, tall, trashTint, fallback }: {
  domain: string;
  tall?: boolean;
  trashTint?: boolean;
  fallback: 'globe' | 'lock' | 'bookmark';
}) {
  const box = tall ? 'w-9 h-9 rounded-lg' : 'w-7 h-7 rounded-md';
  const icon = tall ? 28 : 22;
  const [missing, setMissing] = useState(false);
  const onMissing = useCallback((m: boolean) => setMissing(m), []);
  const FallbackIcon = fallback === 'lock' ? Key : fallback === 'bookmark' ? BookmarkSimple : Globe;
  if (domain && !trashTint) {
    // The light tile only behind a real icon; while there is none, the same
    // box wears the themed placeholder below, and the Favicon inside stays
    // mounted (hidden) so it can still load and report back.
    return (
      <span className={`shrink-0 ${box} flex items-center justify-center mt-px overflow-hidden ${missing ? 'bg-accent/10 dark:bg-accent/15 text-accent' : FAVICON_TILE}`}>
        <span className={missing ? 'hidden' : 'contents'}>
          <Favicon domain={domain} size={icon} onMissing={onMissing} />
        </span>
        {missing && <FallbackIcon size={tall ? 22 : ROW_ICON_PX} />}
      </span>
    );
  }
  // A theme's accent, like the rest of the row chrome; Trash keeps its warning tint.
  const bg = trashTint ? 'bg-amber-100/80 dark:bg-amber-900/30' : 'bg-accent/10 dark:bg-accent/15';
  const text = trashTint ? 'text-warning' : 'text-accent';
  return (
    <span className={`shrink-0 ${box} ${bg} flex items-center justify-center ${text} mt-px`}>
      <FallbackIcon size={tall ? 22 : ROW_ICON_PX} />
    </span>
  );
}

/** The chip hues a contact can wear. The index is stable per name (contactHue),
 *  so the same person is the same colour on every device. */
const CONTACT_HUE_CLASSES = [
  'bg-rose-100 text-rose-700 dark:bg-rose-900/40 dark:text-rose-300',
  'bg-orange-100 text-orange-700 dark:bg-orange-900/40 dark:text-orange-300',
  'bg-amber-100 text-amber-700 dark:bg-amber-900/40 dark:text-amber-300',
  'bg-emerald-100 text-emerald-700 dark:bg-emerald-900/40 dark:text-emerald-300',
  'bg-teal-100 text-teal-700 dark:bg-teal-900/40 dark:text-teal-300',
  'bg-sky-100 text-sky-700 dark:bg-sky-900/40 dark:text-sky-300',
  'bg-violet-100 text-violet-700 dark:bg-violet-900/40 dark:text-violet-300',
  'bg-pink-100 text-pink-700 dark:bg-pink-900/40 dark:text-pink-300',
];

/**
 * The one new visual primitive of the Contacts pillar: a CIRCLE holding the
 * initials, or the photo when the contact has one. Round-for-a-person against
 * the square icon chips every other row wears is the convention every address
 * book shares, and it is what lets the eye pick people out of the All list.
 * The circle is CSS over the stored image, which is never cropped in storage.
 */
export function ContactChip({ name, initials: given, photo, preview, size, trashTint = false, tile = false }: {
  /** The display name; it picks the hue. */
  name: string;
  /** The letters to draw; derived from the name when absent. */
  initials?: string;
  /** The stored `pn:img/<uuid>` reference, a static path for the seeded
   *  contact, or ''. */
  photo: string;
  preview?: string;
  /** Diameter in px. */
  size: number;
  trashTint?: boolean;
  /** A list row's icon: the rounded square every other row icon wears, on
   *  the same 1px drop, instead of the circle of the contact's own page. */
  tile?: boolean;
}) {
  // A path rather than a uuid is the seeded contact's picture: a static
  // asset every install already ships, so it needs no blob, no quota and
  // no sync, and it draws on a second device that never ran the seeding.
  const staticSrc = preview ?? (isSameOriginPath(photo) && allowedImageSource(photo) ? photo : '');
  const revision = useMediaRevision();
  const uuid = photo.startsWith('pn:img/') ? photo.slice('pn:img/'.length) : '';
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    if (!uuid) { setUrl(null); return; }
    let alive = true;
    void loadEncryptedImageUrl(uuid).then((u) => { if (alive) setUrl(u); });
    return () => { alive = false; };
  }, [uuid, revision]);
  const initials = given ?? contactInitials(name);
  const tone = trashTint
    ? 'bg-amber-100/80 text-amber-600 dark:bg-amber-900/30 dark:text-amber-400'
    : CONTACT_HUE_CLASSES[contactHue(name)]!;
  return (
    <span
      className={`shrink-0 ${tile ? 'rounded-md mt-px' : 'rounded-full'} overflow-hidden inline-flex items-center justify-center font-semibold select-none ${tone}`}
      style={{ width: size, height: size, fontSize: Math.round(size * 0.36) }}
      aria-hidden="true"
    >
      {staticSrc || url ? (
        <img src={staticSrc || url!} alt="" className="w-full h-full object-cover" draggable={false} />
      ) : (
        initials || <User size={Math.round(size * 0.5)} />
      )}
    </span>
  );
}

/** The tag chips a row shows before the "+N more" chip. */
const TAG_CHIP_CAP = 4;

/** One observer for every row's chip line: batches DOM reads across every
 *  changed or newly mounted row before queuing state updates so a list mount
 *  does not trigger one forced layout per row. */
type ClipEntry = { el: HTMLElement; set: (n: number) => void };
const clipEntries = new WeakMap<Element, ClipEntry>();
const clipWatch = typeof ResizeObserver === 'undefined'
  ? null
  : new ResizeObserver((entries) => {
      const updates: Array<() => void> = [];
      let sharedGap: number | null = null;
      for (const e of entries) {
        const item = clipEntries.get(e.target);
        if (!item) continue;
        const { el, set } = item;
        const kids = el.children;
        if (kids.length === 0) {
          updates.push(() => set(0));
          continue;
        }
        // Every row uses the same `gap-1` class, so one computed-style read
        // serves the entire observer batch.
        if (sharedGap === null) sharedGap = parseFloat(getComputedStyle(el).columnGap) || 0;
        const gap = sharedGap;
        // Measure against the outer row width (`host`), which never shifts when
        // the "+N" chip toggles, so the observer cannot oscillate.
        const hostW = e.contentRect.width || (e.target as HTMLElement).clientWidth;
        const widths: number[] = [];
        let total = 0;
        for (let i = 0; i < kids.length; i++) {
          // A label can be shortened by the space reserved for "+N". Count its full width on resize.
          const chip = kids[i] as HTMLElement;
          const label = chip.lastElementChild;
          const w = chip.scrollWidth + (label?.classList.contains('truncate') ? label.scrollWidth - label.clientWidth : 0);
          widths.push(w);
          total += w + (i > 0 ? gap : 0);
        }
        if (kids.length === 1 || total <= hostW) {
          updates.push(() => set(0));
          continue;
        }
        // Reserve space for the "+N more" chip (~64px + gap) when calculating how many chips wrap.
        const avail = Math.max(0, hostW - 68);
        let used = 0;
        let shown = 0;
        for (let i = 0; i < widths.length; i++) {
          const w = widths[i]! + (i > 0 ? gap : 0);
          if (i > 0 && used + w > avail) break;
          used += w;
          shown++;
        }
        const next = Math.max(1, kids.length - shown);
        updates.push(() => set(next));
      }
      for (const apply of updates) apply();
    });

/** How many chips of a one-line chip row wrapped out of sight; `key` names
 *  what the line holds, so a changed line is read again. */
function useClippedChips(ref: React.RefObject<HTMLElement | null>, on: boolean, key: string): number {
  const [clipped, setClipped] = useState(0);
  useEffect(() => {
    const el = ref.current;
    const host = el?.parentElement;
    if (!on || !el || !host || !clipWatch) {
      setClipped(0);
      return;
    }
    clipEntries.set(host, { el, set: setClipped });
    // ResizeObserver delivers an initial notification before first paint for
    // every newly observed target (and after unobserve+observe on `key` change),
    // keeping mount reads batched instead of forcing synchronous layout per row.
    clipWatch.observe(host);
    return () => {
      clipWatch.unobserve(host);
      clipEntries.delete(host);
    };
  }, [ref, on, key]);
  return clipped;
}

export function TagChips({ tags, folderId, priority = null, expiry = null, persona = null }: {
  tags: string[];
  folderId?: string | null;
  /** A login's persona, by name: the chip that shows which logins share a person. */
  persona?: PersonaChip | null;
  /** Whole-item priority (`trackers.priority`), shown before folder/tags. */
  priority?: TaskPriority | null;
  /** Vault expiration status (expired or expiring soon). */
  expiry?: VaultExpiryStatus | null;
}) {
  const { t } = useTranslation('notes');
  const visible = useMemo(() => sortTags(tags), [tags]);
  const folderName = useFolderName(folderId);
  const filter = useContext(ChipFilterContext);
  const [expanded, setExpanded] = useState(false);
  // In a list row the chips keep to one line: the ones that wrapped are cut
  // off and counted into the "+N" chip, which shows them all on a click.
  const oneLine = useContext(ChipsOneLineContext) && !expanded;
  const lineRef = useRef<HTMLDivElement | null>(null);
  const clipped = useClippedChips(lineRef, oneLine, `${visible.join('\n')}\n${folderName ?? ''}\n${persona?.title ?? ''}`);
  const hidden = Math.max(0, visible.length - TAG_CHIP_CAP) + clipped;
  if (visible.length === 0 && !folderName && !persona && priority === null && expiry === null) return null;
  // Keep chips as spans when a long press enters selection mode mid-touch.
  // Replacing the element would lose the next click. Modifier clicks select the row.
  const onPick = (run: (f: NonNullable<typeof filter>) => void) =>
    filter
      ? (e: React.MouseEvent) => {
          if (e.metaKey || e.ctrlKey || e.shiftKey) return;
          e.stopPropagation();
          run(filter);
        }
      : undefined;
  const pickable = filter ? ' pn-chip-pick cursor-pointer transition' : '';
  const chips = (
    <>
      {expiry !== null && (
        <span data-slot="expiry">
          <VaultExpiryBadge status={expiry} />
        </span>
      )}
      {priority !== null && (
        <span
          data-slot="priority"
          aria-label={t(`shell:taskPriority.level.${priority}`)}
          className={`pn-task-priority-chip !cursor-default ${taskPriorityToneClass(priority)}`}
        >
          <Flag weight="fill" className="pn-task-priority-ico" aria-hidden="true" />
          <span>{taskPriorityLabel(priority)}</span>
        </span>
      )}
      {persona && (
        <span data-slot="persona" className="inline-flex items-center gap-1 text-meta px-1.5 py-0.5 rounded pn-chip text-accent-strong">
          {/* Its picture, as the login's pill shows it; behind the PIN a lock (spec 6.5). */}
          {persona.gated
            ? <Lock size={14} aria-hidden="true" className="shrink-0" />
            : <Suspense fallback={<UserCircleDashed size={14} aria-hidden="true" />}><PersonaAvatar style={persona.style} n={persona.n} icon={persona.icon} name={persona.name || persona.title} size={14} decorative /></Suspense>}
          <span className="truncate max-w-[10rem]">{persona.title}</span>
        </span>
      )}
      {folderName && folderId && (
        <span
          data-slot="folder"
          onClick={onPick((f) => f.folder(folderId))}
          className={`inline-flex items-center gap-1 max-w-[min(100%,12rem)] text-meta px-1.5 py-0.5 rounded pn-chip text-accent-strong${pickable}`}
        >
          <FolderGlyph folderId={folderId} size={14} className="shrink-0 text-label" />
          <span className="truncate" dir="auto">{folderName}</span>
        </span>
      )}
      {(expanded ? visible : visible.slice(0, TAG_CHIP_CAP)).map((tag) => (
        <span
          key={tag}
          dir="auto"
          onClick={onPick((f) => f.tag(tag))}
          className={`inline-flex max-w-full items-center text-meta px-1.5 py-0.5 rounded-full pn-chip text-accent-strong${pickable}`}
        >
          <TagMark tag={tag} size={14} keepHash />
          <span className="truncate"><ResultText field="tag" text={tag} /></span>
        </span>
      ))}
    </>
  );
  return (
    <div data-slot="tags" className={`mt-1 md:mt-1.5 flex gap-1 ${oneLine ? 'min-w-0 flex-1 items-center' : 'flex-wrap'}`}>
      {oneLine ? <div ref={lineRef} className="pn-chips-line min-w-0 flex flex-wrap gap-1 overflow-hidden">{chips}</div> : chips}
      {/* The tags past the cap or past the line, as one chip that shows them
          all. A modifier click is a selection gesture and passes to the row.
          Spec: issue #627. */}
      {!expanded && hidden > 0 && (
        <span
          data-slot="more-tags"
          role="button"
          aria-expanded={false}
          onClick={(e) => {
            if (e.metaKey || e.ctrlKey || e.shiftKey) return;
            e.stopPropagation();
            setExpanded(true);
          }}
          className="pn-chip-pick shrink-0 inline-flex items-center text-meta px-1.5 py-0.5 rounded pn-chip text-pn-muted cursor-pointer transition"
        >
          {t('shell:calendar.more', { count: hidden })}
        </span>
      )}
    </div>
  );
}

/**
 * Inline type glyph for the compact (mini) card layout - the small-tile
 * variant used in the docked list panel and the phone grid. Hidden by
 * default (`.pn-card-glyph { display: none }`); the mini CSS reveals it
 * inline, ahead of the title. Shared by NoteCard and FilesList so both
 * grids render an identical icon (single source of truth).
 *
 * `domain` (bookmarks and vault logins, from `noteFaviconDomain`) draws the
 * site favicon here instead of a type icon. The mini tile hides the boxed
 * chip, and on a bookmark the site IS the identity - a grid of identical sky
 * bookmark glyphs names none of them. Omit it (or pass '') anywhere the box
 * shows no favicon either, and the type glyph is drawn as before.
 */
export function CardGlyph({ type, override, domain, paths, trash = false }: {
  type: LocalNote['type'];
  override?: Icon;
  domain?: string;
  paths?: LookArt;
  /** The item is in the trash, which draws every glyph in its amber. */
  trash?: boolean;
}) {
  const tone = trash ? 'text-warning' : typeGlyph(type).color;
  // A row adapted from something that is not a note (a Markdown file) carries
  // type 'note' and would draw the note glyph. The caller names the glyph; the
  // size and class contract stays here, where the mini CSS can find it. Returns
  // before the type branches rather than feeding into them, so the override
  // cannot be overwritten by a type the caller does not control.
  if (override) {
    const Override = override;
    return <Override size={16} className={`pn-card-glyph shrink-0 ${tone}`} aria-hidden="true" />;
  }
  // Same slot, same class contract - only the artwork differs, so the mini CSS
  // positions the favicon exactly where it positions a type glyph.
  if (paths) return <PathGlyph paths={paths} size={16} className={`pn-card-glyph shrink-0 ${tone}`} />;
  if (domain) return <CardFavGlyph type={type} domain={domain} />;
  const { Icon } = typeGlyph(type);
  return <Icon size={16} className={`pn-card-glyph shrink-0 ${tone}`} aria-hidden="true" />;
}

/** The mini tile's site icon, or the type glyph while there is none (the
 *  demo, favicons off, a failed load), never the grey globe on a light tile. */
function CardFavGlyph({ type, domain }: { type: LocalNote['type']; domain: string }) {
  const [missing, setMissing] = useState(false);
  const onMissing = useCallback((m: boolean) => setMissing(m), []);
  const { Icon, color } = typeGlyph(type);
  return (
    <>
      <span className="pn-card-glyph pn-card-glyph-fav shrink-0 inline-flex" style={missing ? { display: 'none' } : undefined} aria-hidden="true">
        <Favicon domain={domain} size={MINI_FAVICON_PX} onMissing={onMissing} />
      </span>
      {missing && <Icon size={16} className={`pn-card-glyph shrink-0 ${color}`} aria-hidden="true" />}
    </>
  );
}

/** A contact's photo in the glyph slot, as the circle of the contact's own
 *  page. Null without a photo, behind the PIN and in the trash: the type
 *  glyph stands there then. */
function contactPhoto(note: LocalNote, hidden: boolean): ReactNode {
  if (hidden || note.type !== 'contact') return null;
  const photo = parseContactBody(note.body).photo;
  return photo ? <span className="pn-card-glyph shrink-0 inline-flex"><ContactChip name={note.title} photo={photo} size={16} /></span> : null;
}

/** A persona's picture, as a contact's photo: its drawing code loads lazily (the dashed person of its type glyph
 *  shows meanwhile). Behind the PIN or in Trash nothing, so the type glyph shows: a gated item keeps its body to
 *  itself; so does a new persona before its first save (stored with no name and the Initials style, it would draw
 *  "?"). A saved persona in a style that needs no name keeps its picture. */
function personaPicture(note: LocalNote, hidden: boolean): ReactNode {
  if (hidden || note.type !== 'persona') return null;
  const p = parsePersonaBody(note.body);
  const name = personaFullName(p) || p.displayName;
  if (!name.trim() && p.avatar.style === 'initials') return null;
  return (
    <span className="pn-card-glyph shrink-0 inline-flex">
      <Suspense fallback={<CardGlyph type="persona" />}>
        <PersonaAvatar style={p.avatar.style} n={p.avatar.n} icon={p.avatar.icon} name={name} size={16} decorative />
      </Suspense>
    </span>
  );
}

/** The small glyph and its color for each item type, shared by the mini grid
 *  tile and the tab strip so the two cannot name a type differently. */
export function typeGlyph(type: LocalNote['type'] | DayKind): { Icon: Icon; color: string } {
  let Icon = File;
  let color = 'text-accent';
  if (type === 'vault') {
    Icon = Lock;
    color = 'text-warning';
  } else if (type === 'file') {
    color = 'text-warning';
  } else if (type === 'journal') {
    Icon = Book;
    color = 'text-purple-600 dark:text-purple-400';
  } else if (type === 'task' || type === 'taskItem' || type === 'taskGroup') {
    Icon = CheckSquare;
    color = 'text-success';
  } else if (type === 'event') {
    // theme-ok: a fixed hue like the journal purple, the same in every theme.
    Icon = CalendarDots;
    color = 'text-teal-700 dark:text-teal-400';
  } else if (type === 'card') {
    Icon = CreditCard;
    color = 'text-warning';
  } else if (type === 'ssh-key') {
    Icon = Terminal;
    color = 'text-accent';
  } else if (type === 'identity') {
    Icon = IdentificationCard;
    color = 'text-accent';
  } else if (type === 'wifi') {
    Icon = WifiHigh;
    color = 'text-accent';
  } else if (type === 'persona') {
    Icon = UserCircleDashed;
    color = 'text-accent';
  } else if (type === 'custom') {
    Icon = SquaresFour;
    color = 'text-accent';
  } else if (type === 'login') {
    Icon = Key;
  } else if (type === 'link') {
    Icon = BookmarkSimple;
  } else if (type === 'contact') {
    // The accent, like a login and a bookmark: the row chips of all three
    // wear the theme's accent (a contact's chip its own hue), and a fixed
    // blue, sky or teal glyph read as a different app in every theme.
    Icon = User;
  } else if (type === 'drawing') {
    Icon = Scribble;
  } else if (type === 'canvas') {
    Icon = Shapes;
  } else if (type === 'doodle') {
    Icon = NEW_GLYPHS.doodle;
  } else if (type === 'template') {
    Icon = ClipboardText;
  }
  return { Icon, color };
}
