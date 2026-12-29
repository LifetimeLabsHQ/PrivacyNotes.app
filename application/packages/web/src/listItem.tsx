/**
 * One list item, two layouts: an adapter builds a `ListItem`, `ItemRow` and
 * `ItemTile` only arrange it, so no part shows in one and not the other
 * Both keep the `index.css` `pn-*` hooks.
 */
import { createContext, useContext, type CSSProperties, type HTMLAttributes, type ReactNode, type RefCallback } from 'react';
import { useTranslation } from 'react-i18next';
import { Archive, Bell, Check, CloudSlash, Fingerprint, Image, Paperclip, PencilSimpleSlash, PushPin, Shield, Warning, type Icon } from './icons';
import { PILL_TONE, type PillTone } from './trackerTone';
import { SwipeRow, type SwipeRowAction } from './swipeRow';
import { HoverLabel } from './HoverLabel';
import { ResultText } from './search/Highlights';
import { LazyPicture } from './LazyPicture';
import { ListRowDepthContext } from './folderNames';
import { MAX_INDENT_LEVEL } from './folderTreeState';
import { ITEM_TEXT_ALIGN } from './textDirection';

// Capture Alt before the normal click selects the item. Middle-down must
// suppress autoscroll, but only the completed click opens a tab.
export function tabGestures(resolve: (target: Element) => (() => void) | undefined) {
  function handle(e: React.MouseEvent) {
    if (e.type === 'click' ? e.button !== 0 || !e.altKey || e.metaKey || e.ctrlKey || e.shiftKey : e.button !== 1) return;
    const open = resolve(e.target as Element);
    if (!open) return;
    e.preventDefault();
    if (e.type === 'mousedown') return;
    e.stopPropagation();
    open();
  }
  return { onClickCapture: handle, onMouseDown: handle, onAuxClick: handle };
}

export type ItemFlag = 'notBackedUp' | 'pinned' | 'pinProtected' | 'readOnly' | 'archived' | 'localOnly' | 'passkey';

/** Every flag in its one draw order, with its glyph, its name and its tone.
 *  A flag missing here does not compile. */
const FLAGS: Record<ItemFlag, { Icon: Icon; label?: string; ns?: string; warn?: boolean }> = {
  notBackedUp: { Icon: Warning, label: 'noteRow.notBackedUp', warn: true },
  pinned: { Icon: PushPin },
  pinProtected: { Icon: Shield, label: 'noteRow.pinProtected' },
  readOnly: { Icon: PencilSimpleSlash, label: 'noteRow.readOnly' },
  archived: { Icon: Archive, label: 'noteRow.archived' },
  localOnly: { Icon: CloudSlash, label: 'attachment.localOnly', ns: 'media', warn: true },
  passkey: { Icon: Fingerprint, label: 'vaultPasskey.hasPasskey' },
};
const FLAG_ORDER = Object.keys(FLAGS) as ItemFlag[];

/** The flags an item shows under the list's "Status icons" setting. A warning
 *  is not a status icon: it shows whatever the setting says. */
export function shownFlags(flags: ItemFlag[], showStatus: boolean): ItemFlag[] {
  return showStatus ? flags : flags.filter((f) => FLAGS[f].warn);
}

/** True inside a list row, where the folder and the tags keep to one line and
 *  what does not fit folds into "+N" (`TagChips`). A tile lets them wrap. */
export const ChipsOneLineContext = createContext(false);

type ItemCountKind = 'files' | 'pictures' | 'reminders';

/** What an item holds, shown as an icon on the date line when it holds one,
 *  with the number from two up. Spec: issues #627 and #759. */
const COUNTS: Record<ItemCountKind, { Icon: Icon; label: string }> = {
  files: { Icon: Paperclip, label: 'shell:markdown.fileCount' },
  pictures: { Icon: Image, label: 'importExport:missing.pictures' },
  reminders: { Icon: Bell, label: 'noteRow.reminders' },
};

