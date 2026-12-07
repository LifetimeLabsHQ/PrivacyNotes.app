/**
 * The one way a folder or tag glyph is drawn, anywhere: the sidebar, the Move
 * to folder window, the tag picker, the editor's chips. Each resolves the
 * picked icon or the default glyph, and the color or none, so no surface keeps
 * a rule of its own about what a folder looks like.
 *
 * A context feeds them, the way FolderNamesContext feeds the folder chip:
 * the glyphs sit deep inside components that never read the settings.
 * NotesView provides it once, so a pick redraws every glyph at once.
 *
 * The caller keeps its size and its color classes. A color, when there is
 * one, is set on the glyph itself and so wins over the caller's amber; an
 * active row keeps its colored glyph, because its background already says
 * that it is active.
 * Spec: docs/internal/specs/folder-tag-icons.md (section 7)
 */
import { createContext, useContext, useMemo, type CSSProperties } from 'react';
import { Folder, Hash, Star, type IconWeight } from '../icons';
import {
  feedLookKey,
  folderColor,
  folderLookKey,
  isLookColor,
  lookOf,
  noteOwnIcon,
  resolveNoteIcon,
  resolveNoteLook,
  tagLookKey,
  type ColorFilter,
  type ItemStyles,
  type LookColor,
  type NoteColorStyle,
  type NoteLook,
} from '../itemStyles';
import { customIconDataUrl, isCustomIconId, type CustomIcons } from '../customIcons';
import { useLookPaths, type LookArt } from './lookIconsLoader';

/** True for any non-custom icon id, or a custom icon that still exists. */
export function isLiveLookIcon(id: string, customIcons: CustomIcons | undefined): boolean {
  return !isCustomIconId(id) || customIconDataUrl(customIcons, id) !== null;
}

export interface LooksValue {
  styles: ItemStyles;
  /** User-uploaded custom icons (`userSettings.customIcons`). */
  customIcons?: CustomIcons;
  /** Update the account's custom icons (upload or delete), syncing immediately. */
  onCustomIconsChange?: (updater: (prev: CustomIcons) => CustomIcons) => void;
  /** Whether notes take their tag or folder color: rows, tiles, tabs and the
   *  open note. */
  tintNotes: boolean;
  /** How strongly a note shows its color (resolveNoteLook). */
  noteColorStyle: NoteColorStyle;
  /** The list's tag and folder filter, whose colors win (resolveItemColor). */
  filter?: ColorFilter;
  /** Each folder's parent, for a folder icon shown on the notes below it
   *  (resolveNoteIcon). */
  parents?: ReadonlyMap<string, string | null>;
}

export const LooksContext = createContext<LooksValue>({ styles: {}, tintNotes: false, noteColorStyle: 'accent' });

/** For a list whose items are outside the looks: Markdown files carry tags
 *  of their own, which must not take a vault tag's look. */
export const NO_LOOKS: LooksValue = { styles: {}, tintNotes: false, noteColorStyle: 'accent' };

/** A note's color and its strength, or null when none applies
 *  (resolveNoteLook). */
export function useNoteLook(noteId: string, tags: readonly string[], folderId: string | null): NoteLook | null {
  const { styles, tintNotes, noteColorStyle, filter } = useContext(LooksContext);
  return useMemo(
    () => resolveNoteLook(noteId, tags, folderId, styles, tintNotes, noteColorStyle, filter),
    [noteId, tags, folderId, styles, tintNotes, noteColorStyle, filter],
  );
}

/** A folder followed by its parents, nearest first; a loop ends the walk. */
function folderChain(folderId: string | null, parents: ReadonlyMap<string, string | null> | undefined): string[] {
  const chain: string[] = [];
  for (let id = folderId; id && !chain.includes(id); id = parents?.get(id) ?? null) chain.push(id);
  return chain;
}

/** The icon id a note shows: its own, else one its tag or folder shows on its
 *  notes (resolveNoteIcon). */
function noteIconId(
  { styles, parents, customIcons }: LooksValue,
  n: { id: string; tags: readonly string[]; folderId?: string | null },
): string | null {
  return resolveNoteIcon(n.id, n.tags, folderChain(n.folderId ?? null, parents), styles, (id) =>
    isLiveLookIcon(id, customIcons),
  );
}

/** The paths of the icon or logo a note shows, or null while it has none (or
 *  its catalog has not loaded): the caller then draws the type icon. One hook
 *  for the row, the tile, the compact row, the tab and the quick switcher.
 *  Without `n`, the note's own icon alone (the note menu's Icon row). */
export function useNoteIconPaths(
  noteId: string,
  n?: { tags: readonly string[]; folderId?: string | null },
): LookArt | null {
  const looks = useContext(LooksContext);
  const id = n ? noteIconId(looks, { id: noteId, ...n }) : noteOwnIcon(looks.styles, noteId);
  return useLookPaths(id, looks.customIcons) ?? null;
}

