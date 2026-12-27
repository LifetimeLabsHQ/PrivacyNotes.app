import { lazyModal } from '../chunkLoad';
import { useMenuInBar } from '../useIsMobile';
import { TOUCH_ROW } from '../touchTarget';
import { useContext, useState, useRef } from 'react';
import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { ViewCountsContext, ViewMenu } from '../ViewMenu';
import { switcherViewRows } from '../viewRows';
import { List, CaretDown } from '../icons';
import { NinjaIcon } from '../NinjaIcon';
import { CommandPaletteContext } from '../commandPalette';
import { useSharedSpacesContext } from '../collab/SharedSpacesContext';
import { useSpaces } from '../SpacesContext';

import { isViewShown, type View } from '../views';

export const ListPrefsPopover = lazyModal(() => import('../ListPrefsPopover').then(m => m.ListPrefsPopover));

/**
 * Left cluster of a list pane's title row: drawer button, view icon, title,
 * and a pillar switcher (live at every width). The safe-area inset stays on
 * the app root (NotesView), not here: the topmost phone element varies.
 */
export function ListNav({
  view,
  onSelectView,
  hiddenViews,
  onOpenDrawer,
  icon,
  title,
}: {
  view: View;
  onSelectView: (next: View) => void;
  /** Views switched off in the sidebar options menu. This dropdown honours the
   *  same setting the rail does, so one hidden view is hidden in both. */
  hiddenViews?: View[] | undefined;
  onOpenDrawer: () => void;
  /** The list's own view icon - each pillar keeps the glyph it already used. */
  icon: ReactNode;
  title: string;
}) {
  const { t } = useTranslation('shell');
  const [open, setOpen] = useState(false);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const palette = useContext(CommandPaletteContext);
  const viewCounts = useContext(ViewCountsContext);
  const { spacesOn, effectiveHiddenViews } = useSpaces();
  const { activeNav: sharedNav } = useSharedSpacesContext();
  const activeHiddenViews = sharedNav ? hiddenViews : (spacesOn ? effectiveHiddenViews : hiddenViews);
  // Under 1024 px the bottom bar starts with Menu and Ninja, under the thumb,
  // so this header draws neither. A window too short for any bar keeps them.
  const menuInBar = useMenuInBar();

  return (
    <div className="flex flex-1 items-center gap-2 min-w-0 text-pn">
      {!menuInBar && (
      <button
        onClick={onOpenDrawer}
        aria-label={t('mobileHeader.openMenu')}
        className="lg:hidden rounded p-1.5 -ms-1 text-pn-muted hover:bg-pn/10 transition shrink-0"
      >
        <List size={20} />
      </button>
      )}
      {/* One element for both breakpoints, with no second copy of the icon +
          heading markup. Two copies drift. The negative margin keeps the icon
          on the same x as the pane below it, which the hover padding would
          otherwise shift, and the hover tint is gated on a real pointer so a
          tap does not leave it stuck on a phone. */}
      <button
        ref={buttonRef}
        type="button"
        onClick={() => setOpen(o => !o)}
        aria-haspopup="menu"
        aria-expanded={open}
        className={`flex items-center gap-2 min-w-0 cursor-pointer rounded-lg px-1.5 py-1 -mx-1.5 transition-colors [@media(hover:hover)]:hover:bg-pn/5 ${TOUCH_ROW}`}
      >
        {icon}
        <h2 className="text-heading font-semibold tracking-tight truncate">{title}</h2>
        <CaretDown className={`shrink-0 text-pn-muted transition-transform duration-150 ${open ? 'rotate-180' : ''}`} />
      </button>
      {open && (
        <ViewMenu
          rows={switcherViewRows(t).filter((r) => isViewShown(r.key, activeHiddenViews, view))}
          current={view}
          onPick={onSelectView}
          anchorRef={buttonRef}
          onClose={() => setOpen(false)}
          counts={viewCounts?.counts}
          sectionStateOf={viewCounts?.sectionStateOf}
        />
      )}
      {/* The quick switcher below lg, where the sidebar and its "Jump to" row
          sit behind the drawer. At the cluster's end, so it lands beside the
          pane's own button on the right. */}
      {palette && !menuInBar && (
        <button
          type="button"
          onClick={palette.openSwitcher}
          aria-label={t('common:quickSwitcher.jumpTo')}
          className="pn-jump lg:hidden ms-auto inline-flex h-9 w-9 items-center justify-center rounded-lg bg-accent/10 hover:bg-accent/20 text-accent-strong transition shrink-0"
        >
          <span className="pn-jump-charge" aria-hidden="true" />
          <NinjaIcon size={28} />
        </button>
      )}
    </div>
  );
}
