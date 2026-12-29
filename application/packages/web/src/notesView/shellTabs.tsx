import type { useContextMenu } from '../ContextMenu';
import type { ReactNode } from 'react';
import type { LocalNote } from '../db';
import { liveItemIds } from '../itemDrag';
import { deriveDisplayTitle } from '../notesViewUtils';
import TabStrip, { type ViewTabMeta } from './TabStrip';
import { parseViewTab } from './tabTargets';
import i18n from '../i18n';
import { CalendarBlank, CalendarDots, CheckFat, CheckCircle, CheckSquare, Kanban, ListChecks, NotePencil, Tray } from '../icons';
import { viewRows } from '../viewRows';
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
Pick<ReturnType<typeof useSideBySide>, 'sideRoom' | 'offersSideBySide' | 'openSideBySide' | 'paneLayout'> & {
  currentTabId: string | null;
  selectedId: string | null;
  isNoteLocked: (note: LocalNote) => boolean;
  ctxMenu: ReturnType<typeof useContextMenu>;
  newTabButton?: ReactNode;
}) {
  const {
    fullScreenMode, tabStripShown, zenMode, currentTabId,
    showTab, closeTab, closeOtherTabs, closeAllTabs, openInTab, ctxMenu,
    spaceTabs, openTabs, activeNotes, sideRoom, offersSideBySide, openSideBySide,
  } = props;
  if (fullScreenMode || !tabStripShown) return false;
  const viewTabs = new Map<string, ViewTabMeta>();
  const rowsByView = new Map(viewRows(i18n.getFixedT(null, 'shell')).map(r => [r.key, r]));
  for (const id of spaceTabs.orderedIds ?? []) {
    const target = parseViewTab(id);
    if (!target) continue;
    if (target.view !== 'tasks') {
      const row = rowsByView.get(target.view);
      if (row) viewTabs.set(id, { id, title: row.label, icon: <row.icon /> });
    } else if (target.groupId) {
      const group = spaceTabs.taskGroupsById.get(target.groupId);
      if (!group) continue;
      const gated = props.isNoteLocked(group);
      const title = gated ? i18n.t('security:protectedGate.protectedItem') : deriveDisplayTitle(group, gated);
      viewTabs.set(id, { id, title, icon: <ListChecks />, gated });
    } else {
      const meta = taskTabMeta(target.taskView);
      if (meta) viewTabs.set(id, { id, ...meta });
    }
  }
  return (
    <TabStrip
      zen={zenMode}
      newTabButton={props.newTabButton}
      paneLayout={props.paneLayout}
      tabs={spaceTabs.tabs}
      orderedIds={spaceTabs.orderedIds}
      viewTabs={viewTabs}
      activeId={currentTabId ?? props.selectedId}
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

function taskTabMeta(view: string) {
  switch (view) {
    case 'today': return { title: i18n.t('shell:backfillPopover.today'), icon: <CalendarBlank /> };
    case 'scheduled': return { title: i18n.t('shell:standalone.scheduled'), icon: <CalendarDots /> };
    case 'all': return { title: i18n.t('shell:tasksList.allTasks'), icon: <CheckFat /> };
    case 'completed': return { title: i18n.t('editor:completedTasks.title'), icon: <CheckCircle /> };
    case 'inbox': return { title: i18n.t('shell:standalone.inbox'), icon: <Tray /> };
    case 'boards': return { title: i18n.t('shell:standalone.boards'), icon: <Kanban /> };
    case 'legacy': return { title: i18n.t('shell:standalone.legacy'), icon: <CheckSquare /> };
    case 'notes': return { title: i18n.t('shell:standalone.notes'), icon: <NotePencil /> };
  }
}
