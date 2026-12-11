import { useRef, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { CaretDown, Check, FunnelSimple, X } from '../icons';
import { TOUCH_ROW } from '../touchTarget';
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
}: {
  kinds: readonly KindChip<K>[];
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
}) {
  const { t } = useTranslation('common');
  const isPhone = useIsSmallScreen();
  const [open, setOpen] = useState(false);
  const triggerRef = useRef<HTMLButtonElement>(null);

  const shown = kinds.filter((k) => k.key === allKey || k.Icon === null || k.count !== 0 || k.key === value);
  // All alone filters nothing, so the bar goes away.
  if (shown.length < 2) return null;

  const active = shown.find((k) => k.key === value) ?? shown[0]!;
  const isFiltered = active.key !== allKey;
  const ActiveIcon = active.Icon;

  const picker = (
    <div className="relative flex items-center gap-1 min-w-0" data-kind-picker="">
      <button
        ref={triggerRef}
        type="button"
        onClick={() => setOpen((v) => !v)}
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
            <span className="shrink-0 text-meta tabular-nums opacity-75">{active.count}</span>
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
            setOpen(false);
          }}
          aria-label={t('actions.clear')}
          tabIndex={tabIndex}
          className={`shrink-0 inline-flex items-center justify-center w-8 h-8 [@media(hover:none)]:min-w-11 [@media(hover:none)]:min-h-11 rounded-lg border border-divider bg-surface-2 text-pn-muted hover:text-pn hover:border-accent/60 transition cursor-pointer`}
        >
          <X aria-hidden="true" />
        </button>
      )}

      <Popover
        open={open}
        anchorRef={triggerRef}
        onClose={() => setOpen(false)}
        title={isPhone ? label : undefined}
        label={label}
        matchAnchorWidth
        className="p-1.5"
      >
        <div role="listbox" aria-label={label} className="flex flex-col gap-0.5 p-1 sm:p-0">
          {shown.map((k) => {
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
                  setOpen(false);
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
                {k.count != null && (
                  <span className="shrink-0 text-meta tabular-nums text-pn-muted">{k.count}</span>
                )}
                {selected && <Check aria-hidden="true" className="shrink-0 text-accent" />}
              </button>
            );
          })}
        </div>
        {footer?.(() => setOpen(false))}
      </Popover>
    </div>
  );

  if (bare) return picker;
  return <div className="shrink-0 px-3 py-1.5 border-b border-divider">{picker}</div>;
}
