import type { Icon } from '../icons';
import { HoverLabel } from '../HoverLabel';
import { activeLocale } from '../languages';
import { ExpandLabel } from './ExpandLabel';

/** One cell: the filter it sets, its name, the glyph the list's rows wear for it (none for All), and its count. */
export type KindChip<K extends string> = {
  key: K;
  label: string;
  Icon: Icon | null;
  count?: number;
  /** Optional tone class on the glyph at rest (e.g. semantic priority flag colors). */
  iconClass?: string;
};

/**
 * @catalog KindChips
 * use: the kind filter bar below a list's search row (Vault kinds, Files types, Task date/priority): one non-scrolling row where each cell shows its glyph and count and expands its label on hover; zero-count kinds hide unless active.
 * never: a horizontal-scrolling kind bar; a hand-drawn row of type filter pills.
 */
/**
 * The kind bar below a list's search row (the Vault's kinds, the Files types,
 * the Task filters): one row of
 * cells that share the pane's width, so it never scrolls and never wraps; a
 * hovered cell grows to fit its name and the others give up their spare room.
 * Each cell is its glyph and its count; the name slides open on hover, the
 * way the sidebar footer names its actions (`ExpandLabel`), and the glyph
 * fills. All has no glyph and always shows its name. A kind with no items
 * is left out, unless it is the filter in force, and a bar left with All
 * alone is not drawn. In a bar under 250px the other cells drop their count
 * (it stays in the `aria-label`). On a touch screen the
 * cells are glyphs and counts, named by `aria-label` ("Logins, 97").
 * `aria-pressed` marks the filter in force.
 * Spec: docs/internal/design/ui-patterns.md section 190
 */
export function KindChips<K extends string>({ kinds, value, onChange, tabIndex, leadingIcon, expandActive = false, bare = false, variant = 'surface' }: {
  kinds: readonly KindChip<K>[];
  value: K;
  onChange: (key: K) => void;
  tabIndex?: number;
  /** Optional leading icon naming what the row filters, with an instant hover label. */
  leadingIcon?: { Icon: Icon; label: string };
  /** Keep the active chip's label expanded even without hover. */
  expandActive?: boolean;
  /** Omit the outer pane padding when stacked inside a shared filter band. */
  bare?: boolean;
  /** Active chip look: `'surface'` (default, calm lifted pill on recessed track) or `'accent'`. */
  variant?: 'accent' | 'surface';
}) {
  const shown = kinds.filter((k) => k.Icon === null || k.count !== 0 || k.key === value);
  // All alone filters nothing, so the bar goes away.
  if (shown.length < 2) return null;
  const surface = variant === 'surface';
  // Five-chip bars (e.g. Vault with Passkeys) need a wider pane before expanding
  // inline labels or inactive counts, so the active chip's icon + count never clip.
  const crowded = shown.length >= 5;
  const bar = (
    <div className="flex items-center gap-1.5 min-w-0">
      {leadingIcon && (
        <HoverLabel label={leadingIcon.label} position="below" className="shrink-0 flex items-center">
          <span
            role="img"
            aria-label={leadingIcon.label}
            className="inline-flex items-center justify-center text-small text-pn-muted"
          >
            <leadingIcon.Icon aria-hidden="true" />
          </span>
        </HoverLabel>
      )}
      <div
        className={`flex-1 min-w-0 flex gap-0.5 rounded-lg p-0.5 ${
          surface ? 'bg-track border border-divider' : 'bg-surface-1'
        }`}
        data-kind-chips=""
      >
        {shown.map((k) => {
          const on = value === k.key;
          const keepOpen = on && expandActive;
          const tinted = Boolean(k.iconClass) && (surface || !on);
          const stateClass = surface
            ? (on ? 'bg-surface-2 shadow-sm text-pn font-semibold' : 'text-pn-soft hover:text-pn hover:bg-pn/5 font-medium')
            : (on ? 'bg-accent-fill text-white font-medium' : 'text-pn-muted hover:text-accent hover:bg-pn/5 font-medium');
          const ariaLabel = k.count == null ? k.label : new Intl.ListFormat(activeLocale(), { style: 'short', type: 'unit' }).format([k.label, String(k.count)]);
          if (!k.Icon) {
            return (
              <button
                key={k.key}
                type="button"
                onClick={() => onChange(k.key)}
                aria-pressed={on}
                aria-label={ariaLabel}
                tabIndex={tabIndex}
                className={`flex-auto min-w-fit px-2 overflow-hidden inline-flex items-center justify-center gap-1 h-7 rounded-md text-small whitespace-nowrap transition ${stateClass}`}
              >
                <span>{k.label}</span>
                {k.count != null && <span className="shrink-0 tabular-nums opacity-80">{k.count}</span>}
              </button>
            );
          }
          // Active chip keeps min-w-fit so its icon + count never clip in narrow panes.
          const minW = on ? 'min-w-fit' : 'min-w-7';
          const slotClass = keepOpen
            ? (crowded ? `flex-auto ${minW} @min-[290px]:flex-[4_1_auto]` : `flex-auto ${minW} @min-[220px]:flex-[4_1_auto]`)
            : (crowded ? `flex-auto ${minW} @min-[290px]:hover:flex-[4_1_auto]` : `flex-auto ${minW} @min-[220px]:hover:flex-[4_1_auto]`);
          const btnPad = keepOpen
            ? (crowded ? 'px-1.5 @min-[290px]:px-2' : 'px-1.5 @min-[220px]:px-2')
            : on
              ? (crowded ? 'px-1.5 @min-[290px]:hover:px-2' : 'px-1.5 @min-[220px]:hover:px-2')
              : (crowded ? 'px-1 @min-[290px]:hover:px-1.5' : 'px-1 @min-[220px]:hover:px-1.5');
          const tipHide = crowded ? '@min-[290px]:hidden' : '@min-[220px]:hidden';
          const expandShow = crowded ? 'hidden @min-[290px]:grid' : 'hidden @min-[220px]:grid';
          const countShow = on ? '' : (crowded ? ' hidden @min-[310px]:inline' : ' hidden @min-[250px]:inline');
          return (
            <HoverLabel
              key={k.key}
              label={k.label}
              count={k.count}
              position="below"
              tipClassName={tipHide}
              className={`${slotClass} flex`}
            >
              <button
                type="button"
                onClick={() => onChange(k.key)}
                aria-pressed={on}
                aria-label={ariaLabel}
                tabIndex={tabIndex}
                className={`group w-full overflow-hidden inline-flex items-center justify-center gap-1 h-7 ${btnPad} rounded-md text-small whitespace-nowrap transition ${stateClass}`}
              >
                <span className={`inline-flex shrink-0${tinted ? ` ${k.iconClass}` : ''}`}>
                  {on || tinted ? (
                    <k.Icon aria-hidden="true" weight="fill" />
                  ) : (
                    <>
                      <k.Icon aria-hidden="true" className="group-hover:hidden" />
                      <k.Icon aria-hidden="true" weight="fill" className="hidden group-hover:inline-flex" />
                    </>
                  )}
                </span>
                <ExpandLabel open={keepOpen} className={expandShow}>{k.label}</ExpandLabel>
                {/* A bar too narrow for every count keeps it on All and on the filter in force. */}
                {k.count != null && (
                  <span className={`shrink-0 tabular-nums opacity-80${countShow}`}>{k.count}</span>
                )}
              </button>
            </HoverLabel>
          );
        })}
      </div>
    </div>
  );
  if (bare) return <div className="@container">{bar}</div>;
  return <div className="shrink-0 px-3 py-1.5 border-b border-divider @container">{bar}</div>;
}
