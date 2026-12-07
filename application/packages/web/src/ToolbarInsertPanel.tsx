/**
 * Lazy-loaded open panel for the '+' insert menu (`ToolbarInsertMenu.tsx`).
 * Loaded on first click of '+', keeping the filter logic, recent chips,
 * two-column desktop popover, and phone modal sheet off the editor boot path.
 * Spec: docs/internal/specs/format-bar.md
 */
import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { ListSearchInput, Modal, SETTINGS_EYEBROW, SettingsSegmented, settingsChipClass } from './ui';
import { TB_ICON } from './editorToolbarParts';
import { swallowNextTouchClick, usePopoverPosition } from './usePopoverPosition';
import { useEscapeToClose } from './useEscapeToClose';
import { useHasFinePointer, useIsSmallScreen } from './useIsMobile';
import { isImeComposing } from './imeComposing';
import { noteRecentId, readRecentIds } from './recentIds';
import { keyText } from './shortcutMatch';
import type { FormatBarGroup } from './formatBar';
import type { InsertMenuItem, ToolbarPress } from './ToolbarInsertMenu';
import {
  INSERT_RECENT_KEY,
  INSERT_RECENT_MAX,
  INSERT_TWO_COL_MIN_ITEMS,
  filterInsertItems,
  groupInsertItems,
  readInsertGroup,
  resolveRecentInsertItems,
  splitInsertColumns,
  writeInsertGroup,
  type InsertMenuSection,
} from './insertMenuLayout';

