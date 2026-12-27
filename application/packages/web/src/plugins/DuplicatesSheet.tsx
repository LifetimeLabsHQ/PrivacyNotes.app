import { useCallback, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { CaretDown, Copy } from '../icons';
import type { LocalNote } from '../db';
import { folderNamePath, type FolderDef } from '../folders';
import { activeLocale } from '../i18n';
import { formatInstant } from '../intlFormat';
import { linkDomain, parseLinkBody } from '../linkBody';
import { deriveDisplayTitle, editedAtOf } from '../notesViewUtils';
import { countWords } from '../wordCountUtils';
import { hiddenPairs } from '../dismissedSuggestions';
import { suggestionPairKey } from '../relatedLoader';
import { Badge, Button, ButtonRow, EmptyState, PluginSheet, StatusLine } from '../ui';
import {
  DUPLICATE_PAGE_SIZE,
  type DuplicatePage,
  filterLiveDuplicatePairs,
  useDuplicateScan,
} from './duplicatesSession';
import { findBookmarkDuplicates } from './smartSuggest';

/**
 * Find duplicate notes and bookmarks: exact-URL bookmark pairs, plus notes that say
 * almost the same thing. Journal entries do not take part. "Not duplicates" uses the
 * "Not related" store of Suggested connections. Chunks of 50 keep large vaults responsive.
 */
export function DuplicatesSheet({
  notes,
  folders,
  dismissed,
  onNotDuplicates,
  onOpenBoth,
  onClose,
  initialNotePairs = null,
  onScanned,
  visibleCount,
  onShowMore,
  scanId = 0,
}: {
  notes: readonly LocalNote[];
  folders: readonly FolderDef[];
  dismissed: readonly string[];
  onNotDuplicates: (a: string, b: string) => void;
  onOpenBoth: (a: string, b: string) => void;
  onClose: () => void;
  /** Cached scan results from `duplicatesSession` when returning after "Open both". */
  initialNotePairs?: DuplicatePage | null;
  onScanned?: (pairs: DuplicatePage) => void;
  visibleCount?: number;
  onShowMore?: () => void;
  scanId?: number;
}) {
  const { t } = useTranslation('settings');
  const [localNotePairs, setLocalNotePairs] = useState<DuplicatePage | null>(initialNotePairs);
  const [localVisible, setLocalVisible] = useState(DUPLICATE_PAGE_SIZE);
  const notePairs = initialNotePairs !== null ? initialNotePairs : localNotePairs;
  const effectiveVisible = visibleCount ?? localVisible;
  const handleShowMore = onShowMore ?? (() => setLocalVisible((n) => n + DUPLICATE_PAGE_SIZE));

  const byId = useMemo(() => new Map(notes.map((n) => [n.id, n])), [notes]);
  const hidden = useMemo(() => hiddenPairs(dismissed), [dismissed]);
  const bookmarks = useMemo(() => {
    let total = 0;
    const pairs = findBookmarkDuplicates(notes, (a, b) => hidden.has(suggestionPairKey(a, b)), effectiveVisible, (n) => { total = n; });
    return { pairs, total };
  }, [notes, hidden, effectiveVisible]);
  const savePage = useCallback((page: DuplicatePage) => {
    setLocalNotePairs(page);
    onScanned?.(page);
  }, [onScanned]);
  useDuplicateScan(notes, hidden, notePairs, effectiveVisible, scanId, savePage);

  const pairs = useMemo(() => {
    if (!notePairs) return null;
    const live = filterLiveDuplicatePairs(notePairs.pairs, byId, hidden);
    return {
      shown: [...bookmarks.pairs, ...live].slice(0, effectiveVisible),
      total: bookmarks.total + notePairs.total - notePairs.pairs.length + live.length,
    };
  }, [notePairs, bookmarks, byId, hidden, effectiveVisible]);
  const shown = pairs?.shown ?? null;
  const remaining = pairs ? pairs.total - pairs.shown.length : 0;
  const nextBatch = Math.min(DUPLICATE_PAGE_SIZE, remaining);
  const locale = activeLocale();

  const date = (n: LocalNote) => formatInstant(editedAtOf(n), 'row');
  const facts = (n: LocalNote) => {
    const folder = n.folderId ? folderNamePath([...folders], n.folderId).join(' / ') : null;
    if (n.type === 'link') {
      const domain = linkDomain(parseLinkBody(n.body).url);
      const tagText = n.tags.length ? n.tags.slice(0, 3).map((tag) => `#${tag}`).join(' ') : null;
      return [domain, folder, tagText, date(n)].filter(Boolean).join(' · ');
    }
    const words = countWords(n.body);
    const parts = [folder, date(n), t('editor:wordCount.words', { count: words, formatted: words.toLocaleString(locale) })];
    return parts.filter(Boolean).join(' · ');
  };

  return (
    <PluginSheet
      title={t('plugins.smart.duplicates')}
      icon={<Copy />}
      onClose={onClose}
      maxWidth="max-w-xl"
      footer={pairs === null ? <Button action="cancel" onClick={onClose} /> : <Button action="done" onClick={onClose} />}
    >
      {pairs === null || shown === null ? (
        <StatusLine busy>{t('plugins.smart.reading')}</StatusLine>
      ) : pairs.total === 0 ? (
        <EmptyState icon={<Copy />} title={t('plugins.smart.noDuplicates')} />
      ) : (
        <div className="flex flex-col gap-3">
          <p className="text-small text-pn-muted" data-testid="duplicates-count">
            {remaining > 0
              ? t('plugins.smart.duplicatesShowing', {
                  shown: shown.length.toLocaleString(locale),
                  total: pairs.total.toLocaleString(locale),
                })
              : t('plugins.smart.duplicatesCount', {
                  count: pairs.total,
                  formatted: pairs.total.toLocaleString(locale),
                })}
          </p>
          <ul className="flex max-h-[60vh] flex-col gap-3 overflow-y-auto">
            {shown.map(({ a, b, kind }) => {
              const na = byId.get(a);
              const nb = byId.get(b);
              if (!na || !nb) return null;
              return (
                <li key={`${a}|${b}`} className="rounded-lg border border-divider p-3 flex flex-col gap-2">
                  {kind === 'bookmark' && (
                    <div className="flex items-center gap-2">
                      <Badge tone="warning">{t('notes:newMenu.bookmark')}</Badge>
                      <span className="text-meta text-pn-muted truncate" dir="ltr">{parseLinkBody(na.body).url}</span>
                    </div>
                  )}
                  {[na, nb].map((n) => (
                    <div key={n.id} className="min-w-0">
                      <p className="text-body font-medium text-pn truncate" dir="auto">{deriveDisplayTitle(n, n.pinProtected === 1)}</p>
                      <p className="text-small text-pn-muted">{facts(n)}</p>
                    </div>
                  ))}
                  <ButtonRow>
                    <Button action="open" variant="secondary" onClick={() => onOpenBoth(a, b)}>{t('plugins.smart.openBoth')}</Button>
                    <Button action="hide" variant="secondary" onClick={() => onNotDuplicates(a, b)}>{t('plugins.smart.notDuplicates')}</Button>
                  </ButtonRow>
                </li>
              );
            })}
            {remaining > 0 && (
              <li className="flex justify-center pt-1">
                <Button icon={<CaretDown aria-hidden="true" />} variant="secondary" onClick={handleShowMore}>
                  {t('plugins.smart.showMoreDuplicates', {
                    count: nextBatch,
                    remaining: remaining.toLocaleString(locale),
                  })}
                </Button>
              </li>
            )}
          </ul>
        </div>
      )}
    </PluginSheet>
  );
}
