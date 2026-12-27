import { useTranslation } from 'react-i18next';
import { useSmartViews, type SmartViewsApi } from '../search/smartViewsContext';
import { smartViewNotes } from '../smartViewItems';
import { Empty, MAX_ROWS, Rows } from './widgets';

/**
 * Where a Smart View widget points: its view while the view lives, gone once
 * it is deleted (a tombstone) or outside the notes view. The widget stores the
 * view's register id alone, so its name and query stay in the sealed settings.
 */
export function smartViewTarget(api: SmartViewsApi | null, id: string): { state: 'ok' | 'gone'; title?: string } {
  const sv = api?.views.find((v) => v.id === id);
  return sv ? { state: 'ok', title: sv.name } : { state: 'gone' };
}

/** The head link of a live view's card: opens its list. */
export function smartViewLink(api: SmartViewsApi | null, id: string, label: string): { label: string; onClick: () => void } | undefined {
  const sv = api?.views.find((v) => v.id === id);
  return sv && api ? { label, onClick: () => api.open(sv) } : undefined;
}

/** The items of one saved view, as its list shows them: the same pool, the open space, no shut section. */
export function SmartViewWidget({ id }: { id: string }) {
  const { t } = useTranslation('notes');
  const api = useSmartViews();
  const sv = api?.views.find((v) => v.id === id);
  const notes = sv && api ? smartViewNotes(api.scope, sv).slice(0, MAX_ROWS) : [];
  return notes.length ? <Rows notes={notes} /> : <Empty>{t('common:state.noResults')}</Empty>;
}
