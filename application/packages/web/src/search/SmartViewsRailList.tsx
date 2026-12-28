import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { CaretDown, ListMagnifyingGlass, PencilSimple } from '../icons';
import { SIDEBAR_ACTIVE } from '../sidebarUI';
import { IconButton, OverflowTip } from '../ui';
import { TOUCH_ROW } from '../touchTarget';
import { countSmartViewMatches } from '../smartViewItems';
import { useSmartViews } from './smartViewsContext';

/**
 * The sidebar's pinned Smart Views, above the tags or folders, each with the
 * count of the list it opens and a pencil to its editor. No row carries a
 * `data-row-name`, so the Tags and Folders switch still focuses the first tag
 * or folder. TagsRail draws it only off the Markdown pillar (sealed names).
 */
export default function SmartViewsRailList() {
  const { t } = useTranslation('notes');
  const api = useSmartViews();
  const [open, setOpen] = useState(true);
  const pinned = api ? api.views.filter((sv) => sv.pinnedToSidebar) : [];
  if (!api || pinned.length === 0) return null;
  const scope = api.sidebarScope ?? api.scope;
  return (
    <div className="pt-2 pb-1 border-b border-divider mb-1">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        className={`w-full flex items-center gap-1 px-2 text-compact font-bold text-pn-soft hover:text-accent transition ${TOUCH_ROW}`}
      >
        <CaretDown className={`transition-transform ${open ? '' : '-rotate-90 rtl:rotate-90'}`} aria-hidden="true" />
        <span>{t('smartViews.title')}</span>
      </button>
      {open && pinned.map((sv) => {
        const active = api.activeId === sv.id;
        const count = countSmartViewMatches(sv, scope);
        return (
          <div key={sv.id} className={`group flex items-center gap-1 rounded transition ${active ? SIDEBAR_ACTIVE : 'text-pn hover:bg-pn/5'}`}>
            <button
              type="button"
              data-smart-view={sv.id}
              aria-current={active ? 'page' : undefined}
              onClick={() => api.open(sv)}
              className={`min-w-0 flex-1 text-start ps-2 py-2 lg:py-1.5 rounded text-row flex items-center gap-2 focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent/40 ${TOUCH_ROW}`}
            >
              <span className={`inline-flex shrink-0 ${active ? 'text-accent' : 'text-pn-muted'}`} aria-hidden="true">
                {sv.icon ?? <ListMagnifyingGlass />}
              </span>
              <OverflowTip text={sv.name} className="min-w-0 flex-1">
                <span dir="auto" className="block truncate">{sv.name}</span>
              </OverflowTip>
            </button>
            {!api.locked && (
              <IconButton
                data-smart-view-edit={sv.id}
                label={`${t('search.editView')}: ${sv.name}`}
                position="above-end"
                onClick={(e) => {
                  e.stopPropagation();
                  api.edit(sv);
                }}
                className="opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 [@media(hover:none)]:opacity-100"
              >
                <PencilSimple aria-hidden="true" />
              </IconButton>
            )}
            {/* After the pencil, as a tag row's count sits after its menu, so both counts share one column. */}
            <span data-smart-view-count="" className={`text-small tabular-nums ms-2 me-2 shrink-0 ${count === 0 ? 'text-pn-muted/40' : 'text-pn-muted'}`}>{count}</span>
          </div>
        );
      })}
    </div>
  );
}
