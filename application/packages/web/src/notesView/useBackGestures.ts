import { useRef, useEffect, type Dispatch, type SetStateAction } from 'react';
import { closeTopOverlay, hasOpenOverlay } from '../useEscapeToClose';
import type { View } from '../views';
import { resolveStartView } from '../viewRows';
import { setAndroidBackHandler } from '../androidBack';
import { useEdgeSwipe, EDGE_START_PX } from '../useEdgeSwipe';
import { hasOpenSwipeRow } from '../swipeRow';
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
  handleCloseEditor: () => Promise<void>;
  userSettings: UserSettings;
  handleSelectView: (next: View) => Promise<void>;
  chromeHidden: boolean;
  isMobile: boolean;
  mobileKeyboard: boolean;
}) {
  const {
    shell, ctxMenu, selectionMode, clearSelection, fullScreenMode, setFullScreenMode, zenMode, setZenMode, handleCloseEditor,
    userSettings, handleSelectView, chromeHidden, isMobile, mobileKeyboard,
  } = args;
  const {
    selectedId, view, selectedTag, selectedFolder, setSelectedFolder, setSelectedTag, setDrawerOpen, drawerOpen, showSettings,
  } = shell;
  // ── Android back button (#174) ─────────────────────────────────────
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
      void handleCloseEditor();
      return true;
    }
    // Any list other than the home screen - a pillar, Starred/Trash, or a
    // tag/folder scope - returns to All Items first, and only the next
    // press backgrounds the app (#213). Android's start-destination
    // convention: Back walks the way you came in before it leaves.
    // The home screen is Home when the person made it the start view.
    // Spec: docs/internal/specs/dashboard.md (section 2, Android Back)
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

  // ── Swipe-right: back from an open item, else the drawer (#173, #408) ─
  // Two eligible start zones: (1) the left edge, unconditional - the
  // only zone with an item open fullscreen, and inert on gesture-nav
  // Android / iOS Safari where the OS owns the edge; (2) anywhere
  // inside the notes list pane (data-drawer-swipe) - the zone every
  // user gets without changing system settings. Zone 2 skips touches
  // starting on text inputs (search, inline tag create) so swipes
  // never fight text selection there; the editor pane never carries
  // the attribute for the same reason.
  useEdgeSwipe(
    () => {
      // Fire-time guards for layers that don't re-render this component:
      // never act under an open overlay or context menu.
      if (hasOpenOverlay() || ctxMenu.state) return;
      // A fullscreen item goes back to the list, the platform's edge-swipe
      // meaning and the same step Android Back takes. Same md gate as the
      // back handler, for the same auto-select reason.
      if (selectedId && window.matchMedia('(max-width: 767px)').matches) {
        void handleCloseEditor();
        return;
      }
      // Zen and full screen hide the sidebar, so the swipe only ever goes back there (#837).
      if (chromeHidden) return;
      setDrawerOpen(true);
    },
    // With an item open the swipe goes back, also in zen (#837) and with
    // the keyboard up (#840). With no item open it only opens the drawer,
    // which zen hides and which must not open while typing in the list.
    // Never under the Settings window: the same swipe goes back or closes there.
    isMobile && !drawerOpen && !showSettings && (!!selectedId || (!chromeHidden && !mobileKeyboard)),
    (t) => {
      // Closing an open swiped row with a rightward swipe must never open the drawer.
      if (hasOpenSwipeRow()) return false;
      if (t.clientX <= EDGE_START_PX) return true;
      const el = t.target instanceof Element ? t.target : null;
      if (!el || el.closest('input, textarea, [contenteditable="true"]')) return false;
      return !!el.closest('[data-drawer-swipe]');
    }
  );
}
