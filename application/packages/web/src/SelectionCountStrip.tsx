/**
 * The "N of M selected" strip under a list's search row during multi-select.
 * The X beside the count calls `deselectAll`: it empties the selection and
 * STAYS in selection mode; the toolbar's own X is the one that leaves.
 */

import { useTranslation } from 'react-i18next';
import { HoverLabel } from './HoverLabel';
import { X } from './icons';
import { TOUCH_ROW, TOUCH_TARGET } from './touchTarget';

/**
 * @catalog SelectionCountStrip
 * use: the "N of M selected" bar under a list's search row during multi-select (Notes, Bookmarks, Files): shows the tabular count, an immediate clear X button that empties the selection without leaving selection mode, and the trailing Select all / Deselect all toggle.
 * never: a bespoke selection count bar missing the clear X button when partially selected.
 */
export function SelectionCountStrip({
  selectedCount,
  visibleSelectedCount = selectedCount,
  totalCount,
  label,
  onSelectAll,
  onDeselectAll,
}: {
  selectedCount: number;
  /** Filters preserve checked rows. The toggle only describes the current results. */
  visibleSelectedCount?: number;
  totalCount: number;
  /** Optional custom count phrase (e.g. Files' "N of M files selected"). */
  label?: string;
  onSelectAll: () => void;
  onDeselectAll: () => void;
}) {
  const { t } = useTranslation('notes');
  const allSelected = visibleSelectedCount === totalCount;
  const hidden = selectedCount - visibleSelectedCount;

  return (
    <div className="shrink-0 px-4 py-2 [@media(hover:none)]:py-0 [@media(hover:none)]:min-h-11 border-b border-divider bg-accent/5 dark:bg-accent/10 flex items-center justify-between gap-2 text-compact">
      <span className="flex items-center gap-2 [@media(hover:none)]:gap-0.5 min-w-0">
        <span className="font-medium text-pn-soft tabular-nums truncate">
          {hidden > 0
            ? t('selection.withHidden', { selected: selectedCount, hidden })
            : label ?? t('selection.countOf', { selected: selectedCount, total: totalCount })}
        </span>
        <HoverLabel label={t('selection.deselectAll')} position="below">
          <button
            type="button"
            onClick={onDeselectAll}
            aria-label={t('selection.deselectAll')}
            className={`group shrink-0 inline-flex items-center justify-center ${TOUCH_TARGET} rounded outline-none focus-visible:ring-2 focus-visible:ring-accent/40`}
          >
            <span className="w-5 h-5 [@media(hover:none)]:w-6 [@media(hover:none)]:h-6 rounded border border-divider bg-surface-1 inline-flex items-center justify-center text-pn-muted transition group-hover:text-accent group-hover:border-accent">
              <X />
            </span>
          </button>
        </HoverLabel>
      </span>
      {totalCount > 0 && (
        <button
          type="button"
          onClick={allSelected ? onDeselectAll : onSelectAll}
          className={`shrink-0 inline-flex items-center ${TOUCH_ROW} font-semibold text-accent hover:underline`}
        >
          {allSelected ? t('selection.deselectAll') : t('selection.selectAll')}
        </button>
      )}
    </div>
  );
}
