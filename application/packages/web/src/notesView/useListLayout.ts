import { useState, useEffect, useCallback, useMemo } from 'react';
import { useViewMode } from '../viewMode';
import { scopedPrefs, setScopedPrefs } from '../listPrefs';
import type { UserSettings } from '../userSettings';
import type { View } from '../views';
import type { useSettingsState } from './useShellState';

/**
 * The list's layout: the wide-screen query, this device's view mode, and whether the list is a grid.
 */
export function useListLayout(args: {
  settingsBag: ReturnType<typeof useSettingsState>;
  mutateSettings: (updater: (prev: UserSettings) => UserSettings) => void;
  view: View;
}) {
  const { settingsBag, mutateSettings, view } = args;
  const { userSettings, scopeEntry, prefsScope } = settingsBag;
  // Global view mode. 'auto' resolves to grid on wide screens (>=1400px)
  // and list otherwise, so a wide window fills the space with tiles instead
  // of a narrow list beside an empty editor. An explicit List/Grid choice
  // from any toggle pins it. Spec: docs/internal/specs/grid-view.md (default viewMode is 'list', not 'auto', despite this resolver).
  const [wideScreen, setWideScreen] = useState<boolean>(
    () => typeof window !== 'undefined' && window.matchMedia('(min-width: 1400px)').matches,
  );
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const mq = window.matchMedia('(min-width: 1400px)');
    const on = () => setWideScreen(mq.matches);
    mq.addEventListener('change', on);
    return () => mq.removeEventListener('change', on);
  }, []);
  // The layout choice is per device (viewMode.ts); the synced value is only
  // the start value for a device that never picked.
  const [deviceViewMode, setDeviceViewMode] = useViewMode(userSettings.viewMode);
  // A folder with its own settings has its own layout too, synced with them.
  const viewMode = scopeEntry?.layout ?? deviceViewMode;
  const scopeRemembers = scopeEntry !== null;
  const setViewMode = useCallback((next: typeof deviceViewMode) => {
    if (!prefsScope || !scopeRemembers) { setDeviceViewMode(next); return; }
    mutateSettings((prev) => {
      const entry = scopedPrefs(prev.scopedListPrefs, prefsScope);
      return entry ? { ...prev, scopedListPrefs: setScopedPrefs(prev.scopedListPrefs, prefsScope, { ...entry, layout: next }) } : prev;
    });
  }, [prefsScope, scopeRemembers, setDeviceViewMode, mutateSettings]);
  const viewModeCtx = useMemo(() => ({ mode: viewMode, set: setViewMode }), [viewMode, setViewMode]);
  const effectiveViewMode: 'list' | 'grid' =
    viewMode === 'list' || viewMode === 'grid'
      ? viewMode
      : wideScreen
        ? 'grid'
        : 'list';

  // Grid layout applies to the standard notes lists only. Tasks and Files
  // render their own specialized components, so they stay list-shaped.
  // The Calendar agenda has no tile layout, so it always takes the list panes.
  // Home is always a grid of widgets. Spec: docs/internal/specs/dashboard.md (section 1)
  const gridMode = (effectiveViewMode === 'grid' || view === 'dashboard') && view !== 'calendar';
  return { viewMode, setViewMode, viewModeCtx, effectiveViewMode, gridMode };
}
