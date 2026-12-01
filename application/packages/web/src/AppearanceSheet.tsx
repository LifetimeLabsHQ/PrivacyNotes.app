import { Suspense, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type MouseEvent, type ReactNode } from 'react';
import { lazyPart } from './chunkLoad';
import { AppSizeRow } from './AppSizeRow';
import { triggerCheckboxEffectAt } from './checkboxConfetti';
import { CheckboxEffectsPicker } from './CheckboxEffectsPicker';
import { appSizeSupported, DEFAULT_APP_ZOOM, applyAppZoom } from './appZoom';
import { usePopoverPosition } from './usePopoverPosition';
import { Trans, useTranslation } from 'react-i18next';
import { useEscapeToClose } from './useEscapeToClose';
import { HelpChip } from './HelpChip';
import type { FormatBarBoardProps } from './FormatBarBoard';
import {
  useTheme,
  type Theme,
  getSystemTheme,
  type ThemeMode,
  type ColorTheme,
  type ThemeChoice,
  type CustomSnapshot,
  customChoice,
  isFreeTheme,
  previewCustomTheme,
  type TextSize,
  type ContentWidth,
  THEME_MODES,
  LIGHT_THEMES,
  DARK_THEMES,
  THEME_DISPLAY_NAME,
  FREE_THEMES,
  TEXT_SIZES,
  ICON_WEIGHTS,
  NOTE_FONTS,
  CONTENT_WIDTHS,
  LINE_SPACINGS,
  NESTED_NUMBERS,
  CHECKED_TASK_STYLES,
  type CheckedTaskStyle,
  resetStyleAxes,
  resetThemeAxes,
  noteFontStack,
  cleanFontName,
  peekThemeMode,
  customIdOf,
  paintedSlot,
  themeSwatch,
  previewThemeSpace,
  hasSpaceModeOverride,
  hasSpaceThemeOverride,
  clearSpaceTheme,
  spaceThemeMode,
  spaceThemeInfo,
  type IconWeight,
  type LineSpacing,
  type NestedNumbers,
  type NoteFont,
} from './theme';
import { allLocalFonts, canListAllFonts, fontInstalled, installedCandidates } from './localFonts';
import { intlLocale } from './languages';
import type { UpgradeTrigger } from './UpgradeModal';
import { proUnlocked } from './demo';
import { PencilSimpleSlash, ArrowCounterClockwise, BookOpen, Folder, Intersect, X, List, ListBullets, Palette, Star, Toolbox, SquaresFour, Sparkle, Snowflake, DotsThreeOutlineVertical, CaretDown, CaretRight, Globe, Plus, ClipboardText, ArrowSquareOut, PencilSimple, Copy, UserSwitch, TextT, Scribble, TextAlignJustify, FrameCorners, PencilLine, HouseLine, ClockCounterClockwise, Layout, Tabs, Paragraph, Hash, LinkSimple, Eye, Brain, TextAa, ListNumbers, ListChecks, Check, ListMagnifyingGlass, CheckSquare, Confetti, CircleHalf, PaintBucket, Sun, Moon, DotsSixVertical, ArrowUp, ArrowDown, ArrowRight, BoxArrowDown, MapPin, Stack, PILLAR_GLYPHS, type Icon } from './icons';
import { activeSeasonalPromo, featuredSeasonalThemeIds, seasonalEffectForChoice, seasonalPromoTarget, setSeasonalEffectEnabled, useSeasonalEffectEnabled, type SeasonalEffect } from './seasonalThemes';
import { SPACE_ICONS } from './SpaceSwitch';
import type { SpaceView } from './spaces';
import { setLineNumbersPref, useLineNumbersPref } from './editorPrefs';
import type { BUILTIN_THEME_CODES } from './builtinThemeCodes';
import type { CustomThemes } from './customThemes';
import type { CustomIcons } from './customIcons';
import type { ThemeGalleryCtx } from './customThemeUI';
import type { ThemeBuilderTarget } from './notesView/useThemeBuilder';
import { CardMenuButton, QuickStarButton } from './ThemeCardMenuButton';
import { QUICK_THEMES_MAX, quickThemesFor, restoreQuickThemes, toggleQuickTheme, useQuickThemeMarks } from './quickThemes';
import { ContextMenu, useContextMenu, type ContextMenuItem } from './ContextMenu';
import { DRAG_SOURCE, DropLine, halfOf, nearestRow, TaskCheckbox, usePointerReorder } from './ui';
import { siteHref } from './siteLinks';

// The team and custom theme cards and the paste field: a lazy chunk with
// the theme code module, so none of it is on the boot path.
import { ListSearchInput } from './ListSearchInput';
import { textMatcher } from './textMatch';
const ExtraThemeCards = lazyPart(() => import('./customThemeUI').then((m) => m.ExtraThemeCards));
const ThemePasteField = lazyPart(() => import('./customThemeUI').then((m) => m.ThemePasteField));
const FormatBarBoard = lazyPart(() => import('./FormatBarBoard').then((m) => m.FormatBarBoard));
const NinjaGuideTab = lazyPart(() => import('./NinjaGuideTab').then((m) => m.NinjaGuideTab));
// Loads the model code only when the Behavior tab opens: off the boot path.
import { exemptOpts } from './i18nExempt';
import { AccentBar, DeviceOnlyTip, EYEBROW_ICON_ROW, EyebrowGlyph, HeadlineRule, ROW_TITLE, ResetDefaultsButton, RowTitle, SectionEyebrow, SETTINGS_BTN, SETTINGS_CARD, SETTINGS_CARD_ON, SETTINGS_CARD_REST, SETTINGS_EYEBROW, SETTINGS_HELP, SETTINGS_SELECT, SettingsTabStrip, settingsChipClass, settingsSegClass, settingsTabClass, SETTINGS_TRACK } from './settingsUI';
import { PAGE_NUMBERS_FORMATS, PAGE_NUMBERS_PLACEMENTS, formatPageNumber } from './pageNumbers';
import { Switch } from './Switch';
import { pluginsShown, useMeaningState } from './onDeviceAi';
import { canReadPosition } from './currentPosition';
import { writeAutoLocation } from './autoLocation';
import { AutoLocationSwitch } from './notesView/NoteLocationChip';
import { useOpenItemsInTabs } from './notesView/useOpenTabs';
import { useReopenLastOpen } from './notesView/listPlace';
import { faviconUrl } from './favicon';
import { ViewCheckBox } from './SidebarOptionsPopover';
import { allViewRows, moveView, resolveStartView, sidebarViewRows, startViewRows } from './viewRows';
import { ViewMenu } from './ViewMenu';
import type { View } from './views';
import { checkedTaskBehavior, defaultSettings, isShownInAll, type BindSetting, type CheckedTaskBehavior } from './userSettings';
import { NOTE_COLOR_CHOICES, NOTE_COLOR_LABEL, noteColorChoice, type NoteColorChoice } from './itemStyles';
import { Badge, Button, CloseButton, IconUpgrade, Popover, ProMark, ThemeSwatchCard } from './ui';
import { NinjaIcon } from './NinjaIcon';
import { NoteColorExample } from './looks/NoteColorExample';
import { usePaneTab } from './settingsPaneTab';
import { clearToolbarTab, readToolbarTab } from './toolbarSettingsTab';

type Props = {
  isPro: boolean;
  /** Opens the upgrade window; no trigger means the theme pitch. */
  onOpenUpgrade: (trigger?: UpgradeTrigger) => void;
  onClose: () => void;
  /** Render inline as a settings pane (no popover chrome, no outside-click). */
  embedded?: boolean;
  /** Global notes layout, and its setter. */
  viewMode: 'auto' | 'list' | 'grid';
  onViewModeChange: (mode: 'auto' | 'list' | 'grid') => void;
  /** Default editor mode for note bodies, and its setter. */
  editorMode: 'formatted' | 'markdown';
  onEditorModeChange: (mode: 'formatted' | 'markdown') => void;
  /** The Format bar tab's board. Without it the tab is not shown. */
  formatBar?: FormatBarBoardProps;
  /** The synced settings the panes show and change, each as its value and
   *  its setter (`settingsBinder` in userSettings.ts): `lineSpacing` (the gap
   *  between two paragraphs), `nestedNumbers` (how a numbered list inside a
   *  numbered list counts, #689), `startView` (the view a cold start opens on,
   *  docs/internal/specs/start-view.md), `sinkCheckedTasks` (a ticked task
   *  moves below the open ones, in the editor and in Tasks), `taskConfetti`,
   *  `typedSymbols`, `linkSuggestions`, `confirmTrash`, `confirmArchive` and
   *  `spaces` (Personal and Work, docs/internal/specs/spaces.md). */
  bind: BindSetting;
  /** Views switched off in the sidebar, and item types switched out of the
   *  All list. Both also live behind the rail's own two icons - this is the
   *  same field shown twice, like View. Spec: docs/internal/specs/sidebar-views.md */
  hiddenViews: View[];
  hiddenInAll: View[];
  archivedInAll: boolean;
  onToggleHidden: (field: 'hiddenViews' | 'hiddenInAll', key: View) => void;
  /** The order of the sidebar rows (GitHub #621); [] is the stock order. */
  onViewOrderChange: (order: View[]) => void;
  /** How a note shows its folder, tag or own color: a background, an accent
   *  on its icon, or off. The same control the look picker shows.
   *  Spec: docs/internal/specs/note-color-style.md (section 3) */
  noteColors: NoteColorChoice;
  onNoteColorsChange: (next: NoteColorChoice) => void;
  /** Lists only: which of its two tabs opens. */
  initialTab?: string;
  /** Embedded only: which Settings entry this is. Design is the look,
   *  Editor is writing, Format bar is its board, Lists is finding things. */
  pane?: AppearancePane;
  /** Popover only: open Settings on one of the three panes, and on one row of
   *  it when `row` names a settings search id ("All themes" lands on the
   *  themes). */
  onOpenAll?: (pane: AppearancePane, row?: string) => void;
  /** Opens Settings > Plugins (the Smart connections link row). */
  onOpenPlugins?: () => void;
  /** Settings > Tasks > Ninja's door to Settings > Hotkeys > Ninja (all Ninja actions). */
  onOpenNinjaActions?: () => void;
  /** The color themes a person made, from the settings blob.
   *  Spec: docs/contrib/color-themes.md (section 6) */
  customThemes: CustomThemes;
  /** User-uploaded custom sidebar icons keyed by theme id. */
  themeIcons?: CustomIcons;
  /** Embedded pane only: save or delete a custom theme. */
  onCustomThemesChange?: (update: (prev: CustomThemes) => CustomThemes) => void;
  /** Embedded pane only: delete a custom theme's icon when the theme is deleted. */
  onThemeIconsChange?: (update: (prev: CustomIcons) => CustomIcons) => void;
  /** Embedded pane only: open the theme builder, empty, on a theme, or on a
   *  copy of one. */
  onOpenThemeBuilder?: (target: ThemeBuilderTarget) => void;
};

/** Translation key per text size. Keeps the order in TEXT_SIZES. */
const TEXT_SIZE_LABEL: Record<TextSize, string> = {
  xs: 'appearance.textSizeSmallest',
  sm: 'appearance.textSizeSmall',
  md: 'appearance.textSizeDefault',
  lg: 'appearance.textSizeLarge',
  xl: 'appearance.textSizeLargest',
};

/** Translation key per line spacing. Keeps the order in LINE_SPACINGS. */
const LINE_SPACING_LABEL: Record<LineSpacing, string> = {
  tight: 'appearance.lineSpacingTight',
  compact: 'appearance.lineSpacingCompact',
  normal: 'appearance.lineSpacingNormal',
};

/** Translation key per icon weight. Keeps the order in ICON_WEIGHTS. */
const ICON_WEIGHT_LABEL: Record<IconWeight, string> = {
  thin: 'appearance.iconWeightThin',
  light: 'appearance.iconWeightLight',
  regular: 'appearance.iconWeightRegular',
  bold: 'appearance.iconWeightBold',
};

/** Translation key per content width. Keeps the order in CONTENT_WIDTHS. */
const CONTENT_WIDTH_LABEL: Record<ContentWidth, string> = {
  default: 'appearance.contentWidthDefault',
  wide: 'appearance.contentWidthWide',
  full: 'appearance.contentWidthFull',
};

/** Glyph size per text size. The control shows a scaled "A" per option -
    the "A" is a size preview, not copy; the translated size word stays as
    the option's aria-label and title. */
const TEXT_SIZE_GLYPH: Record<TextSize, string> = {
  xs: 'text-[9px]', // type-scale: exempt (a size sample)
  sm: 'text-[11px]', // type-scale: exempt (a size sample)
  md: 'text-[13px]', // type-scale: exempt (a size sample)
  lg: 'text-[15px]', // type-scale: exempt (a size sample)
  xl: 'text-[17px]', // type-scale: exempt (a size sample)
};

/** A glyph welded to the word it labels, for a heading that names a column.
    Trans clones this and replaces only the children, so `icon` survives. */
/**
 * The rows of the Sidebar and All table: a handle that drags the row to a new
 * place (GitHub #621) and opens Move up and Move down on a click, for the
 * keyboard and a finger, then the two checkboxes.
 * Spec: docs/internal/specs/sidebar-views.md (section 9)
 */
function SidebarViewsBody({ hiddenViews, hiddenInAll, archivedInAll, onToggleHidden, onViewOrderChange }: {
  hiddenViews: View[];
  hiddenInAll: View[];
  archivedInAll: boolean;
  onToggleHidden: (field: 'hiddenViews' | 'hiddenInAll', key: View) => void;
  onViewOrderChange: (order: View[]) => void;
}) {
  const { t } = useTranslation(['settings', 'editor']);
  const { t: tShell } = useTranslation('shell');
  const rows = sidebarViewRows(tShell);
  // Home keeps its place at the top (orderViews pins it): it draws its
  // switch but no grip, and nothing drops above it.
  // Spec: docs/internal/specs/dashboard.md (section 2)
  const keys: View[] = rows.map((r) => r.key).filter((k) => k !== 'dashboard');
  const body = useRef<HTMLTableSectionElement>(null);
  const menu = useContextMenu();
  type Slot = { overId: View; place: 'before' | 'after' };
  const orderFor = (id: string, slot: Slot): View[] => {
    const rest = keys.filter((k) => k !== id);
    const at = rest.indexOf(slot.overId) + (slot.place === 'after' ? 1 : 0);
    return moveView(keys, id as View, at);
  };
  const same = (a: View[]) => a.every((k, i) => k === keys[i]);
  const { drag, pressProps, endedDrag } = usePointerReorder<Slot>({
    resolve: (id, x, y) => {
      const el = nearestRow(body.current, x, y);
      const overId = el?.dataset.reorderId as View | undefined;
      if (!el || !overId || overId === id || overId === 'dashboard') return null;
      const slot = { overId, place: halfOf(el, x, y) };
      // A spot that leaves the order as it is draws no line.
      return same(orderFor(id, slot)) ? null : slot;
    },
    targetKey: (s) => `${s.overId}:${s.place}`,
    onDrop: (id, slot) => onViewOrderChange(orderFor(id, slot)),
  });

  function openMoveMenu(e: MouseEvent<HTMLButtonElement>, key: View) {
    if (endedDrag()) return;
    const at = keys.indexOf(key);
    const box = e.currentTarget.getBoundingClientRect();
    menu.open(
      { clientX: box.left, clientY: box.bottom + 4, preventDefault: () => e.preventDefault(), stopPropagation: () => e.stopPropagation() },
      [
        { label: t('editor:formatBar.moveUp'), icon: <ArrowUp />, disabled: at === 0, onSelect: () => onViewOrderChange(moveView(keys, key, at - 1)) },
        { label: t('editor:formatBar.moveDown'), icon: <ArrowDown />, disabled: at === keys.length - 1, onSelect: () => onViewOrderChange(moveView(keys, key, at + 1)) },
      ],
      e.detail === 0,
    );
  }

  return (
    <tbody ref={body}>
      {rows.map((r) => {
        const inAll = allViewRows(tShell).some((a) => a.key === r.key);
        const target = drag?.target?.overId === r.key ? drag.target : null;
        const pinned = r.key === 'dashboard';
        return (
          <tr key={r.key} data-reorder-id={r.key} {...(pinned ? {} : pressProps(r.key))} className={`relative border-t border-divider select-none ${drag?.id === r.key ? DRAG_SOURCE : ''}`}>
            <td className="py-1.5">
              {target && <DropLine edge={target.place === 'before' ? 'top' : 'bottom'} />}
              <span className="flex items-center gap-2">
                {pinned ? <span className="-ms-1 w-5 h-7 shrink-0" aria-hidden="true" /> : <button
                  type="button"
                  data-no-drag
                  {...pressProps(r.key, { grip: true })}
                  onClick={(e) => openMoveMenu(e, r.key)}
                  aria-label={t('editor:formatBar.optionsFor', { item: r.label })}
                  className="-ms-1 inline-flex items-center justify-center w-5 h-7 shrink-0 cursor-grab active:cursor-grabbing text-pn-muted hover:text-accent transition"
                >
                  <DotsSixVertical aria-hidden="true" />
                </button>}
                <r.icon size={16} className="text-accent shrink-0" aria-hidden="true" />
                {r.label}
              </span>
            </td>
            <td className="text-center py-1.5">
              <button
                type="button"
                role="checkbox"
                data-no-drag
                aria-checked={!hiddenViews.includes(r.key)}
                aria-label={`${t('settings:appearance.custom.seed.sidebar')}: ${r.label}`}
                onClick={() => onToggleHidden('hiddenViews', r.key)}
                className="inline-flex items-center justify-center p-1"
              >
                <ViewCheckBox checked={!hiddenViews.includes(r.key)} />
              </button>
            </td>
            <td className="text-center py-1.5">
              {inAll ? (
                <button
                  type="button"
                  role="checkbox"
                  data-no-drag
                  aria-checked={isShownInAll({ hiddenInAll, archivedInAll }, r.key)}
                  aria-label={`${t('shell:tagsRail.allItems')}: ${r.label}`}
                  onClick={() => onToggleHidden('hiddenInAll', r.key)}
                  className="inline-flex items-center justify-center p-1"
                >
                  <ViewCheckBox checked={isShownInAll({ hiddenInAll, archivedInAll }, r.key)} />
                </button>
              ) : (
                <span className={SETTINGS_HELP} aria-hidden="true">-</span>
              )}
            </td>
          </tr>
        );
      })}
      {menu.state && (
        <tr hidden>
          <td>
            <ContextMenu state={menu.state} onClose={menu.close} />
          </td>
        </tr>
      )}
    </tbody>
  );
}

