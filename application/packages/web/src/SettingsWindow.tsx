import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { ensureSettingsSearchLoaded } from './i18n';
import { useIsPhoneLayout, useIsSmallScreen } from './useIsMobile';
import { useElementSize } from './useElementSize';
import { isImeComposing } from './imeComposing';
import { APP_KEYS, keyText, matchesKey } from './shortcutMatch';
import { useEdgeSwipe, EDGE_START_PX } from './useEdgeSwipe';
import { usePhoneNoteTransition } from './usePhoneNoteTransition';
import { useSwipeDownDismiss } from './useSwipeDownDismiss';
import { ArrowLeft, Gear, MagnifyingGlass, X } from './icons';
import { SettingsMenu, useSettingsOverview } from './SettingsOverview';
import { AccentBar, HeadlineRule } from './settingsUI';
import { PaneTabMemory } from './settingsPaneTab';
import type { SettingsShellProps as Props } from './SettingsShell';
import { CloseButton, FIELD_CLASS, Kbd } from './ui';
import { HideKeyboardButton } from './HideKeyboardButton';
import { NO_TEXT_ASSIST } from './formFields';
import { IS_MAC_TITLEBAR, MAC_DRAG_PROPS } from './macTitlebar';
import {
  ANDROID_LIKE,
  NATIVE_PHONE,
  SAFE_INSET_PAD,
  WindowSizeButtons,
  dockBackdropClass,
  dockPanelClass,
  useWindowDock,
} from './ui/DockableWindow';
import { keepTabInside, useWindowFocus } from './ui/Modal';
import { SETTINGS_DOCK_PREFIX } from './ui/dockFront';

type SearchModule = typeof import('./settingsSearch/SettingsSearchResults');
type Hit = import('./settingsSearch/SettingsSearchResults').WindowHit;

/** A search result that has been opened: its row, and the tab it lives on. */
type Landing = { id: string; tab?: string; flash: boolean };

/** Open a link the way a click on it would, so the desktop opener sees it. */
function openLink(href: string) {
  const a = document.createElement('a');
  a.href = href;
  a.target = '_blank';
  a.rel = 'noopener noreferrer';
  document.body.appendChild(a);
  a.click();
  a.remove();
}

/** One navigation stack in the window, dock and phone. The originating topic
 * or search stays mounted while a pane is open, retaining its scroll position.
 */
