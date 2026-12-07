import { useEffect, useMemo, useState } from 'react';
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
  filterLiveDuplicatePairs,
  isLiveDuplicateNote,
} from './duplicatesSession';
import { findBookmarkDuplicates, type DuplicatePair } from './smartSuggest';

/**
 * Find duplicate notes and bookmarks: exact-URL bookmark pairs (instant, no
 * model needed, #998) plus pairs of notes that say almost the same thing, best
 * first. Journal entries do not take part (D21). "Not duplicates" uses the
 * "Not related" store of Suggested connections, so the pair also leaves the
 * suggestions; dismissed or trashed items filter out live without re-scanning
 * (#1181). All matching pairs are counted and shown in chunks of 50 with a
 * "Show more" button so large vaults stay responsive on mobile (#1179).
 * Spec: docs/internal/plans/plugins.md (section 6.1)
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
  initialNotePairs?: DuplicatePair[] | null;
  onScanned?: (pairs: DuplicatePair[]) => void;
  visibleCount?: number;
  onShowMore?: () => void;
  scanId?: number;
}) {
  const { t } = useTranslation('settings');
  const [localNotePairs, setLocalNotePairs] = useState<DuplicatePair[] | null>(initialNotePairs);
  const [localVisible, setLocalVisible] = useState(DUPLICATE_PAGE_SIZE);
  const notePairs = initialNotePairs !== null ? initialNotePairs : localNotePairs;
  const effectiveVisible = visibleCount ?? localVisible;
  const handleShowMore = onShowMore ?? (() => setLocalVisible((n) => n + DUPLICATE_PAGE_SIZE));

  const byId = useMemo(() => new Map(notes.map((n) => [n.id, n])), [notes]);
  const hidden = useMemo(() => hiddenPairs(dismissed), [dismissed]);
  const bookmarkPairs = useMemo(
    () => findBookmarkDuplicates(notes, (a, b) => hidden.has(suggestionPairKey(a, b))),
    [notes, hidden],
  );

  useEffect(() => {
    if (initialNotePairs !== null) {
      setLocalNotePairs(initialNotePairs);
      return;
    }
    const stop = new AbortController();
    setLocalNotePairs(null);
    const take = (id: string) => {
      const n = byId.get(id);
      return isLiveDuplicateNote(n) && n.type !== 'journal' && n.type !== 'link';
    };
    void import('../onDeviceAiModel')
      .then((m) => m.findDuplicates(take, (a, b) => hidden.has(suggestionPairKey(a, b)), stop.signal))
      .then((found) => {
        if (stop.signal.aborted) return;
        const tagged: DuplicatePair[] = found.map((p) => ({ ...p, kind: 'note' as const }));
        setLocalNotePairs(tagged);
        onScanned?.(tagged);
      })
      .catch(() => {
        if (stop.signal.aborted) return;
        setLocalNotePairs([]);
        onScanned?.([]);
      });
    return () => stop.abort();
    // Run a scan only when opening fresh (or when no cached results exist);
    // dismissals and trashed notes filter out live below without re-scanning.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scanId, initialNotePairs === null]);

  const pairs = useMemo(() => {
    if (notePairs === null) return null;
    const liveNotes = filterLiveDuplicatePairs(notePairs, byId, hidden);
    return [...bookmarkPairs, ...liveNotes];
  }, [notePairs, bookmarkPairs, byId, hidden]);

  const shown = useMemo(
    () => (pairs ? pairs.slice(0, effectiveVisible) : null),
    [pairs, effectiveVisible],
  );
  const remaining = pairs && shown ? pairs.length - shown.length : 0;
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
      ) : pairs.length === 0 ? (
        <EmptyState icon={<Copy />} title={t('plugins.smart.noDuplicates')} />
      ) : (
        <div className="flex flex-col gap-3">
          <p className="text-small text-pn-muted" data-testid="duplicates-count">
            {remaining > 0
              ? t('plugins.smart.duplicatesShowing', {
                  shown: shown.length.toLocaleString(locale),
                  total: pairs.length.toLocaleString(locale),
                })
              : t('plugins.smart.duplicatesCount', {
                  count: pairs.length,
                  formatted: pairs.length.toLocaleString(locale),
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