/**
 * A font from this device for the chosen note font (#716): the second line
 * of the Note font group. The button reads like the pane's selects and
 * shows the font in itself; it opens a Popover picker with a search field
 * over the fonts this device draws, each row set in its own font. A name
 * the list does not hold can still be used from the search ("Use ..."),
 * for a font the measure cannot see. Chrome and Edge can list every
 * installed font after the reader allows it. The line under the label
 * warns when the chosen name is not a font this device draws.
 */
function CustomFontField({ font, name, onChange, className }: { font: NoteFont; name: string; onChange: (name: string) => void; className: string }) {
  const { t } = useTranslation(['settings', 'editor']);
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [all, setAll] = useState<string[] | null>(null);
  const [asking, setAsking] = useState(false);
  const anchor = useRef<HTMLSpanElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const fontLabel = t(`editor:font.families.${font}`);
  const fonts = useMemo(() => all ?? installedCandidates(font), [all, font]);
  const shown = useMemo(() => {
    const match = textMatcher(query.trim());
    return query.trim() ? fonts.filter((f) => match(f)) : fonts;
  }, [fonts, query]);
  const typed = cleanFontName(query);
  const offerTyped = typed !== '' && !fonts.some((f) => f.toLowerCase() === typed.toLowerCase());
  const missing = name !== '' && !fontInstalled(name);
  useEffect(() => {
    if (open) searchRef.current?.focus();
  }, [open]);
  const pick = (next: string) => {
    onChange(next);
    setOpen(false);
    setQuery('');
  };
  const option = (value: string, label: ReactNode, family: string) => (
    <button
      key={value || 'default'}
      type="button"
      role="option"
      aria-selected={value === name}
      onClick={() => pick(value)}
      className={`w-full flex items-center gap-2 rounded-md px-2 py-1.5 text-start text-body ${value === name ? 'bg-accent/10 text-accent-strong' : 'text-pn hover:bg-pn/5'}`}
    >
      <span className="min-w-0 flex-1 truncate" style={{ fontFamily: family }}>{label}</span>
      {value === name && <Check className="shrink-0" aria-hidden="true" />}
    </button>
  );
  return (
    <div className={className}>
      <div className="min-w-0">
        <p className="text-body text-pn">{t('appearance.noteFontCustomLabel', { font: fontLabel })}</p>
        <p className={`${SETTINGS_HELP} mt-0.5`} aria-live="polite">
          {missing ? t('appearance.noteFontCustomMissing', { font: fontLabel }) : t('appearance.noteFontCustomHint')}
        </p>
      </div>
      <span ref={anchor} className="inline-flex min-w-0">
        <button
          type="button"
          aria-haspopup="listbox"
          aria-expanded={open}
          onClick={() => setOpen((o) => !o)}
          className={`${SETTINGS_SELECT} inline-flex w-full lg:w-56 items-center justify-between gap-2 text-start`}
        >
          <span className="min-w-0 truncate" style={{ fontFamily: noteFontStack(font, name ? { [font]: name } : {}) }}>
            {name || t('appearance.contentWidthDefault')}
          </span>
          <CaretDown className="shrink-0 text-pn-muted" aria-hidden="true" />
        </button>
      </span>
      <Popover open={open} anchorRef={anchor} onClose={() => { setOpen(false); setQuery(''); }} align="end" className="w-72">
        <ListSearchInput
          value={query}
          onChange={setQuery}
          inputRef={searchRef}
          placeholder={t('appearance.noteFontCustomSearch')}
          onKeyDown={(e) => {
            // The field reports its text after a short pause, so Enter reads
            // the text itself: a fast Enter must not see an empty search.
            const now = cleanFontName(e.currentTarget.value);
            if (e.key !== 'Enter' || !now) return;
            e.preventDefault();
            const match = textMatcher(now);
            // The exact name, else the first font that matches, else the
            // name as typed.
            pick(fonts.find((f) => f.toLowerCase() === now.toLowerCase()) ?? fonts.find((f) => match(f)) ?? now);
          }}
        />
        <div role="listbox" aria-label={t('appearance.noteFontCustomLabel', { font: fontLabel })} className="mt-1 max-h-48 overflow-y-auto">
          {!query.trim() && option('', t('appearance.contentWidthDefault'), noteFontStack(font, {}))}
          {shown.map((f) => option(f, f, noteFontStack(font, { [font]: f })))}
          {offerTyped && option(typed, t('appearance.noteFontCustomUse', { font: typed }), noteFontStack(font, { [font]: typed }))}
        </div>
        {/* What the list is, and the way to a font it does not show. The
            help link is the one place the full story lives (#716). */}
        <div className="mt-2 border-t border-divider px-2 pt-2">
          <p className={SETTINGS_HELP}>{t('appearance.noteFontCustomListHint')}</p>
          {canListAllFonts() && all === null && (
            <Button
              icon={<ListMagnifyingGlass aria-hidden="true" />}
              disabled={asking}
              onClick={() => {
                setAsking(true);
                void allLocalFonts().then((list) => {
                  setAsking(false);
                  if (list.length) setAll(list);
                });
              }}
              className="mt-2 w-full justify-center"
            >
              {t('appearance.noteFontCustomShowAll')}
            </Button>
          )}
          <HelpChip surface="noteFont" className="mt-2 mb-1" />
        </div>
      </Popover>
    </div>
  );
}

function IconWord({ icon: Glyph, children }: { icon: Icon; children?: ReactNode }) {
  return (
    <span className="inline-flex items-center gap-1.5">
      <Glyph className="text-accent shrink-0" aria-hidden="true" />
      {children}
    </span>
  );
}

export type AppearancePane = 'design' | 'editor' | 'tasks' | 'formatBar' | 'lists';

/**
 * Editor > Behavior keeps one line for Smart connections once it lives in
 * Settings > Plugins: the title, its state in a word, and "Manage in Plugins".
 * Spec: docs/internal/plans/plugins.md (section 5, Editor > Behavior)
 */
function SmartConnectionsLink({ isPro, onOpen }: { isPro: boolean; onOpen?: () => void }) {
  const { t } = useTranslation('settings');
  const on = useMeaningState().status === 'on';
  return (
    <div data-setting="appearance.smartConnectionsLink" className="pb-3 flex flex-wrap items-center justify-between gap-x-5 gap-y-2">
      <span className={ROW_TITLE}>
        <Sparkle className="text-accent" aria-hidden="true" />
        {t('onDeviceAi.title')}
        {!isPro && <ProMark />}
        <span className={`${SETTINGS_HELP} font-normal`}>{t(on ? 'appearance.spellCheckOn' : 'appearance.spellCheckOff')}</span>
      </span>
      {onOpen && <Button action="open" variant="secondary" onClick={onOpen}>{t('plugins.manage')}</Button>}
    </div>
  );
}

