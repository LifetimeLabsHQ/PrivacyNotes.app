import { useNinjaTasks } from './quickSwitcher/taskCapture';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent, type TouchEvent as ReactTouchEvent } from 'react';
import { useTranslation } from 'react-i18next';
import type { LocalNote } from './db';
import type { HelpLocaleBundle } from './helpIndexData';
import type { HelpArticle } from './helpSearch';
import type { Group, QuickSwitcherProps, Row } from './quickSwitcher/types';
import { HELP_LIMIT, PREFIX_ENTRY } from './quickSwitcher/types';
import { FooterHints, GROUP_HEADER, GROUP_RULE, GuideButtons, ItemPreview, LIST_FADE, ModeButtons, ScopeBanner, SpaceTabs, optionId } from './quickSwitcher/parts';
import { useFoundRows, useSwitcherSearch } from './quickSwitcher/foundRows';
import { buildActionRows, buildCalculationRows, buildCountRows, buildDayRows, buildFolderPathLookup, buildFolderRows, buildItemRows, buildLoremRows, buildNewFilterRows, buildTagRows, previewItem } from './quickSwitcher/searchRows';
import { buildBaseEntries, buildCommandRows, buildGalleryEntries, buildRecentCommandRows, buildSettingRows, buildThemeEntries, buildThemeRows, buildTopRows, loadGalleryCatalog, peekGalleryCatalog } from './quickSwitcher/commandRows';
import { buildAddWords, buildAppendRows, buildAppendTaskPreviews, buildCreateRows, buildExampleRows, buildMakeRows, buildQuickAddReadCtx, buildSyntaxRows, resolveAppend, resolveItemText } from './quickSwitcher/quickAddRows';
import { buildGroups, buildPinnedRows } from './quickSwitcher/buildGroups';
import { buildOtherSpaceRows, buildSpaceRows, buildSwitchEntries, landingSpace, spaceTabs } from './quickSwitcher/spaceRows';
import { nextSpaceView, type SpaceView } from './spaces';
import { useSpaces } from './SpacesContext';
import { isCheckIn } from './notesViewUtils';
import { openSwitcherRow } from './quickSwitcher/openRow';
import { renderSwitcherRow, type RowRenderContext } from './quickSwitcher/rowRenderer';
import { CALCULATE_PREFIX, CREATE_PREFIX, HELP_PREFIX, asWebAddress, emptyMessage, readSwitcherQuery } from './switcherQuery';
import { helpIdFromHref } from './helpIndexData';
import { findHelpArticle, loadHelpIndex, searchHelpBundle } from './helpSearch';
import { HelpArticlePreview } from './HelpArticlePreview';
import { useEscapeToClose } from './useEscapeToClose';
import { useSwipeDownDismiss } from './useSwipeDownDismiss';
import { isImeComposing } from './imeComposing';
import { foldForMatch } from './textMatch';
import { activeLocale, ensureSettingsSearchLoaded } from './i18n';
import { ArrowCounterClockwise, ArrowLeft, Calculator } from './icons';
import { HoverLabel } from './HoverLabel';
import { NinjaIcon, ninjaGaze, useNinjaTyping } from './NinjaIcon';
import { NINJA_PICK_MOD, isNinjaDragHandle, ninjaPickIndex, pastedNinjaList } from './ninjaHost';
import { helpPath } from './localeRoutes';
import { isHelpArticleId } from './ninjaHelpOpener';
import { openExternal } from './openExternal';
import { siteHref } from './siteLinks';
import { APP_KEYS, DESKTOP_APP, KEY_OS, keyText, matchesKey } from './shortcutMatch';
import { COMMAND_PREFIX } from './commandPalette';
import { railLabels } from './settingsSearch/SettingsSearchResults';
import { LooksContext, NO_LOOKS, useItemLookResolver } from './looks/LookGlyph';
import { CloseButton, IconButton, Kbd } from './ui';
import { useIsSmallScreen, useIsTouchDevice } from './useIsMobile';
import { HideKeyboardButton } from './HideKeyboardButton';
import { dismissSoftKeyboard } from './softKeyboard';
import { keyboardViewportHeightClass, useKeyboardOpen } from './useKeyboardOpen';
import { readPicks, readRecentCommands } from './ninjaFeatures';
import { useTheme } from './theme';
import { NO_TEXT_ASSIST } from './formFields';

type ActionPage = {
  n: LocalNote;
  query: string;
  row: number;
  submenu?: string;
  previous?: ActionPage;
};