export interface ListItem {
  /** The note id the list's middle-click and Alt-click read, or none for an
   *  entry that is not a stored item. */
  id?: string;
  /** The item's icon, 16px, before the title of the row and the tile alike:
   *  the icon set on it, its own picture (a site icon, a contact photo, a
   *  mood face), or the glyph of its type or kind. Null where the list shows
   *  none: a list of one type, where a type glyph only repeats the list. */
  glyph: ReactNode;
  title: string;
  /** Null when the row carries no preview line. */
  preview: { text: ReactNode; long: boolean; dir: 'auto' | 'ltr' } | null;
  /** The short date both layouts print (`tile`), and the label and the long
   *  date a pointer reads on it ("Modified Fri, Dec 4, 5:13 PM"). `long` marks
   *  a date + time string so narrow list panes can drop it below the title. */
  date: { label: string; row: string; tile: string; long?: boolean } | null;
  size: string | null;
  flags: ItemFlag[];
  /** The files, pictures and reminders the item holds; a zero is left out. */
  counts?: Partial<Record<ItemCountKind, number>>;
  /** The folder chip and the tag chips, or null when the row shows none. */
  chips: ReactNode;
  /** The tag or folder color, from `useNoteLook`. */
  look: { color?: string; style?: string; css?: CSSProperties } | null;
  /** The note's cover (`noteCover.ts`), or none: a wash behind the item's end,
   *  or with `large` a picture across its top. `y` is the part of the picture
   *  the note's own banner shows. */
  cover?: { src: string; y: number; large: boolean } | null;
}

/** What the pane knows about the item that the item does not. */
export interface ItemState {
  selectionMode: boolean;
  selected: boolean;
  open: boolean;
  contextTarget: boolean;
}

export function itemStateClass(s: ItemState, layout: 'row' | 'tile'): string {
  if (layout === 'row') {
    return s.selected
      ? 'pn-on-tint pn-row-accent bg-accent/15 hover:bg-accent/20 active:bg-accent/25 dark:bg-accent/20 dark:hover:bg-accent/25 dark:active:bg-accent/30'
      : s.open
        ? 'pn-on-tint pn-row-accent bg-accent/10 hover:bg-accent/15 active:bg-accent/20 dark:bg-accent/15 dark:hover:bg-accent/20 dark:active:bg-accent/25'
        : s.contextTarget
          ? 'pn-on-tint bg-pn/10 hover:bg-pn/10 active:bg-pn/15'
          : 'hover:bg-pn/5 active:bg-pn/12';
  }
  return s.selected
    ? 'pn-on-tint bg-accent/15 active:bg-accent/25 border-accent dark:bg-accent/20 dark:active:bg-accent/30'
    : s.open
      ? 'pn-on-tint bg-accent/10 active:bg-accent/20 border-accent dark:bg-accent/15 dark:active:bg-accent/25'
      : s.contextTarget
        ? 'pn-on-tint bg-pn/10 active:bg-pn/15 border-divider'
        : 'bg-surface-2 border-divider hover:border-accent/60 hover:bg-pn/5 active:bg-pn/10 active:border-accent/50';
}

/** The flag icons, in their one order. `onImage` is the white-on-photo tone of
 *  a picture tile. */
export function ItemFlags({ flags, size, onImage = false }: { flags: readonly ItemFlag[]; size?: number; onImage?: boolean }) {
  const { t } = useTranslation('notes');
  return (
    <>
      {FLAG_ORDER.filter((f) => flags.includes(f)).map((f) => {
        const { Icon, label, ns, warn } = FLAGS[f];
        const tone = warn ? (onImage ? 'text-amber-400' : 'text-warning') : '';
        const text = label ? t(label, ns ? { ns } : {}) : undefined;
        return (
          <span key={f} className="inline-flex items-center" title={text}>
            <Icon
              size={size}
              className={`${onImage ? 'shrink-0 ' : ''}${tone}`.trim() || undefined}
              aria-label={text}
            />
          </span>
        );
      })}
    </>
  );
}

/** The counts of an item, in their one order, each an icon and its number.
 *  When `onClick` is given (e.g. a Tasks row), each count acts as an inline
 *  button with an instant hover label. */
export function ItemCounts({ counts, onClick, onOpenTab, muted = false }: {
  counts: ListItem['counts'];
  onClick?: (e: React.MouseEvent) => void;
  onOpenTab?: () => void;
  muted?: boolean;
}) {
  const { t } = useTranslation('notes');
  if (!counts) return null;
  const tone = muted ? 'text-pn-muted' : 'text-accent-strong';
  return (
    <>
      {(Object.keys(COUNTS) as ItemCountKind[]).filter((k) => (counts[k] ?? 0) > 0).map((k) => {
        const { Icon, label } = COUNTS[k];
        const n = counts[k]!;
        const text = t(label, { count: n });
        if (onClick) {
          return (
            <HoverLabel key={k} label={text} position="below" inline>
              <button
                type="button"
                data-slot={k}
                onClick={onClick}
                {...tabGestures(() => onOpenTab)}
                aria-label={text}
                className={`shrink-0 inline-flex items-center gap-0.5 text-meta ${tone} hover:text-pn tabular-nums transition`}
              >
                <Icon aria-hidden="true" />
                {n > 1 && n}
              </button>
            </HoverLabel>
          );
        }
        return (
          <span key={k} data-slot={k} className={`shrink-0 inline-flex items-center gap-0.5 text-meta ${tone} tabular-nums`} aria-label={text} title={text}>
            <Icon aria-hidden="true" />
            {/* One is the usual case: the icon says it, a "1" only repeats it. */}
            {n > 1 && n}
          </span>
        );
      })}
    </>
  );
}

