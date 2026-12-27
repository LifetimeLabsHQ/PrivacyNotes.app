import { useId, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { intlLocale } from '../languages';
import { ensureSearchIntelLoaded } from '../searchIntelCatalogs';
import { canSaveSmartView, deleteSmartView, saveSmartView } from '../smartViewEdits';
import { evaluateSmartViewNotes } from '../smartViewItems';
import {
  SMART_VIEW_MAX,
  SMART_VIEW_NAME_MAX,
  SMART_VIEW_QUERY_MAX,
  SMART_VIEW_SCOPES,
  type SmartViewScope,
  type SmartViews,
} from '../smartViews';
import { Button, Checkbox, DeleteButton, Modal, ModalFooter, Select, TextField } from '../ui';
import { viewRows } from '../viewRows';
import { useSmartViews, type SmartViewEdit } from './smartViewsContext';

/**
 * Make, edit or delete a Smart View: its name, its query, the pillar it
 * opens and whether the sidebar lists it, with the count of what it finds
 * as it is typed. Loaded in its own chunk, with the `searchIntel` words.
 */
export default function SmartViewModal({ draft, onCommit, onClose }: {
  draft: SmartViewEdit;
  /** Writes the register: the caller hands the updater to the settings. */
  onCommit: (updater: (prev: SmartViews) => SmartViews) => void;
  onClose: () => void;
}) {
  ensureSearchIntelLoaded();
  const { t } = useTranslation(['searchIntel', 'notes', 'shell', 'common']);
  const { t: tShell } = useTranslation('shell');
  const api = useSmartViews();
  const [name, setName] = useState(draft.name ?? '');
  const [query, setQuery] = useState(draft.query);
  const [scopeView, setScopeView] = useState<SmartViewScope>(draft.scopeView ?? 'home');
  const [pinned, setPinned] = useState(draft.pinnedToSidebar ?? !draft.id);
  const id = draft.id;
  const formId = useId();
  const fits = !api || canSaveSmartView(api.smartViews, id);
  const scope = api?.scope;
  const count = useMemo(() => scope && query.trim() ? evaluateSmartViewNotes({ query, scopeView }, scope).length : 0, [query, scopeView, scope]);
  const scopes = viewRows(tShell).filter((r) => (SMART_VIEW_SCOPES as readonly string[]).includes(r.key));
  const [refused, setRefused] = useState(false);
  const tooLong = query.trim().length > SMART_VIEW_QUERY_MAX;
  const ready = !tooLong && Boolean(name.trim() && query.trim()) && fits && !api?.locked;
  const save = () => {
    if (!ready) return;
    const { id: _id, at: _at, ...rest } = draft;
    const next = { ...rest, name, query, scopeView, pinnedToSidebar: pinned || undefined };
    // A view the register refuses (too long once sealed) stays open with the reason.
    if (api && saveSmartView(api.smartViews, next, id).id === null) {
      setRefused(true);
      return;
    }
    onCommit((prev) => saveSmartView(prev, next, id).views);
    onClose();
  };
  return (
    <Modal title={t(id ? 'searchIntel:editor.titleEdit' : 'searchIntel:editor.titleNew')} onClose={onClose} header="bar" className="max-w-md flex flex-col">
      <form
        id={formId}
        className="flex min-h-0 flex-col gap-3 overflow-y-auto px-4 py-4 sm:px-6"
        onSubmit={(e) => {
          e.preventDefault();
          save();
        }}
      >
        <div className="flex items-end gap-2">
          <div className="min-w-0 flex-1">
            <TextField data-smart-view-name="" label={t('shell:vaultItem.fieldName')} value={name} maxLength={SMART_VIEW_NAME_MAX} onChange={(e) => { setName(e.target.value); setRefused(false); }} dir="auto" autoFocus />
          </div>
          {id && !api?.locked && (
            <span data-smart-view-delete="" className="inline-flex h-10 items-center [@media(hover:none)]:h-11">
              <DeleteButton
                label={t('notes:graph.deleteView', { name: draft.name })}
                position="below-end"
                onConfirm={() => {
                  onCommit((prev) => deleteSmartView(prev, id));
                  onClose();
                }}
              />
            </span>
          )}
        </div>
        <TextField data-smart-view-query="" label={t('common:actions.search')} value={query} maxLength={SMART_VIEW_QUERY_MAX} onChange={(e) => { setQuery(e.target.value); setRefused(false); }} dir="auto" />
        <label className="flex flex-col gap-1 text-small font-medium text-pn-muted">
          {t('searchIntel:editor.opensIn')}
          <Select value={scopeView} onChange={(e) => setScopeView(e.target.value as SmartViewScope)}>
            {scopes.map((r) => <option key={r.key} value={r.key}>{r.label}</option>)}
          </Select>
        </label>
        <Checkbox label={t('shell:tagsRail.showInSidebar')} checked={pinned} onChange={(e) => setPinned(e.target.checked)} />
        <p role="status" aria-live="polite" data-smart-view-preview={count} className="text-meta text-pn-muted tabular-nums">
          {t('notes:search.resultCount', { count, formatted: count.toLocaleString(intlLocale()) })}
        </p>
        {!fits && <p className="text-meta text-danger">{t('searchIntel:editor.limit', { max: SMART_VIEW_MAX })}</p>}
        {fits && (tooLong || refused) && <p role="alert" data-smart-view-refused="" className="text-meta text-danger">{t('searchIntel:editor.tooLong')}</p>}
      </form>
      <ModalFooter bar>
        <Button action="cancel" onClick={onClose} />
        <Button type="submit" form={formId} action="save" data-smart-view-save="" disabled={!ready} />
      </ModalFooter>
    </Modal>
  );
}