/** A color as a light background, drawn as an image so the background color
 *  of a state underneath (open, selected, hover) still shows through. */
function tintStyle(color: LookColor | null): CSSProperties | undefined {
  return color
    ? { backgroundImage: `linear-gradient(var(--pn-label-${color}-tint), var(--pn-label-${color}-tint))` }
    : undefined;
}

/** A folder or tag row in the sidebar wears its tint only with the
 *  Background choice; with Accent or Off, its icon carries the color alone.
 *  Spec: docs/internal/specs/note-color-style.md (decision N4) */
export function sidebarRowTint(
  color: LookColor | null,
  { tintNotes, noteColorStyle }: Pick<LooksValue, 'tintNotes' | 'noteColorStyle'>,
): CSSProperties | undefined {
  return tintNotes && noteColorStyle === 'background' ? tintStyle(color) : undefined;
}

/**
 * A note row's or tile's color at its strength. Both strengths set two
 * variables that index.css hands to the item's icon (`[data-color-style]`),
 * so the icon wears the color as the tab and the settings example show it;
 * a background adds the tint (tintStyle) on the whole row.
 * Spec: docs/internal/specs/note-color-style.md (section 3.1)
 */
function noteLookStyle(look: NoteLook | null): CSSProperties | undefined {
  if (!look) return undefined;
  const icon = {
    '--pn-accent-ink': `var(--pn-label-${look.color}-ink)`,
    '--pn-accent-tint': `var(--pn-label-${look.color}-tint)`,
  } as CSSProperties;
  return look.style === 'background' ? { ...icon, ...tintStyle(look.color) } : icon;
}

/**
 * How one item draws its color: the one answer for every place that shows an
 * item (list row, grid tile, calendar, quick switcher, connections). The icon
 * wears the ink at both strengths; `row` adds the tint for a background look
 * and carries the variables index.css hands to a `[data-slot='icon']` box.
 * Spec: docs/internal/specs/note-color-style.md (section 3.1)
 */
export type ItemLookDraw = {
  look: NoteLook | null;
  /** On the item's root: the tint (background only) and the icon variables. */
  row?: CSSProperties;
  /** On an icon the caller draws itself: the ink. */
  icon?: CSSProperties;
};

export function itemLookDraw(look: NoteLook | null): ItemLookDraw {
  return look ? { look, row: noteLookStyle(look), icon: inkStyle(look.color) } : { look: null };
}

/** An item's look and the icon it shows (null without one), from the looks
 *  context: its own, else its tag's or folder's (resolveNoteIcon). */
export function useItemLook(noteId: string, tags: readonly string[], folderId: string | null): ItemLookDraw & { iconPaths: LookArt | null } {
  const look = useNoteLook(noteId, tags, folderId);
  const iconPaths = useNoteIconPaths(noteId, { tags, folderId });
  return { ...itemLookDraw(look), iconPaths };
}

/** A subscribed calendar's own icon and color, which its events wear (#811),
 *  or null for an item (`feedId` null). The color is the calendar's mark, so
 *  it shows as a tinted chip (the background strength) whatever the note
 *  color setting says, as calendar apps draw a calendar's color.
 *  Spec: docs/internal/specs/calendar-pillar-spec.md (section 14) */
export function useFeedLook(feedId: string | null): (ItemLookDraw & { iconPaths: LookArt | null }) | null {
  const { styles, customIcons } = useContext(LooksContext);
  const look = feedId ? lookOf(styles, feedLookKey(feedId)) : null;
  const iconPaths = useLookPaths(look?.icon, customIcons) ?? null;
  const color = isLookColor(look?.color) ? look.color : null;
  return useMemo(
    () => (look ? { ...itemLookDraw(color ? { color, style: 'background' } : null), iconPaths } : null),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [!!look, color, iconPaths],
  );
}

/** The same for a list that resolves many items in one render (the quick
 *  switcher), where a hook per item is not possible. */
export function useItemLookResolver(): (n: { id: string; tags: readonly string[]; folderId?: string | null }) => ItemLookDraw {
  const { styles, tintNotes, noteColorStyle, filter } = useContext(LooksContext);
  return (n) => itemLookDraw(resolveNoteLook(n.id, n.tags, n.folderId ?? null, styles, tintNotes, noteColorStyle, filter));
}

/** The open note's color, as a variable the note body reads (index.css,
 *  `--pn-note-tint`), on the whole pane. */
export function noteTintVars(color: LookColor | null): CSSProperties | undefined {
  return color ? ({ '--pn-note-tint': `var(--pn-label-${color}-tint)` } as CSSProperties) : undefined;
}