/** Handlers and element props the pane hands the item's root. */
export type ItemRootProps = HTMLAttributes<HTMLElement> & {
  ref?: RefCallback<HTMLElement>;
  'data-window-item'?: true;
  draggable?: boolean;
  type?: 'button';
};

interface LayoutProps {
  item: ListItem;
  state: ItemState;
  /** `li` in a list, `button` in the Files pane, whose rows sit in a div. */
  as?: 'li' | 'button';
  rootProps?: ItemRootProps;
  onToggleSelect?: (e: React.MouseEvent) => void;
  /** Always-visible actions: at the end of the title line in a row, on the
   *  footer of a tile. */
  trailing?: ReactNode;
  /** A short value that always shows: a row ends its title line with it, a
   *  tile its head (the tracker in focus in Journals). */
  badge?: ReactNode;
  /** Optional inline content placed below the preview in both layouts (live
   *  2FA code row in the Vault's `2FA codes` filter). */
  extra?: ReactNode;
  /** Touch swipe-left actions revealed behind a list row (list view only). */
  swipeActions?: SwipeRowAction[];
}

export function SelectBox({ selected, onToggle, layout }: { selected: boolean; onToggle?: (e: React.MouseEvent) => void; layout: 'row' | 'tile' }) {
  const { t } = useTranslation('notes');
  return (
    <span
      onClick={(e) => {
        e.stopPropagation();
        onToggle?.(e);
      }}
      aria-label={selected ? t('noteRow.deselect') : t('noteRow.select')}
      role="checkbox"
      aria-checked={selected}
      className={`absolute ${layout === 'row' ? 'start-3 top-2' : 'start-2 top-2 z-10'} w-5 h-5 rounded border flex items-center justify-center transition shrink-0 ${
        selected ? 'bg-accent-fill border-accent-fill text-white' : 'bg-surface-2 border-divider hover:border-accent'
      }`}
    >
      {selected && <Check size={12} />}
    </span>
  );
}

/** The item's cover, the same element in the row and in the tile; the CSS of
 *  each layout places it (`.pn-cover-fade`, `.pn-cover-top` in list-cards.css).
 *  Decrypted only once the item is near the screen. */
function ItemCover({ cover }: { cover: NonNullable<ListItem['cover']> }) {
  return (
    <span data-slot="cover" className={cover.large ? 'pn-cover-top' : 'pn-cover-fade'} aria-hidden="true">
      <LazyPicture src={cover.src} position={`50% ${cover.y}%`} bare={!cover.large} />
    </span>
  );
}

function rootAttrs(item: ListItem, state: ItemState) {
  return {
    // Read by the list pane's one middle-click and Alt-click handler, which
    // opens the item as a tab.
    'data-item-id': item.id,
    'aria-current': state.open || undefined,
    style: item.look?.css,
    'data-color': item.look?.color,
    'data-color-style': item.look?.style,
  };
}

/** The label and the long date, the tip a pointer reads on the short one. */
function dateTitle(date: NonNullable<ListItem['date']>): string {
  return `${date.label} ${date.row}`.trim();
}

/** Omit preview objects whose text is empty so rows and tiles keep layout and status placement clean. */
export function visiblePreview(preview: ListItem['preview']): ListItem['preview'] {
  if (!preview) return null;
  if (typeof preview.text === 'string') return preview.text.trim() ? preview : null;
  return preview.text === null || preview.text === undefined || typeof preview.text === 'boolean' ? null : preview;
}

/**
 * The list row: icon, title and short date, then the preview, then folder and
 * tags. Flags, counts and size close the last line (before the date on a
 * one-line row); `item.chips` is null when none, which is how it finds that line.
 */
