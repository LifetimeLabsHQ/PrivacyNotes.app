import { Suspense, useRef, useState, type ReactNode, type RefObject } from 'react';
import type { TFunction } from 'i18next';
import type { LocalNote } from '../db';
import type { View } from '../views';
import { viewRows } from '../viewRows';
import type { SpaceSection } from '../spaces';
import { type CanvasItemKind, CANVAS_MENU_GROUPS, CANVAS_KIND_META } from '../canvas/meta';
import type { NewMenuOption } from '../NewButton';
import { keyText } from '../shortcutMatch';
import { Button, Modal, ModalFooter, NinjaIcon, TextField } from '../ui';
import { Browsers, CalendarBlank, CalendarDots, Kanban, NEW_GLYPHS, ClipboardText, CreditCard, DotsThree, IdentificationCard, ListChecks, Tray } from '../icons';
import { deriveDisplayTitle, toLocalIso } from '../notesViewUtils';
import { taskViewTabId, viewTabIdFor, type ViewTabId } from './tabTargets';
import { requestLeaveVaultEdit } from '../editorMergeGuard';
import { normalizeUrl } from '../linkBody';
import { buildVaultMoreOptions } from '../customNewMenuOptions';
import type { CustomPresetId } from '../customPresets';
import type { VaultItemType } from '../vaultExpiry';
import { lazyPart } from '../chunkLoad';
import type { useBookmarkContactActions } from './useBookmarkContactActions';
import type { useCalendarItems } from './useCalendarItems';
import type { useCalendarPillar } from './useCalendarPillar';
import type { useClipper } from './useClipper';
import type { useFilesUpload } from './useFilesUpload';
import type { useNoteLists } from './useNoteLists';
import type { useOpenTabs } from './useOpenTabs';
import type { useHandleNew } from './useHandleNew';
import type { useTemplates } from '../templates/useTemplates';
import type { useShellState } from './useShellState';
import type { useEditorChrome } from './useEditorChrome';
import type { TaskPort } from './useStandalone';

const TaskInput = lazyPart(() => import('../dashboard/HomeTaskInput').then(m => m.HomeTaskInput));