export function AppearanceSheet({ isPro, onOpenUpgrade, onClose, embedded = false, viewMode, onViewModeChange, editorMode, onEditorModeChange, formatBar, bind, hiddenViews, hiddenInAll, archivedInAll, onToggleHidden, onViewOrderChange, noteColors, onNoteColorsChange, initialTab, pane = 'design', onOpenAll, onOpenPlugins, onOpenNinjaActions, customThemes, themeIcons, onCustomThemesChange, onThemeIconsChange, onOpenThemeBuilder }: Props) {
  const { value: lineSpacing, onChange: onLineSpacingChange } = bind('lineSpacing');
  const { value: nestedNumbers, onChange: onNestedNumbersChange } = bind('nestedNumbers');
  const { value: pageNumbers, onChange: onPageNumbersChange } = bind('pageNumbers');
  const { value: startView, onChange: onStartViewChange } = bind('startView');
  const { value: sinkCheckedTasks, onChange: onSinkCheckedTasksChange } = bind('sinkCheckedTasks');
  const { value: groupCheckedTasks, onChange: onGroupCheckedTasksChange } = bind('groupCheckedTasks');
  const { value: taskConfetti, onChange: onTaskConfettiChange } = bind('taskConfetti');
  const { value: taskCheckboxEffects, onChange: onTaskCheckboxEffectsChange } = bind('taskCheckboxEffects');
  const { value: checkedTaskStyle, onChange: onCheckedTaskStyleChange } = bind('checkedTaskStyle');
  const { value: typedSymbols, onChange: onTypedSymbolsChange } = bind('typedSymbols');
  const { value: linkSuggestions, onChange: onLinkSuggestionsChange } = bind('linkSuggestions');
  const { value: confirmTrash, onChange: onConfirmTrashChange } = bind('confirmTrash');
  const { value: confirmArchive, onChange: onConfirmArchiveChange } = bind('confirmArchive');
  const { value: spaces, onChange: onSpacesChange } = bind('spaces');
  const { t } = useTranslation('settings');
  // The table's row labels are the sidebar's own strings, so the pane and the
  // rail can never disagree in any language.
  const { t: tShell } = useTranslation('shell');
  // Which part of the embedded pane shows: Themes is the palette pair and the
  // mode, Text and layout (id `style`) is how text and panes are set, Lists
  // is what the lists hold. The footer popover has no tab strip - it renders
  // a subset of the first two. Spec: docs/internal/design/ui-patterns.md section 36

  const [startMenuOpen, setStartMenuOpen] = useState(false);
  // Lists has two tabs: General, and the Sidebar and All table.
  const [listsTab, setListsTab] = usePaneTab<'general' | 'sidebar'>('lists', initialTab === 'sidebar' ? 'sidebar' : 'general');
  // Editor has two tabs: Display (how a note looks) and Behavior (what the
  // editor does). Tasks has two tabs: Checkboxes (behavior + special effects)
  // and Ninja (shared live quick-add & syntax guide).
  const [editorTab, setEditorTab] = usePaneTab<'display' | 'behavior'>(
    'editor',
    initialTab === 'behavior' ? 'behavior' : 'display',
  );
  const [tasksTab, setTasksTab] = usePaneTab<'checkboxes' | 'ninja'>(
    'tasks',
    initialTab === 'ninja' ? 'ninja' : 'checkboxes',
  );
  // The Toolbar pane's two bars: the note editor's and the drawing canvas's.
  // A gear names its side (toolbarSettingsTab.ts); it wins over the side
  // the window remembers, so each gear lands on its own bar.
  const [gearTab] = useState(readToolbarTab);
  const [barTab, setBarTab] = usePaneTab<'typing' | 'drawing'>('formatBar', gearTab ?? (initialTab === 'drawing' ? 'drawing' : 'typing'));
  useEffect(() => {
    if (!gearTab) return;
    setBarTab(gearTab);
    clearToolbarTab();
  }, [gearTab, setBarTab]);
  // The example starts closed: the pane already runs a long column of rows,
  // and a sample that is always open makes one group several times the height
  // of every other for a reader who never asked to see it. The first click on
  // either control above it opens it, because that click is the moment the
  // reader is asking what the option does.
  const [spacingExampleOpen, setSpacingExampleOpen] = useState(false);
  // The Note colors example, closed until asked for, like the one above; a
  // click on an option opens it.
  const [noteExampleOpen, setNoteExampleOpen] = useState(false);
  // The Nested numbers example, the same way.
  const [numbersExampleOpen, setNumbersExampleOpen] = useState(false);
  // The popover renders no example, so nothing there should arm one: the note
  // is still on screen behind it and is the better demonstration.
  const revealExample = () => {
    if (embedded) setSpacingExampleOpen(true);
  };
  const startBtnRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  // The popover opens above the Design button that opened it. Both footers
  // carry one and CSS hides the other, so the one with a box is the one on
  // screen. At the end of the desktop footer it lines up with the button's
  // end edge; at the start of the phone bar it centres on the screen, which
  // on a phone is nearly the full width anyway. A popover opened without a
  // button (a shortcut) falls back to the footer's end corner.
  const [trigger] = useState(() => (embedded ? null
    : [...document.querySelectorAll<HTMLElement>('[data-appearance-trigger]')].find((el) => el.getClientRects().length > 0) ?? null));
  const triggerRef = useRef(trigger);
  const triggerRect = trigger?.getBoundingClientRect();
  const centred = !!triggerRect && triggerRect.left + triggerRect.width / 2 < window.innerWidth / 2;
  const popPos = usePopoverPosition(!!trigger, triggerRef, panelRef, { gap: 8, align: 'end', shrink: true });
  const { theme, themeMode, setThemeMode, colorTheme, lightTheme, darkTheme, themeSpace, revision, setColorTheme, pickTheme, previewColor, textSize, setTextSize, contentWidth, setContentWidth, favicons, setFavicons, themeIconsEnabled, setThemeIconsEnabled, iconWeight, setIconWeight, invisibles, setInvisibles, copyFormat, setCopyFormat, pasteFormat, setPasteFormat, linkModifier, setLinkModifier, openReadOnly, setOpenReadOnly, noteFont, setNoteFont, customFonts, setCustomFont } = useTheme();
  const spacesOn = spaces && proUnlocked(isPro);
  // Which space card is selected in Settings > Design (#948). Starts on the
  // open space when it already has its own theme, else All so single-theme
  // users change the whole app without touching the cards.
  const [editingSpace, setEditingSpace] = useState<SpaceView>(() => (hasSpaceThemeOverride(themeSpace) ? themeSpace : 'all'));
  const prevThemeSpaceRef = useRef(themeSpace);
  useEffect(() => {
    if (prevThemeSpaceRef.current === themeSpace) return;
    prevThemeSpaceRef.current = themeSpace;
    setEditingSpace(hasSpaceThemeOverride(themeSpace) ? themeSpace : 'all');
  }, [themeSpace]);
  useLayoutEffect(() => {
    if (!embedded || pane !== 'design' || !spacesOn) {
      previewThemeSpace(null);
      return;
    }
    previewThemeSpace(editingSpace);
    return () => previewThemeSpace(null);
  }, [embedded, pane, spacesOn, editingSpace]);
  const lineNumbers = useLineNumbersPref();
  const seasonalEffectEnabled = useSeasonalEffectEnabled();
  const seasonalPromo = activeSeasonalPromo();
  const activeSeasonalEffect = seasonalEffectForChoice(theme === 'dark' ? darkTheme : lightTheme);
  // Its own store rather than an axis of useTheme(): a level is handed to the
  // webview under the page, not to a CSS variable on <html>, and keeping it
  // out of theme.ts keeps that module free of a native import on the boot
  // path. Spec: docs/internal/design-decisions.md (app zoom)
  const [openItemsInTabs, setOpenItemsInTabs] = useOpenItemsInTabs();
  const [reopenLastOpen, setReopenLastOpen] = useReopenLastOpen();
  const exampleFavicon = faviconUrl('google.com');

  // The public demo unlocks every palette so visitors can try them for
  // real (they persist, no revert). The rocket badge on each card still
  // keys off isPro, so the themes stay labelled as Pro.
  const themesUnlocked = proUnlocked(isPro);

  // Remember the pair when the sheet opened so we can revert previews.
  const savedThemesRef = useRef<Record<Theme, ThemeChoice>>({ light: lightTheme, dark: darkTheme });

  // The live pair for the unmount cleanup below (avoids a stale closure).
  const liveThemesRef = useRef<Record<Theme, ThemeChoice>>({ light: lightTheme, dark: darkTheme });
  liveThemesRef.current = { light: lightTheme, dark: darkTheme };

  // Put back any slot that shows a Pro palette a free user only previewed.
  function revertPreviews(live: Record<Theme, ThemeChoice>) {
    if (themesUnlocked) return;
    for (const mode of ['light', 'dark'] as const) {
      if (!isFreeTheme(live[mode])) setColorTheme(mode, savedThemesRef.current[mode]);
    }
  }

  // True while handing off to the upgrade modal - the modal owns the
  // revert then (NotesView reverts on upgrade-modal close).
  const upgradeHandoffRef = useRef(false);

  // Revert un-persisted pro previews on unmount. The embedded settings
  // pane never reaches handleClose (no escape/outside-click/X), so
  // closing Settings or switching panes would otherwise leave a free
  // user on a pro theme for the rest of the session.
  useEffect(() => {
    return () => {
      peekThemeMode(null);
      if (upgradeHandoffRef.current) return;
      revertPreviews(liveThemesRef.current);
    };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEscapeToClose(() => handleClose(), !embedded);

  // Close on click outside. A press on the footer button that opened the
  // popover is left to that button, which toggles it: closing here as well
  // would let the same click open it again.
  useEffect(() => {
    if (embedded) return;
    function onClick(e: PointerEvent) {
      const target = e.target as Element;
      if (target.closest?.('[data-appearance-trigger]')) return;
      if (panelRef.current && !panelRef.current.contains(target)) {
        handleClose();
      }
    }
    const id = setTimeout(() => document.addEventListener('pointerdown', onClick), 50);
    return () => { clearTimeout(id); document.removeEventListener('pointerdown', onClick); };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function handleClose() {
    // If the user isn't pro and previewed a pro theme, revert to what
    // they had when the sheet opened (which must be a free theme).
    peekThemeMode(null);
    revertPreviews({ light: lightTheme, dark: darkTheme });
    onClose();
  }

  // A free user previewing a Pro palette in either slot.
  const previewing = !themesUnlocked && (!isFreeTheme(lightTheme) || !isFreeTheme(darkTheme));

  // The card menus and the paste field. The team and custom cards
  // themselves are ExtraThemeCards, a lazy chunk.
  const themeMenu = useContextMenu();
  // The themes marked for the quick menu, and the "..." row that marks one.
  const quickMarks = useQuickThemeMarks();
  // A fourth star pushes the oldest out; the pane says which, with Undo.
  const [droppedFav, setDroppedFav] = useState<{ mode: Theme; name: string; before: ThemeChoice[] } | null>(null);
  const starTheme = (mode: Theme, choice: ThemeChoice) => {
    const { dropped, before } = toggleQuickTheme(mode, choice);
    if (!dropped) {
      setDroppedFav(null);
      return;
    }
    // A custom theme's name is in the card chunk, loaded with the cards.
    const id = customIdOf(dropped);
    if (!id) {
      setDroppedFav({ mode, name: THEME_DISPLAY_NAME[dropped as ColorTheme], before });
      return;
    }
    void import('./customThemeUI').then((m) => setDroppedFav({ mode, name: m.themeNameOf(id, customThemes) ?? '', before }));
  };
  const [pasteOpen, setPasteOpen] = useState(false);
  // The gallery's search by name, and the galleries that show every theme.
  // Per visit.
  const [themeQuery, setThemeQuery] = useState('');
  const themeNeedle = themeQuery.trim();
  const themeMatch = useMemo(() => (themeNeedle ? textMatcher(themeNeedle) : null), [themeNeedle]);
  const [allShown, setAllShown] = useState<Record<Theme, boolean>>({ light: false, dark: false });
  const [copiedName, setCopiedName] = useState<string | null>(null);
  // The built-in palettes' codes, for their card menus: off the boot path like
  // the rest of the theme code, and here long before a menu can open. Loaded
  // ahead, not on the click, because a clipboard write after a wait loses the
  // click that allowed it.
  const [builtinCodes, setBuiltinCodes] = useState<typeof BUILTIN_THEME_CODES | null>(null);
  useEffect(() => {
    void import('./builtinThemeCodes').then((m) => setBuiltinCodes(m.BUILTIN_THEME_CODES));
  }, []);

  // The mode only picks which slot is painted; the pair stays as it is.
  function handleModeClick(target: ThemeMode) {
    if (embedded && spacesOn) {
      if (target === themeMode && (editingSpace === 'all' || hasSpaceModeOverride(editingSpace))) return;
      setThemeMode(target, editingSpace);
      return;
    }
    if (target === themeMode) return;
    setThemeMode(target);
  }

  function handleThemeClick(mode: Theme, t: ThemeChoice, snapshot?: CustomSnapshot) {
    // A click always shows the pick. A kept pick moves the screen to its
    // mode for good, Auto included (pickTheme); a free account's preview of
    // a Pro theme only peeks, so a preview never changes the stored mode.
    const keeps = themesUnlocked || isFreeTheme(t);
    if (keeps) {
      pickTheme(mode, snapshot ?? t, embedded && spacesOn ? editingSpace : undefined);
      savedThemesRef.current = { ...savedThemesRef.current, [mode]: t };
      return;
    }

    // Free user clicked a pro theme: preview visually (no localStorage
    // write) so the user sees it live but it won't survive a reload.
    if (mode !== theme) peekThemeMode(mode);
    if (snapshot) previewCustomTheme(mode, snapshot);
    else previewColor(mode, t);
  }

  function handleSeasonalPick(mode: Theme, id: string) {
    void import('./customThemeUI').then(({ teamThemeSnapshotById }) => {
      const snap = teamThemeSnapshotById(id);
      if (snap) handleThemeClick(mode, customChoice(id), snap);
    });
  }

  /** "<name> copy", shortened so that it still fits a theme name. */
  function copyName(name: string): string {
    let base = [...name];
    for (;;) {
      const out = t('appearance.custom.copyName', { name: base.join('').trimEnd() });
      if ([...out].length <= 32 || base.length <= 1) return out;
      base = base.slice(0, -1);
    }
  }

  function showCopied(name: string) {
    setCopiedName(name);
    window.setTimeout(() => setCopiedName(null), 2500);
  }

  const openBuilderForSpace = onOpenThemeBuilder
    ? (target: ThemeBuilderTarget) => onOpenThemeBuilder(embedded && spacesOn ? { ...target, space: editingSpace } : target)
    : undefined;

  /** A built-in palette's menu, read from its exact code. */
  function openBuiltinMenu(e: MouseEvent<HTMLButtonElement>, mode: Theme, ct: ColorTheme) {
    const code = builtinCodes?.[mode][ct];
    if (!code) return;
    const name = THEME_DISPLAY_NAME[ct];
    openCardMenu(e, [
      {
        label: t('shell:contextMenu.duplicate'),
        icon: <PencilSimple />,
        onSelect: () => openBuilderForSpace?.({ code, name: copyName(name) }),
      },
      {
        label: t('appearance.custom.copyCode'),
        icon: <Copy />,
        onSelect: () => void navigator.clipboard?.writeText(code).then(() => showCopied(name)),
      },
    ]);
  }

  /** A card's "..." menu opens beside its button, toward the card's start,
   *  with its top at the button's top, never under the pointer. */
  function openCardMenu(e: MouseEvent<HTMLButtonElement>, items: ContextMenuItem[]) {
    const r = e.currentTarget.getBoundingClientRect();
    const rtl = document.documentElement.dir === 'rtl';
    const at = { clientX: rtl ? r.right + 4 : r.left - 4, clientY: r.top, preventDefault: () => e.preventDefault(), stopPropagation: () => e.stopPropagation() };
    themeMenu.open(at, items, false, undefined, true);
  }

  const galleryCtx: ThemeGalleryCtx = {
    customThemes,
    themeIcons,
    isPro,
    canSave: themesUnlocked,
    lightTheme,
    darkTheme,
    painted: theme,
    pick: handleThemeClick,
    openMenu: openCardMenu,
    copyName,
    onCopied: showCopied,
    setColorTheme,
    openUpgrade: () => { upgradeHandoffRef.current = true; onOpenUpgrade(); },
    quickMarks,
    star: starTheme,
    onChange: onCustomThemesChange,
    onThemeIconsChange,
    openBuilder: openBuilderForSpace,
  };

  // One theme card: a three-stripe swatch (sidebar, accent, text) over the
  // name, with the Pro mark on a locked palette. The pane and the popover
  // share it; `compact` is the popover's four-in-a-row size.
  function themeCard(mode: Theme, ct: ColorTheme, active: boolean, compact: boolean) {
    // Badge only - keyed off isPro, not themesUnlocked, so the demo still
    // shows which palettes are Pro while using them.
    const locked = !isPro && !FREE_THEMES.has(ct);
    const name = THEME_DISPLAY_NAME[ct];
    const showActions = !compact && !!onOpenThemeBuilder;
    return (
      <ThemeSwatchCard
        key={`${mode}-${ct}`}
        name={name}
        colors={themeSwatch(ct, mode === 'dark')}
        active={active}
        compact={compact}
        pro={locked}
        proLabel={t('appearance.custom.proTheme')}
        quick={!compact && !onOpenThemeBuilder && quickMarks[mode].includes(ct)}
        quickLabel={t('appearance.quickMenuMarked')}
        onClick={() => handleThemeClick(mode, ct)}
        actions={
          showActions ? (
            <>
              <QuickStarButton
                name={name}
                marked={quickMarks[mode].includes(ct)}
                onToggle={() => starTheme(mode, ct)}
              />
              <CardMenuButton name={name} onClick={(e) => openBuiltinMenu(e, mode, ct)} />
            </>
          ) : undefined
        }
      />
    );
  }

  const unlockNudge = previewing && (
    <button
      type="button"
      onClick={() => { upgradeHandoffRef.current = true; onOpenUpgrade(); }}
      className="mt-3 w-full flex items-center justify-center gap-1 text-meta font-medium text-accent hover:underline transition"
    >
      <IconUpgrade size={12} /> {t('appearance.unlockThemes')}
    </button>
  );

  // Each pane, and each Editor tab, resets exactly the rows it shows. The
  // device axes go back through their own setters; the synced ones go
  // through the same callbacks their rows use, so the defaults are read from
  // the settings blob's own and never copied.
  function resetDisplay() {
    const d = defaultSettings();
    resetStyleAxes();
    onLineSpacingChange(d.lineSpacing);
    onNestedNumbersChange(d.nestedNumbers);
    onPageNumbersChange(d.pageNumbers);
    onEditorModeChange(d.editorMode);
  }

  function resetBehavior() {
    const d = defaultSettings();
    setCopyFormat('markdown');
    setPasteFormat('formatted');
    setLinkModifier(false);
    setOpenReadOnly(false);
    onTypedSymbolsChange(d.typedSymbols);
    onLinkSuggestionsChange(d.linkSuggestions);
    onConfirmTrashChange(d.confirmTrash);
    onConfirmArchiveChange(d.confirmArchive);
    writeAutoLocation('note', false);
    writeAutoLocation('journal', false);
  }

  function resetCheckboxes() {
    const d = defaultSettings();
    onSinkCheckedTasksChange(d.sinkCheckedTasks);
    onGroupCheckedTasksChange(d.groupCheckedTasks);
    onTaskConfettiChange(d.taskConfetti);
    onTaskCheckboxEffectsChange(d.taskCheckboxEffects);
    onCheckedTaskStyleChange(d.checkedTaskStyle);
  }

  function resetThemes() {
    const d = defaultSettings();
    resetThemeAxes();
    setEditingSpace('all');
    if (appSizeSupported()) applyAppZoom(DEFAULT_APP_ZOOM);
    onNoteColorsChange(noteColorChoice(d.tintNotes, d.noteColorStyle));
    savedThemesRef.current = { light: 'default', dark: 'default' };
  }

  function resetLists() {
    const d = defaultSettings();
    setFavicons(true);
    onStartViewChange(d.startView);
    onViewModeChange(d.viewMode);
    setOpenItemsInTabs(true);
    setReopenLastOpen(true);
    for (const v of hiddenViews) onToggleHidden('hiddenViews', v);
    for (const v of hiddenInAll) onToggleHidden('hiddenInAll', v);
    if (archivedInAll) onToggleHidden('hiddenInAll', 'archive');
    onViewOrderChange([]);
  }

  const modeButtons = THEME_MODES.map((mode) => (
    <button
      key={mode}
      type="button"
      onClick={() => handleModeClick(mode)}
      aria-pressed={themeMode === mode}
      className={`${settingsSegClass(themeMode === mode, !embedded)} inline-flex items-center justify-center gap-1.5`}
    >
      {mode === 'auto' && <Sparkle />}
      {mode === 'auto'
        ? t('appearance.modeAuto', exemptOpts('settings:appearance.modeAuto'))
        : mode === 'light'
          ? t('appearance.light')
          : t('appearance.dark')}
    </button>
  ));

  // The "A" glyph row. Words live in aria-label/title so the size
  // names stay translated without spending the row's width on them.
  const textSizeButtons = TEXT_SIZES.map((size) => (
    <button
      key={size}
      type="button"
      onClick={() => {
        setTextSize(size);
        revealExample();
      }}
      aria-pressed={textSize === size}
      aria-label={t(TEXT_SIZE_LABEL[size])}
      title={t(TEXT_SIZE_LABEL[size])}
      // A sample of the size, not text: outside the type roles.
      data-type-exempt=""
      className={`${settingsSegClass(textSize === size, !embedded)} ${embedded ? '!px-0 lg:w-9' : '!px-2'} inline-flex items-center justify-center ${TEXT_SIZE_GLYPH[size]}`}
    >
      A
    </button>
  ));

  const iconWeightButtons = ICON_WEIGHTS.map((w) => (
    <button
      key={w}
      type="button"
      onClick={() => setIconWeight(w)}
      aria-pressed={iconWeight === w}
      className={`${settingsSegClass(iconWeight === w, !embedded)} inline-flex items-center justify-center`}
    >
      {t(ICON_WEIGHT_LABEL[w])}
    </button>
  ));

  // Words, not glyphs: unlike the "A" preview above, a width has nothing
  // it can show at button size, so the option carries its own name.
  const contentWidthButtons = CONTENT_WIDTHS.map((w) => (
    <button
      key={w}
      type="button"
      onClick={() => setContentWidth(w)}
      aria-pressed={contentWidth === w}
      className={`${settingsSegClass(contentWidth === w, !embedded)} inline-flex items-center justify-center`}
    >
      {t(CONTENT_WIDTH_LABEL[w])}
    </button>
  ));


  // Two words rather than a preview glyph, for the content-width reason: a
  // gap has nothing it can show at button size. The example block under the
  // row is where the difference is actually visible.
  const lineSpacingButtons = LINE_SPACINGS.map((sp) => (
    <button
      key={sp}
      type="button"
      onClick={() => {
        onLineSpacingChange(sp);
        revealExample();
      }}
      aria-pressed={lineSpacing === sp}
      className={`${settingsSegClass(lineSpacing === sp, !embedded)} inline-flex items-center justify-center`}
    >
      {t(LINE_SPACING_LABEL[sp])}
    </button>
  ));

  const noteColorButtons = NOTE_COLOR_CHOICES.map((c) => (
    <button
      key={c}
      type="button"
      onClick={() => {
        onNoteColorsChange(c);
        if (embedded) setNoteExampleOpen(true);
      }}
      aria-pressed={noteColors === c}
      className={`${settingsSegClass(noteColors === c, !embedded)} inline-flex items-center justify-center`}
    >
      {t(NOTE_COLOR_LABEL[c])}
    </button>
  ));

  // ---- Embedded: compact setting rows ------------------------------------
  // One row per setting: from lg up, label + helper on the left and the
  // control right-aligned; below lg every row stacks instead. Row labels
  // replace section eyebrows here; the footer popover below keeps its own
  // stacked layout because w-80 has no room for a label column.
  // Spec: docs/internal/design/ui-patterns.md section 36 (compact setting rows)
  if (embedded) {
    // Below lg (where the shell is the push stack) every row stacks: label
    // and helper, then the control full-width beneath. Above lg it is one
    // line with the control right-aligned. Stacking ALL of them rather than
    // letting each row wrap when it happens to run out of room is the point:
    // which rows wrapped used to change with the pane width (three of six at
    // 400px, five of six at 341px), so the list read as arbitrary.
    const rowLayout =
      'flex flex-col gap-2 lg:flex-row lg:flex-wrap lg:items-center lg:justify-between lg:gap-x-5 lg:gap-y-2';
    const row = `${rowLayout} py-3`;
    const track = SETTINGS_TRACK;
    // A helper that only EXPLAINS its control (what Auto does, what the two
    // editor modes mean) is desktop-only: the options largely carry it, and
    // at the push-stack width these were what pushed the pane into a scroll.
    // A helper that states a FACT you cannot see from the control (text size
    // and website icons are device-local, icons pass through our proxy)
    // stays at every width - mobile is where those matter most.
    const helpExplain = `${SETTINGS_HELP} mt-0.5 hidden lg:block`;
    // Offered start views, and the one chosen. A view switched off in the
    // table below is not offered, and a stored choice that points at one
    // reads back as All, so the two settings cannot contradict each other.
    const startRows = startViewRows(tShell, hiddenViews);
    const startRow = startRows.find((r) => r.key === resolveStartView(startView, hiddenViews));
    const themeRows = (
      <>
        {/* Per-space look cards (#948): All is the shared default; Personal
            and Work can each hold their own device-local mode and light/dark
            pair. Placed above Mode and Themes so one selection scopes both. */}
        {spacesOn && (
          <div className="py-3 space-y-1.5" data-theme-rev={revision}>
            <div role="group" aria-label={t('appearance.spaceThemeGroup')} className="grid grid-cols-1 sm:grid-cols-3 gap-2">
              {([
                ['all', Stack, tShell('spaces.all')],
                ['personal', SPACE_ICONS.personal, tShell('spaces.personal')],
                ['work', SPACE_ICONS.work, tShell('spaces.work')],
              ] as const).map(([spaceKey, SpaceIcon, spaceLabel]) => {
                const cardMode = spaceThemeMode(spaceKey);
                const lightInfo = spaceThemeInfo(spaceKey, 'light');
                const darkInfo = spaceThemeInfo(spaceKey, 'dark');
                const on = editingSpace === spaceKey;
                const sub = lightInfo.inherited
                  ? t('appearance.spaceThemeFollowsAll')
                  : cardMode === 'auto'
                    ? `${t('appearance.modeAuto', exemptOpts('settings:appearance.modeAuto'))}: ${lightInfo.name} / ${darkInfo.name}`
                    : cardMode === 'light'
                      ? `${t('appearance.light')}: ${lightInfo.name}`
                      : `${t('appearance.dark')}: ${darkInfo.name}`;
                const singleSwatch = cardMode === 'dark' ? darkInfo.swatch : lightInfo.swatch;
                return (
                  <button
                    key={spaceKey}
                    type="button"
                    aria-pressed={on}
                    onClick={() => setEditingSpace(spaceKey)}
                    className={`${SETTINGS_CARD} ${on ? SETTINGS_CARD_ON : SETTINGS_CARD_REST}`}
                  >
                    {cardMode === 'auto' ? (
                      <span className="shrink-0 w-8 h-8 rounded-md border border-divider overflow-hidden grid grid-cols-2" aria-hidden="true">
                        <span className="relative" style={{ backgroundColor: lightInfo.swatch[0] }}>
                          <span className="absolute bottom-0.5 start-0.5 w-1.5 h-1.5 rounded-[2px]" style={{ backgroundColor: lightInfo.swatch[1] }} />
                        </span>
                        <span className="relative border-s border-divider" style={{ backgroundColor: darkInfo.swatch[0] }}>
                          <span className="absolute bottom-0.5 end-0.5 w-1.5 h-1.5 rounded-[2px]" style={{ backgroundColor: darkInfo.swatch[1] }} />
                        </span>
                      </span>
                    ) : (
                      <span
                        className="relative shrink-0 w-8 h-8 rounded-md border border-divider overflow-hidden"
                        style={{ backgroundColor: singleSwatch[0] }}
                        aria-hidden="true"
                      >
                        <span
                          className="absolute bottom-1 start-1 w-2 h-2 rounded-[2px]"
                          style={{ backgroundColor: singleSwatch[1] }}
                        />
                      </span>
                    )}
                    <span className="min-w-0 flex-1">
                      <span className="flex items-center gap-1.5 text-small font-semibold text-pn truncate">
                        <SpaceIcon className="shrink-0 text-accent" aria-hidden="true" />
                        <span className="truncate">{spaceLabel}</span>
                      </span>
                      <span className="block text-meta text-pn-muted truncate" dir="auto">{sub}</span>
                    </span>
                  </button>
                );
              })}
            </div>
            <p className={`${SETTINGS_HELP} flex flex-wrap items-center gap-x-2`}>
              {editingSpace === 'all' ? (
                t('appearance.spaceThemeAllHint')
              ) : hasSpaceThemeOverride(editingSpace) ? (
                <>
                  <span>{t('appearance.spaceThemeCustomHint', { space: tShell(`spaces.${editingSpace}`) })}</span>
                  <button
                    type="button"
                    onClick={() => clearSpaceTheme(editingSpace)}
                    className="font-medium text-accent hover:underline"
                  >
                    {t('appearance.spaceThemeFollowAll')}
                  </button>
                </>
              ) : (
                t('appearance.spaceThemeFollowsHint', { space: tShell(`spaces.${editingSpace}`) })
              )}
            </p>
          </div>
        )}

        {/* Mode - Auto / Light / Dark. Auto follows the OS and re-resolves
            live when it flips (see watchSystemTheme in theme.ts), and it
            switches between the two slots below. */}
        <div data-setting="appearance.mode" className={row}>
          <div className="min-w-0">
            <RowTitle icon={CircleHalf} hint={<DeviceOnlyTip />}>
              {t('appearance.modeTitle')}
              {spacesOn && <Badge tone="info">{tShell(`spaces.${editingSpace}`)}</Badge>}
            </RowTitle>
            <p className={helpExplain}>{t('appearance.modeDesc')}</p>
            {themeMode === 'auto' && theme !== getSystemTheme() && (
              <p className={`${SETTINGS_HELP} mt-1 text-accent-strong`}>
                {theme === 'dark' ? t('appearance.peekDark') : t('appearance.peekLight')}
              </p>
            )}
          </div>
          <div className={track}>{modeButtons}</div>
        </div>

        {/* The pair: one palette per mode, both always shown, so a choice for
            the other mode is made without switching to it. */}
        <div data-setting="appearance.theme" className="py-3 space-y-4">
          {/* The heading carries make and paste: above both sections, because a
              theme made or pasted here can land in either mode. */}
          <div data-setting="appearance.customThemes">
            <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
              <RowTitle icon={Palette} hint={<DeviceOnlyTip />}>
                {t('common:palette.groups.themes')}
                {spacesOn && <Badge tone="info">{tShell(`spaces.${editingSpace}`)}</Badge>}
              </RowTitle>
              {openBuilderForSpace && (
                <div className="flex flex-wrap items-center gap-2 text-body">
                  <Button
                    icon={<Plus aria-hidden="true" />}
                    pro={!isPro}
                    onClick={() => openBuilderForSpace({})}
                  >
                    {t('settings:appearance.custom.builderNew')}
                  </Button>
                  <Button
                    icon={<ClipboardText aria-hidden="true" />}
                    pro={!isPro}
                    aria-expanded={pasteOpen}
                    onClick={() => setPasteOpen((open) => !open)}
                    className={pasteOpen ? '!border-accent !text-pn' : undefined}
                  >
                    {t('appearance.custom.pasteCode')}
                  </Button>
                </div>
              )}
            </div>
            {openBuilderForSpace && (
              <>
                {copiedName && (
                  <p className={`${SETTINGS_HELP} mt-2`} role="status">
                    {t('appearance.custom.copied', { name: copiedName })}
                  </p>
                )}
                {pasteOpen && (
                  <Suspense fallback={null}>
                    <ThemePasteField ctx={galleryCtx} onClose={() => setPasteOpen(false)} />
                  </Suspense>
                )}
                <ContextMenu state={themeMenu.state} onClose={themeMenu.close} />
              </>
            )}
          </div>
          {/* One row: find a theme by name, or go to the website for more. */}
          <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
            <div className="flex min-w-0 grow basis-48 sm:max-w-xs">
              <ListSearchInput
                value={themeQuery}
                onChange={setThemeQuery}
                placeholder={t('appearance.themeSearch')}
                ariaLabel={t('appearance.themeSearch')}
              />
            </div>
            {activeSeasonalEffect && (
              <SeasonalEffectPill
                effect={activeSeasonalEffect}
                on={seasonalEffectEnabled}
                onToggle={() => setSeasonalEffectEnabled(!seasonalEffectEnabled)}
              />
            )}
            <a
              href={siteHref('/themes')}
              target="_blank"
              rel="noopener noreferrer"
              className={`${activeSeasonalEffect ? '' : 'ms-auto '}${SETTINGS_BTN}`}
            >
              {t('appearance.madeBy.more')}
              <ArrowSquareOut aria-hidden="true" />
            </a>
          </div>
          {(['light', 'dark'] as const).map((mode) => {
            const builtins = mode === 'dark' ? DARK_THEMES : LIGHT_THEMES;
            const featuredIds = featuredSeasonalThemeIds(mode);
            const activeSlot = mode === 'dark' ? darkTheme : lightTheme;
            const restBuiltins = builtins.filter((ct) => ct !== 'default');
            return (
              <div key={mode}>
                <RowTitle icon={mode === 'dark' ? Moon : Sun}>
                  {mode === 'dark' ? t('appearance.darkThemes') : t('appearance.lightThemes')}
                </RowTitle>
                <p className={`${SETTINGS_HELP} mt-0.5 mb-2`}>
                  {mode === 'dark' ? t('appearance.darkThemesDesc') : t('appearance.lightThemesDesc')}
                </p>
                <div className="pn-theme-gallery grid grid-cols-2 sm:grid-cols-4 gap-2">
                  {(!themeMatch || themeMatch(THEME_DISPLAY_NAME.default)) &&
                    themeCard(mode, 'default', activeSlot === 'default', false)}
                  {featuredIds.map((id) => (
                    <Suspense key={id} fallback={null}>
                      <ExtraThemeCards mode={mode} compact={false} ctx={galleryCtx} only={id} query={themeNeedle} />
                    </Suspense>
                  ))}
                  {restBuiltins
                    .filter((ct) => !themeMatch || themeMatch(THEME_DISPLAY_NAME[ct]))
                    .map((ct) => themeCard(mode, ct, activeSlot === ct, false))}
                  <Suspense fallback={null}>
                    <ExtraThemeCards
                      mode={mode}
                      compact={false}
                      ctx={galleryCtx}
                      query={themeNeedle}
                      builtinCount={builtins.length + featuredIds.length}
                      expanded={allShown[mode]}
                      onExpand={(open) => setAllShown((prev) => ({ ...prev, [mode]: open }))}
                      skipIds={featuredIds}
                    />
                  </Suspense>
                </div>
                {/* Shown by CSS while the grid above has no card (index.css). */}
                <p className={`pn-theme-gallery-empty ${SETTINGS_HELP} rounded-lg border border-dashed border-divider px-3 py-4 text-center`}>
                  {t('common:state.noResults')}
                </p>
              </div>
            );
          })}
          {/* Reference text after the galleries, so the search leads straight
              to the themes. */}
          <div className="border-t border-divider pt-3">
            {/* What a star does, and the star a fourth one pushed out. */}
            <div>
              <p className={`${SETTINGS_HELP} flex items-start gap-1.5`}>
                <Star weight="fill" className="mt-0.5 shrink-0 text-pro" aria-hidden="true" />
                <span>
                  {t('appearance.favoritesHint')}
                  {!isPro && <> {t('appearance.proPreviewHint')}</>}
                </span>
              </p>
              {droppedFav && (
                <p className={`${SETTINGS_HELP} mt-1 flex flex-wrap items-center gap-x-2`} role="status">
                  {t('appearance.favoriteDropped', { name: droppedFav.name })}
                  <button
                    type="button"
                    onClick={() => { restoreQuickThemes(droppedFav.mode, droppedFav.before); setDroppedFav(null); }}
                    className="font-medium text-accent hover:underline"
                  >
                    {t('notes:editor.undo')}
                  </button>
                </p>
              )}
            </div>
          </div>
          {unlockNudge}
        </div>

        {/* App size in the desktop and phone apps (#834): device-wide, so it
            sits below the space-scoped Mode and Themes block.
            Spec: docs/internal/design-decisions.md (app zoom) */}
        {appSizeSupported() && <AppSizeRow />}

        {/* Icon weight - Phosphor stroke thickness across the app on this device. */}
        <div data-setting="appearance.iconWeight" className={row}>
          <div className="min-w-0">
            <RowTitle icon={SquaresFour} hint={<DeviceOnlyTip />}>{t('appearance.iconWeightTitle')}</RowTitle>
            <p className={`${SETTINGS_HELP} mt-0.5`}>{t('appearance.iconWeightDesc')}</p>
          </div>
          <div className={track}>{iconWeightButtons}</div>
        </div>

        {/* Theme app icons - whether built-in bespoke theme icons and user-
            uploaded theme icons replace the sidebar PrivacyNotes logo. On by
            default, device-local like Mode and Themes. */}
        <Switch
          setting="appearance.themeIcons"
          icon={<Sparkle className="text-accent" />}
          hint={<DeviceOnlyTip />}
          labelClassName={ROW_TITLE}
          label={t('appearance.themeIconsTitle')}
          description={t('appearance.themeIconsDesc')}
          checked={themeIconsEnabled}
          onChange={setThemeIconsEnabled}
          className="gap-x-5 py-3"
        />

        {/* Note colors - how strongly notes and sidebar rows show their
            color. Last in the pane, just above Reset to defaults; the look
            picker shows the same control. */}
        <div data-setting="appearance.tintNotes" className={row}>
          <div className="min-w-0">
            <RowTitle icon={PaintBucket}>{t('appearance.noteColorsTitle')}</RowTitle>
            <p className={`${SETTINGS_HELP} mt-0.5`}>{t('appearance.noteColorsDesc')}</p>
          </div>
          <div className={track}>{noteColorButtons}</div>
        </div>
        {/* A note in a green folder, as each option shows it: the whole row
            tinted, only its icon, or neither. */}
        <div className="pb-3">
          <button
            type="button"
            onClick={() => setNoteExampleOpen((v) => !v)}
            aria-expanded={noteExampleOpen}
            className="inline-flex items-center gap-1 text-small text-accent"
          >
            <CaretDown className={`shrink-0 transition-transform ${noteExampleOpen ? '' : '-rotate-90'}`} aria-hidden="true" />
            {t('appearance.lineSpacingExample')}
          </button>
          {noteExampleOpen && (
            <div className="mt-2 rounded-md bg-track p-2">
              <NoteColorExample
                choice={noteColors}
                color="green"
                title={t('appearance.noteColorsExampleTitle')}
                source={
                  <>
                    <Folder weight="fill" style={{ color: 'var(--pn-label-green-ink)' }} aria-hidden="true" />
                    {t('appearance.noteColorsExampleFolder')}
                  </>
                }
              />
            </div>
          )}
        </div>
      </>
    );

    const displayRows = (
      <>
        {/* Text size and Line spacing, one group under one example. They are
            the two knobs that change how a paragraph READS, and the sample
            below shows both at once: it is set in the editor's own body size
            and reads --pn-para-gap straight off <html>, so it reflows on the
            click that sets either one and no second copy of a value exists to
            drift. They are grouped rather than merely adjacent, which is why
            no hairline runs between them.

            Text size is device-local and line spacing syncs, which is the one
            disagreement inside the group: a size is a property of the screen
            in front of you, a paragraph gap is a property of how somebody
            writes. Each helper says so in its own words.

            The example starts closed. The pane already runs a long column of
            rows, and a sample that is always open makes this group twice the
            height of anything else for a reader who never asked to see it.
            Spec: docs/internal/design-decisions.md (editor paragraph rhythm) */}
        <div>
          <div data-setting="appearance.textSize" className={row}>
            <div className="min-w-0">
              <RowTitle icon={TextT} hint={<DeviceOnlyTip />}>{t('appearance.textSizeTitle')}</RowTitle>
              <p className={`${SETTINGS_HELP} mt-0.5`}>{t('appearance.textSizeDesc')}</p>
            </div>
            <div className={track}>{textSizeButtons}</div>
          </div>
          <div data-setting="appearance.lineSpacing" className={`${row} pt-0`}>
            <div className="min-w-0">
              <RowTitle icon={TextAlignJustify}>{t('appearance.lineSpacingTitle')}</RowTitle>
              <p className={`${SETTINGS_HELP} mt-0.5`}>{t('appearance.lineSpacingDesc')}</p>
            </div>
            <div className={track}>{lineSpacingButtons}</div>
          </div>
          <div className="pb-3">
            <button
              type="button"
              onClick={() => setSpacingExampleOpen((v) => !v)}
              aria-expanded={spacingExampleOpen}
              className="inline-flex items-center gap-1 text-small text-accent"
            >
              <CaretDown className={`shrink-0 transition-transform ${spacingExampleOpen ? '' : '-rotate-90'}`} aria-hidden="true" />
              {t('appearance.lineSpacingExample')}
            </button>
            {spacingExampleOpen && (
              <div className="mt-2 rounded-md bg-track px-3 py-2 text-[length:var(--pn-editor-body)] leading-[var(--pn-line-height)]">
                {(['lineSpacingExample1', 'lineSpacingExample2', 'lineSpacingExample3'] as const).map((key) => (
                  <p key={key} style={{ marginBlock: 'var(--pn-para-gap)' }}>{t(`appearance.${key}`)}</p>
                ))}
              </div>
            )}
          </div>
        </div>

        {/* Note font and the font for it (#716), one group like Text size
            and Line spacing, so no hairline cuts the font line off from the
            choice it belongs to. */}
        <div>
        {/* Note font - the typeface every note renders in (#615). Each
            button is set in its own font, so the row is its own example.
            Device-local, like the text size. Nothing is written into a note,
            and a font picked in the toolbar still wins. */}
        <div data-setting="appearance.noteFont" className={row}>
          <div className="min-w-0">
            <RowTitle icon={TextAa} hint={<DeviceOnlyTip />}>{t('appearance.noteFontTitle')}</RowTitle>
            <p className={`${SETTINGS_HELP} mt-0.5`}>{t('appearance.noteFontDesc')}</p>
          </div>
          <div role="group" aria-label={t('appearance.noteFontTitle')} className={track}>
            {NOTE_FONTS.map((font) => (
              <button
                key={font}
                type="button"
                onClick={() => setNoteFont(font)}
                aria-pressed={noteFont === font}
                style={{ fontFamily: noteFontStack(font, customFonts) }}
                className={settingsSegClass(noteFont === font)}
              >
                {t(`editor:font.families.${font}`)}
              </button>
            ))}
          </div>
        </div>

        <CustomFontField className={`${row} pt-0`} font={noteFont} name={customFonts[noteFont] ?? ''} onChange={(name) => setCustomFont(noteFont, name)} />
        </div>

        {/* Nested numbers (#689) - how a numbered list inside a numbered
            list counts. Each button shows its own result, so the labels are
            the numbers themselves, and the example under the row renders a
            real nested list in the editor's own .prose, so it counts with the
            CSS the notes use. Synced: a note counts the same everywhere.
            The row and its example are one group, as above. */}
        <div>
        <div data-setting="appearance.nestedNumbers" className={row}>
          <div className="min-w-0">
            <RowTitle icon={ListNumbers}>{t('appearance.nestedNumbersTitle')}</RowTitle>
            <p className={`${SETTINGS_HELP} mt-0.5`}>{t('appearance.nestedNumbersDesc')}</p>
          </div>
          <div role="group" aria-label={t('appearance.nestedNumbersTitle')} className={track}>
            {NESTED_NUMBERS.map((style) => (
              <button
                key={style}
                type="button"
                onClick={() => {
                  onNestedNumbersChange(style);
                  if (embedded) setNumbersExampleOpen(true);
                }}
                aria-pressed={nestedNumbers === style}
                className={settingsSegClass(nestedNumbers === style)}
              >
                {t(style === 'flat' ? 'appearance.nestedNumbersFlat' : 'appearance.nestedNumbersOutline')}
              </button>
            ))}
          </div>
        </div>
        <div className="pb-3">
          <button
            type="button"
            onClick={() => setNumbersExampleOpen((v) => !v)}
            aria-expanded={numbersExampleOpen}
            className="inline-flex items-center gap-1 text-small text-accent"
          >
            <CaretDown className={`shrink-0 transition-transform ${numbersExampleOpen ? '' : '-rotate-90'}`} aria-hidden="true" />
            {t('appearance.lineSpacingExample')}
          </button>
          {numbersExampleOpen && (
            <div className="prose prose-pn max-w-none mt-2 rounded-md bg-track px-3 py-2 text-[length:var(--pn-editor-body)] [&_ol]:my-0 [&_li]:my-0 [&_p]:my-0">
              <ol>
                <li>
                  <p>{t('appearance.nestedNumbersExample1')}</p>
                  <ol>
                    <li>
                      <p>{t('appearance.nestedNumbersExample2')}</p>
                      <ol>
                        <li><p>{t('appearance.nestedNumbersExample3')}</p></li>
                        <li><p>{t('appearance.nestedNumbersExample4')}</p></li>
                      </ol>
                    </li>
                    <li><p>{t('appearance.nestedNumbersExample5')}</p></li>
                  </ol>
                </li>
                <li><p>{t('appearance.nestedNumbersExample6')}</p></li>
              </ol>
            </div>
          )}
        </div>
        </div>

        {/* Editor width - the cap on the note's reading column. Device-local
            for the text-size reason: a phone never reaches the cap at all.
            The editor's own toggle only shows on a pane wider than the
            default cap, so this row is the way in at every other width. */}
        <div data-setting="appearance.contentWidth" className={row}>
          <div className="min-w-0">
            <RowTitle icon={FrameCorners} hint={<DeviceOnlyTip />}>{t('appearance.contentWidthTitle')}</RowTitle>
            <p className={`${SETTINGS_HELP} mt-0.5`}>{t('appearance.contentWidthDesc')}</p>
          </div>
          <div className={track}>{contentWidthButtons}</div>
        </div>

        {/* Editor - formatted / markdown. This is the default every note
            opens in; the per-note "Show markdown" link in the editor footer
            overrides it for one note only.
            Spec: docs/internal/specs/editor-mode-toggle.md */}
        <div data-setting="appearance.editor" className={row}>
          <div className="min-w-0">
            <RowTitle icon={PencilLine}>{t('notes:settings.editorLabel')}</RowTitle>
            <p className={helpExplain}>{t('appearance.editorDesc')}</p>
          </div>
          <div role="group" aria-label={t('notes:settings.editorLabel')} className={track}>
            {(['formatted', 'markdown'] as const).map((mode) => (
              <button
                key={mode}
                type="button"
                onClick={() => onEditorModeChange(mode)}
                aria-pressed={editorMode === mode}
                className={settingsSegClass(editorMode === mode)}
              >
                {mode === 'formatted' ? t('appearance.editorFormatted') : t('appearance.editorMarkdown')}
              </button>
            ))}
          </div>
        </div>

        {/* Invisible characters - the pilcrow, the space dots and the line
            breaks the editor can draw. This is a taste somebody sets once
            and leaves, which is what makes a settings row the right home for
            it and a permanent button over the note text the wrong one. The
            editor keeps the quick toggle beside the word count for the
            person who wants it on for one note.
            Spec: docs/internal/design-decisions.md (the editor corner holds only controls that can hide themselves) */}
        <Switch
          setting="appearance.invisibles"
          icon={<Paragraph className="text-accent" />}
          labelClassName={ROW_TITLE}
          label={t('appearance.invisiblesTitle')}
          description={t('appearance.invisiblesDesc')}
          checked={invisibles}
          onChange={setInvisibles}
          className="gap-x-5 py-3"
        />

        {/* Line numbers, the same switch as the # beside "Show markdown" in
            the note footer (lineNumbers.ts). Device-local. */}
        <Switch
          setting="appearance.lineNumbers"
          icon={<Hash className="text-accent" />}
          labelClassName={ROW_TITLE}
          label={t('appearance.lineNumbersTitle')}
          description={t('appearance.lineNumbersDesc')}
          checked={lineNumbers}
          onChange={setLineNumbersPref}
          className="gap-x-5 py-3"
        />

        {/* Page numbers (#944) - placement, style, and surfaces for Full
            screen, the editor footer, and print/HTML export. Synced like
            lineSpacing and nestedNumbers. */}
        <div>
          <div data-setting="appearance.pageNumbers" className={row}>
            <div className="min-w-0">
              <RowTitle icon={BookOpen}>{t('appearance.pageNumbersTitle')}</RowTitle>
              <p className={`${SETTINGS_HELP} mt-0.5`}>{t('appearance.pageNumbersDesc')}</p>
            </div>
            <div role="group" aria-label={t('appearance.pageNumbersTitle')} className={track}>
              {PAGE_NUMBERS_PLACEMENTS.map((pos) => (
                <button
                  key={pos}
                  type="button"
                  onClick={() => onPageNumbersChange({ ...pageNumbers, placement: pos })}
                  aria-pressed={pageNumbers.placement === pos}
                  className={settingsSegClass(pageNumbers.placement === pos)}
                >
                  {t(
                    pos === 'off'
                      ? 'appearance.noteColorsOff'
                      : pos === 'left'
                        ? 'appearance.pageNumbersLeft'
                        : pos === 'center'
                          ? 'appearance.pageNumbersCenter'
                          : 'appearance.pageNumbersRight',
                  )}
                </button>
              ))}
            </div>
          </div>

          {pageNumbers.placement !== 'off' && (
            <div className="pb-3 space-y-3">
              <div className="flex flex-wrap items-start gap-x-6 gap-y-3">
                <div className="flex flex-col items-start gap-1.5">
                  <span className={SETTINGS_EYEBROW}>{t('appearance.pageNumbersStyle')}</span>
                  <div role="group" aria-label={t('appearance.pageNumbersStyle')} className={track}>
                    {PAGE_NUMBERS_FORMATS.map((fmt) => (
                      <button
                        key={fmt}
                        type="button"
                        onClick={() => onPageNumbersChange({ ...pageNumbers, format: fmt })}
                        aria-pressed={pageNumbers.format === fmt}
                        className={`${settingsSegClass(pageNumbers.format === fmt)} tabular-nums whitespace-nowrap`}
                      >
                        {t(fmt === 'of' ? 'appearance.pageNumbersStyleOf' : 'appearance.pageNumbersStyleNumber')}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="flex flex-col items-start gap-1.5">
                  <span className={SETTINGS_EYEBROW}>{t('appearance.pageNumbersShowIn')}</span>
                  <div className="flex flex-wrap items-center gap-1.5 min-h-9" role="group" aria-label={t('appearance.pageNumbersShowIn')}>
                    {([
                      { key: 'print', label: t('appearance.pageNumbersPrint') },
                      { key: 'fullScreen', label: t('notes:drawing.fullScreen') },
                      { key: 'editor', label: t('appearance.pageNumbersEditor') },
                    ] as const).map(({ key, label }) => {
                      const on = pageNumbers[key];
                      return (
                        <button
                          key={key}
                          type="button"
                          aria-pressed={on}
                          onClick={() => onPageNumbersChange({ ...pageNumbers, [key]: !on })}
                          className={`${settingsChipClass(on)} gap-1.5`}
                        >
                          {on && <Check size={12} aria-hidden="true" />}
                          {label}
                        </button>
                      );
                    })}
                  </div>
                </div>
              </div>

              <div className="rounded-md bg-track px-3 py-2.5" aria-hidden="true">
                <div className="space-y-1.5 mb-2.5">
                  <div className="h-1.5 w-2/5 rounded-full bg-divider" />
                  <div className="h-1.5 w-full rounded-full bg-divider" />
                  <div className="h-1.5 w-4/5 rounded-full bg-divider" />
                </div>
                <div
                  className={`flex border-t border-divider pt-1.5 text-small text-pn-muted tabular-nums ${
                    pageNumbers.placement === 'left'
                      ? 'justify-start'
                      : pageNumbers.placement === 'right'
                        ? 'justify-end'
                        : 'justify-center'
                  }`}
                >
                  {formatPageNumber(1, 4, pageNumbers.format)}
                </div>
              </div>
            </div>
          )}
        </div>
      </>
    );

    const behaviorRows = (
      <>
        {/* Open notes read-only - a text note opens with no cursor or
            keyboard until Turn off on the note, which lasts until the note
            is left. Nothing is written to the note. Off by default.
            Device-local. (#824) */}
        <Switch
          setting="appearance.openReadOnly"
          icon={<PencilSimpleSlash className="text-accent" />}
          labelClassName={ROW_TITLE}
          label={t('appearance.openReadOnlyTitle')}
          hint={<DeviceOnlyTip />}
          description={t('appearance.openReadOnlyDesc')}
          checked={openReadOnly}
          onChange={setOpenReadOnly}
          className="gap-x-5 py-3"
        />

        {/* Copied text - what the plain-text part of a copy holds. Markdown
            keeps today's copy; Plain text drops the `- [ ]` and every other
            formatting character for targets that print them as they are.
            Device-local. Spec: docs/internal/specs/paste-pictures.md (section 3.6) */}
        <div data-setting="appearance.copyFormat" className={row}>
          <div className="min-w-0">
            <RowTitle icon={Copy} hint={<DeviceOnlyTip />}>{t('appearance.copyFormatTitle')}</RowTitle>
            <p className={helpExplain}>{t('appearance.copyFormatDesc')}</p>
          </div>
          <div role="group" aria-label={t('appearance.copyFormatTitle')} className={track}>
            {(['markdown', 'plain'] as const).map((format) => (
              <button
                key={format}
                type="button"
                onClick={() => setCopyFormat(format)}
                aria-pressed={copyFormat === format}
                className={settingsSegClass(copyFormat === format)}
              >
                {format === 'markdown' ? t('appearance.copyFormatMarkdown') : t('appearance.copyFormatPlain')}
              </button>
            ))}
          </div>
        </div>

        {/* Pasted text - the other half of the clipboard. Plain text pastes
            from other apps as lines of text, the way Shift+paste does, for
            phones that have no such key. Device-local.
            Spec: docs/internal/issues/0508.md (Spec) */}
        <div data-setting="appearance.pasteFormat" className={row}>
          <div className="min-w-0">
            <RowTitle icon={ClipboardText} hint={<DeviceOnlyTip />}>{t('appearance.pasteFormatTitle')}</RowTitle>
            <p className={helpExplain}>{t('appearance.pasteFormatDesc')}</p>
          </div>
          <div role="group" aria-label={t('appearance.pasteFormatTitle')} className={track}>
            {(['formatted', 'plain'] as const).map((format) => (
              <button
                key={format}
                type="button"
                onClick={() => setPasteFormat(format)}
                aria-pressed={pasteFormat === format}
                className={settingsSegClass(pasteFormat === format)}
              >
                {format === 'formatted' ? t('appearance.pasteFormatFormatted') : t('settings:appearance.copyFormatPlain')}
              </button>
            ))}
          </div>
        </div>

        {/* Open links with Cmd or Ctrl-click - a plain mouse click places
            the cursor instead of opening the link. Off by default. A tap
            always opens. Device-local. (#633) */}
        <Switch
          setting="appearance.linkModifier"
          icon={<LinkSimple className="text-accent" />}
          labelClassName={ROW_TITLE}
          label={t('appearance.linkModifierTitle')}
          hint={<DeviceOnlyTip />}
          description={t('appearance.linkModifierDesc')}
          checked={linkModifier}
          onChange={setLinkModifier}
          className="gap-x-5 py-3"
        />

        {/* Typed symbols - "->" becomes an arrow, "!=" a not-equal sign, in
            the note body and the title. Off by default. Synced. (#660) */}
        <Switch
          setting="appearance.typedSymbols"
          icon={<ArrowRight className="text-accent" />}
          labelClassName={ROW_TITLE}
          label={t('appearance.typedSymbolsTitle')}
          description={t('appearance.typedSymbolsDesc')}
          checked={typedSymbols}
          onChange={onTypedSymbolsChange}
          className="gap-x-5 py-3"
        />

        {/* Suggested connections and Smart connections under it: one element,
            so the divided list draws no rule between them (ui-patterns 185). */}
        <div>
          {/* Link suggestions in the Connections panel: notes on the same topic
              that no link joins. On by default. Synced.
              Spec: docs/internal/specs/related-notes.md */}
          <Switch
            setting="appearance.linkSuggestions"
            icon={<Intersect className="text-accent" />}
            labelClassName={ROW_TITLE}
            label={t('notes:connections.related')}
            description={t('appearance.linkSuggestionsDesc')}
            checked={linkSuggestions}
            onChange={onLinkSuggestionsChange}
            className="gap-x-5 py-3"
          />
          {/* Smart connections lives in Settings > Plugins; the Editor keeps a
              link right under the suggestions it adds to (D3). Behind the
              release switch in onDeviceAi.ts. Spec: docs/internal/plans/plugins.md (section 5) */}
          {pluginsShown() && <SmartConnectionsLink isPro={isPro} onOpen={onOpenPlugins} />}
        </div>

        {/* Ask before moving to trash. The trash confirm's "Don't ask
            again" box turns it off; this row turns it back on. Synced. (#603) */}
        <Switch
          setting="appearance.confirmTrash"
          icon={<PILLAR_GLYPHS.trash className="text-accent" />}
          labelClassName={ROW_TITLE}
          label={t('appearance.confirmTrashTitle')}
          description={t('appearance.confirmTrashDesc')}
          checked={confirmTrash}
          onChange={onConfirmTrashChange}
          className="gap-x-5 py-3"
        />

        {/* Ask before archiving, the twin of the row above: the archive
            confirm's "Don't ask again" box turns it off. Synced. (#713) */}
        <Switch
          setting="appearance.confirmArchive"
          icon={<BoxArrowDown className="text-accent" />}
          labelClassName={ROW_TITLE}
          label={t('appearance.confirmArchiveTitle')}
          description={t('appearance.confirmArchiveDesc')}
          checked={confirmArchive}
          onChange={onConfirmArchiveChange}
          className="gap-x-5 py-3"
        />

        {/* Automatically add my location: one switch per type, on this phone
            only, off by default. Phones only: a desktop cannot read a
            position. Spec: docs/internal/specs/note-location.md (section 3c) */}
        {canReadPosition() && (
          <div className="pt-4">
            <SectionEyebrow icon={MapPin}>{t('appearance.autoLocationTitle')}<DeviceOnlyTip phone /></SectionEyebrow>
            <p className={SETTINGS_HELP}>{t('appearance.autoLocationDesc')}</p>
            <div className="divide-y divide-divider">
              <AutoLocationSwitch
                type="note"
                setting="appearance.autoLocationNotes"
                icon={<PILLAR_GLYPHS.notes className="text-accent" />}
                label={t('appearance.autoLocationNotes')}
              />
              <AutoLocationSwitch
                type="journal"
                setting="appearance.autoLocationJournal"
                icon={<PILLAR_GLYPHS.journals className="text-accent" />}
                label={t('appearance.autoLocationJournal')}
              />
            </div>
          </div>
        )}


      </>
    );

    // Checkboxes tab - what a tick does and special effects, in a note and in
    // the Tasks view alike. All synced across devices.
    const checkedBehavior = checkedTaskBehavior(sinkCheckedTasks, groupCheckedTasks);
    const setCheckedBehavior = (next: CheckedTaskBehavior) => {
      onSinkCheckedTasksChange(next !== 'keep');
      onGroupCheckedTasksChange(next === 'group');
    };
    const checkboxesRows = (
      <>
        <div data-setting="appearance.sinkChecked" className="py-3 space-y-2.5">
          <div className="min-w-0">
            <RowTitle icon={ListChecks}>{t('appearance.sinkCheckedTitle')}</RowTitle>
            <p className={`${SETTINGS_HELP} mt-0.5`}>{t('appearance.sinkCheckedDesc')}</p>
          </div>
          <WhenCheckedPreviewCards
            value={checkedBehavior}
            checkedTaskStyle={checkedTaskStyle}
            onChange={setCheckedBehavior}
          />
        </div>
        <div data-setting="appearance.checkedTaskStyle" className="py-3 space-y-2.5">
          <div className="min-w-0">
            <RowTitle icon={CheckSquare}>{t('appearance.checkedTaskStyleTitle')}</RowTitle>
            <p className={`${SETTINGS_HELP} mt-0.5`}>{t('appearance.checkedTaskStyleDesc')}</p>
          </div>
          <CheckedStylePreviewCards
            value={checkedTaskStyle}
            onChange={onCheckedTaskStyleChange}
          />
        </div>
        <div className="flex-1 flex flex-col">
          <Switch
            setting="appearance.taskConfetti"
            icon={<Confetti className="text-accent" />}
            labelClassName={ROW_TITLE}
            label={t('appearance.taskConfettiTitle')}
            description={t('appearance.taskConfettiDesc')}
            checked={taskConfetti}
            onChange={(next) => {
              onTaskConfettiChange(next);
              if (next && taskCheckboxEffects.length === 0) {
                onTaskCheckboxEffectsChange(['random']);
              }
            }}
            className="gap-x-5 py-3"
          />
          <CheckboxEffectsPicker
            enabled={taskConfetti}
            effects={taskCheckboxEffects}
            onEffectsChange={onTaskCheckboxEffectsChange}
            resetButton={<ResetDefaultsButton key="tasks" onReset={resetCheckboxes} className="" />}
          />
        </div>
      </>
    );

    const generalRows = (
      <>
        {/* Start in - which view the app opens on. First on the tab because
            it answers the question a person arrives with, and because a menu
            here has the whole pane below it to open into. The menu is the one
            the phone pillar switcher uses, so a pillar added later appears in
            both without a second list.
            Spec: docs/internal/specs/start-view.md */}
        {/* While "Reopen where I left off" is on, it decides where a start
            lands, so this row dims and says so. It stays clickable: picking
            a view turns the switch off. The two never both apply (#828).
            Spec: docs/internal/specs/keep-my-place.md (section 4) */}
        <div data-setting="appearance.startView" className={row}>
          <div className="min-w-0">
            <div className={reopenLastOpen ? 'opacity-50' : undefined}>
              <RowTitle icon={HouseLine}>{t('appearance.startViewTitle')}</RowTitle>
            </div>
            {reopenLastOpen && <p className={`${SETTINGS_HELP} mt-0.5`}>{t('appearance.startViewReopenOn')}</p>}
          </div>
          <button
            ref={startBtnRef}
            type="button"
            onClick={() => setStartMenuOpen((o) => !o)}
            aria-haspopup="menu"
            aria-expanded={startMenuOpen}
            aria-label={`${t('appearance.startViewTitle')}: ${startRow?.label ?? ''}`}
            className={`shrink-0 self-start lg:self-auto inline-flex items-center gap-2 rounded-md bg-track px-3 py-1.5 text-body font-medium text-pn hover:bg-pn-muted/20 transition${reopenLastOpen ? ' opacity-50 hover:opacity-100' : ''}`}
          >
            {startRow && <startRow.icon size={15} className="text-accent shrink-0" aria-hidden="true" />}
            {startRow?.label}
            <CaretDown className={`text-pn-soft transition-transform ${startMenuOpen ? 'rotate-180' : ''}`} aria-hidden="true" />
          </button>
          {startMenuOpen && (
            <ViewMenu
              rows={startRows}
              current={startView}
              onPick={(v) => {
                onStartViewChange(v);
                setReopenLastOpen(false);
              }}
              anchorRef={startBtnRef}
              onClose={() => setStartMenuOpen(false)}
              align="end"
            />
          )}
        </div>

        {/* Reopen where I left off - the list and the item a cold start
            opens, next to where it starts otherwise. Device-local, like the
            ids it gates.
            Spec: docs/internal/specs/keep-my-place.md (section 3) */}
        <Switch
          setting="appearance.reopenLastOpen"
          icon={<ClockCounterClockwise className="text-accent" />}
          labelClassName={ROW_TITLE}
          label={t('appearance.reopenLastOpenTitle')}
          description={t('appearance.reopenLastOpenDesc')}
          checked={reopenLastOpen}
          onChange={setReopenLastOpen}
          className="gap-x-5 py-3"
        />

        {/* View - list / grid / auto layout. */}
        <div data-setting="appearance.view" className={row}>
          <div className="min-w-0">
            <RowTitle icon={Layout}>{t('appearance.viewTitle')}</RowTitle>
            <p className={helpExplain}>{t('appearance.viewDesc')}</p>
          </div>
          <div role="group" aria-label={t('appearance.viewTitle')} className={track}>
            {(['auto', 'list', 'grid'] as const).map((mode) => (
              <button
                key={mode}
                type="button"
                onClick={() => onViewModeChange(mode)}
                aria-pressed={viewMode === mode}
                className={`${settingsSegClass(viewMode === mode)} inline-flex items-center justify-center gap-1.5`}
              >
                {mode === 'list' ? <List /> : mode === 'grid' ? <SquaresFour /> : <Sparkle />}
                {mode === 'list' ? t('appearance.viewList') : mode === 'grid' ? t('appearance.viewGrid') : t('appearance.viewAuto', exemptOpts('settings:appearance.viewAuto'))}
              </button>
            ))}
          </div>
        </div>

        {/* Spaces - Pro. A free account sees the row switched off, and the
            switch opens the upgrade window, as every Pro row here does.
            Spec: docs/internal/specs/spaces.md */}
        {/* One element for the switch and its help chip: the list draws a
            divider between children, and the chip belongs to this row. */}
        <div>
        <Switch
          setting="appearance.spaces"
          icon={<UserSwitch className="text-accent" />}
          labelClassName={ROW_TITLE}
          label={t('appearance.spacesTitle')}
          description={<>{t('appearance.spacesDesc')}{!isPro && <> <ProMark /></>}</>}
          checked={spaces && proUnlocked(isPro)}
          onChange={(on) => {
            if (!proUnlocked(isPro)) { upgradeHandoffRef.current = true; onOpenUpgrade('spaces'); return; }
            onSpacesChange(on);
          }}
          className="gap-x-5 py-3"
        />
        {/* The row is the whole topic of its help entry, so the chip sits
            under it rather than at the top of the pane.
            Spec: docs/contrib/help-center.md (section 9) */}
        <HelpChip surface="spaces" className="-mt-1 mb-2" />
        </div>

        {/* Open items in tabs - a row click opens a tab, so it changes what a
            click in a list does. Device-local, like the tabs themselves.
            Spec: docs/internal/specs/note-tabs.md */}
        <Switch
          setting="appearance.openInTabs"
          icon={<Tabs className="text-accent" />}
          labelClassName={ROW_TITLE}
          label={t('appearance.openInTabsTitle')}
          description={t('appearance.openInTabsDesc')}
          checked={openItemsInTabs}
          onChange={setOpenItemsInTabs}
          className="gap-x-5 py-3"
        />

        {/* Website icons - the site logo on links and vault logins. The one
            thing they cost is a request per new domain to our proxy, so the
            off switch is device-local like text size, not synced. The full
            privacy story lives in About > Trust; the row keeps the one-line
            version.
            Spec: docs/internal/design-decisions.md (Website icons toggle) */}
        <Switch
          setting="appearance.favicons"
          icon={<Globe className="text-accent" />}
          labelClassName={ROW_TITLE}
          label={t('appearance.faviconsTitle')}
          hint={<DeviceOnlyTip />}
          description={
            <>
              {/* The example is live: real domain, real proxy response, and the
                  icon disappears with the toggle, so the control demonstrates
                  itself rather than describing itself. Where there is no lookup
                  (the demo) it draws the globe the rows draw instead. */}
              <span className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5">
                <span>{t('appearance.faviconsDesc')}</span>
                <span className="inline-flex items-center gap-1.5">
                  {t('appearance.faviconsExample')}
                  {favicons && (exampleFavicon ? (
                    <img
                      src={exampleFavicon}
                      alt=""
                      width={14}
                      height={14}
                      className="rounded-[3px]"
                      onError={(e) => { e.currentTarget.style.visibility = 'hidden'; }}
                    />
                  ) : (
                    <Globe aria-hidden="true" />
                  ))}
                  <span className="text-accent">google.com</span>
                </span>
              </span>
              {/* The proxy line describes the lookup, so it shows only where
                  there is one. */}
              {exampleFavicon && <span className="block mt-0.5">{t('appearance.faviconsProxy')}</span>}
            </>
          }
          checked={favicons}
          onChange={setFavicons}
          className="gap-x-5 py-3"
        />
      </>
    );
    const sidebarRows = (
      <>
        {/* Sidebar - two settings in one table. "In sidebar" decides which
            rows the rail draws; "In All" decides which item types the All
            list holds. They look like one setting and are not: seeing Vault
            ticked in one column and clear in the other is the whole point,
            and two stacked lists would hide it. Both are also one click away
            in the rail itself (the eye on the Content caption, the funnel in
            the All row) - the same field shown twice, exactly as the
            List/Grid choice already is.
            Spec: docs/internal/specs/sidebar-views.md */}
        <div data-setting="appearance.sidebar" className="py-3">
          {/* The heading names the two columns using the two glyphs the column
              headers carry, so the words below are already recognisable. Each
              glyph is bound to its word by a Trans tag rather than dropped in
              at a fixed offset: word order moves between languages, and the
              pair has to move with it. */}
          <p className="text-body font-medium flex items-center gap-1.5">
            <Trans
              i18nKey="settings:appearance.sidebarTitle"
              components={{
                sb: <IconWord icon={DotsThreeOutlineVertical} />,
                all: <IconWord icon={PILLAR_GLYPHS.all} />,
              }}
            />
          </p>
          <p className={`${SETTINGS_HELP} mt-0.5`}>{t('appearance.sidebarDesc')}</p>
          <table className="mt-2.5 w-full text-body">
            <thead>
              {/* No fixed column widths. `w-full` on the label column means
                  "absorb whatever is left", so the two option columns take
                  exactly what their own header needs in whatever language it
                  is written - de "In der Seitenleiste" is three times the
                  English, and a px number here would be right in one
                  catalogue and wrong in half the others. From lg the headers
                  stay on one line; below it they wrap, because the pane is a
                  push stack down there and three nowrap columns would run off
                  its edge. `align-bottom` keeps a wrapped header on the same
                  baseline as a single-line one. */}
              <tr className="align-bottom text-small font-semibold text-accent">
                <th className="text-start pb-1.5 w-full" />
                {/* Both headers carry a glyph. The All column takes the All
                    pillar's own icon, the same one on its row in the rail, so
                    the picture carries the link faster than the word. The
                    sidebar column has no pillar to borrow from, so it takes
                    the three-dot stack, which reads as a list of rows. The
                    Sidebar glyph itself was tried here and dropped: at 13px
                    its panel-and-divider detail turns to mush. One
                    bare header beside one iconed header looked like a
                    mistake. Neither icon sets its own colour: the header row
                    is accent already. */}
                <th className="pb-1.5 px-2 lg:whitespace-nowrap">
                  <span className="inline-flex items-center justify-center gap-1.5">
                    <DotsThreeOutlineVertical className="shrink-0" aria-hidden="true" />
                    {t('settings:appearance.custom.seed.sidebar')}
                  </span>
                </th>
                <th className="pb-1.5 px-2 lg:whitespace-nowrap">
                  <span className="inline-flex items-center justify-center gap-1.5">
                    <PILLAR_GLYPHS.all className="shrink-0" aria-hidden="true" />
                    {t('shell:tagsRail.allItems')}
                  </span>
                </th>
              </tr>
            </thead>
            <SidebarViewsBody
              hiddenViews={hiddenViews}
              hiddenInAll={hiddenInAll}
              archivedInAll={archivedInAll}
              onToggleHidden={onToggleHidden}
              onViewOrderChange={onViewOrderChange}
            />
          </table>
        </div>
      </>
    );

    if (pane === 'formatBar') {
      // One board for the bar the tab names; the bar position above it is
      // the same for both, because the drawing toolbar sits where the
      // format bar does.
      const board = formatBar && (barTab === 'drawing' && formatBar.drawing
        ? { ...formatBar.drawing, position: formatBar.position, onPositionChange: formatBar.onPositionChange }
        : formatBar);
      return (
        <div className="flex-1 min-h-0 flex flex-col text-pn">
          {formatBar?.drawing && (
            <SettingsTabStrip role="tablist" aria-label={t('notes:settings.formatBarLabel')} className="shrink-0 px-4 sm:px-6">
              {([
                ['typing', t('appearance.toolbarTabTyping'), <TextT key="i" aria-hidden="true" />],
                ['drawing', t('notes:newMenu.drawing'), <Scribble key="i" aria-hidden="true" />],
              ] as const).map(([id, label, icon]) => (
                <button key={id} type="button" data-setting={`formatBar.${id}`} role="tab" aria-selected={barTab === id}
                  onClick={() => setBarTab(id)} className={settingsTabClass(barTab === id)}>
                  {icon}
                  <span>{label}</span>
                </button>
              ))}
            </SettingsTabStrip>
          )}
        <div className="flex-1 min-h-0 overflow-y-auto">
          {board && (
            <>
              <div data-setting="appearance.formatBar" className="px-6 pt-4">
                <Suspense fallback={null}>
                  <FormatBarBoard
                    key={barTab}
                    {...board}
                    // Under the free bar position, so the Pro mark covers
                    // only the arranging. Keyed on the plan, not on the
                    // unlock, so the demo still labels it.
                    heading={
                      // Two columns: the heading and its note, and the
                      // reset for the arrangement it heads. A free draft
                      // shows Discard at the foot instead.
                      <div className="pt-1 flex items-start justify-between gap-4">
                        <div className="min-w-0">
                          <div className={`${SETTINGS_EYEBROW} ${EYEBROW_ICON_ROW}`}>
                            <EyebrowGlyph icon={Toolbox} />
                            {t('editor:formatBar.arrangeTitle')}
                            {!isPro && <ProMark />}
                          </div>
                          {/* The Markdown view draws a fixed bar this board
                              does not arrange (GitHub #493). */}
                          {board === formatBar && <p className={`${SETTINGS_HELP} mt-1`}>{t('editor:formatBar.markdownViewNote')}</p>}
                        </div>
                        {!board.previewing && (
                          <ResetDefaultsButton key={`formatBar.${barTab}`} className="shrink-0" onReset={() => board.onUpdate(() => null)} />
                        )}
                      </div>
                    }
                  />
                </Suspense>
              </div>
              {/* A free account's draft: Discard takes the place of Reset, and
                  the upgrade door sits in the same row, so the tab does not
                  grow. At rest the row carries one quiet invitation.
                  Spec: docs/internal/specs/format-bar.md (section 5) */}
              <div className="px-6 pb-4">
                {board.previewing ? (
                  <div className="pt-4 flex flex-wrap items-center gap-x-3 gap-y-2">
                    <Button
                      icon={<ArrowCounterClockwise aria-hidden="true" />}
                      onClick={board.onDiscard}
                    >
                      {t('editor:formatBar.discard')}
                    </Button>
                    <Button
                      variant="upgrade"
                      icon={<IconUpgrade size={15} />}
                      onClick={board.onKeep}
                      className="ms-auto"
                    >
                      {t('editor:formatBar.keepLayout')}
                    </Button>
                  </div>
                ) : (
                  board.locked && <p className="pt-3 text-small text-pn-muted">{t('editor:formatBar.tryIt')}</p>
                )}
              </div>
            </>
          )}
        </div>
        </div>
      );
    }
    const tasksNinjaPane = (
      <Suspense fallback={null}>
        <NinjaGuideTab setting="tasks.ninja" onOpenAllActions={onOpenNinjaActions} />
      </Suspense>
    );
    const rows = pane === 'design' ? themeRows
      : pane === 'editor' ? (editorTab === 'behavior' ? behaviorRows : displayRows)
      : pane === 'tasks' ? (tasksTab === 'ninja' ? tasksNinjaPane : checkboxesRows)
      : listsTab === 'sidebar' ? sidebarRows : generalRows;
    const tab = <T extends string>(id: T, current: T, pick: (id: T) => void, label: string, icon: ReactNode) =>
      ({ id, label, icon, on: current === id, pick: () => pick(id) });
    const tabs = pane === 'lists'
      ? { label: t('notes:settings.listsLabel'), items: [
          tab('general', listsTab, setListsTab, t('appearance.listsTabGeneral'), <ListBullets aria-hidden="true" />),
          tab('sidebar', listsTab, setListsTab, t('appearance.listsTabSidebar'), <DotsThreeOutlineVertical aria-hidden="true" />),
        ] }
      : pane === 'editor'
        ? { label: t('notes:settings.editorLabel'), items: [
            tab('display', editorTab, setEditorTab, t('appearance.editorTabDisplay'), <Eye aria-hidden="true" />),
            tab('behavior', editorTab, setEditorTab, t('appearance.editorTabBehavior'), <Brain aria-hidden="true" />),
          ] }
        : pane === 'tasks'
          ? { label: t('shell:tagsRail.tasks'), items: [
              tab('checkboxes', tasksTab, setTasksTab, t('appearance.checkboxesTitle'), <CheckSquare aria-hidden="true" />),
              tab('ninja', tasksTab, setTasksTab, t('settings:ninjaGuide.tasksTab'), <NinjaIcon />),
            ] }
          : null;
    const reset = pane === 'design' ? resetThemes
      : pane === 'editor' ? (editorTab === 'behavior' ? resetBehavior : resetDisplay)
      : pane === 'tasks' ? resetCheckboxes
      : resetLists;
    const isTasksCheckboxes = pane === 'tasks' && tasksTab === 'checkboxes';
    const hideBottomReset = pane === 'tasks';
    return (
      <div className="flex-1 min-h-0 flex flex-col text-pn">
        {tabs && (
          <SettingsTabStrip role="tablist" aria-label={tabs.label} className="shrink-0 px-4 sm:px-6">
            {tabs.items.map((tb) => (
              <button key={tb.id} type="button" data-setting={`${pane}.${tb.id}`} role="tab" aria-selected={tb.on}
                onClick={tb.pick} className={settingsTabClass(tb.on)}>
                {tb.icon}
                <span>{tb.label}</span>
              </button>
            ))}
          </SettingsTabStrip>
        )}
        <div className="flex-1 min-h-0 overflow-y-auto flex flex-col">
          <div className={`px-6${pane === 'tasks' && tasksTab === 'ninja' ? '' : ' divide-y divide-divider'}${isTasksCheckboxes ? ' flex-1 flex flex-col' : ''}`}>{rows}</div>
          {!hideBottomReset && (
            <div className="px-6 pb-4">
              <ResetDefaultsButton key={`${pane}.${pane === 'editor' ? editorTab : ''}`} onReset={reset} />
            </div>
          )}
        </div>
      </div>
    );
  }

  // ---- Popover: the footer quick menu -------------------------------------
  // The four settings reached for mid-session, one compact row each, and a
  // door to each of the three panes the rest live on. No help lines: the
  // note behind the popover shows every change as it is made.
  const quickRow = (glyph: Icon, title: string, buttons: ReactNode) => (
    <div className="px-4 py-2">
      <RowTitle icon={glyph}>{title}</RowTitle>
      <div className={`mt-1.5 ${SETTINGS_TRACK}`}>{buttons}</div>
    </div>
  );
  const painted: Theme = theme;
  const paintedChoice = painted === 'dark' ? darkTheme : lightTheme;
  // A custom theme's name is the second field of its code.
  const activeName = customIdOf(paintedChoice)
    ? (paintedSlot(painted).snapshot?.code.split(':')[1] ?? '')
    : THEME_DISPLAY_NAME[paintedChoice as ColorTheme];
  const builtins: readonly ThemeChoice[] = painted === 'dark' ? DARK_THEMES : LIGHT_THEMES;
  const quickThemes = quickThemesFor(painted, quickMarks, (c) => customIdOf(c) !== null || builtins.includes(c));
  const doors: { pane: AppearancePane; label: string; glyph: Icon }[] = [
    { pane: 'design', label: t('notes:settings.appearanceLabel'), glyph: Palette },
    { pane: 'editor', label: t('notes:settings.editorLabel'), glyph: PencilLine },
    { pane: 'lists', label: t('notes:settings.listsLabel'), glyph: ListBullets },
    { pane: 'tasks', label: t('shell:tagsRail.tasks'), glyph: PILLAR_GLYPHS.tasks },
  ];
  return (
    <div
      ref={panelRef}
      className={`fixed z-50 w-80 max-w-[calc(100vw-1rem)] max-h-[calc(100dvh-4rem)] flex flex-col bg-surface-2 border border-divider rounded-lg shadow-xl text-pn ${!trigger ? 'bottom-12 end-4' : centred ? 'left-1/2 -translate-x-1/2' : ''}`}
      style={trigger ? { top: popPos?.top ?? 0, left: centred ? undefined : popPos?.left ?? 0, maxHeight: popPos?.maxHeight, visibility: popPos ? 'visible' : 'hidden' } : undefined}
    >
      <div className="shrink-0 flex items-center gap-2.5 px-4 pt-3 pb-1">
        <AccentBar />
        <h2 className="text-body font-semibold">{t('notes:settings.appearanceLabel')}</h2>
        <HeadlineRule />
        <CloseButton onClick={handleClose} />
      </div>

      {/* The rows scroll between the pinned header and the pinned doors: the
          panel grows upward from the footer, so a short window would push its
          top off screen. */}
      <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain pb-2">
        {quickRow(TextT, t('appearance.textSizeTitle'), textSizeButtons)}
        {quickRow(TextAlignJustify, t('appearance.lineSpacingTitle'), lineSpacingButtons)}
        {quickRow(FrameCorners, t('appearance.contentWidthTitle'), contentWidthButtons)}
        {/* The favorites of the mode on screen: up to three starred themes,
            an empty slot for each one missing, and the active theme on a row
            of its own when it is not one of them. */}
        <div className="px-4 py-2">
          <div className="flex items-center gap-2">
            <RowTitle icon={Star}>{t('appearance.favoriteThemes')}</RowTitle>
            {onOpenAll && (
              <button
                type="button"
                onClick={() => onOpenAll('design', 'appearance.theme')}
                className="ms-auto inline-flex items-center gap-0.5 text-small font-medium text-accent hover:underline"
              >
                {t('common:ninja.allThemes')}
                <CaretRight className="rtl:-scale-x-100" aria-hidden="true" />
              </button>
            )}
          </div>
          <div className="pn-theme-grid mt-1.5 grid grid-cols-3 gap-1.5">
            {quickThemes.map((choice) => {
              const id = customIdOf(choice);
              return id ? (
                <Suspense key={choice} fallback={null}>
                  <ExtraThemeCards mode={painted} compact ctx={galleryCtx} only={id} />
                </Suspense>
              ) : (
                themeCard(painted, choice as ColorTheme, paintedChoice === choice, true)
              );
            })}
            {Array.from({ length: QUICK_THEMES_MAX - quickThemes.length }, (_, i) => (
              <button
                key={`empty-${i}`}
                type="button"
                onClick={() => onOpenAll?.('design', 'appearance.theme')}
                disabled={!onOpenAll}
                className="flex min-h-[3.25rem] flex-col items-center justify-center gap-0.5 rounded-lg border border-dashed border-divider text-meta font-medium text-pn-muted hover:border-pn-muted hover:text-pn-soft transition"
              >
                <Star aria-hidden="true" />
                {t('appearance.favoriteEmpty')}
              </button>
            ))}
          </div>
          {(() => {
            const promoTarget = seasonalPromo ? seasonalPromoTarget(seasonalPromo, painted) : null;
            const promoChoice = promoTarget ? customChoice(promoTarget.id) : null;
            const promoActive = !!promoTarget && painted === promoTarget.mode && paintedChoice === promoChoice;
            const activeNotInQuick = !quickThemes.includes(paintedChoice);
            const showExtraActiveChip = activeNotInQuick && !promoActive;
            const showStarredEffectChip = !activeNotInQuick && !promoActive && activeSeasonalEffect !== null;
            return (
              <>
                {promoTarget && (
                  <div
                    className={`mt-1.5 flex items-center gap-2 rounded-lg border px-2 py-1.5 text-meta font-medium transition ${
                      promoActive
                        ? 'border-accent bg-accent/10 text-pn'
                        : 'border-divider bg-surface-1 text-pn hover:border-pn-muted'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => handleSeasonalPick(promoTarget.mode, promoTarget.id)}
                      className="min-w-0 flex-1 flex items-center gap-2 text-start"
                    >
                      <SeasonalChipIcon effect={promoTarget.effect} />
                      <span className="min-w-0 flex-1 truncate flex items-center gap-1.5" dir="auto">
                        <span className="truncate font-semibold">{promoTarget.label}</span>
                        {!promoActive && !isPro && (
                          <span className="shrink-0 rounded-full bg-track px-1.5 py-0.5 text-meta font-medium text-pn-muted">
                            {t('shell:free')}
                          </span>
                        )}
                      </span>
                      {!promoActive && (
                        <span className="shrink-0 text-accent font-medium">{t('appearance.seasonalTry')}</span>
                      )}
                    </button>
                    {promoActive && (
                      <SeasonalEffectPill
                        effect={promoTarget.effect}
                        on={seasonalEffectEnabled}
                        onToggle={() => setSeasonalEffectEnabled(!seasonalEffectEnabled)}
                      />
                    )}
                  </div>
                )}
                {showExtraActiveChip && (
                  <div className="mt-1.5 flex items-center gap-2 rounded-lg border border-accent px-2 py-1.5 text-meta font-medium">
                    {activeSeasonalEffect ? (
                      <SeasonalChipIcon effect={activeSeasonalEffect} />
                    ) : (
                      <span className="h-3.5 w-3.5 shrink-0 rounded" style={{ backgroundColor: 'rgb(var(--pn-accent))' }} aria-hidden="true" />
                    )}
                    <span className="min-w-0 flex-1 truncate" dir="auto">{activeName}</span>
                    {activeSeasonalEffect && (
                      <SeasonalEffectPill
                        effect={activeSeasonalEffect}
                        on={seasonalEffectEnabled}
                        onToggle={() => setSeasonalEffectEnabled(!seasonalEffectEnabled)}
                      />
                    )}
                    <button
                      type="button"
                      onClick={() => starTheme(painted, paintedChoice)}
                      aria-label={t('appearance.favoriteAdd', { name: activeName })}
                      className="inline-flex shrink-0 items-center gap-1 text-accent hover:underline"
                    >
                      <Star aria-hidden="true" />
                      {t('appearance.favoriteAddShort')}
                    </button>
                  </div>
                )}
                {showStarredEffectChip && activeSeasonalEffect && (
                  <div className="mt-1.5 flex items-center gap-2 rounded-lg border border-accent bg-accent/10 px-2 py-1.5 text-meta font-medium">
                    <SeasonalChipIcon effect={activeSeasonalEffect} />
                    <span className="min-w-0 flex-1 truncate font-semibold" dir="auto">{activeName}</span>
                    <SeasonalEffectPill
                      effect={activeSeasonalEffect}
                      on={seasonalEffectEnabled}
                      onToggle={() => setSeasonalEffectEnabled(!seasonalEffectEnabled)}
                    />
                  </div>
                )}
              </>
            );
          })()}
          {unlockNudge}
        </div>
        {/* Mode last: the popover opens upward, so the last row sits nearest
            the button, and Mode is the one reached for most. */}
        {quickRow(CircleHalf, t('appearance.modeTitle'), modeButtons)}
      </div>

      {/* Everything else lives on one of four panes since the split, so the
          popover opens each of them in a 2x2 grid that leaves room for long
          translated labels. */}
      {onOpenAll && (
        <div className="shrink-0 grid grid-cols-2 gap-1.5 p-2 border-t border-divider">
          {doors.map(({ pane: target, label, glyph: Glyph }) => (
            <button
              key={target}
              type="button"
              onClick={() => onOpenAll(target)}
              className="group flex items-center gap-2 min-w-0 rounded-md bg-track/55 px-2.5 py-2 text-small font-medium text-pn-soft hover:bg-track hover:text-pn transition text-start"
            >
              <Glyph className="text-accent shrink-0" aria-hidden="true" />
              <span className="min-w-0 flex-1 truncate">{label}</span>
              <CaretRight className="text-pn-muted group-hover:text-accent shrink-0 transition" aria-hidden="true" />
            </button>
          ))}
        </div>
      )}
    </div>
  );

}

interface PreviewTaskItem {
  id: string;
  done: boolean;
}

const INITIAL_WHEN_CHECKED: Record<CheckedTaskBehavior, PreviewTaskItem[]> = {
  keep: [
    { id: 'a', done: false },
    { id: 'b', done: true },
    { id: 'c', done: false },
  ],
  sink: [
    { id: 'a', done: false },
    { id: 'b', done: false },
    { id: 'c', done: true },
  ],
  group: [
    { id: 'a', done: false },
    { id: 'b', done: true },
  ],
};

function WhenCheckedPreviewCards({
  value,
  checkedTaskStyle,
  onChange,
}: {
  value: CheckedTaskBehavior;
  checkedTaskStyle: CheckedTaskStyle;
  onChange: (next: CheckedTaskBehavior) => void;
}) {
  const { t } = useTranslation(['settings', 'notes', 'editor']);
  const [lists, setLists] = useState<Record<CheckedTaskBehavior, PreviewTaskItem[]>>(INITIAL_WHEN_CHECKED);
  const [groupOpen, setGroupOpen] = useState(true);

  const fade = checkedTaskStyle === 'fade-strike' || checkedTaskStyle === 'fade';
  const strike = checkedTaskStyle === 'fade-strike' || checkedTaskStyle === 'strike';

  function toggleItem(mode: CheckedTaskBehavior, itemId: string) {
    const prevItem = lists[mode].find((item) => item.id === itemId);
    const willCheck = prevItem ? !prevItem.done : false;
    setLists((prev) => ({
      ...prev,
      [mode]: prev[mode].map((item) => (item.id === itemId ? { ...item, done: !item.done } : item)),
    }));
    if (willCheck) {
      const targetId = `pn-when-checked-${mode}-${itemId}`;
      const fallbackGroupBtnId = `pn-when-checked-group-toggle`;
      triggerCheckboxEffectAt(
        () =>
          document.getElementById(targetId) ??
          (mode === 'group' ? document.getElementById(fallbackGroupBtnId) : null),
        { waitFrames: 2 },
      );
    }
  }

  return (
    <div
      role="group"
      aria-label={t('appearance.sinkCheckedTitle')}
      className="grid grid-cols-1 sm:grid-cols-3 gap-2"
    >
      {(['keep', 'sink', 'group'] as const).map((mode) => {
        const on = value === mode;
        const labelKey =
          mode === 'keep'
            ? 'appearance.sinkCheckedKeep'
            : mode === 'sink'
              ? 'appearance.sinkCheckedDown'
              : 'appearance.sinkCheckedGroup';
        const items = lists[mode];
        const openItems = items.filter((item) => !item.done);
        const doneItems = items.filter((item) => item.done);

        const renderRow = (item: PreviewTaskItem, indent = false) => {
          const inputId = `pn-when-checked-${mode}-${item.id}`;
          return (
            <div
              key={item.id}
              data-task-row="1"
              onClick={(e) => e.stopPropagation()}
              className={`flex items-center gap-2 min-w-0${indent ? ' ps-4' : ''}`}
            >
              <TaskCheckbox
                id={inputId}
                checked={item.done}
                data-pn-effect-preview="1"
                onChange={() => toggleItem(mode, item.id)}
              />
              <label
                htmlFor={inputId}
                className={`truncate cursor-pointer select-none text-pn transition-opacity duration-150 ${
                  item.done ? `${strike ? 'line-through ' : ''}${fade ? 'opacity-60' : ''}` : ''
                }`}
              >
                {item.done ? t('appearance.checkedTaskStyleSample') : t('notes:newMenu.task')}
              </label>
            </div>
          );
        };

        return (
          <div
            key={mode}
            onClick={() => onChange(mode)}
            className={`${SETTINGS_CARD} px-3 py-2.5 items-stretch ${on ? SETTINGS_CARD_ON : SETTINGS_CARD_REST}`}
          >
            <div className="min-w-0 w-full flex flex-col gap-2">
              <div className="flex flex-col gap-1.5 text-body min-w-0">
                {mode === 'keep' && items.map((item) => renderRow(item))}
                {mode === 'sink' && [...openItems, ...doneItems].map((item) => renderRow(item))}
                {mode === 'group' && (
                  <>
                    {openItems.map((item) => renderRow(item))}
                    {doneItems.length > 0 && (
                      <>
                        <button
                          id="pn-when-checked-group-toggle"
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            setGroupOpen((o) => !o);
                          }}
                          className="flex items-center gap-1 min-w-0 text-compact text-pn-soft hover:text-pn transition text-start"
                        >
                          {groupOpen ? (
                            <CaretDown size={12} weight="bold" className="text-pn-muted shrink-0" aria-hidden="true" />
                          ) : (
                            <CaretRight size={12} weight="bold" className="text-pn-muted shrink-0" aria-hidden="true" />
                          )}
                          <span className="truncate font-semibold text-pn">{t('editor:completedTasks.title')}</span>
                          <span className="text-pn-muted tabular-nums shrink-0">({doneItems.length})</span>
                        </button>
                        {groupOpen && doneItems.map((item) => renderRow(item, true))}
                      </>
                    )}
                  </>
                )}
              </div>
              <button
                type="button"
                aria-pressed={on}
                onClick={(e) => {
                  e.stopPropagation();
                  onChange(mode);
                }}
                className={`mt-auto text-start text-compact truncate ${on ? 'font-semibold text-accent-strong' : 'text-pn-soft'}`}
              >
                {t(labelKey)}
              </button>
            </div>
          </div>
        );
      })}
    </div>
  );
}

function makeCheckedStylePreviewMap(active: CheckedTaskStyle): Record<CheckedTaskStyle, boolean> {
  return {
    'fade-strike': active === 'fade-strike',
    fade: active === 'fade',
    strike: active === 'strike',
    none: active === 'none',
  };
}

function CheckedStylePreviewCards({
  value,
  onChange,
}: {
  value: CheckedTaskStyle;
  onChange: (next: CheckedTaskStyle) => void;
}) {
  const { t } = useTranslation('settings');
  const [checkedMap, setCheckedMap] = useState<Record<CheckedTaskStyle, boolean>>(() =>
    makeCheckedStylePreviewMap(value),
  );

  // Sync preview ticks whenever the active style changes: active tile ticks checked
  // to demonstrate its style, inactive tiles rest unchecked by default.
  useEffect(() => {
    setCheckedMap(makeCheckedStylePreviewMap(value));
  }, [value]);

  function activateStyle(style: CheckedTaskStyle) {
    const wasChecked = checkedMap[style];
    onChange(style);
    setCheckedMap(makeCheckedStylePreviewMap(style));
    if (!wasChecked) {
      triggerCheckboxEffectAt(() => document.getElementById(`pn-checked-style-${style}`), { waitFrames: 1 });
    }
  }

  function toggleStyleBox(style: CheckedTaskStyle) {
    const willCheck = !checkedMap[style];
    setCheckedMap((prev) => ({ ...prev, [style]: willCheck }));
    if (willCheck) {
      triggerCheckboxEffectAt(() => document.getElementById(`pn-checked-style-${style}`), { waitFrames: 1 });
    }
  }

  return (
    <div
      role="group"
      aria-label={t('appearance.checkedTaskStyleTitle')}
      className="grid grid-cols-2 sm:grid-cols-4 gap-2"
    >
      {CHECKED_TASK_STYLES.map((style) => {
        const on = value === style;
        const checked = checkedMap[style];
        const fade = checked && (style === 'fade-strike' || style === 'fade');
        const strike = checked && (style === 'fade-strike' || style === 'strike');
        const labelKey =
          style === 'fade-strike'
            ? 'appearance.checkedTaskStyleFadeStrike'
            : style === 'fade'
              ? 'appearance.checkedTaskStyleFade'
              : style === 'strike'
                ? 'appearance.checkedTaskStyleStrike'
                : 'appearance.checkedTaskStyleNone';
        const inputId = `pn-checked-style-${style}`;

        return (
          <div
            key={style}
            onClick={() => activateStyle(style)}
            className={`${SETTINGS_CARD} px-3 py-2.5 items-stretch ${on ? SETTINGS_CARD_ON : SETTINGS_CARD_REST}`}
          >
            <div className="min-w-0 w-full flex flex-col gap-2">
              <div
                data-task-row="1"
                onClick={(e) => e.stopPropagation()}
                className="flex items-center gap-2 text-body text-pn min-w-0"
              >
                <TaskCheckbox
                  id={inputId}
                  checked={checked}
                  data-pn-effect-preview="1"
                  onChange={() => toggleStyleBox(style)}
                />
                <label
                  htmlFor={inputId}
                  className={`truncate cursor-pointer select-none transition-opacity duration-150 ${
                    strike ? 'line-through' : ''
                  } ${fade ? 'opacity-60' : ''}`}
                >
                  {t('appearance.checkedTaskStyleSample')}
                </label>
              </div>
              <button
                type="button"
                aria-pressed={on}
                onClick={(e) => {
                  e.stopPropagation();
                  activateStyle(style);
                }}
                className={`text-start text-compact truncate ${on ? 'font-semibold text-accent-strong' : 'text-pn-soft'}`}
              >
                {t(labelKey)}
              </button>
            </div>
          </div>
        );
      })}
    </div>
  );
}

/** Compact 18px badge icon for the seasonal quick-menu chip. */
function SeasonalChipIcon({ effect }: { effect: SeasonalEffect }) {
  const uid = useId().replace(/:/g, '');
  if (effect === 'snow') {
    const red = `pn-sc-r-${uid}`;
    return (
      <svg viewBox="0 0 100 100" className="h-[18px] w-[18px] shrink-0" aria-hidden="true">
        <defs>
          <linearGradient id={red} x1="15%" y1="10%" x2="88%" y2="85%">
            <stop offset="0%" stopColor="#EB263B" />
            <stop offset="100%" stopColor="#990F20" />
          </linearGradient>
        </defs>
        <path
          d="M18 68 C22 34 41 16 65 18 C77 19 86 27 88 38 C80 35 72 37 68 43 C73 50 76 59 77 68 Z"
          fill={`url(#${red})`}
          stroke="#750A17"
          strokeWidth="3"
          strokeLinejoin="round"
        />
        <rect x="11" y="64" width="72" height="19" rx="9.5" fill="#FFFFFF" stroke="#9BB0C7" strokeWidth="3" />
        <circle cx="84" cy="44" r="11" fill="#FFFFFF" stroke="#9BB0C7" strokeWidth="3" />
      </svg>
    );
  }
  const core = `pn-sc-ny-${uid}`;
  return (
    <svg viewBox="0 0 100 100" className="h-[18px] w-[18px] shrink-0" aria-hidden="true">
      <defs>
        <radialGradient id={core} cx="50%" cy="50%" r="50%">
          <stop offset="0%" stopColor="#FFFFFF" />
          <stop offset="100%" stopColor="#F8CE5C" />
        </radialGradient>
      </defs>
      <circle cx="50" cy="50" r="46" fill="#0D091A" />
      <g stroke="#F8CE5C" strokeWidth="4.2" strokeLinecap="round">
        <line x1="50" y1="50" x2="50" y2="14" />
        <line x1="50" y1="50" x2="50" y2="86" />
        <line x1="50" y1="50" x2="14" y2="50" />
        <line x1="50" y1="50" x2="86" y2="50" />
        <line x1="50" y1="50" x2="25" y2="25" />
        <line x1="50" y1="50" x2="75" y2="75" />
        <line x1="50" y1="50" x2="75" y2="25" />
        <line x1="50" y1="50" x2="25" y2="75" />
      </g>
      <circle cx="50" cy="50" r="11" fill={`url(#${core})`} />
    </svg>
  );
}

/** Compact inline toggle pill for a seasonal theme's ambient canvas effect. */
function SeasonalEffectPill({
  effect,
  on,
  onToggle,
}: {
  effect: SeasonalEffect;
  on: boolean;
  onToggle: () => void;
}) {
  const { t } = useTranslation('settings');
  const Glyph = effect === 'snow' ? Snowflake : Sparkle;
  const label = on
    ? effect === 'snow'
      ? t('appearance.seasonalSnow')
      : t('appearance.checkboxEffects.items.fireworks')
    : t('appearance.spellCheckOff');
  const ariaLabel = effect === 'snow' ? t('appearance.seasonalSnowToggle') : t('appearance.seasonalFireworksToggle');
  return (
    <button
      type="button"
      aria-pressed={on}
      aria-label={ariaLabel}
      onClick={(e) => {
        e.stopPropagation();
        onToggle();
      }}
      className={`${settingsChipClass(on)} shrink-0 gap-1`}
    >
      <Glyph aria-hidden="true" />
      <span>{label}</span>
    </button>
  );
}