export function ItemRow({ item, state, as: Root = 'li', rootProps, onToggleSelect, trailing, badge, extra, swipeActions }: LayoutProps) {
  const rawTreeDepth = useContext(ListRowDepthContext);
  const treeDepth = rawTreeDepth > 0 ? Math.min(rawTreeDepth, MAX_INDENT_LEVEL) : 0;
  const preview = visiblePreview(item.preview);
  const status = (item.flags.length > 0 || hasCounts(item) || !!item.size) && (
    <span className="shrink-0 ms-auto inline-flex items-center gap-1.5">
      {item.flags.length > 0 && (
        <span data-slot="flags" className="shrink-0 flex items-center gap-1.5 text-meta text-accent">
          <ItemFlags flags={item.flags} />
        </span>
      )}
      <ItemCounts counts={item.counts} />
      {item.size && (
        <span data-slot="size" className="shrink-0 text-meta text-pn-muted font-medium tabular-nums">
          {item.size}
        </span>
      )}
    </span>
  );
  const statusOn = !status ? null : item.chips ? 'chips' : preview ? 'preview' : 'title';
  const body = (
    <>
      {state.selectionMode && <SelectBox selected={state.selected} onToggle={onToggleSelect} layout="row" />}
      {item.cover && <ItemCover cover={item.cover} />}
      <div className={`pn-row-head flex items-center gap-2${item.date?.long ? ' pn-row-head--long-date' : ''}`}>
        {item.glyph && <span data-slot="icon" className="inline-flex items-center [gap:inherit]">{item.glyph}</span>}
        <div data-slot="title" className={`min-w-0 flex-1 text-body font-semibold truncate text-pn ${ITEM_TEXT_ALIGN}`} dir="auto">
          <ResultText text={item.title} />
        </div>
        {statusOn === 'title' && status}
        {item.date && (
          <HoverLabel label={dateTitle(item.date)} position="below-end" inline className="pn-row-date shrink-0">
            <span data-slot="date" className="text-small text-pn-muted whitespace-nowrap tabular-nums">
              {item.date.tile}
            </span>
          </HoverLabel>
        )}
        {badge}
        {trailing && <span className="pn-row-actions shrink-0 flex items-center gap-1">{trailing}</span>}
      </div>
      {preview && (
        <div className="mt-0.5 flex items-end gap-2">
          <div data-slot="preview" className={`min-w-0 flex-1 text-compact text-pn-muted ${ITEM_TEXT_ALIGN} ${preview.long ? 'pn-preview-long' : 'truncate'}`} dir={preview.dir}>
            {typeof preview.text === 'string' ? <ResultText text={preview.text} field="body" /> : preview.text}
          </div>
          {statusOn === 'preview' && status}
        </div>
      )}
      {extra}
      {item.chips && (
        <div className="mt-1 flex items-center gap-x-2 [&>[data-slot='tags']]:mt-0">
          <ChipsOneLineContext.Provider value>{item.chips}</ChipsOneLineContext.Provider>
          {statusOn === 'chips' && status}
        </div>
      )}
    </>
  );

  if (Root === 'li' && swipeActions && swipeActions.length > 0 && item.id && !state.selectionMode) {
    const {
      onClick,
      onTouchStart,
      onTouchMove,
      onTouchEnd,
      onTouchCancel,
      ...restOuter
    } = rootProps ?? {};
    return (
      <SwipeRow
        id={item.id}
        actions={swipeActions}
        outerProps={{ ...rootAttrs(item, state), ...restOuter }}
        outerClassName="pn-lazy-row"
        foregroundClassName={`pn-row px-4 py-2 cursor-pointer transition-colors ${itemStateClass(state, 'row')}`}
        foregroundStyle={item.look?.css}
        treeDepth={treeDepth}
        onRowClick={onClick}
        onRowTouchStart={onTouchStart}
        onRowTouchMove={onTouchMove}
        onRowTouchEnd={onTouchEnd}
        onRowTouchCancel={onTouchCancel}
      >
        {body}
      </SwipeRow>
    );
  }

  const attrs = rootAttrs(item, state);
  const rowStyle =
    treeDepth > 0
      ? ({ ...attrs.style, '--pn-tree-depth': treeDepth } as CSSProperties)
      : attrs.style;

  return (
    <Root
      {...attrs}
      {...rootProps}
      style={rowStyle}
      data-tree-depth={treeDepth > 0 ? treeDepth : undefined}
      // Touch only: long-press is the multi-select gesture, so the row must
      // not also hand the WebView something to select. Spec: issue #208.
      className={`pn-row pn-lazy-row relative ${Root === 'button' ? 'block w-full text-start ' : ''}px-4 py-2 cursor-pointer border-b border-divider/50 transition [@media(hover:none)]:select-none ${itemStateClass(state, 'row')} ${state.selectionMode ? 'ps-10' : ''}`}
    >
      {body}
    </Root>
  );
}