export function SettingsWindow({ categories, initialCategory, initialSetting, bind, overview, footer, onClose, solo = false }: Props) {
  const { t } = useTranslation('settings');
  const onEscapeRef = useRef<() => void>(onClose);
  const {
    edge,
    wide,
    docked,
    canDock,
    canFull,
    isMobile,
    mountReady,
    dockRef,
    layerProps,
    onTop,
    pickSize,
    flipEdge,
    onDockedKey,
  } = useWindowDock({
    storagePrefix: SETTINGS_DOCK_PREFIX,
    legacyWideKey: 'privacynotes.settings.wide',
    onEscape: () => onEscapeRef.current(),
  });
  const phone = useIsPhoneLayout();
  const sidebar = !phone && !docked;
  const fallbackCategory = categories.find((c) => !c.href)?.id ?? 'stats';
  const startCategory = initialCategory && categories.some((c) => c.id === initialCategory && !c.href)
    ? initialCategory
    : fallbackCategory;
  const [sidebarPane, setSidebarPane] = useState(startCategory);
  const [activeId, setActiveId] = useState<string | null>(
    initialCategory && categories.some((c) => c.id === initialCategory && !c.href)
      ? initialCategory
      : (sidebar ? sidebarPane : null),
  );
  const [topicId, setTopicId] = useState<string | null>(null);
  const [highlight, setHighlight] = useState<string | undefined>();
  const [query, setQuery] = useState('');
  const [search, setSearch] = useState<SearchModule | null>(null);
  const [activeIndex, setActiveIndex] = useState(0);
  const [landing, setLanding] = useState<Landing | null>(initialSetting ? { ...initialSetting, flash: initialSetting.flash ?? true } : null);
  // Bumped on every landing, so the pane remounts on the result's tab.
  const [paneKey, setPaneKey] = useState(0);
  const history = useRef<{ id: string; landing: Landing | null; tabs: Map<string, string> }[]>([]);
  const [paneTabs, setPaneTabs] = useState(() => new Map<string, string>());
  const [searchInput, setSearchInput] = useState<HTMLInputElement | null>(null);
  const [hint, setHint] = useState<HTMLSpanElement | null>(null);
  const { width: textSpace } = useElementSize(searchInput);
  const { width: hintWidth } = useElementSize(hint);
  const searchLabel = t('overview.search');
  const paneRef = useRef<HTMLDivElement | null>(null);

  const loadSearch = useCallback(() => {
    if (search) return;
    void Promise.all([import('./settingsSearch/SettingsSearchResults'), ensureSettingsSearchLoaded()])
      .then(([mod]) => setSearch(mod))
      .catch((err) => console.warn('[settings] search failed to load:', err));
  }, [search]);

  const small = useIsSmallScreen();
  const searching = query.trim() !== '';

  function changeQuery(next: string) {
    // Focus loads the search; a value that arrives without one (a paste
    // from the context menu, an autofill) loads it too.
    if (next) loadSearch();
    if (sidebar) {
      history.current = [];
      setActiveId(!next.trim() && !topicId ? sidebarPane : null);
    }
    setQuery(next);
    setHighlight(undefined);
    setActiveIndex(0);
    setLanding(null);
  }

  function clearSearch() {
    changeQuery('');
  }

  function openCategory(id: string, tab?: string, settingId?: string) {
    if (active && active.id !== id) {
      history.current.push({ id: active.id, landing, tabs: paneTabs });
    }
    setPaneTabs(new Map());
    setLanding(
      settingId
        ? { id: settingId, ...(tab ? { tab } : {}), flash: true }
        : tab
          ? { id, tab, flash: false }
          : null,
    );
    setActiveId(id);
    // A landing on a tab or row remounts the pane, which opens on it.
    if (tab || settingId) setPaneKey((k) => k + 1);
  }

  const topicSearches = useRef<{ topicId: string | null; query: string; index: number }[]>([]);
  const homeScroll = useRef(0);
  const returnTo = useRef<string | null>(null);
  function openTopic(id: string, setting?: string) {
    homeScroll.current = settingsNavRef.current?.scrollTop ?? 0;
    setTopicId(id);
    setHighlight(setting);
  }

  const { controls, topics } = useSettingsOverview(categories, bind, openTopic, openCategory, overview);
  // Clearing a search or expanding the compact menu restores this window's selection.
  const resolvedSidebarPane = categories.some((c) => c.id === sidebarPane && !c.href) ? sidebarPane : fallbackCategory;
  const pane = activeId && categories.some((c) => c.id === activeId && !c.href)
    ? activeId
    : (sidebar && !searching && !topicId ? resolvedSidebarPane : null);
  const active = categories.find(c => c.id === pane && !c.href) ?? null;
  const owner = topics.find(item => active && item.panes.includes(active.id));
  const topic = topics.find(item => item.id === topicId);

  function selectMenu(id: string, grouped: boolean) {
    if (!grouped) setSidebarPane(id);
    if (!sidebar) return grouped ? openTopic(id) : openCategory(id);
    history.current = [];
    topicSearches.current = [];
    clearSearch();
    setTopicId(grouped ? id : null);
    setActiveId(grouped ? null : id);
    setPaneTabs(new Map());
  }

  const matches = useMemo(() => {
    if (!search || !query.trim()) return null;
    const allowedSections = new Set(categories.map((c) => c.id));
    return search.runSettingsSearch(query, new Map(categories.map(c => [c.id, c.label])), small, {
      allowedSections,
      trackersVisible: allowedSections.has('trackers'),
    });
  }, [search, query, categories, small]);
  const hits = search && matches ? search.withTopics(query, topics, matches) : null;

  const selectedIndex = Math.min(activeIndex, Math.max(0, (hits?.length ?? 0) - 1));

  function pick(hit: Hit) {
    if ('topic' in hit) {
      topicSearches.current.push({ topicId: topic?.id ?? null, query, index: selectedIndex });
      clearSearch();
      setActiveId(null);
      setTopicId(hit.topic.id);
      return;
    }
    const category = categories.find((c) => c.id === hit.entry.section);
    if (!category) return;
    if (category.href) {
      openLink(category.href);
      return;
    }
    setPaneTabs(new Map());
    setActiveId(category.id);
    setLanding({ id: hit.entry.id, ...(hit.entry.tab ? { tab: hit.entry.tab } : {}), flash: !hit.entry.isSection });
    setPaneKey((k) => k + 1);
  }

  // Scroll to the opened row once its pane has mounted. A row opened from
  // outside (the quick switcher) waits for the search module first.
  useEffect(() => {
    if (!landing?.flash || !paneRef.current) return;
    if (!search) {
      loadSearch();
      return;
    }
    return search.jumpToSetting(paneRef.current, landing.id);
  }, [landing, paneKey, search, loadSearch]);

  const focusSearch = useCallback(() => {
    if (!sidebar || searching) {
      history.current = [];
      setActiveId(null);
      setLanding(null);
    }
    requestAnimationFrame(() => {
      searchInput?.focus();
      searchInput?.select();
    });
  }, [searchInput, sidebar, searching]);

  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (docked && !dockRef.current?.contains(document.activeElement)) return;
      if (matchesKey(e, APP_KEYS.quickSwitcher, true)) {
        e.preventDefault();
        e.stopPropagation();
        focusSearch();
      }
    }
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [focusSearch, dockRef, docked]);

  const settingsBackdropRef = useRef<HTMLDivElement | null>(null);
  useWindowFocus(settingsBackdropRef, !docked);
  const settingsPanelRef = useRef<HTMLDivElement | null>(null);
  const settingsStackRef = useRef<HTMLDivElement | null>(null);
  const settingsListRef = useRef<HTMLDivElement | null>(null);
  const settingsScrimRef = useRef<HTMLDivElement | null>(null);
  const settingsDetailRef = useRef<HTMLDivElement | null>(null);
  const settingsNavRef = useRef<HTMLElement | null>(null);
  const listFocus = useRef<HTMLElement | null>(null);
  const activePaneId = active?.id;
  const previousPane = useRef<string | undefined>(undefined);

  // On a direct landing, let useWindowFocus remember the opener first.
  useEffect(() => {
    const previous = previousPane.current;
    previousPane.current = activePaneId;
    if (!phone || docked || previous === activePaneId) return;
    // The list stays mounted but becomes inert. Back removes the focused detail.
    const visible = activePaneId ? settingsDetailRef.current : settingsListRef.current;
    if (!visible || visible.contains(document.activeElement)) return;
    const row = listFocus.current;
    const target = !activePaneId && row && visible.contains(row) && !row.matches(':disabled')
      ? row : visible.querySelector<HTMLButtonElement>('button:not([disabled]):not([data-hide-keyboard])');
    target?.focus({ preventScroll: true });
  }, [activePaneId, phone, docked]);

  useLayoutEffect(() => {
    const nav = settingsNavRef.current;
    if (!topicId && nav && returnTo.current) {
      nav.scrollTop = homeScroll.current;
      nav.querySelector<HTMLButtonElement>(`[data-topic="${returnTo.current}"]`)?.focus({ preventScroll: true });
      returnTo.current = null;
    }
  }, [topicId]);

  useEffect(() => {
    if (!highlight || !settingsNavRef.current) return;
    if (!search) {
      loadSearch();
      return;
    }
    return search.jumpToSetting(settingsNavRef.current, highlight);
  }, [highlight, search, loadSearch]);

  const phoneStackEnabled = !sidebar && isMobile && !docked;
  const closeSectionImmediate = useCallback(() => {
    const previous = history.current.pop();
    if (previous) {
      setPaneTabs(previous.tabs);
      setLanding(previous.landing);
      setActiveId(previous.id);
      setPaneKey(k => k + 1);
      return;
    }
    setLanding(null);
    setActiveId(null);
  }, []);

  const { requestAnimatedClose: closeSettingsSection } = usePhoneNoteTransition({
    enabled: phoneStackEnabled && !history.current.length,
    paneOccupied: !!active,
    localReadDone: true,
    blocked: false,
    isBlocked: () => !onTop(),
    canPredictiveBack: () => onTop() && !!active,
    onCloseImmediate: closeSectionImmediate,
    shellRef: settingsStackRef,
    listRef: settingsListRef,
    scrimRef: settingsScrimRef,
    editorRef: settingsDetailRef,
  });

  function back() {
    if (active) {
      if (phoneStackEnabled && !history.current.length) closeSettingsSection();
      else closeSectionImmediate();
    } else if (query) clearSearch();
    else if (topic) {
      const prior = topicSearches.current.pop();
      if (prior) {
        setTopicId(prior.topicId);
        setQuery(prior.query);
        setActiveIndex(prior.index);
        return;
      }
      if (sidebar) return onClose();
      setTopicId(null);
      setHighlight(undefined);
      returnTo.current = topic.id;
    } else onClose();
  }

  const topLevelPane = active && !history.current.length && !topicId && !query;
  onEscapeRef.current = (solo || sidebar) && topLevelPane ? onClose : back;

  function allSettings() {
    history.current = [];
    topicSearches.current = [];
    setActiveId(null);
    setTopicId(null);
    clearSearch();
  }
  const homeButton = (
    <button type="button" onClick={allSettings} aria-label={t('shell.allSettings')} title={t('shell.allSettings')}
      className="p-1.5 text-pn-muted hover:text-pn">
      <Gear size={18} />
    </button>
  );

  useSwipeDownDismiss({
    enabled: phoneStackEnabled && !active,
    panelRef: settingsPanelRef,
    backdropRef: settingsBackdropRef,
    scrollRef: settingsNavRef,
    isBlocked: () => !onTop(),
    onDismiss: onClose,
  });

  useEdgeSwipe(
    () => {
      if (!onTop() || active) return;
      back();
    },
    phoneStackEnabled && !active,
    (t) => {
      if (t.clientX > EDGE_START_PX) return false;
      const el = t.target instanceof Element ? t.target : null;
      return !el?.closest('input, textarea, select, [contenteditable="true"], [role="slider"]');
    }
  );

  function onFieldKey(e: ReactKeyboardEvent<HTMLInputElement>) {
    if (isImeComposing(e) || !hits || !searching || active) return;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      if (hits.length === 0) return;
      const step = e.key === 'ArrowDown' ? 1 : -1;
      setActiveIndex((selectedIndex + step + hits.length) % hits.length);
    } else if (e.key === 'Enter') {
      const hit = hits[selectedIndex];
      if (!hit) return;
      e.preventDefault();
      pick(hit);
    }
  }

  const sectionLabel = (id: string) => categories.find((c) => c.id === id)?.label ?? id;
  const sectionIcon = (id: string) => categories.find((c) => c.id === id)?.icon ?? null;
  const field = (
    <div className="relative flex-1 min-w-0">
      {/* Drawn inline: the icon set's glyph would pull its own chunk into the boot path. */}
      <svg
        viewBox="0 0 16 16"
        width="15"
        height="15"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.75"
        strokeLinecap="round"
        className="absolute start-2.5 top-1/2 -translate-y-1/2 text-pn-muted pointer-events-none"
        aria-hidden="true"
      >
        <circle cx="7" cy="7" r="4.75" />
        <path d="M10.5 10.5 14 14" />
      </svg>
      {/* Measure the translated hint against the input's content box, excluding the icon and shortcut. */}
      <span aria-hidden="true" className="sr-only"><span ref={setHint} className="block w-max text-body">{searchLabel}</span></span>
      <input
        ref={setSearchInput}
        type="search"
        dir="auto"
        value={query}
        onChange={(e) => changeQuery(e.target.value)}
        onFocus={loadSearch}
        onKeyDown={onFieldKey}
        placeholder={textSpace > 0 && textSpace < hintWidth + 2 ? t('common:actions.search') : searchLabel}
        aria-label={searchLabel}
        role="combobox"
        aria-haspopup="grid"
        aria-expanded={!active && searching && !!hits && hits.length > 0}
        aria-controls="settings-search-results"
        aria-activedescendant={!active && searching && hits && hits.length > 0 && search ? search.resultOptionId(selectedIndex) : undefined}
        autoComplete="off"
        {...NO_TEXT_ASSIST}
        enterKeyHint="search"
        className={`${FIELD_CLASS} pn-search-well pn-settings-search-input${isMobile && !query ? ' pn-settings-search-compact' : ''} !h-9 !bg-surface-1 !py-0 [&::-webkit-search-cancel-button]:appearance-none`}
      />
      {query ? (
        <button
          type="button"
          onMouseDown={(e) => e.preventDefault()}
          onClick={clearSearch}
          aria-label={t('common:actions.clearSearch')}
          className="absolute end-1 top-1/2 -translate-y-1/2 inline-flex items-center justify-center w-6 h-6 rounded text-pn-muted hover:text-pn transition"
        >
          <X />
        </button>
      ) : (
        !isMobile && (
          <span
            aria-hidden="true"
            className="absolute end-2 top-1/2 -translate-y-1/2 pointer-events-none inline-flex"
          >
            <span dir="ltr">
              <Kbd>{keyText('quickSwitcher')}</Kbd>
            </span>
          </span>
        )
      )}
    </div>
  );

  const results =
    searching && search && hits ? (
      <search.SettingsSearchResults
        query={query}
        controls={controls}
        hits={hits}
        activeIndex={selectedIndex}
        onPick={pick}
        onHover={setActiveIndex}
        onClear={() => {
          clearSearch();
          searchInput?.focus();
        }}
        sectionLabel={sectionLabel}
        sectionIcon={sectionIcon}
      />
    ) : null;

  const initialTab = landing?.tab ?? (active?.id === 'editor' && (!landing || landing.id === 'section.editor') ? 'behavior' : undefined);
  const paneBody = (
    <div key={`${active?.id}-${paneKey}`} ref={paneRef} className="flex-1 flex flex-col min-h-0 min-w-0">
      <PaneTabMemory value={paneTabs}>
        {active?.render?.({ navigate: openCategory, ...(initialTab ? { initialTab } : {}) })}
      </PaneTabMemory>
    </div>
  );

  function backdrop(children: ReactNode) {
    return (
      <div
        ref={settingsBackdropRef}
        // Settings is prose, not app chrome: the global right-click menu
        // only gets in the way of selecting text here. Spec: issue #208.
        data-no-app-menu
        // Docked (#741): a panel beside a live app, not a modal. No tint, so
        // the app shows each change in its own colors; the layer lets clicks
        // through to the app, and sits under its windows and menus (z-50).
        // The app's Escape stands down while a `role="dialog"` is open.
        role={docked ? 'region' : 'dialog'}
        aria-modal={docked ? undefined : 'true'}
        aria-label={t('shell:contextMenu.settings')}
        tabIndex={docked ? undefined : -1}
        onKeyDown={docked ? undefined : (e) => keepTabInside(e, settingsBackdropRef.current)}
        {...layerProps}
        className={dockBackdropClass({ docked, wide, edge, isMobile, backdropTone: 'subtle' })}
        onPointerDown={(e) => {
          if (mountReady && e.target === e.currentTarget) onClose();
        }}
      >
        {children}
      </div>
    );
  }

  const closeButton = (
    <>
      <HideKeyboardButton />
      <CloseButton onClick={onClose} />
    </>
  );

  const sizeButtons = (
    <WindowSizeButtons
      docked={docked}
      wide={wide}
      canDock={canDock}
      canFull={canFull}
      pickSize={pickSize}
      flipEdge={flipEdge}
    />
  );

  // iOS overlays the keyboard. Android shrinks the page for it.
  const phoneHeight = ANDROID_LIKE ? 'h-full' : 'h-[var(--pn-app-h,100%)]';
  const fill = wide ? `h-full max-h-full ${SAFE_INSET_PAD}`
    : `${phoneHeight} ${SAFE_INSET_PAD} sm:p-0 sm:max-w-2xl sm:h-[80vh] sm:max-h-[min(960px,100%)] sm:rounded-xl sm:overflow-hidden sm:border sm:border-divider`;
  const panelClass = docked ? dockPanelClass(edge) : `w-full flex flex-col text-pn bg-surface-2 ${fill}`;

  const setStackedPanelRef = useCallback((el: HTMLDivElement | null) => {
    settingsPanelRef.current = el;
    if (docked) dockRef.current = el;
  }, [docked, dockRef]);
  const dockProps = docked
    ? { ref: setStackedPanelRef, tabIndex: -1, onKeyDown: onDockedKey }
    : { ref: setStackedPanelRef };
  const stackedMacHead = wide && !NATIVE_PHONE
    ? ' pn-mac-full-head'
    : docked
      ? ` pn-mac-dock-${edge}`
      : ' pn-mac-narrow-head';
  const Content = sidebar ? 'div' : 'nav';
  const menu = (current?: string) => (
    <SettingsMenu topics={topics} categories={categories} sidebar={sidebar} current={current} footer={footer}
      onSelect={item => selectMenu(item.id, 'panes' in item)} />
  );
  // Keep the topic title and its rows aligned, including in full screen.
  const topicColumn = 'mx-auto w-full max-w-4xl';
  const content = searching ? (
    <div className={`flex-1 min-h-0 flex flex-col ${topicColumn}`}>{results}</div>
  ) : (
    <Content key={topic?.id ?? 'home'} ref={el => { settingsNavRef.current = el; }} className={`flex-1 overflow-y-auto text-body [overflow-wrap:anywhere] ${topic ? '' : 'pn-scrollbar-none'}`}>
      <div className={`${topicColumn} px-4 sm:px-5 ${topic ? 'py-4' : 'py-2'}`}>
        {topic ? <div className={`space-y-4 ${['device', 'account', 'apps'].includes(topic.id) ? '[&_[data-destination]]:py-3.5 space-y-5' : ''}`}>{topic.groups}</div> : menu()}
        {!sidebar && footer && topic?.id === 'account' && (
          <div className="border-t border-divider mt-3 pt-3">{footer}</div>
        )}
      </div>
    </Content>
  );

  if (sidebar) {
    const current = searching && !active ? undefined
      : active && (!owner || searching || !topicId) ? owner?.id ?? active.id : topic?.id;
    const showBack = active ? !topLevelPane : searching || topicSearches.current.length > 0;
    return backdrop(
      <div ref={settingsPanelRef} className={`flex flex-col w-full bg-surface-2 text-pn ${wide
        ? `h-full max-h-full ${SAFE_INSET_PAD}`
        : 'max-w-[68rem] h-[max(80vh,36rem)] max-h-[min(960px,100%)] rounded-xl overflow-hidden border border-divider'}`}>
        <div {...(wide && !NATIVE_PHONE ? MAC_DRAG_PROPS : {})}
          className={`flex items-center gap-4 px-5 py-3 border-b border-divider${wide && !NATIVE_PHONE ? ' pn-mac-full-head' : ''}`}>
          <h2 className="min-w-0 text-heading font-semibold [overflow-wrap:anywhere]">{t('shell:contextMenu.settings')}</h2>
          <div className="flex flex-[1_0_11rem] max-w-xs">{field}</div>
          <div className="ms-auto flex shrink-0 items-center gap-1">{sizeButtons}{closeButton}</div>
        </div>
        <div className="flex flex-1 min-h-0">
          {menu(current)}
          <section className="relative flex-1 min-h-0 min-w-0 flex flex-col">
            <div className={`flex items-center gap-2.5 px-5 pt-4 pb-1 ${active ? '' : topicColumn}`}>
              {showBack ? (
                <button type="button" className="shrink-0 p-1 -m-1 text-pn-muted hover:text-pn" aria-label={t('common:actions.back')} onClick={back}>
                  <ArrowLeft size={20} />
                </button>
              ) : <AccentBar />}
              <h3 className="min-w-0 text-title font-semibold hyphens-auto [overflow-wrap:anywhere]">
                {active?.title ?? active?.label ?? (searching ? t('common:actions.search') : topic?.label)}
              </h3>
              <HeadlineRule />
            </div>
            <div inert={active ? true : undefined} className={`flex flex-1 min-h-0 flex-col ${active ? 'invisible absolute inset-0 pointer-events-none' : ''}`}>
              {(topic || searching) && content}
            </div>
            {active && paneBody}
          </section>
        </div>
      </div>,
    );
  }

  return backdrop(
    <div className={panelClass} {...dockProps}>
      <div ref={settingsStackRef} className="pn-shell-panes relative flex-1 min-h-0 flex overflow-hidden">
        <div
          ref={settingsListRef}
          onFocusCapture={(e) => { listFocus.current = e.target; }}
          data-pane="list"
          inert={active ? true : undefined}
          aria-hidden={active ? true : undefined}
          className={`@container/settings flex-1 flex flex-col min-h-0 min-w-0 bg-surface-2 ${active ? 'invisible pointer-events-none absolute inset-0 z-0' : 'relative'}`}
        >
          {phoneStackEnabled && !IS_MAC_TITLEBAR && (
            <div data-sheet-handle="" className="flex justify-center pt-1.5 sm:hidden" aria-hidden="true">
              <span className="h-1 w-9 rounded-full bg-pn/20" />
            </div>
          )}
          <div {...MAC_DRAG_PROPS} data-sheet-handle="" className={`flex flex-wrap items-center justify-between gap-x-3 gap-y-2.5 px-4 py-3 border-b border-divider @xl/settings:flex-nowrap @xl/settings:ps-5${stackedMacHead}`}>
            <div className="flex items-center gap-2 min-w-0 flex-1 @xl/settings:flex-initial">
              {(topic || searching) && <button type="button" onClick={back} aria-label={t('common:actions.back')} className="shrink-0 p-1 -ms-1 text-pn-muted hover:text-pn"><ArrowLeft size={20} /></button>}
              <h2 className="min-w-0 text-title @sm/settings:text-heading font-semibold leading-tight text-balance hyphens-auto [overflow-wrap:anywhere]">
                {searching ? t('shell:contextMenu.settings') : topic?.label ?? t('shell:contextMenu.settings')}
              </h2>
            </div>
            <div className="order-last flex w-full @xl/settings:order-none @xl/settings:ms-auto @xl/settings:w-auto @xl/settings:max-w-72 @xl/settings:flex-[1_0_11rem]">{field}</div>
            <div className="flex shrink-0 items-center gap-1">{searching && homeButton}{sizeButtons}{closeButton}</div>
          </div>
          {content}
          {phoneStackEnabled && (
            <div
              ref={settingsScrimRef}
              aria-hidden="true"
              className="pn-slide-scrim hidden pointer-events-none absolute inset-0 z-20 bg-black opacity-0"
            />
          )}
        </div>
        {active && (
          <section ref={settingsDetailRef} data-pane="editor" className="relative flex-1 flex flex-col min-h-0 min-w-0 bg-surface-2">
            <div {...MAC_DRAG_PROPS} className={`flex items-center gap-2 px-4 py-3 border-b border-divider${stackedMacHead}`}>
              <button type="button" onClick={back} aria-label={t('common:actions.back')} className="shrink-0 text-pn-muted hover:text-pn transition p-1 -m-1">
                <ArrowLeft size={20} />
              </button>
              <h3 className="min-w-0 [overflow-wrap:anywhere] text-title font-semibold leading-tight text-balance hyphens-auto">{active.title ?? active.label}</h3>
              <button type="button" onClick={focusSearch} aria-label={t('overview.search')} className="ms-auto shrink-0 p-1.5 text-pn-muted hover:text-pn"><MagnifyingGlass size={18} /></button>
              <div className="flex shrink-0 items-center gap-1">{(topic || searching || history.current.length > 0) && homeButton}{sizeButtons}{closeButton}</div>
            </div>
            {paneBody}
          </section>
        )}
      </div>
    </div>,
  );
}
