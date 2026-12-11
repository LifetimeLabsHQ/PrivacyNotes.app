// Central icon module - the ONLY file that imports @phosphor-icons/react, so the
// sitewide style stays in one place.
// Default weight is ICON_WEIGHT (regular), set in Settings > Design
// ; active states use "fill", large
// decorative icons "duotone".

import { forwardRef, useMemo, type ReactNode } from 'react';
import type { Icon, IconProps, IconWeight } from '@phosphor-icons/react';
import { IconContext } from '@phosphor-icons/react';
import {
  AddressBook,
  CalendarDots,
  CalendarPlus,
  Archive,
  BoxArrowDown,
  BoxArrowUp,
  ArrowCounterClockwise,
  ArrowSquareOut,
  UserPlus,
  Bookmark as PhBookmark,
  Bookmarks as PhBookmarks,
  CheckFat,
  Kanban,
  FileMd,
  FileText,
  FilmStrip,
  FlowArrow,
  GitCommit,
  GitFork,
  Lightbulb,
  Paperclip as PhPaperclip,
  Password,
  Path,
  NotePencil,
  PenNib,
  PencilSimple,
  PlusSquare,
  Scales,
  Scissors,
  Scribble,
  ScribbleLoop,
  Shapes,
  Signpost,
  Browsers,
  Columns,
  UsersThree,
  SquaresFour,
  Swatches,
  TreeStructure,
  Layout as PhLayout,
  ArrowElbowDownRight as PhArrowElbowDownRight,
  ArrowLeft as PhArrowLeft,
  ArrowRight as PhArrowRight,
  ArrowsOutSimple,
  CaretLeft as PhCaretLeft,
  CaretRight as PhCaretRight,
  CheckSquare,
  Copy,
  Download,
  Fire,
  FileDoc,
  FileHtml,
  FileImage,
  FileJpg,
  FilePng,
  FileSvg,
  Printer,
  Folder,
  Gear,
  Key,
  PencilSimpleSlash,
  PushPin,
  Shield,
  Tag,
  Sidebar,
  SignOut,
  Trash,
  Upload,
  Vault,
} from '@phosphor-icons/react';

const ICON_WEIGHT: IconWeight = 'regular';
const ICON_WEIGHT_ACTIVE = 'fill' as const;
/** No size: an icon without one draws no width attribute, so the svg rule in
 *  index.css sizes it from the type role around it (--icon-size). The data
 *  attribute is what that rule matches. */
const ICON_DEFAULTS = { weight: ICON_WEIGHT, color: 'currentColor', 'data-pn-icon': '' } as IconProps;

/** Wraps the app root; sets sitewide icon defaults for every Phosphor icon. */
export function IconDefaults({ weight = ICON_WEIGHT, children }: { weight?: IconWeight; children: ReactNode }) {
  const value = useMemo<IconProps>(
    () => (weight === ICON_WEIGHT ? ICON_DEFAULTS : ({ weight, color: 'currentColor', 'data-pn-icon': '' } as IconProps)),
    [weight],
  );
  return (
    <IconContext.Provider value={value}>
      {children}
    </IconContext.Provider>
  );
}

// Everything Phosphor exports is re-exported so components can import any
// icon from './icons' without touching this file. Tree-shaking keeps only
// the icons that are actually imported in the bundle.
export * from '@phosphor-icons/react';

// Spatial-navigation icons mirror under RTL: their meaning flips with reading
// direction. Named exports below shadow the star re-export above, so every call
// site gets the mirror. ArrowUUpLeft/ArrowUUpRight (undo/redo) are NOT wrapped:
// they follow the time metaphor. Every "add" affordance renders PlusSquare
// through the same shadowing.
export { PlusSquare as Plus } from '@phosphor-icons/react';

function mirrorClassName(className?: string) {
  return className ? `rtl:-scale-x-100 ${className}` : 'rtl:-scale-x-100';
}
export function ArrowLeft(props: IconProps) {
  return <PhArrowLeft {...props} className={mirrorClassName(props.className)} />;
}
export function ArrowRight(props: IconProps) {
  return <PhArrowRight {...props} className={mirrorClassName(props.className)} />;
}
export function CaretLeft(props: IconProps) {
  return <PhCaretLeft {...props} className={mirrorClassName(props.className)} />;
}
export function CaretRight(props: IconProps) {
  return <PhCaretRight {...props} className={mirrorClassName(props.className)} />;
}
export function ArrowElbowDownRight(props: IconProps) {
  return <PhArrowElbowDownRight {...props} className={mirrorClassName(props.className)} />;
}
// Phosphor's Paperclip `fill` weight wraps the clip in a solid circle badge,
// unlike other active icons. Render `bold` when `fill` is requested.
export const Paperclip: Icon = forwardRef<SVGSVGElement, IconProps>(function Paperclip(props, ref) {
  return <PhPaperclip ref={ref} {...props} weight={props.weight === 'fill' ? 'bold' : props.weight} />;
});


