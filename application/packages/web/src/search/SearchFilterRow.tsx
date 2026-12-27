import { useTranslation } from 'react-i18next';
import { Swap } from '../icons';
import { Button, IconButton } from '../ui';
import { SMART_VIEW_SCOPES, type SmartViewScope } from '../smartViews';
import { hasAdvancedQuerySyntax, positiveSearchText, searchQueryModule, useLazySearchVersion } from './lazySearch';
import { openVaultReplace, type ReplaceSeed } from './replaceDoor';
import { useSmartViews } from './smartViewsContext';

/**
 * Replace's fields from the list search: its words to find (a single quoted phrase without its quotes) and its
 * filters, so `tag:work acme` opens on Find "acme" in the notes matching `tag:work`. When the pills are not all of its
 * filtering (an OR, a group, a minus word, a #tag), the query itself is the scope: Replace never reaches past the list.
 */
function replaceSeed<C extends { raw: string }>(q: string, chips: readonly C[], remove: (query: string, chip: C) => string): ReplaceSeed {
  const words = positiveSearchText(q).trim();
  const find = /^"[^"]+"$/.test(words) ? words.slice(1, -1) : words;
  const rest = chips.reduceRight(remove, q);
  const scope = hasAdvancedQuerySyntax(rest) || chips.some((c) => c.raw.includes('#')) ? q : chips.map((c) => c.raw).join(' ');
  return scope ? { find, scope } : { find };
}

/** Keep the actions together beside the count, above the removable filters. */
export default function SearchFilterRow({ search, results, tabIndex, pro }: {
  search: string;
  results?: readonly { id: string }[];
  tabIndex?: number;
  pro?: boolean;
}) {
  const { t } = useTranslation('notes');
  const api = useSmartViews();
  const lazyVersion = useLazySearchVersion();
  if (!api) return null;
  void lazyVersion; // the pills read the structured engine, which lands later
  const q = search.trim();
  const engine = q && hasAdvancedQuerySyntax(q) ? searchQueryModule() : null;
  const chips = engine ? engine.extractFilterChips(q) : [];
  const scopeView = (SMART_VIEW_SCOPES as readonly string[]).includes(api.view) ? (api.view as SmartViewScope) : undefined;
  const saved = api.activeId ? api.views.find((sv) => sv.id === api.activeId) : undefined;
  if (!q || !scopeView) return null;
  return (
    <div data-search-actions="" className="ms-auto flex max-w-full shrink-0 flex-wrap items-center gap-2">
      {!!results?.length && (
        <IconButton
          tabIndex={tabIndex}
          data-replace-across=""
          label={t('search.replaceAcross')}
          position="above-end"
          pro={pro}
          onClick={() => openVaultReplace({
            ...replaceSeed(q, chips, (s, c) => engine!.removeFilterChip(s, c)),
            resultIds: new Set(results.map((n) => n.id)),
          })}
        >
          <Swap aria-hidden="true" />
        </IconButton>
      )}
      {!api.locked && (saved ? (
        <Button tabIndex={tabIndex} action="edit" data-edit-view="" onClick={() => api.edit(saved)}>
          {t('search.editView')}
        </Button>
      ) : (
        <Button tabIndex={tabIndex} action="save" variant="secondary" data-save-view="" onClick={() => api.edit({ query: q, scopeView })}>
          {t('search.saveView')}
        </Button>
      ))}
    </div>
  );
}
