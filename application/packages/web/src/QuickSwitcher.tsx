import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent, type TouchEvent as ReactTouchEvent } from 'react';
import { useTranslation } from 'react-i18next';
import type { LocalNote } from './db';
import type { HelpLocaleBundle } from './helpIndexData';
import type { HelpArticle } from './helpSearch';
import type { QuickSwitcherProps, Row } from './quickSwitcher/types';
import { HELP_LIMIT } from './quickSwitcher/types';
import { FooterHint, GROUP_HEADER, GROUP_RULE, LIST_FADE, optionId } from './quickSwitcher/parts';
import { buildActionRows, buildCountRows, buildDayRows, buildFolderPathLookup, buildFolderRows, buildItemRows, buildLoremRows, buildNewFilterRows, buildTagRows, buildTextRows } from './quickSwitcher/searchRows';
import { buildBaseEntries, buildCommandRows, buildRecentCommandRows, buildSettingRows, buildThemeEntries, buildThemeRows, buildTopRows } from './quickSwitcher/commandRows';
import { buildAddWords, buildAppendRows, buildAppendTaskPreviews, buildCreateRows, buildExampleRows, buildMakeRows, buildQuickAddReadCtx, buildSyntaxRows, resolveAppend, resolveItemText } from './quickSwitcher/quickAddRows';
import { buildGroups, buildPinnedRows } from './quickSwitcher/buildGroups';
import { openSwitcherRow } from './quickSwitcher/openRow';
import { renderSwitcherRow, type RowRenderContext } from './quickSwitcher/rowRenderer';
import { CREATE_PREFIX, FOLDER_PREFIX, HELP_PREFIX, TAG_PREFIX, asWebAddress, emptyMessage, readSwitcherQuery } from './switcherQuery';
import { helpIdFromHref } from './helpIndexData';
import { findHelpArticle, loadHelpIndex, searchHelpBundle } from './helpSearch';
import { HelpArticlePreview } from './HelpArticlePreview';
import { useEscapeToClose } from './useEscapeToClose';
import { useSwipeDownDismiss } from './useSwipeDownDismiss';
import { isImeComposing } from './imeComposing';
import { foldForMatch } from './textMatch';
import { activeLocale, ensureSettingsSearchLoaded } from './i18n';
import { ArrowCounterClockwise, ArrowLeft } from './icons';
import { HoverLabel } from './HoverLabel';
import { KATANA_AFTER_KEY, NinjaIcon } from './NinjaIcon';
import { NINJA_PICK_MOD, isNinjaDragHandle, ninjaPickIndex } from './ninjaHost';
import { helpPath } from './localeRoutes';
import { openExternal } from './openExternal';
import { siteHref } from './siteLinks';
import { APP_KEYS, DESKTOP_APP, KEY_OS, matchesKey } from './shortcutMatch';
import { COMMAND_PREFIX } from './commandPalette';
import { railLabels } from './settingsSearch/SettingsSearchResults';
import { useItemLookResolver } from './looks/LookGlyph';
import { Button, CloseButton, IconButton, Kbd } from './ui';
import { useIsSmallScreen, useIsTouchDevice } from './useIsMobile';
import { HideKeyboardButton } from './HideKeyboardButton';
import { dismissSoftKeyboard } from './softKeyboard';
import { keyboardViewportHeightClass, useKeyboardOpen } from './useKeyboardOpen';
import { readPicks, readRecentCommands } from './ninjaFeatures';
import { useTheme } from './theme';
import { NO_TEXT_ASSIST } from './formFields';

/**
 * Jump to any item by its title, to any setting by its name, or run any
 * command: Mod+K in every app (Mod+P and, in the desktop apps, Mod+O too),
 * and the "Jump to" button of the sidebar, the rail or a phone's list header.
 * Empty, it lists the items opened last (the back and forward history), then
 * the ones changed last. Typing filters every item that is not in the trash,
 * through the search core's matcher, and adds the best few commands and the
 * matching settings as groups under the items. Enter opens an item the way a
 * note-link does, and Option or Alt+Enter opens it in a tab. A setting opens
 * Settings at its row, which flashes.
 *
 * A ">" typed first is command mode, as in code editors: only the commands,
 * in their groups. A "#" typed first lists only the tags, and a "/" only the
 * folders, the sidebar's two lists; a pick applies that filter as a click on
 * its sidebar row does. With no prefix the best few of each show under the
 * items. Later in the query both keep their quick add meaning. Every other way into command mode (">" in the list search
 * or outside a text field, the list search's commands button, Mod+Shift+P)
 * opens the switcher with ">" typed.
 *
 * The switcher matches titles only, so its last row hands the query to the
 * list search, which reads the text of every item in the open section: the
 * search stays one Enter (or Mod+Enter from any row) away from Mod+K. The
 * switcher's own key closes it.
 *
 * A lazy chunk: NotesView mounts it only while it is open.
 *
 */
