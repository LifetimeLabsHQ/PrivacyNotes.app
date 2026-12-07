import { useRef, type MouseEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { ArrowUp, ArrowDown } from '../icons';
import { ContextMenu, useContextMenu } from '../ContextMenu';
import { DRAG_SOURCE, DragGrip, DragPreview, DropLine, halfOf, nearestRow, usePointerReorder } from '../ui';
import { SETTINGS_HELP } from '../settingsUI';
import { ViewCheckBox } from '../SidebarOptionsPopover';
import { allViewRows, moveView, viewRows } from '../viewRows';
import type { View } from '../views';
import { isShownInAll } from '../userSettings';

/**
 * The rows of the Sidebar and All table: a handle that drags the row to a new
 * place (GitHub #621) and opens Move up and Move down on a click, for the
 * keyboard and a finger, then the two checkboxes.
 * Spec: docs/internal/specs/sidebar-views.md (section 9)
 */
export function SidebarViewsBody({ hiddenViews, hiddenInAll, archivedInAll, onToggleHidden, onViewOrderChange }: {
  hiddenViews: View[];
  hiddenInAll: View[];
  archivedInAll: boolean;
  onToggleHidden: (field: 'hiddenViews' | 'hiddenInAll', key: View) => void;
  onViewOrderChange: (order: View[]) => void;
}) {
  const { t } = useTranslation(['settings', 'editor']);
  const { t: tShell } = useTranslation('shell');
  const rows = viewRows(tShell);
  const keys: View[] = rows.map((r) => r.key);
  const body = useRef<HTMLTableSectionElement>(null);
  const menu = useContextMenu();
  type Slot = { overId: View; place: 'before' | 'after' };
  const orderFor = (id: string, slot: Slot): View[] => {
    const rest = keys.filter((k) => k !== id);
    const at = rest.indexOf(slot.overId) + (slot.place === 'after' ? 1 : 0);
    return moveView(keys, id as View, at);
  };
  const same = (a: View[]) => a.every((k, i) => k === keys[i]);
  const { drag, pressProps, endedDrag, preview } = usePointerReorder<Slot>({
    resolve: (id, x, y) => {
      const el = nearestRow(body.current, x, y);
      const overId = el?.dataset.reorderId as View | undefined;
      if (!el || !overId || overId === id) return null;
      const slot = { overId, place: halfOf(el, x, y) };
      // A spot that leaves the order as it is draws no line.
      return same(orderFor(id, slot)) ? null : slot;
    },
    targetKey: (s) => `${s.overId}:${s.place}`,
    onDrop: (id, slot) => onViewOrderChange(orderFor(id, slot)),
  });

  function openMoveMenu(e: MouseEvent<HTMLButtonElement>, key: View) {
    if (endedDrag()) return;
    const at = keys.indexOf(key);
    const box = e.currentTarget.getBoundingClientRect();
    menu.open(
      { clientX: box.left, clientY: box.bottom + 4, preventDefault: () => e.preventDefault(), stopPropagation: () => e.stopPropagation() },
      [
        { label: t('editor:formatBar.moveUp'), icon: <ArrowUp />, disabled: at === 0, onSelect: () => onViewOrderChange(moveView(keys, key, at - 1)) },
        { label: t('editor:formatBar.moveDown'), icon: <ArrowDown />, disabled: at === keys.length - 1, onSelect: () => onViewOrderChange(moveView(keys, key, at + 1)) },
      ],
      e.detail === 0,
    );
  }

  return (
    <tbody ref={body}>
      {rows.map((r) => {
        const inAll = allViewRows(tShell).some((a) => a.key === r.key);
        const target = drag?.target?.overId === r.key ? drag.target : null;
        const alwaysShown = r.key === 'home';
        return (
          <tr key={r.key} data-reorder-id={r.key} {...pressProps(r.key)} className={`group/drag relative border-t border-divider select-none ${drag?.id === r.key ? DRAG_SOURCE : ''}`}>
            <td className="py-1.5">
              {target && <DropLine edge={target.place === 'before' ? 'top' : 'bottom'} />}
              <span className="flex items-center gap-2">
                <DragGrip
                  variant="row"
                  active={drag?.id === r.key}
                  aria-label={t('editor:formatBar.optionsFor', { item: r.label })}
                  tooltip={t('settings:ninjaGuide.actions.keys.move')}
                  {...pressProps(r.key, { grip: true })}
                  onClick={(e) => openMoveMenu(e, r.key)}
                  className="-ms-1"
                />
                <r.icon size={16} className="text-accent shrink-0" aria-hidden="true" />
                {r.label}
              </span>
            </td>
            <td className="text-center py-1.5">
              {alwaysShown ? (
                <span className="inline-flex items-center justify-center p-1 opacity-45" aria-label={`${t('settings:appearance.custom.seed.sidebar')}: ${r.label}`}>
                  <ViewCheckBox checked />
                </span>
              ) : (
                <button
                  type="button"
                  role="checkbox"
                  data-no-drag
                  aria-checked={!hiddenViews.includes(r.key)}
                  aria-label={`${t('settings:appearance.custom.seed.sidebar')}: ${r.label}`}
                  onClick={() => onToggleHidden('hiddenViews', r.key)}
                  className="inline-flex items-center justify-center p-1"
                >
                  <ViewCheckBox checked={!hiddenViews.includes(r.key)} />
                </button>
              )}
            </td>
            <td className="text-center py-1.5">
              {inAll ? (
                <button
                  type="button"
                  role="checkbox"
                  data-no-drag
                  aria-checked={isShownInAll({ hiddenInAll, archivedInAll }, r.key)}
                  aria-label={`${t('shell:tagsRail.allItems')}: ${r.label}`}
                  onClick={() => onToggleHidden('hiddenInAll', r.key)}
                  className="inline-flex items-center justify-center p-1"
                >
                  <ViewCheckBox checked={isShownInAll({ hiddenInAll, archivedInAll }, r.key)} />
                </button>
              ) : (
                <span className={SETTINGS_HELP} aria-hidden="true">-</span>
              )}
            </td>
          </tr>
        );
      })}
      {(menu.state || drag) && (
        <tr hidden>
          <td>
            {menu.state && <ContextMenu state={menu.state} onClose={menu.close} />}
            <DragPreview active={!!drag} preview={preview} variant="row">
              {(() => {
                const dragged = drag ? rows.find((r) => r.key === drag.id) : null;
                if (!dragged) return null;
                return (
                  <>
                    <dragged.icon size={16} className="text-accent shrink-0" aria-hidden="true" />
                    <span className="truncate font-medium">{dragged.label}</span>
                  </>
                );
              })()}
            </DragPreview>
          </td>
        </tr>
      )}
    </tbody>
  );
}