export function inkStyle(color: LookColor | null): CSSProperties | undefined {
  return color ? { color: `var(--pn-label-${color}-ink)` } : undefined;
}

/**
 * A look icon, logo or emoji: SVG paths in Phosphor's 256 box (filled with the
 * current color like every Phosphor icon), or a native Unicode emoji sized to
 * match the same square box.
 */
export function PathGlyph({
  paths,
  size,
  className,
  style,
}: {
  paths: LookArt;
  size?: number;
  className?: string;
  style?: CSSProperties;
}) {
  if (typeof paths === 'object' && !Array.isArray(paths) && 'img' in paths) {
    const sized =
      size !== undefined
        ? { width: size, height: size }
        : { width: 'var(--icon-size)', height: 'var(--icon-size)' };
    return (
      <img
        src={paths.img}
        alt=""
        draggable={false}
        className={className ? `pn-custom-icon ${className}` : 'pn-custom-icon'}
        style={{ ...sized, ...style }}
        aria-hidden="true"
      />
    );
  }
  if (typeof paths === 'string') {
    const sized =
      size !== undefined
        ? { width: size, height: size, fontSize: Math.round(size * 0.92) }
        : {
            width: 'var(--icon-size)',
            height: 'var(--icon-size)',
            ...(style?.width ? {} : { fontSize: 'calc(var(--icon-size) * 0.92)' }),
          };
    return (
      <span
        className={className ? `pn-emoji ${className}` : 'pn-emoji'}
        style={{ ...sized, ...style }}
        aria-hidden="true"
      >
        {paths}
      </span>
    );
  }
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      data-pn-icon=""
      width={size}
      height={size}
      viewBox="0 0 256 256"
      fill="currentColor"
      className={className}
      style={style}
      aria-hidden="true"
    >
      {paths.map((d, i) => (
        <path key={i} d={d} />
      ))}
    </svg>
  );
}

/** A folder's glyph: its own icon and its own color. */
export function FolderGlyph({
  folderId,
  size,
  weight,
  className,
}: {
  folderId: string;
  size?: number;
  weight?: IconWeight;
  className?: string;
}) {
  const { styles, customIcons } = useContext(LooksContext);
  const strokeWeight = weight && weight !== 'fill' && weight !== 'duotone' ? weight : undefined;
  const paths = useLookPaths(lookOf(styles, folderLookKey(folderId)).icon, customIcons, strokeWeight);
  const style = inkStyle(folderColor(folderId, styles));
  if (paths) return <PathGlyph paths={paths} size={size} className={className} style={style} />;
  return <Folder size={size} weight={weight} className={className} style={style} aria-hidden="true" />;
}

/** A tag's glyph: its icon, else the filled star of a favorite, else the
 *  hash. A favorite with an icon wears the icon; the caller's brighter amber
 *  still marks it when the tag has no color of its own. */
export function TagGlyph({
  tag,
  favorite = false,
  size,
  weight,
  className,
}: {
  tag: string;
  favorite?: boolean;
  size?: number;
  weight?: IconWeight;
  className?: string;
}) {
  const { styles, customIcons } = useContext(LooksContext);
  const look = lookOf(styles, tagLookKey(tag));
  const strokeWeight = weight && weight !== 'fill' && weight !== 'duotone' ? weight : undefined;
  const paths = useLookPaths(look.icon, customIcons, strokeWeight);
  const style = inkStyle(isLookColor(look.color) ? look.color : null);
  if (paths) return <PathGlyph paths={paths} size={size} className={className} style={style} />;
  if (favorite) {
    return <Star size={size} weight="fill" className={className} style={style} aria-hidden="true" />;
  }
  return <Hash size={size} weight={weight} className={className} style={style} aria-hidden="true" />;
}

/**
 * The mark before a tag's name in a text chip or pill: its icon when it has
 * one, else the `#` it always had, in the tag's color when it has one.
 * Pass `keepHash` where tags share a line with folders (e.g. list rows and
 * grid tiles), so a tag with a custom icon still reads as a tag.
 */
export function TagMark({ tag, size, keepHash = false }: { tag: string; size?: number; keepHash?: boolean }) {
  const { styles, customIcons } = useContext(LooksContext);
  const look = lookOf(styles, tagLookKey(tag));
  const paths = useLookPaths(look.icon, customIcons);
  const style = inkStyle(isLookColor(look.color) ? look.color : null);
  if (paths) {
    return (
      <>
        <PathGlyph paths={paths} size={size} className="shrink-0 self-center me-0.5" style={style} />
        {keepHash && (
          <span style={style} className="opacity-70" aria-hidden="true">
            #
          </span>
        )}
      </>
    );
  }
  return (
    <span style={style} aria-hidden="true">
      #
    </span>
  );
}
