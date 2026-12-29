import { useLayoutEffect, useRef, type MouseEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { ArrowUp, ArrowDown } from '../icons';
import { ContextMenu, useContextMenu } from '../ContextMenu';
import { DRAG_SOURCE, DragGrip, DragPreview, DropLine, IconButton, halfOf, nearestRow, usePointerReorder } from '../ui';
import { TOUCH_TARGET } from '../touchTarget';
import { SETTINGS_HELP } from '../settingsUI';
import { ViewCheckBox } from '../SidebarOptionsPopover';
import { allViewRows, moveView, viewRows } from '../viewRows';
import { isSpaceSection } from '../spaces';
import type { View } from '../views';
import { isShownInAll } from '../userSettings';

/**
 * The grip menu and visible arrows share the same moves and limits.
 */
export function SidebarViewsBody({ hiddenViews, hiddenInAll, archivedInAll, spacesOn = false, onToggleHidden, onViewOrderChange }: {
  hiddenViews: View[];
  hiddenInAll: View[];
  archivedInAll: boolean;
  spacesOn?: boolean;
  onToggleHidden: (field: 'hiddenViews' | 'hiddenInAll', key: View) => void;
  onViewOrderChange: (order: View[]) => void;
}) {
  const { t } = useTranslation(['settings', 'editor']);
  const { t: tShell } = useTranslation('shell');
  const rows = viewRows(tShell);
  const keys: View[] = rows.map((r) => r.key);
  const body = useRef<HTMLTableSectionElement>(null);
  const menu = useContextMenu();
  const movedButton = useRef<HTMLButtonElement | null>(null);

  // Moving a table row can drop focus. At an end only the reverse move remains.
  useLayoutEffect(() => {
    const button = movedButton.current;
    if (!button) return;
    movedButton.current = null;
    const next = button.disabled
      ? button.closest('[data-no-drag]')?.querySelector<HTMLButtonElement>('button:enabled')
      : button;
    next?.focus();
  });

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

  function movesFor(key: View, at: number) {
    return [
      { label: t('editor:formatBar.moveUp'), icon: <ArrowUp />, disabled: at === 0, onSelect: () => onViewOrderChange(moveView(keys, key, at - 1)) },
      { label: t('editor:formatBar.moveDown'), icon: <ArrowDown />, disabled: at === keys.length - 1, onSelect: () => onViewOrderChange(moveView(keys, key, at + 1)) },
    ];
  }

  function openMoveMenu(e: MouseEvent<HTMLButtonElement>, moves: ReturnType<typeof movesFor>) {
    if (endedDrag()) return;
    const box = e.currentTarget.getBoundingClientRect();
    menu.open(
      { clientX: box.left, clientY: box.bottom + 4, preventDefault: () => e.preventDefault(), stopPropagation: () => e.stopPropagation() },
      moves,
      e.detail === 0,
    );
  }

  return (
    <tbody ref={body}>
      {rows.map((r, index) => {
        const moves = movesFor(r.key, index);
        const inAll = allViewRows(tShell).some((a) => a.key === r.key);
        const target = drag?.target?.overId === r.key ? drag.target : null;
        const alwaysShown = r.key === 'home';
        const isDragging = drag?.id === r.key;
        const rowBorder = index < rows.length - 1 ? 'border-b border-divider' : '';
        // Below 420px the inline arrows hide so each row stays one line; keep the grip visible there.
        const gripReveal = isDragging
          ? ''
          : '@[420px]:[@media(hover:hover)]:opacity-0 @[420px]:[@media(hover:hover)]:group-hover/drag:opacity-100 @[420px]:[@media(hover:hover)]:group-focus-within/drag:opacity-100 focus-visible:opacity-100';
        return (
          <tr key={r.key} data-reorder-id={r.key} {...pressProps(r.key)} className={`group/drag relative select-none hover:bg-pn/5 has-[:focus-visible]:bg-pn/5 ${isDragging ? DRAG_SOURCE : ''}`}>
            <td className={`py-0.5 ${rowBorder}`}>
              {target && <DropLine edge={target.place === 'before' ? 'top' : 'bottom'} />}
              <div className="flex items-center">
                <DragGrip
                  variant="row"
                  reveal="always"
                  active={isDragging}
                  aria-label={t('editor:formatBar.optionsFor', { item: r.label })}
                  {...pressProps(r.key, { grip: true })}
                  onClick={(e) => openMoveMenu(e, moves)}
                  className={`-ms-1 [@media(hover:none)]:-ms-2.5 ${TOUCH_TARGET} ${gripReveal}`}
                />
                <span className="flex min-w-0 flex-1 items-center gap-2 py-1 ps-1.5 pe-2 [@media(hover:none)]:ps-0 [overflow-wrap:anywhere]">
                  <r.icon size={16} className="text-accent shrink-0" aria-hidden="true" />
                  {r.label}
                </span>
                <span data-no-drag className="ms-auto hidden @[420px]:flex shrink-0">
                  {moves.map(({ label, icon, disabled, onSelect }) => (
                    <IconButton
                      key={label}
                      hideTooltip
                      label={`${label}: ${r.label}`}
                      disabled={disabled}
                      onClick={(e) => {
                        movedButton.current = e.currentTarget;
                        onSelect();
                      }}
                    >
                      {icon}
                    </IconButton>
                  ))}
                </span>
              </div>
            </td>
            <td className={`text-center py-1.5 [@media(hover:none)]:py-0.5 ${rowBorder}`}>
              {alwaysShown ? (
                <span className="inline-flex items-center justify-center p-1 opacity-80" aria-label={`${t('settings:appearance.custom.seed.sidebar')}: ${r.label}`}>
                  <ViewCheckBox checked />
                </span>
              ) : spacesOn && isSpaceSection(r.key) ? (
                <span className={SETTINGS_HELP} aria-label={tShell('spaces.managedInSpaces')}>-</span>
              ) : (
                <button
                  type="button"
                  role="checkbox"
                  data-no-drag
                  aria-checked={!hiddenViews.includes(r.key)}
                  aria-label={`${t('settings:appearance.custom.seed.sidebar')}: ${r.label}`}
                  onClick={() => onToggleHidden('hiddenViews', r.key)}
                  className={`inline-flex items-center justify-center p-1 ${TOUCH_TARGET}`}
                >
                  <ViewCheckBox checked={!hiddenViews.includes(r.key)} />
                </button>
              )}
            </td>
            <td className={`text-center py-1.5 [@media(hover:none)]:py-0.5 ${rowBorder}`}>
              {inAll ? (
                <button
                  type="button"
                  role="checkbox"
                  data-no-drag
                  aria-checked={isShownInAll({ hiddenInAll, archivedInAll }, r.key)}
                  aria-label={`${t('shell:tagsRail.allItems')}: ${r.label}`}
                  onClick={() => onToggleHidden('hiddenInAll', r.key)}
                  className={`inline-flex items-center justify-center p-1 ${TOUCH_TARGET}`}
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
