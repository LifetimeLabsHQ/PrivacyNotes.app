import { useEffect } from 'react';
import { applyLineSpacing, applyNestedNumbers, applyCheckedTaskStyle } from '../theme';
import { setDatePrefs } from '../intlFormat';
import type { useSettingsState } from './useShellState';

export function useSyncedDisplay(args: { userSettings: ReturnType<typeof useSettingsState>['userSettings'] }) {
  const { userSettings } = args;

  // Paint the synced line spacing on <html>, where the shared `.prose` block
  // reads it. It lives here rather than in theme.ts because theme.ts owns the
  // device-local axes and this one belongs to the account: the value arrives
  // with the settings blob, so the attribute follows every sync as well as
  // every click. Absent means compact, which is what a burn page renders.
  useEffect(() => {
    applyLineSpacing(userSettings.lineSpacing);
  }, [userSettings.lineSpacing]);

  // The synced nested numbers (#689), painted on <html> for the same reason.
  useEffect(() => {
    applyNestedNumbers(userSettings.nestedNumbers);
  }, [userSettings.nestedNumbers]);

  // The synced checked task style (#963), painted on <html> so notes, Tasks,
  // Markdown preview and exports follow it without prop drilling.
  useEffect(() => {
    applyCheckedTaskStyle(userSettings.checkedTaskStyle);
  }, [userSettings.checkedTaskStyle]);

  // The synced date settings, for every date the app writes. A change made
  // here and one that arrives with the settings blob take the same path, and
  // the dates on screen follow without a remount (useDateFormatKey).
  useEffect(() => {
    setDatePrefs(userSettings.dateOrder, userSettings.clock, userSettings.weekStart, userSettings.measurementUnits);
  }, [userSettings.dateOrder, userSettings.clock, userSettings.weekStart, userSettings.measurementUnits]);
}
