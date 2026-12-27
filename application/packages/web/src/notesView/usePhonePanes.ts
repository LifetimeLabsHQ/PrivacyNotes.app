import { useCallback, useRef, type RefObject } from 'react';
import type { useContextMenu } from '../ContextMenu';
import { hasOpenOverlay } from '../useEscapeToClose';
import { usePhoneNoteTransition } from '../usePhoneNoteTransition';
import type { useMarkdownPillar } from './useMarkdownPillar';
import type { useSelectionActions } from './useSelection';
import type { useShellState } from './useShellState';
import type { useSideBySide } from './useSideBySide';

export function usePhonePanes(args: Pick<ReturnType<typeof useMarkdownPillar>, 'markdownFile' | 'setMarkdownFile'> & {
  shell: ReturnType<typeof useShellState>;
  setEditorAreaEl: ReturnType<typeof useSideBySide>['setEditorAreaEl'];
  isPhoneLayout: boolean;
  listHidden: boolean;
  paneOccupied: boolean;
  localReadDone: boolean;
  ctxMenuStateRef: RefObject<ReturnType<typeof useContextMenu>['state']>;
  selectionMode: boolean;
  fullScreenMode: boolean;
  zenMode: boolean;
  handleCloseEditor: ReturnType<typeof useSelectionActions>['handleCloseEditor'];
}) {
  const {
    shell, setEditorAreaEl, isPhoneLayout, listHidden, paneOccupied, localReadDone, ctxMenuStateRef,
    selectionMode, fullScreenMode, zenMode, markdownFile, setMarkdownFile, handleCloseEditor,
  } = args;
  const { drawerOpen, showSettings, selectedId, view } = shell;

  const shellPanesRef = useRef<HTMLDivElement | null>(null);
  const listPaneRef = useRef<HTMLElement | null>(null);
  const listScrimRef = useRef<HTMLDivElement | null>(null);
  const editorPaneRef = useRef<HTMLElement | null>(null);
  const setEditorMainRef = useCallback((el: HTMLElement | null) => {
    editorPaneRef.current = el;
    setEditorAreaEl(el);
  }, [setEditorAreaEl]);
  const { requestAnimatedClose } = usePhoneNoteTransition({
    enabled: isPhoneLayout && !listHidden,
    paneOccupied,
    localReadDone,
    blocked: drawerOpen || showSettings,
    isBlocked: () => hasOpenOverlay() || !!ctxMenuStateRef.current,
    canPredictiveBack: () => !selectionMode && !fullScreenMode && !zenMode && !!selectedId,
    onCloseImmediate: () => {
      if (view === 'markdown' && markdownFile) {
        setMarkdownFile(null);
        return;
      }
      void handleCloseEditor();
    },
    shellRef: shellPanesRef,
    listRef: listPaneRef,
    scrimRef: listScrimRef,
    editorRef: editorPaneRef,
  });
  const phoneCloseEditor = useCallback(async () => {
    if (isPhoneLayout && !listHidden) {
      requestAnimatedClose();
      return;
    }
    await handleCloseEditor();
  }, [isPhoneLayout, listHidden, requestAnimatedClose, handleCloseEditor]);

  return {
    shellPanesRef, listPaneRef, listScrimRef, setEditorMainRef, requestAnimatedClose, phoneCloseEditor,
  };
}
