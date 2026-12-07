import { Suspense, lazy, useCallback, useRef, useState, type RefObject } from 'react';
import { useTranslation } from 'react-i18next';
import type { Icon } from './icons';
import { Plus as PlusIcon } from './icons';
import { HoverLabel } from './HoverLabel';
import { TB_BTN_BASE, TB_BTN_REST, TB_BTN_STRIP_ACTIVE, TB_ICON } from './editorToolbarParts';
import type { FormatBarGroup } from './formatBar';

const ToolbarInsertPanelLazy = lazy(() =>
  import('./ToolbarInsertPanel').then((m) => ({ default: m.ToolbarInsertPanel })),
);

/** One entry of the '+' menu. */
export type InsertMenuItem = {
  key: string;
  group: FormatBarGroup;
  Icon: Icon;
  label: string;
  /** The syntax or the key that does the same, shown beside the label. */
  hint: string | null;
  active: boolean;
  run: () => void;
  /** Shown dimmed, runs nothing: an item this view cannot run (the
   *  Markdown view's items that work in the formatted view only). */
  disabled?: boolean;
};

/** How a press on a toolbar control is wired: a click under a pointer, and
 *  on a touch strip whatever the host needs to keep its keyboard down. */
export type ToolbarPress = (act: () => void) => object;

/**
 * The '+' menu trigger of an arranged toolbar: lazy-loads `ToolbarInsertPanel`
 * on first open so the search filter, recent chips, and phone modal sheet stay
 * off the boot path. One menu for the formatted toolbar (`EditorToolbar.tsx`)
 * and the Markdown view's (`MarkdownSourceBar.tsx`).
 * An empty menu has no button: everything is on the bar or hidden.
 * Spec: docs/internal/specs/format-bar.md
 */
export function ToolbarInsertMenu({ items, anchorRef, press, tabIndex, tipSide }: {
  items: readonly InsertMenuItem[];
  /** What the menu lines up with: the toolbar's right cluster, end-aligned. */
  anchorRef: RefObject<HTMLElement | null>;
  press: ToolbarPress;
  tabIndex?: number;
  tipSide: 'above' | 'below';
}) {
  const { t } = useTranslation('editor');
  const [open, setOpen] = useState(false);
  const wrapRef = useRef<HTMLDivElement>(null);
  const close = useCallback(() => setOpen(false), []);

  if (items.length === 0) return null;
  return (
    <div ref={wrapRef} className="relative shrink-0">
      <HoverLabel label={t('toolbar.insert')} position={tipSide}>
        <button
          type="button"
          tabIndex={tabIndex}
          onMouseDown={(e) => e.preventDefault()}
          // On touch the menu opens on the click after the tap. Opened on
          // pointerdown, a menu placed over the button took the release of the
          // same tap and ran the entry under the finger.
          {...press(() => setOpen((prev) => !prev))}
          aria-label={t('toolbar.insert')}
          className={`${TB_BTN_BASE} ${open ? TB_BTN_STRIP_ACTIVE : TB_BTN_REST} shrink-0`}
        >
          <PlusIcon size={TB_ICON} />
        </button>
      </HoverLabel>

      {open && (
        <Suspense fallback={null}>
          <ToolbarInsertPanelLazy
            items={items}
            anchorRef={anchorRef}
            wrapRef={wrapRef}
            press={press}
            preferAbove={tipSide === 'above'}
            onClose={close}
          />
        </Suspense>
      )}
    </div>
  );
}