function hasCounts(item: ListItem): boolean {
  return !!item.counts && Object.values(item.counts).some((n) => (n ?? 0) > 0);
}

/** The tile's date, flags and size, anchored to one another, never to the
 *  tile's end, where a wide tile would strand them (ui-patterns.md section 66). */
function MetaLine({ item }: { item: ListItem }) {
  return (
    <>
      {item.date && (
        <HoverLabel label={dateTitle(item.date)} position="above-start" inline className="shrink-0">
          <span data-slot="date" className="text-small text-pn-muted whitespace-nowrap tabular-nums">
            {item.date.tile}
          </span>
        </HoverLabel>
      )}
      {item.flags.length > 0 && (
        <span data-slot="flags" className="pn-card-status shrink-0 flex items-center gap-1.5 text-meta text-accent">
          <ItemFlags flags={item.flags} />
        </span>
      )}
      <ItemCounts counts={item.counts} />
      {item.size && (
        <span data-slot="size" className="shrink-0 text-meta text-pn-muted font-medium tabular-nums">
          {item.size}
        </span>
      )}
    </>
  );
}

/**
 * The grid tile: the parts the row shows, as a card. The chips sit above the
 * meta line so `margin-top: auto` (index.css) pins the date to the tile's
 * bottom and dates line up across a grid row. The glyph sits in the title,
 * where the mini tile's container query places it on the first line.
 */
export function ItemTile({ item, state, as: Root = 'li', rootProps, onToggleSelect, trailing, badge, extra }: LayoutProps) {
  const preview = visiblePreview(item.preview);
  // A tile keeps its flags on the meta line even alone: floated into a mini
  // tile's wrapping title they pushed the first word below the glyph.
  const meta = item.date || item.flags.length > 0 || item.size || hasCounts(item);
  return (
    <Root
      {...rootAttrs(item, state)}
      {...rootProps}
      className={`pn-card pn-lazy-card relative flex flex-col gap-1.5 rounded-xl border p-3 cursor-pointer text-start transition [@media(hover:none)]:select-none ${
        state.selectionMode ? 'pn-card--select ' : ''
      }${itemStateClass(state, 'tile')}`}
    >
      {state.selectionMode && <SelectBox selected={state.selected} onToggle={onToggleSelect} layout="tile" />}
      {item.cover && <ItemCover cover={item.cover} />}
      <div className="pn-card-head flex items-center gap-2.5 min-w-0">
        <div className={`pn-card-title${item.glyph ? '' : ' pn-card-title--bare'} min-w-0 flex-1 text-body font-semibold truncate flex items-center gap-1.5 text-pn`}>
          {item.glyph && <span data-slot="icon" className="inline-flex items-center [gap:inherit]">{item.glyph}</span>}
          <span data-slot="title" className={`pn-card-titletext truncate ${ITEM_TEXT_ALIGN}`} dir="auto"><ResultText text={item.title} /></span>
        </div>
        {badge}
      </div>
      {preview && (
        <div data-slot="preview" className={`pn-card-preview${preview.long ? ' pn-preview-long' : ''} text-compact text-pn-muted leading-snug ${ITEM_TEXT_ALIGN}`} dir={preview.dir}>
          {typeof preview.text === 'string' ? <ResultText text={preview.text} field="body" /> : preview.text}
        </div>
      )}
      {extra}
      {item.chips}
      {meta && (
        <div className="pn-card-meta flex items-center gap-1.5">
          <MetaLine item={item} />
        </div>
      )}
      {/* The buttons stop propagation themselves, so the tile's own click
          stays intact. */}
      {trailing && <span className="pn-card-actions flex items-center gap-1 pt-1">{trailing}</span>}
    </Root>
  );
}

/** The tracker value a Journals row shows while a tracker is in focus, in
 *  the tone of the Statistics pills. */
export function ValueBadge({ text, tone, icon, name }: { text: string; tone: PillTone; icon?: ReactNode; name?: string }) {
  // The tracker's icon says which value this is; its name rides as the tip.
  return (
    <span data-slot="value" title={name ? `${name}: ${text}` : undefined} className={`shrink-0 max-w-[45%] inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-small font-semibold tabular-nums ${PILL_TONE[tone]}`}>
      {icon && <span className="inline-flex shrink-0" aria-hidden="true">{icon}</span>}
      {name && <span className="sr-only">{name}: </span>}
      <span className="truncate">{text}</span>
    </span>
  );
}
