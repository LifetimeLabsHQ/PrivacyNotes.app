import type { View } from '../views';
import { type CanvasItemKind, CANVAS_MENU_GROUPS, CANVAS_KIND_META } from '../canvas/meta';
import type { NewMenuOption } from '../NewButton';
import { keyText } from '../shortcutMatch';
import { NinjaIcon } from '../ui';
import { NEW_GLYPHS, ClipboardText } from '../icons';
import { toLocalIso } from '../notesViewUtils';
import type { TFunction } from 'i18next';
import type { useCalendarPillar } from './useCalendarPillar';
import type { RefObject } from 'react';
import type { useClipper } from './useClipper';
import type { useTemplates } from '../templates/useTemplates';
import type { useShellState } from './useShellState';
import type { useEditorChrome } from './useEditorChrome';

/**
 * The New menus: Canvas, the options of All, and the docks of the New button.
 */
export function useNewMenu(args: {
  shell: ReturnType<typeof useShellState>;
  editorChrome: ReturnType<typeof useEditorChrome>;
  shutViews: ReadonlySet<View>;
  handleSelectView: (next: View) => Promise<void>;
  handleNew: (vaultType?: 'login' | 'card' | 'identity' | 'ssh-key' | 'wifi' | 'persona', overrideView?: View, overrideFolderId?: string | null, overrideStarred?: boolean, template?: 'kanban', titleOverride?: string, loginUrl?: string, skipEmptyReuse?: boolean, skipDefaultTemplate?: boolean, canvasKind?: CanvasItemKind) => Promise<string | undefined>;
  t: TFunction<"notes", undefined>;
  openQuickAdd: (at?: { defaultDay?: string; time?: string; timeEnd?: string; }) => void;
  calendar: ReturnType<typeof useCalendarPillar>;
  filesUploadRef: RefObject<HTMLInputElement | null>;
  openCalendarCreate: (day: string, time?: string, timeEnd?: string) => void;
  handleNewContact: (name?: string) => void;
  handleNewBookmark: () => void;
  clipper: ReturnType<typeof useClipper>;
  templates: ReturnType<typeof useTemplates>;
  isMobile: boolean;
  sidebarCollapsed: boolean;
}) {
  const {
    shell, editorChrome, shutViews, handleSelectView, handleNew, t, openQuickAdd, calendar, filesUploadRef, openCalendarCreate,
    handleNewContact, handleNewBookmark, clipper, templates, isMobile, sidebarCollapsed,
  } = args;
  const { view, setGeneratorMode } = shell;
  const { hasPhoneBar, chromeHidden, newSlot, sideNewSlot } = editorChrome;
  // Shared "New" type picker (#190, #956): feeds All, Pinned and Home's tap
  // menu AND the phone bottom bar's touch long-press on every category. When
  // invoked from a single-type category (Contacts, Vault, Tasks, ...) into a
  // different type, switch to the target pillar first so the mobile auto-select
  // effect keeps the new item open instead of clearing a selection outside the
  // current list. All, Pinned and Home show every type and stay put.
  // Order MUST match the sidebar pillar nav (TagsRail.tsx) and the right-click
  // menu (contextMenus.tsx buildGlobalMenu): Note, Task, Kanban board, Drawing,
  // Login, File, Journal, Event, Contact, Bookmark.
  // Spec: docs/internal/design/ui-patterns.md section 45 (New-menu order invariant)
  const createFromAllMenu = (target: View, vaultType?: 'login' | 'card' | 'identity' | 'ssh-key' | 'wifi' | 'persona', template?: 'kanban') => {
    const staysInView = view === 'home' || view === 'starred' || view === 'dashboard' || view === target;
    if (!staysInView && !shutViews.has(target)) void handleSelectView(target);
    void handleNew(vaultType, target, undefined, view === 'starred', template);
  };
  const handleNewCanvas = (kind: CanvasItemKind, titleOverride?: string) => {
    const staysInView = view === 'home' || view === 'starred' || view === 'dashboard' || view === 'drawings';
    if (!staysInView && !shutViews.has('drawings')) void handleSelectView('drawings');
    void handleNew(undefined, 'drawings', undefined, view === 'starred', undefined, titleOverride, undefined, false, false, kind);
  };
  const canvasNewOptions: NewMenuOption[] = CANVAS_MENU_GROUPS.flatMap((group) =>
    group.kinds.map((kind, idx) => {
      const meta = CANVAS_KIND_META[kind];
      return {
        key: kind,
        label: t(meta.labelKey),
        icon: <meta.Glyph />,
        onSelect: () => handleNewCanvas(kind),
        column: group.group === 'diagrams' ? 1 : 0,
        ...(idx === 0 ? { sectionBefore: t(group.labelKey) } : {}),
        ...(kind === 'mindmap' ? { keys: keyText('newNote') } : {}),
      };
    }),
  );
  const openQuickAddHere = () => openQuickAdd(view === 'calendar' ? { defaultDay: calendar.focus } : {});
  const allNewOptions: NewMenuOption[] = [
    // Quick add heads the menu: one line that reads a day and a time. It names
    // no group, so it stays a full row above the two columns (section 225).
    { key: 'quickAdd', label: t('shell:quickAdd.label'), icon: <NinjaIcon size={16} />, onSelect: openQuickAddHere, keys: keyText('quickAdd') },
    { key: 'note', group: 'notes', label: t('newMenu.note'), icon: <NEW_GLYPHS.note />, onSelect: () => createFromAllMenu('all'), keys: keyText('newNote') },
    { key: 'task', group: 'tasks', label: t('newMenu.task'), icon: <NEW_GLYPHS.task />, onSelect: () => createFromAllMenu('tasks') },
    { key: 'kanban', group: 'tasks', label: t('newMenu.kanban'), icon: <NEW_GLYPHS.kanban />, onSelect: () => createFromAllMenu('tasks', undefined, 'kanban') },
    { key: 'mindmap', group: 'canvas', label: t('newMenu.mindmap'), icon: <NEW_GLYPHS.mindmap />, onSelect: () => handleNewCanvas('mindmap') },
    { key: 'board', group: 'canvas', label: t('newMenu.boardShort'), icon: <NEW_GLYPHS.board />, onSelect: () => handleNewCanvas('board') },
    { key: 'drawing', group: 'canvas', label: t('newMenu.drawing'), icon: <NEW_GLYPHS.drawing />, onSelect: () => handleNewCanvas('drawing') },
    { key: 'doodle', group: 'canvas', label: t('editor:doodle.title'), icon: <NEW_GLYPHS.doodle />, onSelect: () => handleNewCanvas('doodle') },
    { key: 'login', group: 'vault', label: t('newMenu.login'), icon: <NEW_GLYPHS.login />, onSelect: () => createFromAllMenu('vault', 'login') },
    {
      key: 'file',
      group: 'web',
      label: t('shell:fileTypes.file'),
      icon: <NEW_GLYPHS.file />,
      onSelect: () => {
        void handleSelectView('files');
        filesUploadRef.current?.click();
      },
    },
    { key: 'journal', group: 'notes', label: t('newMenu.journal'), icon: <NEW_GLYPHS.journal />, onSelect: () => createFromAllMenu('journal') },
    // Event opens the compact creation modal on today instead of forcing Ninja or kicking out to an empty editor.
    { key: 'event', group: 'plan', label: t('newMenu.event'), icon: <NEW_GLYPHS.event />, onSelect: () => openCalendarCreate(toLocalIso(new Date())) },
    { key: 'contact', group: 'plan', label: t('newMenu.contact'), icon: <NEW_GLYPHS.contact />, onSelect: () => handleNewContact() },
    { key: 'bookmark', group: 'web', label: t('newMenu.bookmark'), icon: <NEW_GLYPHS.bookmark />, onSelect: handleNewBookmark },
    { key: 'clipPage', group: 'web', label: t('newMenu.clipPage'), icon: <NEW_GLYPHS.clip />, onSelect: () => clipper.openClipWindow() },
    { key: 'generator', group: 'vault', label: t('vaultNew.generator'), icon: <NEW_GLYPHS.generator />, onSelect: () => setGeneratorMode('default') },
    { key: 'template', group: 'notes', label: t('templates.label'), icon: <ClipboardText />, onSelect: () => templates.setTemplatesModal({ mode: 'create' }) },
  ];
  // New lives in the sidebar wherever a sidebar is on screen: from lg up,
  // outside zen. On a phone it lives in the bottom bar; in between it stays
  // in the list header. Spec: docs/internal/design/ui-patterns.md section 215
  const sideNew = !hasPhoneBar && !isMobile && !chromeHidden ? (sidebarCollapsed ? 'rail' as const : 'wide' as const) : null;
  const newButtonDock = { docked: hasPhoneBar, slot: hasPhoneBar ? newSlot : sideNew ? sideNewSlot : null, side: sideNew, allOptions: allNewOptions };
  // The sidebar's own New, drawn in place while the open view sends none over.
  const sideNewDock = { docked: false, slot: null, side: sideNew, inPlace: true, allOptions: allNewOptions };
  return { handleNewCanvas, canvasNewOptions, allNewOptions, newButtonDock, sideNewDock };
}