// The same dialog drives the in-app palette and the desktop Ninja box.
export default function QuickSwitcher({
  isolated = false,
  scopeBanner,
  placeholder,
  initialQuery = '',
  initialHelpId,
  notes,
  recentIds,
  titleOf,
  sectionOf,
  canOpenInTab,
  forceNewTab = false,
  onOpen,
  linkOf,
  onEditLink,
  sectionIcons,
  onOpenSetting,
  listSearch,
  commands,
  files,
  filesSection,
  onOpenFile,
  markdown,
  onOpenMarkdown,
  quickAdd,
  filters,
  bodyOf,
  actionsOf,
  currentItemId,
  onGoToDay,
  onCountDays,
  countBoth = false,
  daySection,
  themes,
  textTools,
  onUseGalleryTemplate,
  spaces,
  remote,
  learn,
  onClose,
}: QuickSwitcherProps) {
  const { t } = useTranslation('common');
  const { t: tShell } = useTranslation('shell');
  const { trackersVisible: spaceTrackersVisible } = useSpaces();
  const trackersVisible = isolated ? false : spaceTrackersVisible;
  const activeSpaces = isolated ? undefined : spaces;
  const activeRemote = isolated ? undefined : remote;
  const activeMarkdown = isolated ? undefined : markdown;
  const activeThemes = isolated ? undefined : themes;
  const isSmallScreen = useIsSmallScreen();
  const isTouch = useIsTouchDevice();
  const keyboardUp = useKeyboardOpen();
  const inputRef = useRef<HTMLInputElement>(null);
  const hideKeyboard = useCallback(() => { inputRef.current?.blur(); dismissSoftKeyboard(); }, []);
  const listTouchY = useRef<number | null>(null);
  const onListTouchStart = useCallback((e: ReactTouchEvent) => { listTouchY.current = e.touches[0]?.clientY ?? null; }, []);
  const onListTouchMove = useCallback((e: ReactTouchEvent) => {
    if (listTouchY.current === null) return;
    const y = e.touches[0]?.clientY;
    if (y !== undefined && Math.abs(y - listTouchY.current) > 8) {
      listTouchY.current = null;
      hideKeyboard();
    }
  }, [hideKeyboard]);
  const onListTouchEnd = useCallback(() => { listTouchY.current = null; }, []);
  const outerItemLook = useItemLookResolver();
  const itemLook: typeof outerItemLook = isolated ? () => ({ look: null }) : outerItemLook;
  const [query, changeQuery] = useState(initialQuery);
  const ninjaTasks = useNinjaTasks(quickAdd, query, onClose, { titleOf, sectionOf }, isolated);
  const ninjaTyping = useNinjaTyping();
  const [active, setActive] = useState(0);
  const [preview, setPreview] = useState(false);
  const setQuery: typeof changeQuery = (next) => {
    ninjaTasks.clear();
    setPreview(false);
    ninjaTyping.onQuery(typeof next === 'function' ? next(query) : next);
    changeQuery(next);
  };
  // Tab on an item lists its own menu in place of the rows; the query typed
  // before comes back with Escape, Shift+Tab or a Backspace on an empty field.
  const [actionsFor, setActionsFor] = useState<ActionPage | null>(null);
  const restoreRow = useRef<number | null>(null);
  const leavePreview = (row = active) => { restoreRow.current = row; setPreview(false); };
  const leaveActions = () => {
    if (!actionsFor) return;
    setQuery(actionsFor.query);
    setActionsFor(actionsFor.previous ?? null);
    setActive(actionsFor.row);
    restoreRow.current = actionsFor.row;
  };
  // Offline Help article preview stack: clicking Read (or Shift+Enter) on a
  // Help row, or clicking an in-app guide link (`initialHelpId`), opens the
  // article right inside Ninja; internal /help/<id> links push onto the stack.
  const [helpPreviewStack, setHelpPreviewStack] = useState<HelpArticle[]>([]);
  const [initialHelpDone, setInitialHelpDone] = useState(!initialHelpId);
  const previewArticle = helpPreviewStack.length ? helpPreviewStack[helpPreviewStack.length - 1]! : null;
  const previewScrollRef = useRef<HTMLDivElement>(null);
  const leaveHelpPreview = () => setHelpPreviewStack((prev) => prev.slice(0, -1));
  const backdropRef = useRef<HTMLDivElement>(null);
  const dialogRef = useRef<HTMLDivElement>(null);
  const setDialogRef = useCallback((el: HTMLDivElement | null) => {
    dialogRef.current = el;
    if (typeof activeRemote === 'function') activeRemote(el);
    else if (activeRemote && 'current' in activeRemote) (activeRemote as { current: HTMLDivElement | null }).current = el;
  }, [activeRemote]);
  const onTop = useEscapeToClose(() => (
    previewArticle
      ? (helpPreviewStack.length > 1 || !initialHelpId ? leaveHelpPreview() : onClose())
      : preview ? leavePreview() : actionsFor ? leaveActions() : onClose()
  ));
  // The focus goes back where it was when the box closes and nothing else
  // took it (Esc, a ">>", a command that opens nothing): the caret returns to
  // the note being written, so the next key types there and is no shortcut.
  // Read on the first render, before the field takes the focus.
  const [focusBefore] = useState(() => document.activeElement);
  const skipRestoreFocus = useRef(false);
  const cancelNinjaTyping = ninjaTyping.cancel;
  useEffect(() => () => {
    cancelNinjaTyping();
    if (skipRestoreFocus.current) return;
    requestAnimationFrame(() => {
      const now = document.activeElement;
      if (focusBefore instanceof HTMLElement && focusBefore.isConnected && (!now || now === document.body)) {
        focusBefore.focus({ preventScroll: true });
      }
    });
  }, [focusBefore, cancelNinjaTyping]);
  // Came in through New tag or New folder: the Create row leads, so Enter
  // after the name makes it. Ends with the prefix.
  const [creatingFilter, setCreatingFilter] = useState(false);
  // Dragged by anything that is not a control, as the box above other apps is
  // (ninja.rs). The place is not kept: the next open is centred again. A drag
  // that ends over the backdrop must not close the switcher.
  const [offset, setOffset] = useState({ x: 0, y: 0 });
  const dragged = useRef(false);
  const startDrag = (e: ReactPointerEvent) => {
    if (activeRemote || e.pointerType !== 'mouse' || e.button !== 0 || !isNinjaDragHandle(e.target)) return;
    const from = { x: e.clientX - offset.x, y: e.clientY - offset.y };
    const move = (ev: PointerEvent) => {
      dragged.current = true;
      setOffset({ x: ev.clientX - from.x, y: ev.clientY - from.y });
    };
    const end = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', end);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', end);
  };
  // A row picks the pointer only when the pointer moves. The panel opens under
  // a still pointer (a click on a calendar cell), and the browser sends a move
  // at the same place when a row lands under it; that must not take the
  // highlight from the first row, or Enter runs the wrong row.
  const pointer = useRef<{ x: number; y: number } | null>(null);
  const hover = (i: number, e: { clientX: number; clientY: number }) => {
    const last = pointer.current;
    pointer.current = { x: e.clientX, y: e.clientY };
    if (last && (last.x !== e.clientX || last.y !== e.clientY)) {
      setActive(i);
    }
  };
  // On dual-action rows (bookmarks: Open/Edit; Help: Preview/Open), keep the
  // chosen pill sticky across rows of the same kind while arrowing up/down.
  const [actionAt, setActionAt] = useState<{ kind: 'link' | 'help'; which: 0 | 1 } | null>(null);
  // The settings search also reads the keyword lists, which load here.
  const [settingsReady, setSettingsReady] = useState(false);
  const [galleryCatalog, setGalleryCatalog] = useState(peekGalleryCatalog);
  useEffect(() => {
    if (isolated) return;
    if (onOpenSetting) void ensureSettingsSearchLoaded().catch((err) => console.warn('[switcher] settings search failed to load:', err)).then(() => setSettingsReady(true));
    if (onUseGalleryTemplate && !galleryCatalog.length) void loadGalleryCatalog().then(setGalleryCatalog);
  }, [isolated, onOpenSetting, onUseGalleryTemplate, galleryCatalog.length]);

  // The words that open the quick add as "+" does: English everywhere, and
  // the reader's own from the quick add catalog.
  const hasQuickAdd = !!quickAdd;
  const addWords = useMemo(() => buildAddWords(hasQuickAdd), [hasQuickAdd]);
  // The words that enter Help search as "?" does: English "help" everywhere,
  // plus the active language's Help label (e.g. "hilfe" in German). Results
  // themselves always stay in the active language.
  const helpWords = useMemo(() => {
    const local = foldForMatch(t('notes:settings.helpLabel'));
    return local && local !== 'help' ? ['help', local] : ['help'];
  }, [t]);
  // The first character, or an add/help word, picks the mode (switcherQuery.ts).
  // After it the quick add's own "#tag" and "/Folder" keep their meaning.
  const typed = readSwitcherQuery(query, !!filters, addWords, helpWords, !!activeSpaces);
  const spaceRows = useMemo(
    (): Row[] => typed.mode === 'spaces' && activeSpaces ? buildSpaceRows(activeSpaces, typed.text, tShell) : [],
    [typed.mode, typed.text, activeSpaces, tShell],
  );
  // "@john" names no space: it is a title, and the rows are a jump's.
  const plain = actionsFor || (typed.mode === 'create' && !quickAdd) || (typed.mode === 'spaces' && !spaceRows.length);
  const read = plain ? { mode: 'jump' as const, text: query.trim() } : typed;
  const mode = read.mode;
  const creating = mode === 'create';
  const commandMode = mode === 'commands';
  const helpMode = mode === 'help';
  const scope: 'tags' | 'folders' | null = mode === 'tags' || mode === 'folders' ? mode : null;
  const q = read.text;
  const calculating = mode === 'calculate';
  const browse = mode === 'jump' && !actionsFor;
  const showModes = browse && !query && !forceNewTab;
  const seededMode = !actionsFor && (initialQuery === CREATE_PREFIX || initialQuery === COMMAND_PREFIX || initialQuery === HELP_PREFIX)
    && query.startsWith(initialQuery);
  const showGuides = !!learn && helpMode && !q;
  // Lazy-load this locale's stripped full-text Help index only once the user
  // enters Help mode ("?" or "help "), so normal Ninja use loads zero FAQ bytes.
  const locale = activeLocale();
  const [helpBundle, setHelpBundle] = useState<{ locale: string; data: HelpLocaleBundle } | null>(null);
  useEffect(() => {
    if (!helpMode || helpBundle?.locale === locale) return;
    let live = true;
    void loadHelpIndex(locale)
      .then((data) => { if (live) setHelpBundle({ locale, data }); })
      .catch((err) => console.warn('[switcher] help index failed to load:', err));
    return () => { live = false; };
  }, [helpMode, locale, helpBundle?.locale]);
  useEffect(() => {
    if (!initialHelpId || !isHelpArticleId(initialHelpId) || initialHelpDone || helpBundle?.locale !== locale) return;
    setInitialHelpDone(true);
    const article = findHelpArticle(helpBundle.data, initialHelpId);
    if (article) {
      setHelpPreviewStack([article]);
      if (isTouch || keyboardUp) hideKeyboard();
      return;
    }
    onClose();
    openExternal(siteHref(`${helpPath(locale)}/${initialHelpId}`));
  }, [initialHelpId, initialHelpDone, helpBundle, locale, isTouch, keyboardUp, hideKeyboard, onClose]);
  const helpRows = useMemo((): Row[] => {
    if (!helpMode || helpBundle?.locale !== locale) return [];
    return searchHelpBundle(helpBundle.data, q, HELP_LIMIT).map((hit): Row => ({ kind: 'helpHit', hit }));
  }, [helpMode, helpBundle, locale, q]);
  const append = useMemo(
    () => resolveAppend({ creating, mode, actionsFor, quickAdd, q, notes, titleOf }),
    [creating, mode, actionsFor, quickAdd, q, notes, titleOf],
  );
  const createText = append ? append.text : q;
  const baseEntries = useMemo(() => buildBaseEntries(commands, filters, t), [commands, filters, t]);
  // The spaces follow the sections, ahead of Ninja's own prefix rows.
  const entries = useMemo(() => {
    const own = baseEntries.findIndex((e) => e.id === PREFIX_ENTRY.calculator);
    return [...baseEntries.slice(0, own), ...buildSwitchEntries(activeSpaces, tShell, !!activeRemote), ...baseEntries.slice(own)];
  }, [baseEntries, activeSpaces, tShell, activeRemote]);

  // Every theme, by its name, as ">" rows. "theme frost" finds Frost too.
  const { lightTheme, darkTheme, pickTheme } = useTheme();
  const themeEntries = useMemo(
    () => buildThemeEntries({ themes: activeThemes, t, lightTheme, darkTheme, pickTheme }),
    [activeThemes, t, lightTheme, darkTheme, pickTheme],
  );
  const galleryEntries = useMemo(() => buildGalleryEntries(galleryCatalog, isolated ? undefined : onUseGalleryTemplate, t), [galleryCatalog, isolated, onUseGalleryTemplate, t]);
  // The commands run last, read once per open: ">" lists them first.
  const [recentCommands] = useState(() => (isolated ? [] : readRecentCommands()));
  // Mod held: the first nine rows show the key that opens them (#1255).
  const [pickHints, setPickHints] = useState(false);
  // What this device picks most, read once per open: it orders equal matches
  // in ">" and the Create rows of plain words (#1255).
  const [picks] = useState(() => (isolated ? new Map<string, number>() : readPicks()));
  const learnedCommand = useCallback((id: string) => picks.get(`>${id}`) ?? 0, [picks]);
  const learnedCreate = useCallback((type: string) => picks.get(`+${type}`) ?? 0, [picks]);

  const readCtx = useMemo(() => buildQuickAddReadCtx(quickAdd, activeSpaces?.live), [quickAdd, activeSpaces?.live]);
  const itemText = useMemo(
    () => resolveItemText(creating, readCtx, quickAdd, q, createText),
    [creating, readCtx, quickAdd, q, createText],
  );

  const visibleNotes = useMemo(
    () => (trackersVisible ? notes : notes.filter((n) => !isCheckIn(n))),
    [trackersVisible, notes],
  );
  const search = useSwitcherSearch(visibleNotes);
  const items = useMemo(
    () => calculating || mode === 'spaces' ? [] : buildItemRows({ commandMode, helpMode, scope, actionsFor, q, itemText, search, recentIds, currentItemId: creating ? undefined : currentItemId, titleOf, files, markdown: activeMarkdown }),
    [calculating, mode, commandMode, helpMode, scope, actionsFor, q, itemText, search, recentIds, currentItemId, creating, titleOf, files, activeMarkdown],
  );
  const otherRows = useMemo(
    () => buildOtherSpaceRows({ spaces: activeSpaces, browse, q, titleOf }),
    [activeSpaces, browse, q, titleOf],
  );

  // A new function each render from the view; read through a ref so the
  // index is not searched again on every hover.
  const bodyOfRef = useRef(bodyOf);
  bodyOfRef.current = bodyOf;
  const textRows = useFoundRows({ mode, actionsFor, q, items, search, titleOf, bodyOf: bodyOfRef, folders: filters?.folders, isolated });

  const actionNote = useMemo(() => {
    const id = actionsFor?.n.id ?? (commandMode && q ? currentItemId : undefined);
    return id ? notes.find((n) => n.id === id && !n.trashed) : undefined;
  }, [actionsFor, commandMode, q, currentItemId, notes]);
  const actionRows = useMemo((): Row[] => {
    if (!actionNote) return [];
    const fromCommand = !actionsFor || (actionsFor.submenu && !actionsFor.previous);
    if (fromCommand && bodyOfRef.current(actionNote) === null) return [];
    return buildActionRows({ n: actionNote, submenu: actionsFor?.submenu }, actionsOf, q, actionsFor ? undefined : titleOf(actionNote));
  }, [actionNote, actionsFor, actionsOf, q, titleOf]);

  const folderPath = useMemo(() => buildFolderPathLookup(filters?.folders), [filters?.folders]);
  const tagRows = useMemo((): Row[] => browse || scope ? buildTagRows(filters, commandMode, helpMode, scope, q) : [], [browse, filters, commandMode, helpMode, scope, q]);
  const folderRows = useMemo((): Row[] => browse || scope ? buildFolderRows(filters, commandMode, helpMode, scope, q, folderPath) : [], [browse, filters, commandMode, helpMode, scope, q, folderPath]);

  const newFilterRows = useMemo((): Row[] => buildNewFilterRows(filters, scope, q), [filters, scope, q]);

  const loremRows = useMemo(
    (): Row[] => buildLoremRows({ lorem: textTools, mode, creating, actionsFor, append, q }),
    [textTools, mode, creating, actionsFor, append, q],
  );

  const commandRows = useMemo(
    () => browse || commandMode ? buildCommandRows({ commandMode, helpMode, scope, q, entries, themeEntries, galleryEntries, hasLoremRows: loremRows.length > 0, learned: learnedCommand }) : [],
    [browse, commandMode, helpMode, scope, q, entries, themeEntries, galleryEntries, loremRows.length, learnedCommand],
  );
  const { themeRows, themesAsked } = useMemo(
    () => buildThemeRows({ mode, actionsFor, q, themeEntries, t }),
    [mode, actionsFor, q, themeEntries, t],
  );
  const recentRows = useMemo(
    (): Row[] => buildRecentCommandRows(commandMode, q, entries, themeEntries, recentCommands, galleryEntries),
    [commandMode, q, entries, themeEntries, recentCommands, galleryEntries],
  );

  const sectionLabels = useMemo(railLabels, []);
  const settings = useMemo(
    () => (!isolated && onOpenSetting && (browse || commandMode))
      ? buildSettingRows(settingsReady, q, commandMode, helpMode, scope, sectionLabels, isSmallScreen, trackersVisible)
      : [],
    [isolated, onOpenSetting, browse, settingsReady, q, commandMode, helpMode, scope, sectionLabels, isSmallScreen, trackersVisible],
  );

  const topRows = useMemo(
    (): Row[] => buildTopRows({ mode, actionsFor, q, items, commandRows, tagRows, folderRows, themeRows, settings, titleOf }),
    [mode, actionsFor, q, items, commandRows, tagRows, folderRows, themeRows, settings, titleOf],
  );

  const createRows = useMemo(
    (): Row[] => calculating ? [] : buildCreateRows({ quickAdd, readCtx, commandMode, helpMode, scope, actionsFor, creating, q, createText, learned: learnedCreate }),
    [calculating, quickAdd, readCtx, commandMode, helpMode, scope, actionsFor, creating, q, createText, learnedCreate],
  );

  // The rest of the New menu, under the four the parser reads. A web address
  // puts the bookmark and the clip first: that is what a link is typed for.
  const webAddress = creating && !append ? asWebAddress(createText) : null;
  const makeRows = useMemo(
    (): Row[] => buildMakeRows(creating, append, quickAdd, createText, webAddress),
    [creating, append, quickAdd, createText, webAddress],
  );

  const dayRows = useMemo(
    (): Row[] => buildDayRows(mode, actionsFor, q, readCtx, onGoToDay, notes),
    [mode, actionsFor, q, readCtx, onGoToDay, notes],
  );

  const countRows = useMemo(
    (): Row[] => buildCountRows(mode, actionsFor, q, readCtx, onCountDays),
    [mode, actionsFor, q, readCtx, onCountDays],
  );

  const appendRows = useMemo(
    (): Row[] => buildAppendRows({ append, quickAdd, readCtx, notes, recentIds, titleOf, bodyOf: (n) => bodyOfRef.current(n) }),
    [append, quickAdd, readCtx, notes, recentIds, titleOf],
  );
  const appendTaskPreviews = useMemo(
    () => buildAppendTaskPreviews(append, quickAdd, readCtx, appendRows),
    [append, quickAdd, readCtx, appendRows],
  );
  const exampleRows = useMemo(
    (): Row[] => buildExampleRows(creating, quickAdd, q, readCtx, tShell),
    [creating, quickAdd?.folders, q, readCtx, tShell],
  );
  const syntaxRows = useMemo(
    (): Row[] => buildSyntaxRows(creating, quickAdd, q),
    [creating, quickAdd, q],
  );

  const groups = useMemo<Group[]>(
    () => calculating ? [{
      header: t('quickSwitcher.calculate'),
      rows: buildCalculationRows(q, !!textTools?.canInsert),
    }] : mode === 'spaces' ? [{
      header: t('settings:appearance.spacesTitle'),
      rows: spaceRows,
    }] : buildGroups({
      commandMode, helpMode, helpRows, scope, creatingFilter, q, items, tagRows, folderRows, newFilterRows,
      commandRows, themeRows, themesAsked, recentRows, topRows, entries, settings, t, tShell, createRows,
      exampleRows, syntaxRows, creating, actionsFor, actionRows, titleOf, dayRows, countRows, loremRows,
      appendRows, textRows, otherRows, landing: landingSpace(activeSpaces, createRows), makeRows, webAddress, append, createText,
    }),
    [calculating, textTools?.canInsert, mode, spaceRows, otherRows, activeSpaces, commandMode, helpMode, helpRows, scope, creatingFilter, q, items, tagRows, folderRows, newFilterRows, commandRows, themeRows, themesAsked, recentRows, topRows, entries, settings, t, tShell, createRows, exampleRows, syntaxRows, creating, actionsFor, actionRows, titleOf, dayRows, countRows, loremRows, appendRows, textRows, makeRows, webAddress, append, createText],
  );

  const searchRow = !!listSearch && !!q && browse;
  const pinnedRows = useMemo(
    (): Row[] => buildPinnedRows(helpMode, q, searchRow, listSearch),
    [helpMode, q, searchRow, listSearch],
  );
  const rows = useMemo(() => [...groups.flatMap((g) => g.rows), ...pinnedRows], [groups, pinnedRows]);
  const count = rows.length;
  const at = Math.min(active, Math.max(0, count - 1));
  const previewAt = (i: number) => browse && !activeRemote ? previewItem(rows[i], bodyOf) : null;
  const previewNote = preview ? previewAt(at) : null;
  const reading = !!(previewArticle || previewNote);
  // The fade at the list's lower edge: its offset above the pinned search
  // row while more rows sit below, null at the bottom.
  const listRef = useRef<HTMLDivElement>(null);
  const pinRef = useRef<HTMLDivElement>(null);
  const [fadeAt, setFadeAt] = useState<number | null>(null);
  const measureFade = useCallback(() => {
    const el = listRef.current;
    if (!el) return;
    const below = el.scrollHeight - el.scrollTop - el.clientHeight > 1;
    const pinned = pinRef.current?.offsetHeight ?? 0;
    el.style.scrollPaddingBottom = below ? `calc(${pinned}px + 2rem)` : `${pinned}px`;
    setFadeAt(below ? pinned : null);
  }, []);
  useLayoutEffect(() => {
    if (!listRef.current) return;
    listRef.current.scrollTop = 0;
    measureFade();
    if (restoreRow.current !== null) {
      document.getElementById(optionId(restoreRow.current))?.scrollIntoView({ block: 'nearest' });
      restoreRow.current = null;
    }
  }, [query, actionsFor, measureFade, reading]);
  useLayoutEffect(measureFade, [rows, measureFade]);
  useLayoutEffect(() => {
    const el = listRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(measureFade);
    observer.observe(el);
    return () => observer.disconnect();
  }, [measureFade, reading, initialHelpDone]);
  const searchIndex = count - pinnedRows.length;
  const move = (step: number) => {
    if (!count) return;
    const next = (at + step + count) % count;
    setActive(next);
    if (preview && !previewAt(next)) leavePreview(next);
    if (next < searchIndex) document.getElementById(optionId(next))?.scrollIntoView({ block: 'nearest' });
  };

  /** The link of a row that is a bookmark with one. Suppressed in `forceNewTab`
   *  mode so bookmark rows open into a new editor tab rather than launching URLs. */
  const linkAt = (i: number): string | null => {
    if (forceNewTab) return null;
    const row = rows[i];
    return row?.kind === 'item' || (row?.kind === 'text' && !row.blobId) ? (linkOf?.(row.n) ?? null) : null;
  };
  /** Rows with two inline pills: bookmarks (Edit + Open) and Help hits (Preview + Open). */
  const dualAt = (i: number): 'link' | 'help' | null => {
    if (linkAt(i)) return 'link';
    return rows[i]?.kind === 'helpHit' ? 'help' : null;
  };
  const selectedDual = dualAt(at);
  const action: 0 | 1 = selectedDual && actionAt?.kind === selectedDual ? actionAt.which : 0;
  const setAction = (which: 0 | 1) => {
    if (selectedDual) setActionAt({ kind: selectedDual, which });
  };

  /** The item a row stands for, when Tab can list its menu. */
  const noteAt = (i: number): LocalNote | null => {
    const row = rows[i];
    // An item of another space has no menu here: the menu acts on the open space's lists.
    return actionsOf && !actionsFor && ((row?.kind === 'item' && !row.from) || row?.kind === 'text') ? row.n : null;
  };
  const enterActions = (n: LocalNote, row = at) => {
    setActionsFor({ n, query, row });
    setQuery('');
    setActive(0);
    setActionAt(null);
  };

  const enterSubmenu = (label: string, row: number) => {
    if (!actionNote) return;
    setActionsFor({ n: actionNote, query, row, submenu: label, previous: actionsFor ?? undefined });
    setQuery('');
    setActive(0);
  };

  // The query stays: the rows are the same search in the space just opened.
  const switchSpace = (space: SpaceView) => {
    activeSpaces?.onSwitch(space);
    setPreview(false);
    setActionsFor(null);
    setActive(0);
  };

  const open = (i: number, inTab: boolean, edit = false) => ninjaTasks.take(rows[i]) || openSwitcherRow(i, inTab, edit, {
    isolated, rows, query, q, isTouch, keyboardUp, forceNewTab, canOpenInTab, t, tShell,
    linkAt, hideKeyboard, setQuery, setActive, setCreatingFilter, setHelpPreviewStack,
    quickAdd, onGoToDay, onCountDays, textTools, enterSubmenu,
    onOpen: (n, tab) => { skipRestoreFocus.current = true; onOpen(n, tab); },
    onEditLink, onOpenFile, onOpenMarkdown: activeMarkdown ? onOpenMarkdown : undefined,
    filters, listSearch, onOpenSetting: isolated ? undefined : onOpenSetting, onClose,
  });

  /** Mod+Enter runs the list search from any row, so it never needs the arrows. */
  const searchKeys = KEY_OS === 'mac' ? '⌘↵' : 'Ctrl+↵';

  // An item's own color (or its tag's or folder's), as the list row shows it:
  // the tile and its icon take the color, and a background look tints the
  // row under the selection.
  const lookOf = (n: LocalNote) => {
    const { row, icon } = itemLook(n);
    return { toneStyle: icon, rowStyle: row };
  };
  /** Opens row `i`'s own menu, where Tab could: the "..." of a touch screen. */
  const moreFor = (i: number) => {
    const n = noteAt(i);
    return n ? () => enterActions(n, i) : undefined;
  };
  const rowRenderCtx: RowRenderContext = {
    at, action, setAction, hover, open, t, tShell, lookOf, moreFor, appendTaskPreviews,
    previewAt, isTouch, showPreview: (i) => {
      setActive(i);
      setPreview(true);
      if (isTouch) hideKeyboard();
    },
    quickAdd, onClose, setQuery, sectionOf, titleOf, forceNewTab, linkOf, daySection,
    countBoth, webAddress, filesSection, markdown: activeMarkdown, sectionIcons, sectionLabels,
    settingsReady, q, searchKeys, listSearch, pickHints, ranked: commandMode && !!q, currentItemId, folderPath,
  };
  useSwipeDownDismiss({
    enabled: isSmallScreen && !activeRemote,
    panelRef: dialogRef,
    backdropRef,
    scrollRef: reading ? previewScrollRef : listRef,
    isBlocked: () => !onTop(),
    onDismiss: onClose,
  });

  const renderRow = (row: Row, i: number) => renderSwitcherRow(row, i, rowRenderCtx);
  const gaze = ninjaGaze(query.length, at, ninjaTyping.typing);

  let index = 0;
  const overlay = (
    // The field stays still as results shrink. Touch keeps it above the keyboard.
    <div
      ref={backdropRef}
      className={`fixed top-0 inset-x-0 ${keyboardViewportHeightClass()} z-[80] bg-black/50 dark:bg-black/70 flex justify-center items-start pt-[max(0.75rem,calc(var(--pn-safe-top)+0.5rem))] pb-[max(0.75rem,var(--pn-safe-bottom))] [@media(hover:hover)]:pt-[max(1rem,calc(25dvh-56px))] [@media(hover:hover)]:pb-4 px-3 sm:px-4${activeRemote ? ' invisible' : ''}`}
      onClick={() => {
        if (dragged.current) dragged.current = false;
        else onClose();
      }}
    >
      <div
        ref={setDialogRef}
        role="dialog"
        aria-modal="true"
        aria-label={t('quickSwitcher.label')}
        onClick={(e) => e.stopPropagation()}
        // Under a pointer, clicking a header, rule or footer keeps the caret in
        // the field so typing continues. On touch, tapping a non-interactive
        // region is allowed to blur and fold the soft keyboard.
        onMouseDown={(e) => {
          if (!isTouch && !(e.target as HTMLElement).closest('input, button, a')) e.preventDefault();
        }}
        onPointerDown={startDrag}
        // Same width as the box above other apps (WIDTH in ninja.rs).
        style={offset.x || offset.y ? { transform: `translate(${offset.x}px, ${offset.y}px)` } : undefined}
        className="w-full max-w-[40rem] max-h-full flex flex-col bg-surface-2 border border-divider rounded-lg shadow-xl overflow-hidden"
      >
        {isSmallScreen && !activeRemote && (
          <div data-sheet-handle="" className={`shrink-0 flex justify-center pt-1.5${activeSpaces?.tabs || scopeBanner ? ' bg-track' : ''}`} aria-hidden="true">
            <span className="h-1 w-9 rounded-full bg-pn/20" />
          </div>
        )}
        {activeSpaces?.tabs
          ? <SpaceTabs tabs={spaceTabs(activeSpaces, tShell)} open={activeSpaces.open} label={t('settings:appearance.spacesTitle')} keys={keyText('switchSpace')} onSwitch={switchSpace} />
          : scopeBanner && <ScopeBanner icon={scopeBanner.icon} name={scopeBanner.name} badge={scopeBanner.badge} />}
        {/* A launcher's field, as Alfred's: a large query on a tall header,
            the same in the app and in the box above other apps (owner,
            2026-11-10). The placeholder keeps a smaller size, so its whole
            hint fits. */}
        <div data-sheet-handle="" className="shrink-0 flex items-center gap-2.5 sm:gap-3.5 px-3.5 sm:px-4.5 border-b border-divider">
          {/* The mark in its real colors, where the rows below show theirs:
              the box says its own name. */}
          {/* The mark plays the katana cut on open and tracks typing with an
              attentive gaze; clicking opens Settings > Ninja. */}
          {learn ? (
            <HoverLabel
              label={t('settings:ninjaGuide.learnTip')}
              position="below-start"
              className="flex shrink-0"
            >
              <button
                type="button"
                tabIndex={-1}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => {
                  learn.onOverview();
                  onClose();
                }}
                aria-label={t('settings:ninjaGuide.learnTip')}
                className="pn-ninja-open relative flex shrink-0 overflow-hidden rounded-md cursor-pointer transition hover:opacity-85 active:scale-95 focus:outline-none focus-visible:ring-2 focus-visible:ring-accent/40"
              >
                <span className="pn-jump-charge" aria-hidden="true" />
                <NinjaIcon size={40} tone="real" gaze={gaze} />
              </button>
            </HoverLabel>
          ) : (
            <span className="pn-ninja-open relative flex shrink-0 overflow-hidden rounded-md" aria-hidden="true">
              <span className="pn-jump-charge" />
              <NinjaIcon size={40} tone="real" gaze={gaze} />
            </span>
          )}
          {/* Commands, dates and names, not prose: no red lines, no autocorrect.
              Wrapped in a form so Android IME Enter/Done submits even when
              keydown arrived while composing (keyCode 229 / isComposing). */}
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (previewArticle) {
                onClose();
                openExternal(siteHref(`${helpPath(activeLocale())}/${previewArticle.id}`));
                return;
              }
              open(at, false, action === 1);
            }}
            className="flex-1 min-w-0 flex"
          >
            <input
              dir="auto"
              ref={inputRef}
              readOnly={ninjaTasks.pending}
              aria-busy={ninjaTasks.pending}
              autoFocus={!initialHelpId}
              {...NO_TEXT_ASSIST}
              autoComplete="off"
              enterKeyHint={creating ? 'done' : 'go'}
              value={query}
              onChange={(e) => {
                const value = e.target.value;
                const first = rows[0];
                // Typing a final equals sign keeps the result in the field for the next operation.
                const chain = calculating && value === query + '=' && first?.kind === 'calculation' && !/e/i.test(first.result);
                setQuery(chain ? CALCULATE_PREFIX + first.result : value);
                if (!/^[#/]/.test(e.target.value)) setCreatingFilter(false);
                if (helpPreviewStack.length) setHelpPreviewStack([]);
                setActive(0);
                setActionAt(null);
              }}
              onPaste={(e) => {
                if (ninjaTasks.pending) return;
                const insert = pastedNinjaList(e.clipboardData.getData('text/plain'));
                if (!insert) return;
                e.preventDefault();
                const el = e.currentTarget;
                const from = el.selectionStart ?? query.length;
                const to = el.selectionEnd ?? from;
                setQuery(query.slice(0, from) + insert + query.slice(to));
                if (helpPreviewStack.length) setHelpPreviewStack([]);
                setActive(0);
                requestAnimationFrame(() => el.setSelectionRange(from + insert.length, from + insert.length));
              }}
              onKeyUp={(e) => { if (e.key === NINJA_PICK_MOD) setPickHints(false); }}
              onBlur={() => setPickHints(false)}
              onKeyDown={(e) => {
                if (isImeComposing(e)) return;
                if (e.key === NINJA_PICK_MOD && DESKTOP_APP && !e.shiftKey && !e.altKey) setPickHints(true);
                const pick = reading ? -1 : ninjaPickIndex(e.nativeEvent);
                // The window listener would open the switcher again behind the
                // close, so the key stops here.
                if (matchesKey(e.nativeEvent, APP_KEYS.quickSwitcher, true)) {
                  e.preventDefault();
                  e.nativeEvent.stopPropagation();
                  onClose();
                } else if (activeSpaces?.tabs && matchesKey(e.nativeEvent, APP_KEYS.switchSpace, true)) {
                  // The app's own key waits behind a dialog, so the tabs take it here.
                  e.preventDefault();
                  e.nativeEvent.stopPropagation();
                  switchSpace(nextSpaceView(activeSpaces.open, activeSpaces.live.map((sp) => sp.id)));
                } else if (previewArticle) {
                  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
                    e.preventDefault();
                    previewScrollRef.current?.scrollBy({ top: e.key === 'ArrowDown' ? 72 : -72, behavior: 'smooth' });
                  } else if (e.key === 'Tab' && e.shiftKey) {
                    e.preventDefault();
                    leaveHelpPreview();
                  } else if (e.key === 'Enter') {
                    e.preventDefault();
                    onClose();
                    openExternal(siteHref(`${helpPath(activeLocale())}/${previewArticle.id}`));
                  }
                } else if (previewNote && (e.key === 'PageUp' || e.key === 'PageDown')) {
                  e.preventDefault();
                  const pane = previewScrollRef.current;
                  pane?.scrollBy({ top: pane.clientHeight * (e.key === 'PageUp' ? -0.9 : 0.9) });
                } else if (pick >= 0) {
                  // Mod+1 to 9 opens the nth row, as Alfred does (#1255).
                  e.preventDefault();
                  if (pick < count) open(pick, false);
                } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
                  e.preventDefault();
                  move(e.key === 'ArrowDown' ? 1 : -1);
                } else if ((e.key === 'ArrowRight' || e.key === 'ArrowLeft') && !e.shiftKey && !e.ctrlKey && !e.metaKey && !e.altKey) {
                  // Keep normal caret movement inside the query. At its end the forward
                  // arrow opens a note preview and the back arrow returns to the list.
                  const input = e.currentTarget;
                  const atEnd = input.selectionStart === input.value.length && input.selectionEnd === input.value.length;
                  const inputRtl = getComputedStyle(input).direction === 'rtl';
                  const toSecondary = (e.key === 'ArrowLeft') !== inputRtl;
                  const forward = !toSecondary;
                  if (!selectedDual && atEnd && previewAt(at) && forward !== !!previewNote) {
                    e.preventDefault();
                    if (previewNote) leavePreview(); else setPreview(true);
                  } else if (selectedDual && toSecondary && action === 0 && atEnd) {
                    e.preventDefault();
                    setAction(1);
                  } else if (selectedDual && !toSecondary && action === 1) {
                    e.preventDefault();
                    setAction(0);
                  }
                } else if (e.key === 'Tab' && !e.shiftKey && ninjaTasks.focusConfirmation()) {
                  e.preventDefault();
                } else if (e.key === 'Tab' && !e.shiftKey && noteAt(at)) {
                  // Tab lists the selected item's own menu in place of the rows.
                  e.preventDefault();
                  enterActions(noteAt(at)!);
                } else if (actionsFor && ((e.key === 'Tab' && e.shiftKey) || (e.key === 'Backspace' && !query))) {
                  e.preventDefault();
                  leaveActions();
                } else if (actionsFor && e.key === 'Tab') {
                  // Already in the menu: the focus stays in the field.
                  e.preventDefault();
                } else if (e.key === 'Enter') {
                  e.preventDefault();
                  if (searchRow && (KEY_OS === 'mac' ? e.metaKey : e.ctrlKey)) open(searchIndex, false);
                  else open(at, e.altKey, e.shiftKey || action === 1);
                }
              }}
              placeholder={actionsFor ? t('quickSwitcher.actionsPlaceholder') : forceNewTab ? tShell('tabStrip.openInTabPrompt') : placeholder ?? t(isSmallScreen ? 'actions.search' : 'notes:search.placeholderAll')}
              aria-label={actionsFor ? t('quickSwitcher.actionsPlaceholder') : calculating ? t('quickSwitcher.calculate') : creating ? tShell('quickAdd.placeholder') : forceNewTab ? tShell('tabStrip.openInTabPrompt') : t('quickSwitcher.placeholder')}
              role="combobox"
              aria-expanded={!reading}
              aria-controls="pn-quick-switcher-list"
              aria-activedescendant={!reading && count ? optionId(at) : undefined}
              className="flex-1 min-w-0 h-18 bg-transparent text-title sm:text-display-3 font-medium text-pn placeholder:text-body sm:placeholder:text-display placeholder:font-normal placeholder:text-pn-muted outline-none"
            />
          </form>
          <div className="-me-2 flex shrink-0 items-center gap-0.5">
            {query.length > 0 && !(seededMode && query === initialQuery) && (
              <IconButton
                data-ninja-clear=""
                label={t('actions.clearSearch')}
                position="below-end"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => {
                  setQuery(seededMode ? initialQuery : '');
                  setActionAt(null);
                  inputRef.current?.focus();
                  setCreatingFilter(false);
                  if (helpPreviewStack.length) setHelpPreviewStack([]);
                  setActive(0);
                }}
                className="[@media(hover:none)]:!min-w-9"
              >
                <ArrowCounterClockwise aria-hidden="true" />
              </IconButton>
            )}
            <HideKeyboardButton open={!activeRemote && keyboardUp} onHide={hideKeyboard} />
            <span data-ninja-close className="flex shrink-0">
              <CloseButton
                onMouseDown={(e) => e.preventDefault()}
                onClick={onClose}
                className="[@media(hover:none)]:!min-w-9"
              />
            </span>
          </div>
        </div>
        {ninjaTasks.feedback}
        {previewArticle ? (
          <HelpArticlePreview
            article={previewArticle}
            scrollRef={previewScrollRef}
            onBack={leaveHelpPreview}
            onReadingTouch={isTouch ? hideKeyboard : undefined}
            onOpenExternal={() => {
              onClose();
              openExternal(siteHref(`${helpPath(activeLocale())}/${previewArticle.id}`));
            }}
            onFollowLink={(href) => {
              const targetId = helpIdFromHref(href);
              if (targetId && helpBundle?.locale === locale) {
                const linked = findHelpArticle(helpBundle.data, targetId);
                if (linked) {
                  setHelpPreviewStack((prev) => [...prev, linked]);
                  return;
                }
              }
              onClose();
              openExternal(/^https?:/i.test(href) ? href : siteHref(href));
            }}
          />
        ) : previewNote ? (
          <ItemPreview note={previewNote} title={titleOf(previewNote)} scrollRef={previewScrollRef}
            group={(previewNote.folderId && folderPath({ parentId: previewNote.folderId })) || sectionOf(previewNote)?.label || t('quickSwitcher.preview')}
            hideEncryptedMedia={isolated}
            onBack={() => leavePreview()} onOpen={() => open(at, false)} onReadingTouch={isTouch ? hideKeyboard : undefined} />
        ) : initialHelpId && !initialHelpDone ? (
          <div className="min-h-32 flex-1" aria-busy="true" />
        ) : (
        <div
          id="pn-quick-switcher-list"
          ref={listRef}
          onScroll={measureFade}
          onTouchStart={onListTouchStart}
          onTouchMove={onListTouchMove}
          onTouchEnd={onListTouchEnd}
          onTouchCancel={onListTouchEnd}
          role="listbox"
          className={`min-h-0 flex-1 ${calculating ? '' : 'sm:max-h-[max(33vh,15rem)]'} overflow-y-auto overscroll-contain pt-1 [&:not(:has(.sticky))]:pb-1`}
        >
          {showModes && (
            <ModeButtons t={t} tShell={tShell} quickAdd={!!quickAdd} filters={!!filters} math={!!textTools}
              choose={(prefix) => { setQuery(prefix); setActive(0); inputRef.current?.focus(); }} />
          )}
          {showGuides && <GuideButtons t={t} tShell={tShell} learn={learn} onClose={onClose} />}
          {(count === 0 || (helpMode && helpBundle?.locale === locale && !!q && helpRows.length === 0)) && (
            <div className="px-3.5 py-3 text-compact text-pn-muted">
              {actionsFor ? t('palette.empty') : t(emptyMessage(mode, query, !!quickAdd))}
            </div>
          )}
          {groups.map((g, gi) => {
            const headerId = `pn-quick-switcher-group-${gi}`;
            const hasRuleAbove = gi > 0 || showGuides;
            return (
              <div key={gi} role="group" aria-labelledby={g.header ? headerId : undefined}>
                {g.header && (
                  <div className={`flex items-center justify-between gap-2 pe-3.5 ${hasRuleAbove ? GROUP_RULE : ''}`}>
                    {/* The menu of the item goes back to the rows by a button too:
                        Shift+Tab and Escape need a keyboard. */}
                    {actionsFor && gi === 0 ? (
                      <button
                        type="button"
                        tabIndex={-1}
                        onMouseDown={(e) => e.preventDefault()}
                        onClick={leaveActions}
                        aria-label={t('actions.back')}
                        className="ms-1.5 mt-1.5 inline-flex min-w-0 items-center gap-1 rounded-md pe-1.5 text-pn-muted hover:text-pn hover:bg-pn/5"
                      >
                        <ArrowLeft className="ms-1.5 shrink-0" aria-hidden="true" />
                        <span id={headerId} className={`${GROUP_HEADER} truncate !ps-0.5 !pt-1`}>{g.header}</span>
                      </button>
                    ) : (
                      <div id={headerId} className={GROUP_HEADER}>
                        {calculating && <Calculator className="me-1.5 inline-block align-text-bottom" aria-hidden="true" />}
                        {g.header}
                      </div>
                    )}
                    {g.only && (
                      <button
                        type="button"
                        tabIndex={-1}
                        onMouseDown={(e) => e.preventDefault()}
                        onClick={() => {
                          setQuery(`${g.only!.prefix}${q}`);
                          setActive(0);
                        }}
                        className="mt-1.5 inline-flex min-w-0 [overflow-wrap:anywhere] items-center gap-1.5 rounded-md px-1.5 py-0.5 text-small text-pn-muted hover:text-pn hover:bg-pn/5 transition"
                      >
                        <Kbd variant="keycap" aria-hidden="true" className="!min-w-5 !h-5 !px-1 !text-small !rounded">{g.only.prefix}</Kbd>
                        {g.only.label}
                      </button>
                    )}
                  </div>
                )}
                {!g.header && gi > 0 && <div className={GROUP_RULE} aria-hidden="true" />}
                {g.rows.map((row) => renderRow(row, index++))}
              </div>
            );
          })}
          {/* More rows below: the lower edge fades, above the pinned search
              row, so a group header at the edge never reads as an empty group. */}
          {fadeAt !== null && (
            <div aria-hidden="true" className={LIST_FADE} style={{ bottom: fadeAt }} />
          )}
          {/* Pinned under the scrolling rows, so it is in view at any length. */}
          {pinnedRows.length > 0 && (
            <div ref={pinRef} className={`sticky bottom-0 py-1 bg-surface-2 ${groups.length || (helpMode && helpBundle?.locale === locale && !!q) ? 'mt-1 border-t border-divider' : '-mt-1'}`}>
              {pinnedRows.map((row) => renderRow(row, index++))}
            </div>
          )}
        </div>
        )}
        <FooterHints t={t} reading={reading} dual={selectedDual} picks={count > 1} inMenu={!!actionsFor} tab={canOpenInTab && !forceNewTab && !!noteAt(at)} />
      </div>
    </div>
  );
  return isolated ? <LooksContext.Provider value={NO_LOOKS}>{overlay}</LooksContext.Provider> : overlay;
}