export function useNewMenu(args: {
  shell: ReturnType<typeof useShellState>;
  editorChrome: ReturnType<typeof useEditorChrome>;
  shutViews: ReadonlySet<View>;
  hiddenSections?: ReadonlySet<SpaceSection>;
  effectiveHiddenViews: readonly View[];
  handleSelectView: (next: View) => Promise<void>;
  handleNew: ReturnType<typeof useHandleNew>['handleNew'];
  openCreatedTab: ReturnType<typeof useHandleNew>['openCreatedTab'];
  t: TFunction<'notes', undefined>;
  tShell: TFunction;
  openQuickAdd: (at?: { defaultDay?: string; time?: string; timeEnd?: string }) => void;
  calendar: ReturnType<typeof useCalendarPillar>;
  filesUploadRef: RefObject<HTMLInputElement | null>;
  handleFilesDropped: ReturnType<typeof useFilesUpload>['handleFilesDropped'];
  openCalendarCreate: ReturnType<typeof useCalendarItems>['openCalendarCreate'];
  handleNewContact: ReturnType<typeof useBookmarkContactActions>['handleNewContact'];
  handleQuickBookmark: ReturnType<typeof useBookmarkContactActions>['handleQuickBookmark'];
  handleNewBookmark: () => void;
  taskPort: TaskPort;
  currentViewTabId: string | null;
  spaceTabs: ReturnType<typeof useNoteLists>['spaceTabs'];
  spaceScope?: (n: LocalNote) => boolean;
  isNoteLocked: (n: LocalNote) => boolean;
  openTabs: ReturnType<typeof useOpenTabs>;
  openInTab: (ids: string[]) => void;
  onOpenViewTab?: (view: View) => void;
  setQuickSwitcherQuery: (query: string) => void;
  clipper: ReturnType<typeof useClipper>;
  templates: ReturnType<typeof useTemplates>;
  isMobile: boolean;
  sidebarCollapsed: boolean;
  isPro: boolean;
}) {
  const {
    shell, editorChrome, shutViews, hiddenSections, effectiveHiddenViews, handleSelectView, handleNew, t, tShell, openQuickAdd, calendar, filesUploadRef, openCalendarCreate,
    handleNewContact, handleNewBookmark, clipper, templates, isMobile, sidebarCollapsed, isPro, taskPort, openCreatedTab,
    handleQuickBookmark, handleFilesDropped, currentViewTabId, spaceTabs, spaceScope, isNoteLocked, openTabs, openInTab, onOpenViewTab, setQuickSwitcherQuery,
  } = args;
  const { view, setGeneratorMode, selectedId } = shell;
  const { hasPhoneBar, chromeHidden, newSlot, sideNewSlot } = editorChrome;
  const [dialog, setDialog] = useState<'tasks' | 'bookmarks' | null>(null);
  const [urlError, setUrlError] = useState(false);
  const filePicker = useRef<HTMLInputElement>(null);

  // Ordinary creation follows a pillar on phones. New tab keeps the original in place until the save succeeds.
  function create(target: View, onCreated?: (id: string) => void, opts: {
    vaultType?: VaultItemType; customPreset?: CustomPresetId; canvasKind?: CanvasItemKind; title?: string; listDocument?: boolean; board?: 'kanban' | 'matrix' | 'spreadsheet';
  } = {}) {
    const staysInView = view === 'home' || view === 'starred' || view === 'dashboard' || view === target;
    if (!onCreated && !staysInView && !shutViews.has(target)) void handleSelectView(target);
    void handleNew(opts.vaultType, target, undefined, view === 'starred', opts.board, opts.title,
      undefined, false, false, opts.canvasKind, { listDocument: opts.listDocument, onCreated, customPreset: opts.customPreset });
  }
  const handleNewCanvas = (kind: CanvasItemKind, titleOverride?: string) =>
    create('drawings', undefined, { canvasKind: kind, title: titleOverride });
  function canvasOptions(excluded: readonly CanvasItemKind[], onCreated?: (id: string) => void) {
    return CANVAS_MENU_GROUPS.flatMap((group) =>
      group.kinds.filter((kind) => !excluded.includes(kind)).map((kind, idx): NewMenuOption & { key: CanvasItemKind } => {
        const meta = CANVAS_KIND_META[kind];
        return {
          key: kind,
          label: t(meta.labelKey),
          icon: <meta.Glyph />,
          onSelect: () => create('drawings', onCreated, { canvasKind: kind }),
          column: group.group === 'diagrams' ? 1 : 0,
          ...(idx === 0 ? { sectionBefore: t(group.labelKey) } : {}),
          ...(kind === 'mindmap' ? { keys: keyText('newNote') } : {}),
        };
      }),
    );
  }
  const canvasNewOptions = canvasOptions([]);

  function options(onCreated?: (id: string) => void): NewMenuOption[] {
    const inSection = (section: View, run: () => void) => () => {
      if (!shutViews.has(section)) return run();
      if (onCreated) shell.flashToast(t('security:protectedGate.sectionTitle'));
      else void handleSelectView(section);
    };
    const vault = (vaultType: VaultItemType, customPreset?: CustomPresetId) => () => create('vault', onCreated, { vaultType, customPreset });
    const rootCanvasKinds: readonly CanvasItemKind[] = ['mindmap', 'board', 'drawing'];
    const moreCanvasOptions = canvasOptions(rootCanvasKinds, onCreated);
    const all: Array<{ section: SpaceSection; option: NewMenuOption }> = [
      { section: 'all', option: { key: 'note', group: 'notes', label: t('newMenu.note'), icon: <NEW_GLYPHS.note />, onSelect: () => create('all', onCreated), keys: onCreated ? undefined : keyText('newNote') } },
      { section: 'all', option: { key: 'spreadsheet', group: 'notes', label: t('shell:fileTypes.spreadsheet'), icon: <NEW_GLYPHS.spreadsheet />, onSelect: () => create('all', onCreated, { board: 'spreadsheet' }) } },
      { section: 'journal', option: { key: 'journal', group: 'notes', label: t('newMenu.journal'), icon: <NEW_GLYPHS.journal />, onSelect: () => create('journal', onCreated) } },
      { section: 'all', option: { key: 'template', group: 'notes', label: t('templates.label'), icon: <ClipboardText />, onSelect: () => templates.setTemplatesModal({ mode: 'create', inNewTab: !!onCreated }) } },
      { section: 'tasks', option: { key: 'task', group: 'tasks', label: t('newMenu.task'), icon: <NEW_GLYPHS.task />, onSelect: inSection('tasks', () => onCreated && taskPort.writable ? setDialog('tasks') : create('tasks')) } },
      { section: 'tasks', option: { key: 'listDocument', group: 'tasks', label: t('canvas.tools.checklist'), icon: <ListChecks />, onSelect: () => create('tasks', onCreated, { listDocument: true }) } },
      { section: 'tasks', option: { key: 'kanban', group: 'tasks', label: t('newMenu.kanban'), icon: <NEW_GLYPHS.kanban />, onSelect: () => create('tasks', onCreated, { board: 'kanban' }) } },
      { section: 'tasks', option: { key: 'matrix', group: 'tasks', label: t('newMenu.matrix'), icon: <NEW_GLYPHS.matrix />, onSelect: () => create('tasks', onCreated, { board: 'matrix' }) } },
      { section: 'files', option: { key: 'file', group: 'web', label: t('shell:fileTypes.file'), icon: <NEW_GLYPHS.file />, onSelect: inSection('files', () => {
        if (onCreated) filePicker.current?.click();
        else {
          void handleSelectView('files');
          filesUploadRef.current?.click();
        }
      }) } },
      { section: 'bookmarks', option: { key: 'bookmark', group: 'web', label: t('newMenu.bookmark'), icon: <NEW_GLYPHS.bookmark />, onSelect: inSection('bookmarks', () => onCreated ? setDialog('bookmarks') : handleNewBookmark()) } },
      { section: 'all', option: { key: 'clipPage', group: 'web', label: t('newMenu.clipPage'), icon: <NEW_GLYPHS.clip />, onSelect: inSection('all', () => clipper.openClipWindow('', onCreated)) } },
      { section: 'vault', option: { key: 'login', group: 'vault', label: t('newMenu.login'), icon: <NEW_GLYPHS.login />, onSelect: vault('login') } },
      { section: 'vault', option: { key: 'card', group: 'vault', label: t('shell:vaultItem.badgeCard'), icon: <CreditCard />, onSelect: vault('card') } },
      { section: 'vault', option: { key: 'identity', group: 'vault', label: t('shell:vaultItem.badgeIdentity'), icon: <IdentificationCard />, onSelect: vault('identity') } },
      {
        section: 'vault',
        option: {
          key: 'vault-more',
          group: 'vault',
          label: t('auth:loginForm.signInMore'),
          ariaLabel: t('newMenu.moreVaultItems'),
          icon: <DotsThree />,
          onSelect: () => {},
          subpage: {
            title: t('newMenu.vaultItemsTitle'),
            options: buildVaultMoreOptions({
              t,
              isPro,
              includeNativeVault: true,
              onSelectVault: (vaultType, customPreset) => create('vault', onCreated, { vaultType, customPreset }),
            }),
          },
        },
      },
      ...rootCanvasKinds.map((kind): { section: SpaceSection; option: NewMenuOption } => {
        const meta = CANVAS_KIND_META[kind];
        return {
          section: 'drawings',
          option: {
            key: kind,
            label: t(meta.labelKey),
            icon: <meta.Glyph />,
            group: 'canvas',
            onSelect: () => create('drawings', onCreated, { canvasKind: kind }),
          },
        };
      }),
      {
        section: 'drawings',
        option: {
          key: 'canvas-more',
          group: 'canvas',
          label: t('auth:loginForm.signInMore'),
          ariaLabel: t('newMenu.moreCanvases'),
          icon: <DotsThree />,
          onSelect: () => {},
          subpage: {
            title: t('newMenu.canvasesTitle'),
            options: moreCanvasOptions,
          },
        },
      },
      { section: 'calendar', option: { key: 'event', group: 'plan', label: t('newMenu.event'), icon: <NEW_GLYPHS.event />, onSelect: inSection('calendar', () => openCalendarCreate(toLocalIso(new Date()), undefined, undefined, onCreated)) } },
      { section: 'contacts', option: { key: 'contact', group: 'plan', label: t('newMenu.contact'), icon: <NEW_GLYPHS.contact />, onSelect: inSection('contacts', () => handleNewContact('', onCreated)) } },
    ];
    return all.filter((entry) => !hiddenSections?.has(entry.section)).map((entry) => entry.option);
  }
  const allNewOptions: NewMenuOption[] = [
    ...options(),
    { key: 'quickAdd', label: t('shell:quickAdd.label'), icon: <NinjaIcon />, onSelect: () => openQuickAdd(view === 'calendar' ? { defaultDay: calendar.focus } : {}), keys: keyText('quickAdd') },
    { key: 'generator', label: t('vaultNew.generator'), icon: <NEW_GLYPHS.generator />, onSelect: () => setGeneratorMode('default') },
  ];
  const wrapLeaveGuard = (rows: NewMenuOption[]): NewMenuOption[] => rows.map(({ onSelect, subpage, ...row }) => ({
    ...row,
    onSelect: () => {
      if (!selectedId || !requestLeaveVaultEdit(onSelect, id => id === selectedId)) onSelect();
    },
    ...(subpage ? { subpage: { ...subpage, options: wrapLeaveGuard(subpage.options) } } : {}),
  }));
  const newTabOptions: NewMenuOption[] = [];
  if (onOpenViewTab) {
    const openViewOptions: NewMenuOption[] = [];
    if (currentViewTabId && !openTabs.tabIds.has(currentViewTabId)) {
      openViewOptions.push({
        key: 'keep',
        column: 'top',
        label: t('shell:tabStrip.keepView'),
        icon: <Browsers />,
        onSelect: () => openInTab([currentViewTabId]),
      });
    }
    const tabbableViews = viewRows(tShell).filter((r) => {
      if (!viewTabIdFor(r.key) || shutViews.has(r.key)) return false;
      if (r.key === 'home') return true;
      return !effectiveHiddenViews.includes(r.key);
    });
    tabbableViews.forEach((r, idx) => {
      openViewOptions.push({
        key: `view-${r.key}`,
        column: 'top',
        ...(idx === 0 ? { sectionBefore: t('shell:tagsRail.views') } : {}),
        label: r.label,
        icon: <r.icon />,
        onSelect: () => onOpenViewTab(r.key),
      });
    });
    if (!shutViews.has('tasks') && !effectiveHiddenViews.includes('tasks')) {
      const taskItems: Array<{ key: string; label: string; icon: ReactNode; tabId: ViewTabId }> = [
        { key: 'task-today', label: t('shell:backfillPopover.today'), icon: <CalendarBlank />, tabId: 'view:tasks:today' },
        { key: 'task-inbox', label: t('shell:standalone.inbox'), icon: <Tray />, tabId: 'view:tasks:inbox' },
        { key: 'task-scheduled', label: t('shell:standalone.scheduled'), icon: <CalendarDots />, tabId: 'view:tasks:scheduled' },
        { key: 'task-boards', label: t('shell:standalone.boards'), icon: <Kanban />, tabId: 'view:tasks:boards' },
      ];
      const groups = [...spaceTabs.taskGroupsById.values()]
        .filter((g) => !g.archived && (!spaceScope || spaceScope(g)) && !isNoteLocked(g))
        .sort((a, b) => a.title.localeCompare(b.title));
      for (const g of groups) {
        const tabId = taskViewTabId(`group/${g.id}`);
        if (tabId) taskItems.push({ key: `task-group-${g.id}`, label: deriveDisplayTitle(g, false), icon: <ListChecks />, tabId });
      }
      taskItems.forEach((item, idx) => {
        openViewOptions.push({
          key: item.key,
          column: 'top',
          ...(idx === 0 ? { sectionBefore: t('shell:standalone.myLists') } : {}),
          label: item.label,
          icon: item.icon,
          onSelect: () => openInTab([item.tabId]),
        });
      });
      spaceTabs.taskBoards.forEach(({ note, kind }, idx) => {
        openViewOptions.push({
          key: `task-board-${note.id}`,
          column: 'top',
          ...(idx === 0 ? { sectionBefore: t('shell:standalone.myBoards') } : {}),
          label: deriveDisplayTitle(note, false),
          icon: kind === 'matrix' ? <NEW_GLYPHS.matrix /> : <Kanban />,
          onSelect: () => openInTab([note.id]),
        });
      });
    }
    newTabOptions.push({ key: 'find', group: 'open', label: t('shell:tabStrip.findExisting'), icon: <NinjaIcon />,
      onSelect: () => { shell.setQuickSwitcherInTab(true); setQuickSwitcherQuery(''); } });
    if (openViewOptions.length > 0) {
      newTabOptions.push({
        key: 'open-view',
        group: 'open',
        label: t('shell:tabStrip.openView'),
        icon: <Browsers />,
        onSelect: () => {},
        subpage: {
          title: t('shell:tabStrip.openView'),
          searchable: true,
          options: openViewOptions,
        },
      });
    }
  }
  newTabOptions.push(...wrapLeaveGuard(options(openCreatedTab)));
  const close = () => { setDialog(null); setUrlError(false); };
  if (dialog && shutViews.has(dialog)) close();
  const newTabDialog = (
    <>
      <input type="file" multiple hidden ref={filePicker} onChange={e => {
        const files = Array.from(e.currentTarget.files ?? []);
        e.currentTarget.value = '';
        if (!shutViews.has('files')) void handleFilesDropped(files, openCreatedTab);
      }} />
      {dialog === 'tasks' && taskPort.writable && (
        <Modal title={t('shell:contextMenu.newTask')} onClose={close} className="max-w-md p-6 space-y-4">
          <Suspense fallback={null}>
            <TaskInput port={taskPort} saved={row => { close(); if (taskPort.scope.access()) openCreatedTab(row.id, row.space); }} />
          </Suspense>
        </Modal>
      )}
      {dialog === 'bookmarks' && !shutViews.has('bookmarks') && (
        <Modal title={t('shell:bookmarks.newBookmark')} onClose={close} className="max-w-md p-6 space-y-4">
          <form className="space-y-4" onSubmit={e => {
            e.preventDefault();
            const url = normalizeUrl(String(new FormData(e.currentTarget).get('url') ?? ''));
            if (!url) return setUrlError(true);
            close();
            void handleQuickBookmark(url, openCreatedTab);
          }}>
            <TextField autoFocus name="url" inputMode="url" label={t('shell:bookmarks.urlLabel')}
              placeholder={t('shell:bookmarks.quickAddPlaceholder')} error={urlError && t('shell:bookmarks.urlInvalid')}
              onChange={() => setUrlError(false)} />
            <ModalFooter>
              <Button action="cancel" onClick={close} />
              <Button action="add" type="submit" variant="primary" />
            </ModalFooter>
          </form>
        </Modal>
      )}
    </>
  );
  // New lives in the sidebar wherever a sidebar is on screen: from lg up,
  // outside zen. On a phone it lives in the bottom bar; in between it stays
  // in the list header.
  const sideNew = !hasPhoneBar && !isMobile && !chromeHidden ? (sidebarCollapsed ? 'rail' as const : 'wide' as const) : null;
  const newButtonDock = { docked: hasPhoneBar, slot: hasPhoneBar ? newSlot : sideNew ? sideNewSlot : null, side: sideNew, allOptions: allNewOptions };
  // The sidebar's own New, drawn in place while the open view sends none over.
  const sideNewDock = { docked: false, slot: null, side: sideNew, inPlace: true, allOptions: allNewOptions };
  return { handleNewCanvas, canvasNewOptions, allNewOptions, newTabOptions, newTabDialog, newButtonDock, sideNewDock };
}