export default function QuickSwitcher({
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
  onGoToDay,
  onCountDays,
  countBoth = false,
  daySection,
  themes,
  lorem,
  remote,
  learn,
  onClose,
}: QuickSwitcherProps) {
  const { t } = useTranslation('common');
  const isSmallScreen = useIsSmallScreen();
  const isTouch = useIsTouchDevice();
  const keyboardUp = useKeyboardOpen();
  const inputRef = useRef<HTMLInputElement>(null);
  const hideKeyboard = useCallback(() => {
    inputRef.current?.blur();
    dismissSoftKeyboard();
  }, []);
  const listTouchY = useRef<number | null>(null);
  const onListTouchStart = useCallback((e: ReactTouchEvent) => {
    listTouchY.current = e.touches[0]?.clientY ?? null;
  }, []);
  const onListTouchMove = useCallback((e: ReactTouchEvent) => {
    if (listTouchY.current === null) return;
    const y = e.touches[0]?.clientY;
    if (y !== undefined && Math.abs(y - listTouchY.current) > 8) {
      listTouchY.current = null;
      hideKeyboard();
    }
  }, [hideKeyboard]);
  const onListTouchEnd = useCallback(() => {
    listTouchY.current = null;
  }, []);
  const itemLook = useItemLookResolver();
  const [query, setQuery] = useState(initialQuery);
  // Tab on an item lists its own menu in place of the rows; the query typed
  // before comes back with Escape, Shift+Tab or a Backspace on an empty field.
  const [actionsFor, setActionsFor] = useState<{ n: LocalNote; query: string; row: number } | null>(null);
  const leaveActions = () => {
    if (!actionsFor) return;
    setQuery(actionsFor.query);
    setActionsFor(null);
    setActive(actionsFor.row);
  };
  // Offline Help article preview stack: clicking Read (or Shift+Enter) on a
  // Help row, or clicking an in-app guide link (`initialHelpId`), opens the
  // article right inside Ninja; internal /help/<id> links push onto the stack.
  const [helpPreviewStack, setHelpPreviewStack] = useState<HelpArticle[]>([]);
  const [initialHelpDone, setInitialHelpDone] = useState(!initialHelpId);
  const previewArticle = helpPreviewStack.length ? helpPreviewStack[helpPreviewStack.length - 1]! : null;
  const previewScrollRef = useRef<HTMLDivElement>(null);
  const leaveHelpPreview = () => {
    setHelpPreviewStack((prev) => prev.slice(0, -1));
  };
  const backdropRef = useRef<HTMLDivElement>(null);
  const dialogRef = useRef<HTMLDivElement>(null);
  const setDialogRef = useCallback((el: HTMLDivElement | null) => {
    dialogRef.current = el;
    if (typeof remote === 'function') remote(el);
    else if (remote && 'current' in remote) (remote as { current: HTMLDivElement | null }).current = el;
  }, [remote]);
  const onTop = useEscapeToClose(() => (
    previewArticle
      ? (helpPreviewStack.length > 1 || !initialHelpId ? leaveHelpPreview() : onClose())
      : actionsFor
        ? leaveActions()
        : onClose()
  ));
  // The focus goes back where it was when the box closes and nothing else
  // took it (Esc, a ">>", a command that opens nothing): the caret returns to
  // the note being written, so the next key types there and is no shortcut.
  // Read on the first render, before the field takes the focus.
  const [focusBefore] = useState(() => document.activeElement);
  useEffect(() => () => {
    requestAnimationFrame(() => {
      const now = document.activeElement;
      if (focusBefore instanceof HTMLElement && focusBefore.isConnected && (!now || now === document.body)) {
        focusBefore.focus({ preventScroll: true });
      }
    });
  }, [focusBefore]);
  // Came in through New tag or New folder: the Create row leads, so Enter
  // after the name makes it. Ends with the prefix.
  const [creatingFilter, setCreatingFilter] = useState(false);
  const [active, setActive] = useState(0);
  // Dragged by anything that is not a control, as the box above other apps is
  // (ninja.rs). The place is not kept: the next open is centred again. A drag
  // that ends over the backdrop must not close the switcher.
  const [offset, setOffset] = useState({ x: 0, y: 0 });
  const dragged = useRef(false);
  const startDrag = (e: ReactPointerEvent) => {
    if (remote || e.pointerType !== 'mouse' || e.button !== 0 || !isNinjaDragHandle(e.target)) return;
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
    if (last && (last.x !== e.clientX || last.y !== e.clientY)) setActive(i);
  };
  // On dual-action rows (bookmarks: Open/Edit; Help: Preview/Open), keep the
  // chosen pill sticky across rows of the same kind while arrowing up/down.
  const [actionAt, setActionAt] = useState<{ kind: 'link' | 'help'; which: 0 | 1 } | null>(null);
  // The settings search also reads the keyword lists, which load here.
  const [settingsReady, setSettingsReady] = useState(false);
  useEffect(() => {
    void ensureSettingsSearchLoaded()
      .catch((err) => console.warn('[switcher] settings search failed to load:', err))
      .then(() => setSettingsReady(true));
  }, []);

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
  const typed = readSwitcherQuery(query, !!filters, addWords, helpWords);
  const read = actionsFor || (typed.mode === 'create' && !quickAdd) ? { mode: 'jump' as const, text: query.trim() } : typed;
  const mode = read.mode;
  const creating = mode === 'create';
  const commandMode = mode === 'commands';
  const helpMode = mode === 'help';
  const scope: 'tags' | 'folders' | null = mode === 'tags' || mode === 'folders' ? mode : null;
  const q = read.text;
  // Lazy-load this locale's stripped full-text Help index only once the user
  // enters Help mode ("?" or "help "), so normal Ninja use loads zero FAQ bytes.
  const locale = activeLocale();
  const [helpBundle, setHelpBundle] = useState<{ locale: string; data: HelpLocaleBundle } | null>(null);
  useEffect(() => {
    if (!helpMode || helpBundle?.locale === locale) return;
    let live = true;
    void loadHelpIndex(locale)
      .then((data) => {
        if (live) setHelpBundle({ locale, data });
      })
      .catch((err) => console.warn('[switcher] help index failed to load:', err));
    return () => {
      live = false;
    };
  }, [helpMode, locale, helpBundle?.locale]);
  useEffect(() => {
    if (!initialHelpId || initialHelpDone || helpBundle?.locale !== locale) return;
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
  const [entries] = useState(() => buildBaseEntries(commands, filters, t));

  // Every theme, by its name, as ">" rows. "theme frost" finds Frost too.
  const { lightTheme, darkTheme, pickTheme } = useTheme();
  const themeEntries = useMemo(
    () => buildThemeEntries({ themes, t, lightTheme, darkTheme, pickTheme }),
    [themes, t, lightTheme, darkTheme, pickTheme],
  );
  // The commands run last, read once per open: ">" lists them first.
  const [recentCommands] = useState(readRecentCommands);
  // Mod held: the first nine rows show the key that opens them (#1255).
  const [pickHints, setPickHints] = useState(false);
  // What this device picks most, read once per open: it orders equal matches
  // in ">" and the Create rows of plain words (#1255).
  const [picks] = useState(() => readPicks());
  const learnedCommand = useCallback((id: string) => picks.get(`>${id}`) ?? 0, [picks]);
  const learnedCreate = useCallback((type: string) => picks.get(`+${type}`) ?? 0, [picks]);

  const { t: tShell } = useTranslation('shell');
  const readCtx = useMemo(() => buildQuickAddReadCtx(quickAdd), [quickAdd]);
  const itemText = useMemo(
    () => resolveItemText(creating, readCtx, quickAdd, q, createText),
    [creating, readCtx, quickAdd, q, createText],
  );

  const items = useMemo(
    () => buildItemRows({ commandMode, helpMode, scope, actionsFor, q, itemText, notes, recentIds, titleOf, files, markdown }),
    [commandMode, helpMode, scope, actionsFor, q, itemText, notes, recentIds, titleOf, files, markdown],
  );

  // A new function each render from the view; read through a ref so the
  // index is not searched again on every hover.
  const bodyOfRef = useRef(bodyOf);
  bodyOfRef.current = bodyOf;
  const textRows = useMemo(
    (): Row[] => buildTextRows({ mode, actionsFor, q, items, notes, titleOf, bodyOf: (n) => bodyOfRef.current(n) }),
    [mode, actionsFor, q, items, notes, titleOf],
  );

  const actionRows = useMemo((): Row[] => buildActionRows(actionsFor, actionsOf, q), [actionsFor, actionsOf, q]);

  const folderPath = useMemo(() => buildFolderPathLookup(filters?.folders), [filters?.folders]);
  const tagRows = useMemo((): Row[] => buildTagRows(filters, commandMode, helpMode, scope, q), [filters, commandMode, helpMode, scope, q]);
  const folderRows = useMemo((): Row[] => buildFolderRows(filters, commandMode, helpMode, scope, q, folderPath), [filters, commandMode, helpMode, scope, q, folderPath]);

  const newFilterRows = useMemo((): Row[] => buildNewFilterRows(filters, scope, q), [filters, scope, q]);

  const loremRows = useMemo(
    (): Row[] => buildLoremRows({ lorem, mode, creating, actionsFor, append, q }),
    [lorem, mode, creating, actionsFor, append, q],
  );

  const commandRows = useMemo(
    () => buildCommandRows({ commandMode, helpMode, scope, q, entries, themeEntries, hasLoremRows: loremRows.length > 0, learned: learnedCommand }),
    [commandMode, helpMode, scope, q, entries, themeEntries, loremRows.length, learnedCommand],
  );
  const { themeRows, themesAsked } = useMemo(
    () => buildThemeRows({ mode, actionsFor, q, themeEntries, t }),
    [mode, actionsFor, q, themeEntries, t],
  );
  const recentRows = useMemo(
    (): Row[] => buildRecentCommandRows(commandMode, q, entries, themeEntries, recentCommands),
    [commandMode, q, entries, themeEntries, recentCommands],
  );

  const sectionLabels = useMemo(railLabels, []);
  const settings = useMemo(
    () => buildSettingRows(settingsReady, q, commandMode, helpMode, scope, sectionLabels),
    [settingsReady, q, commandMode, helpMode, scope, sectionLabels],
  );

  const topRows = useMemo(
    (): Row[] => buildTopRows({ mode, actionsFor, q, items, commandRows, themeRows, settings, titleOf }),
    [mode, actionsFor, q, items, commandRows, themeRows, settings, titleOf],
  );

  const createRows = useMemo(
    (): Row[] => buildCreateRows({ quickAdd, readCtx, commandMode, helpMode, scope, actionsFor, creating, q, createText, learned: learnedCreate }),
    [quickAdd, readCtx, commandMode, helpMode, scope, actionsFor, creating, q, createText, learnedCreate],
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
    (): Row[] => buildAppendRows({ append, quickAdd, notes, recentIds, titleOf, bodyOf: (n) => bodyOfRef.current(n) }),
    [append, quickAdd, notes, recentIds, titleOf],
  );
  const appendTaskPreviews = useMemo(
    () => buildAppendTaskPreviews(append, quickAdd, readCtx),
    [append, quickAdd, readCtx],
  );
  const exampleRows = useMemo(
    (): Row[] => buildExampleRows(creating, quickAdd, q, readCtx, tShell),
    [creating, quickAdd?.folders, q, readCtx, tShell],
  );
  const syntaxRows = useMemo(
    (): Row[] => buildSyntaxRows(creating, quickAdd, q),
    [creating, quickAdd, q],
  );

  const groups = useMemo(
    () => buildGroups({
      commandMode, helpMode, helpRows, scope, creatingFilter, q, items, tagRows, folderRows, newFilterRows,
      commandRows, themeRows, themesAsked, recentRows, topRows, entries, settings, t, tShell, createRows,
      exampleRows, syntaxRows, creating, actionsFor, actionRows, titleOf, dayRows, countRows, loremRows,
      appendRows, textRows, makeRows, webAddress, append, createText,
    }),
    [commandMode, helpMode, helpRows, scope, creatingFilter, q, items, tagRows, folderRows, newFilterRows, commandRows, themeRows, themesAsked, recentRows, topRows, entries, settings, t, tShell, createRows, exampleRows, syntaxRows, creating, actionsFor, actionRows, titleOf, dayRows, countRows, loremRows, appendRows, textRows, makeRows, webAddress, append, createText],
  );

  const searchRow = !!listSearch && !!q && !commandMode && !helpMode && !scope && !actionsFor && !creating;
  const pinnedRows = useMemo(
    (): Row[] => buildPinnedRows(helpMode, q, searchRow, listSearch),
    [helpMode, q, searchRow, listSearch],
  );
  const rows = useMemo(() => [...groups.flatMap((g) => g.rows), ...pinnedRows], [groups, pinnedRows]);
  // The fade at the list's lower edge: its offset above the pinned search
  // row while more rows sit below, null at the bottom.
  const listRef = useRef<HTMLDivElement>(null);
  const pinRef = useRef<HTMLDivElement>(null);
  const [fadeAt, setFadeAt] = useState<number | null>(null);
  const measureFade = useCallback(() => {
    const el = listRef.current;
    if (!el) return;
    const below = el.scrollHeight - el.scrollTop - el.clientHeight > 1;
    setFadeAt(below ? (pinRef.current?.offsetHeight ?? 0) : null);
  }, []);
  useLayoutEffect(() => {
    if (listRef.current) listRef.current.scrollTop = 0;
    measureFade();
  }, [query, actionsFor, measureFade]);
  useLayoutEffect(measureFade, [rows, measureFade]);
  const count = rows.length;
  const at = Math.min(active, Math.max(0, count - 1));
  const searchIndex = count - pinnedRows.length;

  const move = (step: number) => {
    if (!count) return;
    const next = (at + step + count) % count;
    setActive(next);
    document.getElementById(optionId(next))?.scrollIntoView({ block: 'nearest' });
  };

  /** The link of a row that is a bookmark with one. Suppressed in `forceNewTab`
   *  mode so bookmark rows open into a new editor tab rather than launching URLs. */
  const linkAt = (i: number): string | null => {
    if (forceNewTab) return null;
    const row = rows[i];
    return row?.kind === 'item' ? (linkOf?.(row.n) ?? null) : null;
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
    return actionsOf && !actionsFor && (row?.kind === 'item' || row?.kind === 'text') ? row.n : null;
  };
  const enterActions = (n: LocalNote, row = at) => {
    setActionsFor({ n, query, row });
    setQuery('');
    setActive(0);
    setActionAt(null);
  };

  const open = (i: number, inTab: boolean, edit = false) => openSwitcherRow(i, inTab, edit, {
    rows, query, q, isTouch, keyboardUp, forceNewTab, canOpenInTab, t, tShell,
    linkAt, hideKeyboard, setQuery, setActive, setCreatingFilter, setHelpPreviewStack,
    quickAdd, onGoToDay, onCountDays, lorem, onOpen, onEditLink, onOpenFile, onOpenMarkdown,
    filters, listSearch, onOpenSetting, onClose,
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
    quickAdd, onClose, setQuery, sectionOf, titleOf, forceNewTab, linkOf, daySection,
    countBoth, webAddress, filesSection, markdown, sectionIcons, sectionLabels,
    settingsReady, q, searchKeys, listSearch, pickHints,
  };
  useSwipeDownDismiss({
    enabled: isSmallScreen && !remote,
    panelRef: dialogRef,
    backdropRef,
    scrollRef: previewArticle ? previewScrollRef : listRef,
    isBlocked: () => !onTop(),
    onDismiss: onClose,
  });

  const renderRow = (row: Row, i: number) => renderSwitcherRow(row, i, rowRenderCtx);

  let index = 0;
  return (
    // Centred on the screen at its full height (the 72px field, the 50vh
    // list, the 37px footer and the borders); as a query shortens the list
    // it shrinks from the bottom, so the field never moves under the typing.
    // A touch screen keeps it high, above the on-screen keyboard.
    <div
      ref={backdropRef}
      className={`fixed top-0 inset-x-0 ${keyboardViewportHeightClass()} z-[80] bg-black/50 dark:bg-black/70 flex justify-center items-start pt-[max(0.75rem,calc(var(--pn-safe-top)+0.5rem))] pb-[max(0.75rem,var(--pn-safe-bottom))] [@media(hover:hover)]:pt-[max(1rem,calc(25dvh-56px))] [@media(hover:hover)]:pb-4 px-3 sm:px-4${remote ? ' invisible' : ''}`}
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
        // 640px, the width of the box above other apps (WIDTH in ninja.rs), so
        // the placeholder fits whole in both.
        style={offset.x || offset.y ? { transform: `translate(${offset.x}px, ${offset.y}px)` } : undefined}
        className="w-full max-w-[40rem] max-h-full flex flex-col bg-surface-2 border border-divider rounded-lg shadow-xl overflow-hidden"
      >
        {isSmallScreen && !remote && (
          <div data-sheet-handle="" className="shrink-0 flex justify-center pt-1.5" aria-hidden="true">
            <span className="h-1 w-9 rounded-full bg-pn/20" />
          </div>
        )}
        {/* A launcher's field, as Alfred's: a large query on a tall header,
            the same in the app and in the box above other apps (owner,
            2026-11-10). The placeholder keeps a smaller size, so its whole
            hint fits. */}
        <div data-sheet-handle="" className="shrink-0 flex items-center gap-2.5 sm:gap-3.5 px-3.5 sm:px-4.5 border-b border-divider">
          {/* The mark in its real colors, where the rows below show theirs:
              the box says its own name. */}
          {/* The mark plays the sidebar button's katana cut once each time
              the box opens: the animation runs on mount. Clicking it opens the
              Ninja overview in Settings as a central learning hub. */}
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
                <NinjaIcon size={40} tone="real" />
              </button>
            </HoverLabel>
          ) : (
            <span className="pn-ninja-open relative flex shrink-0 overflow-hidden rounded-md" aria-hidden="true">
              <span className="pn-jump-charge" />
              <NinjaIcon size={40} tone="real" />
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
              ref={inputRef}
              autoFocus={!initialHelpId}
              {...NO_TEXT_ASSIST}
              autoComplete="off"
              enterKeyHint={creating ? 'done' : 'go'}
              value={query}
              onChange={(e) => {
                setQuery(e.target.value);
                if (!/^[#/]/.test(e.target.value)) setCreatingFilter(false);
                if (helpPreviewStack.length) setHelpPreviewStack([]);
                setActive(0);
                setActionAt(null);
              }}
              // A pasted list of lines keeps one line a part: the field holds
              // one line, so each break becomes the comma ">>" splits at, and
              // "milk / eggs / bread" are three tasks, not "milk eggs bread".
              onPaste={(e) => {
                const text = e.clipboardData.getData('text/plain');
                const lines = text.split(/\r?\n/).map((l) => l.replace(/^\s*(?:[-*+]\s+(?:\[[ xX]\]\s+)?|\d+[.)]\s+)?/, '').trim()).filter(Boolean);
                if (lines.length < 2) return;
                e.preventDefault();
                const el = e.currentTarget;
                const from = el.selectionStart ?? query.length;
                const to = el.selectionEnd ?? from;
                const insert = lines.join(', ');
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
                const pick = previewArticle ? -1 : ninjaPickIndex(e.nativeEvent);
                // The window listener would open the switcher again behind the
                // close, so the key stops here.
                if (matchesKey(e.nativeEvent, APP_KEYS.quickSwitcher, true)) {
                  e.preventDefault();
                  e.nativeEvent.stopPropagation();
                  onClose();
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
                } else if (pick >= 0) {
                  // Mod+1 to 9 opens the nth row, as Alfred does (#1255).
                  e.preventDefault();
                  if (pick < count) open(pick, false);
                } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
                  e.preventDefault();
                  move(e.key === 'ArrowDown' ? 1 : -1);
                } else if (selectedDual && (e.key === 'ArrowRight' || e.key === 'ArrowLeft') && !e.shiftKey) {
                  // On a bookmark or Help row the arrows move between the
                  // secondary (Edit / Preview) and Open pills; the caret still
                  // moves while it is inside the query.
                  const input = e.currentTarget;
                  const atEnd = input.selectionStart === input.value.length && input.selectionEnd === input.value.length;
                  const toSecondary = (e.key === 'ArrowLeft') !== (document.dir === 'rtl');
                  if (toSecondary && action === 0 && atEnd) {
                    e.preventDefault();
                    setAction(1);
                  } else if (!toSecondary && action === 1) {
                    e.preventDefault();
                    setAction(0);
                  }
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
              placeholder={actionsFor ? t('quickSwitcher.actionsPlaceholder') : forceNewTab ? tShell('tabStrip.openInTabPrompt') : t(isSmallScreen ? 'quickSwitcher.placeholderCompact' : 'quickSwitcher.placeholder')}
              aria-label={creating ? tShell('quickAdd.placeholder') : forceNewTab ? tShell('tabStrip.openInTabPrompt') : t('quickSwitcher.placeholder')}
              role="combobox"
              aria-expanded
              aria-controls="pn-quick-switcher-list"
              aria-activedescendant={!previewArticle && count ? optionId(at) : undefined}
              className="flex-1 min-w-0 h-18 bg-transparent text-title sm:text-display-3 font-medium text-pn placeholder:text-body sm:placeholder:text-display placeholder:font-normal placeholder:text-pn-muted outline-none"
            />
          </form>
          {/* Trailing actions: clear (when typed beyond a bare prefix), hide
              soft keyboard (on touch while the keyboard is up, matching the
              editor format bar), and close X. */}
          <div className="-me-2 flex shrink-0 items-center gap-0.5">
            {query.length > 0 && query !== CREATE_PREFIX && query !== COMMAND_PREFIX && query !== HELP_PREFIX && (
              <IconButton
                data-ninja-clear=""
                label={t('actions.clearSearch')}
                position="below-end"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => {
                  const keepPrefix = (initialQuery === CREATE_PREFIX || initialQuery === COMMAND_PREFIX || initialQuery === HELP_PREFIX) && query.startsWith(initialQuery);
                  setQuery(keepPrefix ? initialQuery : '');
                  setCreatingFilter(false);
                  if (helpPreviewStack.length) setHelpPreviewStack([]);
                  setActive(0);
                }}
                className="[@media(hover:none)]:!min-w-9"
              >
                <ArrowCounterClockwise aria-hidden="true" />
              </IconButton>
            )}
            <HideKeyboardButton open={!remote && keyboardUp} onHide={hideKeyboard} />
            <span data-ninja-close className="flex shrink-0">
              <CloseButton
                onMouseDown={(e) => e.preventDefault()}
                onClick={onClose}
                className="[@media(hover:none)]:!min-w-9"
              />
            </span>
          </div>
        </div>
        {previewArticle ? (
          <HelpArticlePreview
            article={previewArticle}
            scrollRef={previewScrollRef}
            onBack={leaveHelpPreview}
            onReadingTouch={hideKeyboard}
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
          className="min-h-0 flex-1 sm:max-h-[max(33vh,15rem)] overflow-y-auto overscroll-contain pt-1 [&:not(:has(.sticky))]:pb-1"
        >
          {learn && !q && !commandMode && !helpMode && !scope && !creating && !actionsFor && (
            <div className="pb-1">
              <div className={GROUP_HEADER}>{t('shell:helpMenu.learn')}</div>
              <div className="flex flex-wrap items-center gap-1.5 px-3.5 pt-0.5 pb-1">
                <Button
                  icon={<NinjaIcon size={16} />}
                  tabIndex={-1}
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => { learn.onOverview(); onClose(); }}
                >
                  <span className="sm:hidden">{t('quickSwitcher.jumpTo')}</span>
                  <span className="hidden sm:inline">{t('settings:ninjaGuide.overviewTab')}</span>
                </Button>
                <Button
                  icon={<NinjaIcon size={16} />}
                  tabIndex={-1}
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => { learn.onQuickTasks(); onClose(); }}
                >
                  <span className="sm:hidden">{tShell('tagsRail.tasks')}</span>
                  <span className="hidden sm:inline">{t('settings:ninjaGuide.tasksTab')}</span>
                </Button>
                <Button
                  icon={<NinjaIcon size={16} />}
                  tabIndex={-1}
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => { learn.onQuickEvents(); onClose(); }}
                >
                  <span className="sm:hidden">{tShell('calendar.kinds.event')}</span>
                  <span className="hidden sm:inline">{t('settings:ninjaGuide.eventsTab')}</span>
                </Button>
              </div>
            </div>
          )}
          {(count === 0 || (helpMode && helpBundle?.locale === locale && !!q && helpRows.length === 0)) && (
            <div className="px-3.5 py-3 text-compact text-pn-muted">
              {t(emptyMessage(mode, query, !!quickAdd))}
            </div>
          )}
          {groups.map((g, gi) => {
            const headerId = `pn-quick-switcher-group-${gi}`;
            const hasRuleAbove = gi > 0 || (!!learn && !q && !commandMode && !helpMode && !scope && !creating && !actionsFor);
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
                      <div id={headerId} className={GROUP_HEADER}>{g.header}</div>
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
                        className="mt-1.5 inline-flex items-center gap-1.5 rounded-md px-1.5 py-0.5 text-small text-pn-muted hover:text-pn hover:bg-pn/5 transition"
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
        {/* Key hints only: a touch screen has no keys to name. */}
        <div className="flex flex-nowrap gap-x-2.5 px-3.5 py-2 border-t border-divider text-small text-pn-muted [@media(hover:none)]:hidden">
          {previewArticle ? (
            <>
              <FooterHint keys={['↑', '↓']}>{t('quickSwitcher.move')}</FooterHint>
              <FooterHint keys={['↵']}>{t('quickSwitcher.open')}</FooterHint>
              <FooterHint keys={['Esc']}>{t('quickSwitcher.back')}</FooterHint>
            </>
          ) : (
            <>
              <FooterHint keys={['↑', '↓']}>{t('quickSwitcher.move')}</FooterHint>
              <FooterHint keys={['↵']}>{t(selectedDual === 'help' ? 'quickSwitcher.read' : 'quickSwitcher.open')}</FooterHint>
              {/* Mod+1 to 9, held to show each row's number (ui-patterns.md section 232). */}
              {DESKTOP_APP && count > 1 && <FooterHint keys={[KEY_OS === 'mac' ? '⌘1–9' : 'Ctrl+1–9']}>{t('quickSwitcher.open')}</FooterHint>}
              {selectedDual === 'link' && <FooterHint keys={['⇧↵']}>{t('quickSwitcher.edit')}</FooterHint>}
              {selectedDual === 'help' && <FooterHint keys={['⇧↵']}>{t('quickSwitcher.open')}</FooterHint>}
              {noteAt(at) && <FooterHint keys={['Tab']}>{t('quickSwitcher.actions')}</FooterHint>}
              {actionsFor && <FooterHint keys={['⇧Tab']}>{t('quickSwitcher.back')}</FooterHint>}
              {canOpenInTab && !forceNewTab && !commandMode && !helpMode && !scope && !actionsFor && !creating && (
                <FooterHint keys={[KEY_OS === 'mac' ? '⌥↵' : 'Alt+↵']}>{t('quickSwitcher.openInTab')}</FooterHint>
              )}
              {/* The prefixes, named while the field is empty and they can be typed. */}
              {quickAdd && !query && !actionsFor && <FooterHint keys={[CREATE_PREFIX]}>{t('quickSwitcher.onlyCreate')}</FooterHint>}
              {filters && !query && !actionsFor && (
                <>
                  <FooterHint keys={[TAG_PREFIX]}>{t('quickSwitcher.onlyTags')}</FooterHint>
                  {filters.folders.length > 0 && <FooterHint keys={[FOLDER_PREFIX]}>{t('quickSwitcher.onlyFolders')}</FooterHint>}
                </>
              )}
              {!query && !actionsFor && <FooterHint keys={[HELP_PREFIX]}>{t('quickSwitcher.onlyHelp')}</FooterHint>}
              <FooterHint keys={['Esc']}>{t('quickSwitcher.close')}</FooterHint>
            </>
          )}
          {/* The key's memory trick, at the free end of the row. */}
          <span className="ms-auto inline-flex min-w-0 items-center gap-1.5 self-center ps-2 text-compact font-semibold text-pn-soft" dir="ltr">
            <Kbd variant="keycap">{KEY_OS === 'mac' ? '⌘K' : 'Ctrl+K'}</Kbd>
            <span className="truncate">{KATANA_AFTER_KEY}</span>
          </span>
        </div>
      </div>
    </div>
  );
}
