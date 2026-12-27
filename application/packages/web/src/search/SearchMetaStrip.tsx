import { createContext, lazy, Suspense, useContext, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { intlLocale } from '../languages';
import type { FuzzyCorrection } from '../searchFuzzy';
import { meaningSearch } from '../onDeviceAi';
import { Funnel } from '../icons';
import { IconButton } from '../ui';
import { useSmartViews } from './smartViewsContext';

const SearchFilterPopover = lazy(() => import('./SearchFilterPopover'));
const SearchFilterRow = lazy(() => import('./SearchFilterRow'));

export function SearchFilterButton({ tabIndex }: { tabIndex?: number }) {
  const { t } = useTranslation('notes');
  const api = useSmartViews();
  const [open, setOpen] = useState(false);
  const anchor = useRef<HTMLButtonElement | null>(null);
  if (!api) return null;
  return (
    <>
      <IconButton
        ref={anchor}
        tabIndex={tabIndex}
        data-search-filter=""
        label={t('search.filters')}
        position="above-end"
        aria-haspopup="dialog"
        aria-expanded={open}
        active={open}
        className={open ? undefined : 'bg-track'}
        onClick={() => setOpen((v) => !v)}
      >
        <Funnel aria-hidden="true" />
      </IconButton>
      {open && (
        <Suspense fallback={null}>
          <SearchFilterPopover anchorRef={anchor} onClose={() => setOpen(false)} />
        </Suspense>
      )}
    </>
  );
}

/**
 * The words a search was read as when it found nothing as typed (the
 * close-match pass, `searchFuzzy.ts`). Provided around the notes list only.
 */
export const SearchCorrectionsContext = createContext<readonly FuzzyCorrection[]>([]);

/**
 * Compact result count strip below a list pane's search row while a query has
 * at least one match (a 0 count has its own "No matches." empty state). Counts
 * the full matched set, never the paginated reveal slice. One component for
 * every pillar list.
 */
export function SearchCountStrip({
  search,
  count,
  inline = false,
}: {
  search: string;
  count: number;
  inline?: boolean;
}) {
  const { t } = useTranslation('notes');
  if (!search.trim() || count <= 0) return null;
  return (
    <div
      role="status"
      aria-live="polite"
      data-search-count=""
      className={`text-meta text-pn-muted tabular-nums truncate ${inline ? '' : 'shrink-0 px-4 py-1.5 border-b border-divider'}`}
    >
      {t('search.resultCount', { count, formatted: count.toLocaleString(intlLocale()) })}
    </div>
  );
}

/**
 * The notes list's strip under its search row: the result count, and when the
 * list shows close matches in place of exact ones, the words it read the
 * query as, so a list never looks like it matched what was typed.
 */
export function SearchMetaStrip({ search, count, results, tabIndex, pro }: {
  search: string;
  count: number;
  results?: readonly { id: string }[];
  tabIndex?: number;
  pro?: boolean;
}) {
  const { t } = useTranslation('notes');
  const corrections = useContext(SearchCorrectionsContext);
  const smartViews = useSmartViews();
  const close = search.trim() !== '' && count > 0 && corrections.length > 0;
  const words = close ? new Intl.ListFormat(intlLocale(), { type: 'conjunction' }).format(corrections.map((c) => c.matched)) : '';
  return (
    <>
      {/* Smart or exact: loads with the model, shown while it can search (search/meaningMerge.tsx). */}
      {meaningSearch()?.modeToggle(search)}
      {smartViews && search.trim() ? (
        <div data-search-tools="" className="shrink-0 flex flex-wrap-reverse items-center gap-1 ps-4 pe-3 py-1 border-b border-divider">
          <SearchCountStrip search={search} count={count} inline />
          <Suspense fallback={null}>
            <SearchFilterRow search={search} results={results} tabIndex={tabIndex} pro={pro} />
          </Suspense>
        </div>
      ) : <SearchCountStrip search={search} count={count} />}
      {close && (
        <div role="status" dir="auto" data-search-close="" className="pn-search-close shrink-0 px-4 py-1.5 border-b border-divider text-meta truncate">
          {t('search.closeMatches', { words })}
        </div>
      )}
    </>
  );
}
