import { createContext, Suspense, useContext, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { lazyModal, lazyPart } from '../chunkLoad';
import { intlLocale } from '../languages';
import type { FuzzyCorrection } from '../searchFuzzy';
import { meaningSearch } from '../onDeviceAi';
import { Funnel } from '../icons';
import { IconButton } from '../ui';
import { useSmartViews } from './smartViewsContext';

const SearchFilterPopover = lazyModal(() => import('./SearchFilterPopover').then(m => m.default));
const SearchFilterRow = lazyPart(() => import('./SearchFilterRow').then(m => m.default));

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
        onClick={() => setOpen((v) => !v)}
      >
        <Funnel aria-hidden="true" />
      </IconButton>
      {open && <SearchFilterPopover anchorRef={anchor} onClose={() => setOpen(false)} />}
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
  const formatted = count.toLocaleString(intlLocale());
  return (
    <div
      role="status"
      aria-live="polite"
      data-search-count=""
      className={`text-meta text-pn-muted tabular-nums truncate ${inline ? 'px-2 @max-[15rem]/pn-list:px-1' : 'shrink-0 px-4 py-1.5 border-b border-divider'}`}
    >
      <span className={inline ? '@max-[21rem]/pn-list:group-has-[[data-search-mode]]/tools:sr-only' : undefined}>
        {t('search.resultCount', { count, formatted })}
      </span>
      {inline && <span aria-hidden="true" data-count={formatted} className="@max-[21rem]/pn-list:group-has-[[data-search-mode]]/tools:before:content-[attr(data-count)]" />}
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
  // Vault forms have neither semantic passages nor replaceable Markdown.
  const vault = smartViews?.view === 'vault';
  const close = search.trim() !== '' && count > 0 && corrections.length > 0;
  const words = close ? new Intl.ListFormat(intlLocale(), { type: 'conjunction' }).format(corrections.map((c) => c.matched)) : '';
  return (
    <>
      {search.trim() && (
        <div data-search-tools="" className="group/tools ms-auto flex w-full items-center rounded-md bg-track empty:hidden has-[[data-search-actions]:only-child]:w-auto @min-[36rem]/pn-list:w-auto @min-[36rem]/pn-list:has-[[data-search-mode]]:w-80">
          {!vault && meaningSearch()?.modeToggle(search)}
          <SearchCountStrip search={search} count={count} inline />
          {smartViews && (
            <Suspense fallback={null}>
              <SearchFilterRow search={search} results={vault ? undefined : results} tabIndex={tabIndex} pro={pro} />
            </Suspense>
          )}
        </div>
      )}
      {close && (
        <div role="status" dir="auto" data-search-close="" className="pn-search-close w-full text-meta truncate">
          {t('search.closeMatches', { words })}
        </div>
      )}
    </>
  );
}