export function ToolbarInsertPanel({
  items,
  anchorRef,
  wrapRef,
  press,
  preferAbove = false,
  onClose,
}: {
  items: readonly InsertMenuItem[];
  anchorRef: RefObject<HTMLElement | null>;
  wrapRef: RefObject<HTMLDivElement | null>;
  press: ToolbarPress;
  preferAbove?: boolean;
  onClose: () => void;
}) {
  const { t } = useTranslation('editor');
  const [query, setQuery] = useState('');
  const [groupFilter, setGroupFilter] = useState<'all' | FormatBarGroup>(() => readInsertGroup());
  const [activeIndex, setActiveIndex] = useState(-1);
  const [recentKeys] = useState<string[]>(() => readRecentIds(INSERT_RECENT_KEY, INSERT_RECENT_MAX));

  const isPhone = useIsSmallScreen();
  const finePointer = useHasFinePointer();

  const menuRef = useRef<HTMLDivElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);

  const selectGroup = useCallback((next: 'all' | FormatBarGroup) => {
    setGroupFilter(next);
    writeInsertGroup(next);
  }, []);

  // Focus filter on pointer devices when opening.
  useEffect(() => {
    if (!isPhone && finePointer) {
      const frame = requestAnimationFrame(() => searchRef.current?.focus());
      return () => cancelAnimationFrame(frame);
    }
  }, [isPhone, finePointer]);

  // Same portal + outside-click pattern as the toolbar's pickers (desktop/tablet).
  useEffect(() => {
    if (isPhone) return;
    function handler(e: PointerEvent) {
      const target = e.target as Node;
      if (wrapRef.current?.contains(target) || menuRef.current?.contains(target)) return;
      if (e.pointerType !== 'mouse') swallowNextTouchClick();
      onClose();
    }
    document.addEventListener('pointerdown', handler);
    return () => document.removeEventListener('pointerdown', handler);
  }, [isPhone, wrapRef, onClose]);

  // Desktop popover registers on the shared Escape stack; Modal handles Escape on phones.
  // Spec: docs/internal/design/ui-patterns.md (Escape on popovers)
  useEscapeToClose(onClose, !isPhone);

  const allSections = useMemo(() => groupInsertItems(items), [items]);
  const effectiveGroup: 'all' | FormatBarGroup =
    groupFilter === 'all' || allSections.some((s) => s.group === groupFilter) ? groupFilter : 'all';
  const filteredItems = useMemo(
    () => filterInsertItems(items, query, isPhone ? effectiveGroup : 'all'),
    [items, query, isPhone, effectiveGroup],
  );
  const filteredSections = useMemo(() => groupInsertItems(filteredItems), [filteredItems]);
  const recentItems = useMemo(
    () => (query.trim() || (isPhone && effectiveGroup !== 'all') ? [] : resolveRecentInsertItems(items, recentKeys)),
    [items, recentKeys, query, isPhone, effectiveGroup],
  );

  const useTwoColumns = !isPhone && !query.trim() && items.length >= INSERT_TWO_COL_MIN_ITEMS && filteredSections.length > 1;
  const columns = useMemo(
    () => (useTwoColumns ? splitInsertColumns(filteredSections) : { left: filteredSections, right: [] }),
    [useTwoColumns, filteredSections],
  );

  const navigableItems = useMemo(() => {
    const ordered = useTwoColumns
      ? [...columns.left.flatMap((s) => s.items), ...columns.right.flatMap((s) => s.items)]
      : filteredItems;
    return ordered.filter((item) => !item.disabled);
  }, [useTwoColumns, columns, filteredItems]);

  useEffect(() => {
    setActiveIndex(query.trim() ? (navigableItems.length > 0 ? 0 : -1) : -1);
  }, [query, navigableItems.length]);

  const pos = usePopoverPosition(!isPhone, anchorRef, menuRef, { align: 'end', shrink: true, preferAbove });

  const runItem = useCallback((item: InsertMenuItem) => {
    if (item.disabled) return;
    noteRecentId(INSERT_RECENT_KEY, item.key, INSERT_RECENT_MAX);
    item.run();
    onClose();
  }, [onClose]);

  const handleSearchKeyDown = (e: ReactKeyboardEvent<HTMLInputElement>) => {
    if (isImeComposing(e.nativeEvent)) return;
    if (e.key === 'ArrowDown') {
      if (navigableItems.length === 0) return;
      e.preventDefault();
      setActiveIndex((prev) => (prev + 1) % navigableItems.length);
      return;
    }
    if (e.key === 'ArrowUp') {
      if (navigableItems.length === 0) return;
      e.preventDefault();
      setActiveIndex((prev) => (prev <= 0 ? navigableItems.length - 1 : prev - 1));
      return;
    }
    if (e.key === 'Enter') {
      const liveValue = e.currentTarget.value;
      const liveMatches = liveValue === query
        ? navigableItems
        : filterInsertItems(items, liveValue, isPhone ? effectiveGroup : 'all').filter((i) => !i.disabled);
      const target = liveValue === query && activeIndex >= 0 ? navigableItems[activeIndex] : liveMatches[0];
      if (!target) return;
      e.preventDefault();
      runItem(target);
    }
  };

  const phoneGroupOptions = useMemo(() => [
    { value: 'all' as const, label: t('notes:vaultFilter.all') },
    ...allSections.map((section) => ({
      value: section.group,
      label: t(`insertGroup.${section.group}`),
    })),
  ], [allSections, t]);

  const filterPlaceholder = useTwoColumns
    ? t('insertMenu.filterPlaceholder', { shortcut: keyText('quickSwitcher') })
    : t('insertMenu.filterPlaceholderShort');

  const activeKey = activeIndex >= 0 ? navigableItems[activeIndex]?.key : null;

  const renderDesktopRow = (item: InsertMenuItem) => {
    const highlighted = !item.disabled && activeKey === item.key;
    return (
      <button
        key={item.key}
        type="button"
        aria-disabled={item.disabled || undefined}
        onMouseDown={(e) => e.preventDefault()}
        {...press(() => runItem(item))}
        className={`w-full flex items-center gap-2 text-start px-2.5 py-1.5 rounded-md text-body transition ${
          item.disabled
            ? 'text-pn-soft opacity-40 cursor-not-allowed'
            : highlighted
              ? 'bg-accent/12 text-accent'
              : `[@media(hover:hover)]:hover:bg-pn/5 active:bg-pn/5 ${item.active ? 'text-accent' : 'text-pn-soft'}`
        }`}
      >
        <item.Icon size={TB_ICON} className="shrink-0" />
        <span className="flex-1 truncate">{item.label}</span>
        {item.hint && (
          <span className="shrink-0 text-meta font-mono text-pn-muted">{item.hint}</span>
        )}
      </button>
    );
  };

  const renderDesktopColumn = (sections: readonly InsertMenuSection<InsertMenuItem>[]) => (
    <div className="min-w-0 flex flex-col">
      {sections.map((section, idx) => (
        <div key={section.group} className={idx > 0 ? 'mt-2' : undefined}>
          <div className={`px-2.5 pb-0.5 ${SETTINGS_EYEBROW} !font-normal !text-pn-muted`}>
            {t(`insertGroup.${section.group}`)}
          </div>
          {section.items.map(renderDesktopRow)}
        </div>
      ))}
    </div>
  );

  const recentStrip = recentItems.length > 0 && (
    <div className="flex items-center gap-1.5 flex-wrap">
      <span className={`${SETTINGS_EYEBROW} !font-normal !text-pn-muted shrink-0`}>
        {t('common:recent')}
      </span>
      {recentItems.map((item) => (
        <button
          key={`recent-${item.key}`}
          type="button"
          onMouseDown={(e) => e.preventDefault()}
          {...press(() => runItem(item))}
          className={`${settingsChipClass(false)} gap-1.5`}
        >
          <item.Icon size={14} className="shrink-0" />
          <span className="truncate max-w-28">{item.label}</span>
        </button>
      ))}
    </div>
  );

  if (isPhone) {
    return createPortal(
      <Modal
        title={t('toolbar.insert')}
        header="bar"
        onClose={onClose}
        className="flex max-h-[82dvh] flex-col overflow-hidden"
      >
        <div className="px-4 pt-3 pb-2 space-y-2.5 shrink-0 border-b border-divider">
          <ListSearchInput
            value={query}
            onChange={setQuery}
            placeholder={filterPlaceholder}
            ariaLabel={filterPlaceholder}
            inputRef={searchRef}
            tabIndex={-1}
            onKeyDown={handleSearchKeyDown}
          />

          {!query.trim() && allSections.length > 1 && (
            <SettingsSegmented
              fill
              value={effectiveGroup}
              options={phoneGroupOptions}
              onChange={selectGroup}
              label={t('toolbar.insert')}
            />
          )}
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 py-3 space-y-3">
          {recentStrip && <div>{recentStrip}</div>}

          {filteredItems.length === 0 ? (
            <p className="py-6 text-center text-small text-pn-muted">{t('common:state.noResults')}</p>
          ) : (
            filteredSections.map((section) => (
              <div key={section.group}>
                {(effectiveGroup === 'all' || query.trim()) && (
                  <div className={`mb-1.5 ${SETTINGS_EYEBROW} !font-normal !text-pn-muted`}>
                    {t(`insertGroup.${section.group}`)}
                  </div>
                )}
                <div className="grid grid-cols-2 gap-1.5">
                  {section.items.map((item) => (
                    <button
                      key={item.key}
                      type="button"
                      aria-disabled={item.disabled || undefined}
                      {...press(() => runItem(item))}
                      className={`min-h-[42px] flex items-center gap-2 rounded-lg px-2.5 py-2 text-start text-small font-medium transition ${
                        item.disabled
                          ? 'bg-track/50 text-pn-soft opacity-40 cursor-not-allowed'
                          : item.active
                            ? 'bg-accent/12 text-accent'
                            : 'bg-track text-pn-soft active:bg-pn/5'
                      }`}
                    >
                      <item.Icon size={TB_ICON} className="shrink-0" />
                      <span className="min-w-0 flex-1 truncate">{item.label}</span>
                    </button>
                  ))}
                </div>
              </div>
            ))
          )}
        </div>
      </Modal>,
      document.body,
    );
  }

  return createPortal(
    <div
      ref={menuRef}
      className={`fixed z-50 bg-surface-2 border border-divider rounded-xl shadow-lg p-2.5 overflow-y-auto overscroll-contain max-w-[calc(100vw-16px)] ${
        useTwoColumns ? 'w-[27.5rem]' : 'w-64'
      }`}
      style={{
        top: pos?.top ?? 0,
        left: pos?.left ?? 0,
        maxHeight: pos?.maxHeight ?? `calc(100dvh - ${pos?.top ?? 0}px - 8px)`,
        visibility: pos ? 'visible' : 'hidden',
      }}
    >
      <div className="mb-2 flex items-center gap-1.5">
        <ListSearchInput
          value={query}
          onChange={setQuery}
          placeholder={filterPlaceholder}
          ariaLabel={filterPlaceholder}
          inputRef={searchRef}
          onKeyDown={handleSearchKeyDown}
        />
      </div>

      {recentStrip && <div className="mb-2.5 pb-2 border-b border-divider">{recentStrip}</div>}

      {filteredSections.length === 0 ? (
        <p className="py-4 text-center text-small text-pn-muted">{t('common:state.noResults')}</p>
      ) : useTwoColumns ? (
        <div className="grid grid-cols-2 gap-x-3 items-start">
          {renderDesktopColumn(columns.left)}
          {renderDesktopColumn(columns.right)}
        </div>
      ) : (
        renderDesktopColumn(filteredSections)
      )}
    </div>,
    document.body,
  );
}
