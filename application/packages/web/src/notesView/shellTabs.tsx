import type { useContextMenu } from '../ContextMenu';
import type { ReactNode } from 'react';
import type { LocalNote } from '../db';
import { liveItemIds } from '../itemDrag';
import { deriveDisplayTitle } from '../notesViewUtils';
import TabStrip from './TabStrip';
import type { useItemLooks } from './useItemLooks';
import type { useNoteLists } from './useNoteLists';
import type { useSideBySide } from './useSideBySide';
import type { useTabActions } from './useTabActions';

interface TabVisibility {
  fullScreenMode: boolean;
  tabStripShown: boolean;
  zenMode: boolean;
}

export function renderEditorAccent(args: TabVisibility & {
  noteLook: ReturnType<typeof useItemLooks>['noteLook'];
  tabsShown: boolean;
  gridMode: boolean;
  notesListCollapsed: boolean;
  listHidden: boolean;
}) {
  const { fullScreenMode, tabStripShown, zenMode, noteLook, tabsShown, gridMode, notesListCollapsed, listHidden } = args;
  return !fullScreenMode && noteLook?.style === 'accent' &&
    !tabStripShown &&
    !(tabsShown && !zenMode && !gridMode && !notesListCollapsed && !listHidden) && (
    <span
      aria-hidden="true"
      className="pointer-events-none absolute inset-x-0 top-0 z-20 h-0.5"
      style={{ background: `var(--pn-label-${noteLook.color}-ink)` }}
    />
  );
}

export function EditorTabs(props: TabVisibility & Pick<ReturnType<typeof useTabActions>,
  'showTab' | 'closeTab' | 'closeOtherTabs' | 'closeAllTabs' | 'openInTab'
> & Pick<ReturnType<typeof useNoteLists>, 'spaceTabs' | 'openTabs' | 'activeNotes'> &
Pick<ReturnType<typeof useSideBySide>, 'sideRoom' | 'offersSideBySide' | 'openSideBySide'> & {
  selectedId: string | null;
  isNoteLocked: (note: LocalNote) => boolean;
  ctxMenu: ReturnType<typeof useContextMenu>;
  newTabButton?: ReactNode;
}) {
  const {
    fullScreenMode, tabStripShown, zenMode, selectedId,
    showTab, closeTab, closeOtherTabs, closeAllTabs, openInTab, ctxMenu,
    spaceTabs, openTabs, activeNotes, sideRoom, offersSideBySide, openSideBySide,
  } = props;
  return !fullScreenMode && tabStripShown && (
    <TabStrip
      zen={zenMode}
      newTabButton={props.newTabButton}
      tabs={spaceTabs.tabs}
      activeId={selectedId}
      pinnedIds={openTabs.pinnedIds}
      titleOf={(n) => deriveDisplayTitle(n, props.isNoteLocked(n))}
      isGated={props.isNoteLocked}
      onActivate={showTab}
      onClose={closeTab}
      onCloseOthers={closeOtherTabs}
      onCloseAll={closeAllTabs}
      onTogglePin={(id) => openTabs.setPinned(id, !openTabs.pinnedIds.has(id))}
      sideBySide={sideRoom ? { offers: offersSideBySide, open: openSideBySide } : undefined}
      onMove={openTabs.moveTab}
      onOpenItems={(ids, beforeId) => {
        const live = liveItemIds(ids, activeNotes);
        if (live.length === 0) return;
        openInTab(live);
        // An item that had a tab moves to the drop too, so the drop
        // always says where the tab is.
        for (const id of live) openTabs.moveTab(id, beforeId);
      }}
      onContextMenu={(e, items) => ctxMenu.open(e, items)}
    />
  );
}