/**
 * SINGLE SOURCE OF TRUTH for pillar identity glyphs: the sidebar rails, the
 * view headers and the mobile pillar switcher (ListNav) render from THIS map.
 * Row/type glyphs (RowIcon, CardGlyph) are deliberately separate.
 */
export const PILLAR_GLYPHS = {
  // Home, the page of widgets. Not the house: the Personal space has it.
  dashboard: PhLayout,
  all: SquaresFour,
  pinned: PushPin,
  notes: NotePencil,
  tasks: CheckFat,
  vault: Vault,
  // The paper clip: the same mark a file wears in a mixed list (section 78).
  files: Paperclip,
  // A nib, not a notebook: at rail size a rounded rectangle with interior
  // detail is indistinguishable from the Files glyph. A nib shares its outline
  // with nothing else in the set.
  journals: PenNib,
  markdown: FileMd,
  bookmarks: PhBookmarks,
  contacts: AddressBook,
  calendar: CalendarDots,
  drawings: Shapes,
  archive: Archive,
  trash: Trash,
} as const;

/**
 * The "create one of these" glyphs: the New buttons, the New dropdown's
 * rows, and the right-click New entries all render from this map.
 */
export const NEW_GLYPHS = {
  generic: PlusSquare,
  note: NotePencil,
  task: CheckFat,
  kanban: Kanban,
  drawing: Scribble,
  mindmap: GitFork,
  board: SquaresFour,
  brainstorm: Lightbulb,
  proscons: Scales,
  flowchart: FlowArrow,
  decision: Signpost,
  orgchart: TreeStructure,
  familytree: UsersThree,
  roadmap: Path,
  timeline: GitCommit,
  storyboard: FilmStrip,
  doodle: ScribbleLoop,
  moodboard: Swatches,
  login: Key,
  file: Upload,
  journal: PenNib,
  event: CalendarPlus,
  bookmark: PhBookmark,
  contact: UserPlus,
  clip: Scissors,
  generator: Password,
} as const;

/**
 * Glyphs for "get this note out of the app", shared by the share menu and the
 * note context menu so a person learns each format once. Sizes stay with the
 * caller; the two menus draw at different scales.
 */
export const EXPORT_GLYPHS = {
  markdown: FileMd,
  html: FileHtml,
  docx: FileDoc,
  print: Printer,
  printText: FileText,
  /** Not accent, and deliberately: the flame is the one entry here that
   *  publishes something outside the account. */
  burn: Fire,
  /** A drawing as a file Excalidraw opens, as a raster picture, or as SVG. */
  drawing: Scribble,
  json: FileText,
  png: FileImage,
  svg: FileSvg,
  /** A rendered note as a raster PNG or JPEG picture. */
  notePng: FilePng,
  noteJpg: FileJpg,
} as const;

export function iconNote() {
  return <NEW_GLYPHS.note />;
}
export function iconBookmark() {
  return <NEW_GLYPHS.bookmark />;
}
export function iconFile() {
  return <NEW_GLYPHS.file />;
}
export function iconNewTask() {
  return <NEW_GLYPHS.task />;
}
export function iconNewLogin() {
  return <NEW_GLYPHS.login />;
}
export function iconNewJournal() {
  return <NEW_GLYPHS.journal />;
}
export function iconExternal() {
  return <ArrowSquareOut size={14} />;
}
export function iconOpenInTab() {
  return <Browsers size={14} />;
}
/** "Open side by side": two columns, never the Split view's split square. */
export function iconSideBySide() {
  return <Columns size={14} />;
}
export function iconHome() {
  return <PILLAR_GLYPHS.dashboard size={14} />;
}
export function iconEditPencil() {
  return <PencilSimple size={14} />;
}
export function iconPin(filled: boolean) {
  return <PushPin size={14} weight={filled ? ICON_WEIGHT_ACTIVE : ICON_WEIGHT} />;
}
/** Archive (box, arrow in) or Unarchive (box, arrow out): the action, never the view. */
export function iconArchive(archived: boolean, size = 14) {
  return archived ? <BoxArrowUp size={size} /> : <BoxArrowDown size={size} />;
}
export function iconCopy() {
  return <Copy size={14} />;
}
export function iconDownload() {
  return <Download size={14} />;
}
export function iconUpload() {
  return <Upload size={14} />;
}
export function iconTrash() {
  return <Trash size={14} />;
}
export function iconSignOut() {
  return <SignOut />;
}
export function iconCheckbox() {
  return <CheckSquare size={14} />;
}
export function iconRestore() {
  return (
    <span className="text-success">
      <ArrowCounterClockwise size={14} />
    </span>
  );
}
export function iconZen() {
  return <ArrowsOutSimple size={14} />;
}
export function iconSidebar() {
  return <Sidebar size={14} />;
}
export function iconFolder() {
  return <Folder size={14} />;
}
export function iconSettings() {
  return <Gear size={14} />;
}
export function iconTag() {
  return <Tag size={14} />;
}
export function iconReadOnly() {
  return <PencilSimpleSlash size={14} />;
}
export function iconShield() {
  return <Shield size={14} />;
}
