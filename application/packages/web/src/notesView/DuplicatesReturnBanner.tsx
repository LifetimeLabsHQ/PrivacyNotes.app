import { useEffect, useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import type { LocalNote } from '../db';
import { hiddenPairs } from '../dismissedSuggestions';
import { activeLocale } from '../i18n';
import { Copy } from '../icons';
import { suggestionPairKey } from '../relatedLoader';
import { Banner, FeedbackButton } from '../ui';
import {
  clearDuplicatesSession,
  filterLiveDuplicatePairs,
  isLiveDuplicateNote,
  returnToDuplicates,
  useDuplicatesSession,
  useDuplicateScan,
} from '../plugins/duplicatesSession';
import { findBookmarkDuplicates } from '../plugins/smartSuggest';

/**
 * Shown after tapping "Open both" in Find duplicate notes and bookmarks:
 * gives a one-tap way back to the cached duplicates list, and automatically
 * reopens the list the instant either compared note is trashed or deleted.
 */
export function DuplicatesReturnBanner({
  notes,
  dismissed,
}: {
  notes: readonly LocalNote[];
  dismissed: readonly string[];
}) {
  const { t } = useTranslation('settings');
  const session = useDuplicatesSession();
  const comparing = !session.open ? session.comparing : null;

  const byId = useMemo(() => (comparing ? new Map(notes.map((n) => [n.id, n])) : null), [comparing, notes]);
  const hidden = useMemo(() => (comparing ? hiddenPairs(dismissed) : null), [comparing, dismissed]);

  useDuplicateScan(notes, hidden, session.notePairs, session.visibleCount, session.scanId);

  // Auto-return to the duplicates list when either compared note leaves the
  // live vault (trashed, deleted, or PIN-locked).
  useEffect(() => {
    if (!comparing || !byId) return;
    const [a, b] = comparing;
    if (!isLiveDuplicateNote(byId.get(a)) || !isLiveDuplicateNote(byId.get(b))) {
      returnToDuplicates();
    }
  }, [comparing, byId]);

  const remaining = useMemo(() => {
    if (!comparing || !byId || !hidden) return 0;
    let total = 0;
    findBookmarkDuplicates(notes, (a, b) => hidden.has(suggestionPairKey(a, b)), 0, (n) => { total = n; });
    const page = session.notePairs;
    if (page) total += page.total - page.pairs.length + filterLiveDuplicatePairs(page.pairs, byId, hidden).length;
    return total;
  }, [comparing, byId, hidden, notes, session.notePairs]);

  if (!comparing) return null;

  return (
    <Banner
      tone="info"
      icon={Copy}
      compactMobile
      onDismiss={clearDuplicatesSession}
      action={(
        <FeedbackButton action="back" onClick={returnToDuplicates}>
          {t('plugins.smart.backToDuplicates')}
        </FeedbackButton>
      )}
    >
      <span className="truncate font-medium">
        {t('plugins.smart.comparingDuplicates', {
          count: remaining,
          formatted: remaining.toLocaleString(activeLocale()),
        })}
      </span>
    </Banner>
  );
}
