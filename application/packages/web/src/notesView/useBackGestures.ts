import { useRef, useEffect, type Dispatch, type SetStateAction } from 'react';
import { closeTopOverlay } from '../useEscapeToClose';
import type { View } from '../views';
import { resolveStartView } from '../viewRows';
import { setAndroidBackHandler } from '../androidBack';
import type { useContextMenu } from '../ContextMenu';
import type { UserSettings } from '../userSettings';
import type { useShellState } from './useShellState';

/**
 * Android Back and the edge swipe: each press closes the topmost layer.
 */
export function useBackGestures(args: {
  shell: ReturnType<typeof useShellState>;
  ctxMenu: ReturnType<typeof useContextMenu>;
  selectionMode: boolean;
  clearSelection: () => void;
  fullScreenMode: boolean;
  setFullScreenMode: Dispatch<SetStateAction<boolean>>;
  zenMode: boolean;
  setZenMode: Dispatch<SetStateAction<boolean>>;
  userSettings: UserSettings;
  paneOccupied: boolean;
  isPhoneLayout: boolean;
  exitSharedSpace: (() => void) | null;
  handleSelectView: (next: View) => Promise<void>;
  requestAnimatedClose: () => void;
}) {
  const {
    shell, ctxMenu, selectionMode, clearSelection, fullScreenMode, setFullScreenMode, zenMode, setZenMode,
    userSettings, handleSelectView, requestAnimatedClose, paneOccupied, isPhoneLayout, exitSharedSpace,
  } = args;
  const {
    view, selectedTag, selectedFolder, setSelectedFolder, setSelectedTag,
  } = shell;
  // ── Android back button ─────────────────────────────────────
  // MainActivity.kt routes hardware/gesture back presses here via
  // androidBack.ts. Each press dismisses the topmost layer, mirroring
  // the desktop Escape cascade in useKeyboardShortcuts; returning
  // false lets the native side background the app (moveTaskToBack).
  // Ref-per-render so the registered handler always sees fresh state.
  const paneBack = useRef<(() => boolean) | null>(null);
  const androidBackRef = useRef<() => boolean>(() => false);
  androidBackRef.current = () => {
    // Context menu keeps its own dismiss listeners (not on the Escape
    // stack), so it is checked explicitly first.
    if (ctxMenu.state) {
      ctxMenu.close();
      return true;
    }
    // Topmost modal / popover / sheet / drawer via the shared LIFO stack.
    if (closeTopOverlay()) return true;
    // While a shared workspace loads or asks for approval, the private
    // shell underneath must never receive its Back presses.
    if (exitSharedSpace) {
      if (!paneBack.current?.()) exitSharedSpace();
      return true;
    }
    if (selectionMode) {
      clearSelection();
      return true;
    }
    if (fullScreenMode) {
      setFullScreenMode(false);
      return true;
    }
    if (zenMode) {
      setZenMode(false);
      return true;
    }
    if (paneBack.current?.()) return true;
    // A tablet auto-selects the first row in ordinary lists. Closing it
    // would consume Back forever. Tasks and Calendar own their detail pane.
    if (paneOccupied && (isPhoneLayout || view === 'tasks' || view === 'calendar')) {
      requestAnimatedClose();
      return true;
    }
    if (shell.search && view !== 'markdown' && view !== 'dashboard' && (view !== 'tasks' || shell.taskPage === 'sources')) {
      shell.setSearch('');
      return true;
    }
    if (view === 'tasks' && shell.taskPage === 'sources') {
      shell.setTaskPage('lists');
      return true;
    }
    if (view === 'archive' && shell.taskPage === 'archive') {
      shell.setTaskPage('lists');
      void handleSelectView('tasks');
      return true;
    }
    if (view === 'vault' && shell.vaultFilter !== 'all') {
      shell.setVaultFilter('all');
      return true;
    }
    if (view === 'drawings' && shell.canvasFilter !== 'all') {
      shell.setCanvasFilter('all');
      return true;
    }
    if (view === 'files' && shell.fileFilter !== 'all') {
      shell.setFileFilter('all');
      return true;
    }
    if (selectedFolder || selectedTag) {
      setSelectedFolder(null);
      setSelectedTag(null);
      return true;
    }
    const homeScreen: View = resolveStartView(userSettings.startView, userSettings.hiddenViews) === 'dashboard' ? 'dashboard' : 'home';
    if (view === homeScreen) return false;
    void handleSelectView(homeScreen);
    return true;
  };
  useEffect(() => {
    setAndroidBackHandler(() => androidBackRef.current());
    return () => setAndroidBackHandler(null);
  }, []);
  return { paneBack };
}
