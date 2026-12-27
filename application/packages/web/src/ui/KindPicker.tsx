import { Fragment, useEffect, useRef, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { ArrowLeft, CaretDown, CaretRight, Check, FunnelSimple, X } from '../icons';
import { TOUCH_ROW } from '../touchTarget';
import { useEscapeToClose } from '../useEscapeToClose';
import { useIsSmallScreen } from '../useIsMobile';
import type { KindChip } from './KindChips';
import { Popover } from './misc';

/**
 * @catalog KindPicker
 * use: rich kind filter dropdown below a list's search row when a pillar holds many types (Vault, Files, Canvas): shows active kind icon, full label, tabular count, quick clear button when filtered, and opens a Popover on desktop or PhoneSheet on phones; hides zero-count kinds unless active.
 * never: a horizontal non-wrapping chip bar that overflows narrow list panes; a raw `<select>` when kinds carry icons and counts.
 */
export function KindPicker<K extends string>({
  kinds,
  value,
  onChange,
  label,
  allKey = 'all' as K,
  tabIndex,
  bare = false,
  footer,
  subGroups,
}: {
  /** A change of group between visible options adds a divider. */
  kinds: readonly (KindChip<K> & { group?: string })[];
  value: K;
  onChange: (key: K) => void;
  /** Accessible label and PhoneSheet title (e.g. "Filter by type"). */
  label: string;
  /** Key representing the unfiltered "All" option. */
  allKey?: K;
  tabIndex?: number;
  /** Omit the outer pane padding and bottom divider when placed inside a shared band. */
  bare?: boolean;
  /** An action below the kinds, after a divider (the Vault's leak check); `close` shuts the menu. */
  footer?: (close: () => void) => ReactNode;
  /** Optional grouped subpages swapped in-place inside the dropdown (e.g. Vault Health checks). */
  subGroups?: Readonly<Record<string, { label: string; Icon: KindChip<K>['Icon']; iconClass?: string }>>;
}) {
  const { t } = useTranslation('common');
  const isPhone = useIsSmallScreen();
  const [open, setOpen] = useState(false);
  const [activeSubGroup, setActiveSubGroup] = useState<string | null>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const returningBranchRef = useRef<string | null>(null);

  const closeMenu = () => {
    setOpen(false);
    setActiveSubGroup(null);
  };

  const leaveSubGroup = () => {
    returningBranchRef.current = activeSubGroup;
    setActiveSubGroup(null);
  };

  useEffect(() => {
    if (activeSubGroup !== null || !returningBranchRef.current) return;
    const key = returningBranchRef.current;
    returningBranchRef.current = null;
    listRef.current?.querySelector<HTMLButtonElement>(`[data-kind-branch="${key}"]`)?.focus();
  }, [activeSubGroup]);

  useEscapeToClose(leaveSubGroup, open && activeSubGroup !== null);

  const shown = kinds.filter((k) => k.key === allKey || k.Icon === null || k.count !== 0 || k.key === value);
  // All alone filters nothing, so the bar goes away.
  if (shown.length < 2) return null;

  const active = shown.find((k) => k.key === value) ?? shown[0]!;
  const isFiltered = active.key !== allKey;
  const ActiveIcon = active.Icon;
  const subGroupMeta = activeSubGroup ? subGroups?.[activeSubGroup] : undefined;
  const subGroupRows = activeSubGroup ? shown.filter((k) => k.group === activeSubGroup) : [];

  const renderOption = (k: KindChip<K> & { group?: string }) => {
    const selected = k.key === active.key;
    const ItemIcon = k.Icon;
    return (
      <button
        key={k.key}
        type="button"
        role="option"
        aria-selected={selected}
        onClick={() => {
          onChange(k.key);
          closeMenu();
        }}
        className={`w-full inline-flex items-center gap-2.5 px-2.5 py-1.5 ${TOUCH_ROW} rounded-md text-small transition text-start cursor-pointer ${
          selected
            ? 'bg-accent/10 text-accent-strong font-semibold'
            : 'text-pn hover:bg-pn/5 font-medium'
        }`}
      >
        <span
          className={`inline-flex shrink-0 ${selected ? (k.iconClass ?? 'text-accent') : (k.iconClass ?? 'text-pn-muted')}`}
          aria-hidden="true"
        >
          {ItemIcon ? <ItemIcon weight={selected ? 'fill' : 'regular'} /> : <FunnelSimple />}
        </span>
        <span className="flex-1 min-w-0 truncate">{k.label}</span>
        {selected && <Check aria-hidden="true" className="shrink-0 text-accent" />}
        {k.count != null && (
          <span className="shrink-0 text-meta tabular-nums text-pn-muted">{k.count}</span>
        )}
      </button>
    );
  };

  // Collapse configured subGroups into a single in-place branch row on the root page.
  const rootEntries: Array<
    | { kind: 'option'; item: KindChip<K> & { group?: string }; group?: string }
    | { kind: 'branch'; group: string; label: string; Icon: KindChip<K>['Icon']; iconClass?: string; active: boolean }
  > = [];
  const emittedBranches = new Set<string>();
  for (const item of shown) {
    const branch = item.group && subGroups ? subGroups[item.group] : undefined;
    if (branch && item.group) {
      if (emittedBranches.has(item.group)) continue;
      emittedBranches.add(item.group);
      rootEntries.push({
        kind: 'branch',
        group: item.group,
        label: branch.label,
        Icon: branch.Icon,
        iconClass: branch.iconClass,
        active: active.group === item.group,
      });
    } else {
      rootEntries.push({ kind: 'option', item, group: item.group });
    }
  }

  const picker = (
    <div className="relative flex items-center gap-1 min-w-0" data-kind-picker="">
      <button
        ref={triggerRef}
        type="button"
        onClick={() => {
          setActiveSubGroup(null);
          setOpen((v) => !v);
        }}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={label}
        tabIndex={tabIndex}
        className={`flex-1 min-w-0 inline-flex items-center justify-between gap-2 px-2.5 py-1.5 ${TOUCH_ROW} rounded-lg border text-small transition cursor-pointer ${
          isFiltered
            ? 'bg-accent/10 border-accent/40 text-accent-strong font-semibold'
            : 'bg-surface-2 border-divider text-pn hover:border-accent/60 font-medium'
        }`}
      >
        <span className="inline-flex items-center gap-2 min-w-0">
          <span className={`inline-flex shrink-0 ${isFiltered ? (active.iconClass ?? 'text-accent') : 'text-pn-muted'}`} aria-hidden="true">
            {ActiveIcon ? <ActiveIcon weight={isFiltered ? 'fill' : 'regular'} /> : <FunnelSimple />}
          </span>
          <span className="truncate">{active.label}</span>
          {active.count != null && (
            <span className="shrink-0 text-meta tabular-nums">{active.count}</span>
          )}
        </span>
        <CaretDown
          aria-hidden="true"
          className={`shrink-0 text-pn-muted transition-transform ${open ? 'rotate-180' : ''}`}
        />
      </button>

      {isFiltered && (
        <button
          type="button"
          onClick={() => {
            onChange(allKey);
            closeMenu();
          }}
          aria-label={`${t('editor:doodle.clear')} (${active.label})`}
          tabIndex={tabIndex}
          className={`shrink-0 inline-flex items-center justify-center w-8 h-8 [@media(hover:none)]:min-w-11 [@media(hover:none)]:min-h-11 rounded-lg border border-divider bg-surface-2 text-pn-muted hover:text-pn hover:border-accent/60 transition cursor-pointer`}
        >
          <X aria-hidden="true" />
        </button>
      )}

      <Popover
        open={open}
        anchorRef={triggerRef}
        onClose={closeMenu}
        title={isPhone ? (subGroupMeta?.label ?? label) : undefined}
        label={subGroupMeta?.label ?? label}
        matchAnchorWidth
        className="p-1.5"
      >
        <div
          ref={listRef}
          role="listbox"
          aria-label={subGroupMeta?.label ?? label}
          onKeyDown={(e) => {
            const rtl = typeof document !== 'undefined' && document.documentElement.dir === 'rtl';
            if (activeSubGroup && ((rtl && e.key === 'ArrowRight') || (!rtl && e.key === 'ArrowLeft'))) {
              e.preventDefault();
              leaveSubGroup();
            }
          }}
          className="flex flex-col gap-0.5 p-1 sm:p-0"
        >
          {activeSubGroup && subGroupMeta ? (
            <>
              <button
                type="button"
                onClick={leaveSubGroup}
                className={`w-full inline-flex items-center gap-2 px-2 py-1.5 ${TOUCH_ROW} rounded-md text-small font-semibold text-pn hover:bg-pn/5 transition text-start cursor-pointer`}
              >
                <ArrowLeft aria-hidden="true" className="shrink-0 text-accent" />
                <span className="flex-1 min-w-0 truncate">{subGroupMeta.label}</span>
              </button>
              <div aria-hidden="true" className="my-1 border-t border-divider" />
              {subGroupRows.map(renderOption)}
            </>
          ) : (
            rootEntries.map((entry, i) => {
              const prevGroup = i > 0 ? rootEntries[i - 1]!.group : entry.group;
              const divider = i > 0 && entry.group !== prevGroup ? (
                <div aria-hidden="true" className="my-1 border-t border-divider" />
              ) : null;
              if (entry.kind === 'branch') {
                const BranchIcon = entry.Icon;
                return (
                  <Fragment key={`branch:${entry.group}`}>
                    {divider}
                    <button
                      type="button"
                      data-kind-branch={entry.group}
                      aria-haspopup="listbox"
                      onClick={() => setActiveSubGroup(entry.group)}
                      onKeyDown={(e) => {
                        const rtl = typeof document !== 'undefined' && document.documentElement.dir === 'rtl';
                        if ((rtl && e.key === 'ArrowLeft') || (!rtl && e.key === 'ArrowRight')) {
                          e.preventDefault();
                          setActiveSubGroup(entry.group);
                        }
                      }}
                      className={`w-full inline-flex items-center gap-2.5 px-2.5 py-1.5 ${TOUCH_ROW} rounded-md text-small transition text-start cursor-pointer ${
                        entry.active
                          ? 'bg-accent/10 text-accent-strong font-semibold'
                          : 'text-pn hover:bg-pn/5 font-medium'
                      }`}
                    >
                      <span
                        className={`inline-flex shrink-0 ${entry.active ? (entry.iconClass ?? 'text-accent') : (entry.iconClass ?? 'text-pn-muted')}`}
                        aria-hidden="true"
                      >
                        {BranchIcon ? <BranchIcon weight={entry.active ? 'fill' : 'regular'} /> : <FunnelSimple />}
                      </span>
                      <span className="flex-1 min-w-0 truncate">{entry.label}</span>
                      {entry.active && <Check aria-hidden="true" className="shrink-0 text-accent" />}
                      <CaretRight aria-hidden="true" className="shrink-0 text-pn-muted" />
                    </button>
                  </Fragment>
                );
              }
              return (
                <Fragment key={entry.item.key}>
                  {divider}
                  {renderOption(entry.item)}
                </Fragment>
              );
            })
          )}
        </div>
        {footer?.(closeMenu)}
      </Popover>
    </div>
  );

  if (bare) return picker;
  return <div className="shrink-0 px-3 py-1.5 border-b border-divider">{picker}</div>;
}
