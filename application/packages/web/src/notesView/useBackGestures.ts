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
  handleSelectView: (next: View) => Promise<void>;
  requestAnimatedClose: () => void;
}) {
  const {
    shell, ctxMenu, selectionMode, clearSelection, fullScreenMode, setFullScreenMode, zenMode, setZenMode,
    userSettings, handleSelectView, requestAnimatedClose,
  } = args;
  const {
    selectedId, view, selectedTag, selectedFolder, setSelectedFolder, setSelectedTag,
  } = shell;
  // ── Android back button ─────────────────────────────────────
  // MainActivity.kt routes hardware/gesture back presses here via
  // androidBack.ts. Each press dismisses the topmost layer, mirroring
  // the desktop Escape cascade in useKeyboardShortcuts; returning
  // false lets the native side background the app (moveTaskToBack).
  // Ref-per-render so the registered handler always sees fresh state.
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
    // Fullscreen editor on a phone: back to the list (same action as the
    // md:hidden back arrow). Gated on the md boundary, NOT isMobile
    // (<1024): at 768-1023px the list and editor render side by side and
    // the auto-select effect would instantly re-select the first note,
    // turning back into a consumed no-op that can never background the
    // app.
    if (selectedId && window.matchMedia('(max-width: 767px)').matches) {
      requestAnimatedClose();
      return true;
    }
    // Any list other than the home screen - a pillar, Starred/Trash, or a
    // tag/folder scope - returns to All Items first, and only the next
    // press backgrounds the app. Android's start-destination
    // convention: Back walks the way you came in before it leaves.
    // The home screen is Home when the person made it the start view.
    const homeScreen: View = resolveStartView(userSettings.startView, userSettings.hiddenViews) === 'dashboard' ? 'dashboard' : 'home';
    if (view !== homeScreen || selectedTag || selectedFolder) {
      void handleSelectView(homeScreen);
      // handleSelectView deliberately keeps both filters (a tag, a folder
      // and a view compose), but a Back that lands on a still-filtered list
      // is not home, so this one caller clears them too.
      setSelectedFolder(null);
      setSelectedTag(null);
      return true;
    }
    return false;
  };
  useEffect(() => {
    setAndroidBackHandler(() => androidBackRef.current());
    return () => setAndroidBackHandler(null);
  }, []);
}
