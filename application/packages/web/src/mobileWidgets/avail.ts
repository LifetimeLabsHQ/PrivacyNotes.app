import type { LocalNote } from '../db';
import { isDemoMode } from '../demo';
import { detectPlatform } from '../devices';
import { resolvePrefs } from '../listPrefs';
import { inSection } from '../sectionLock';
import type { UserSettings } from '../userSettings';
import type { View } from '../views';

export type WidgetAccess = {
  protectedViews: readonly View[];
  isItemProtected: (n: LocalNote) => boolean;
  userSettings: UserSettings;
  sharedSpaceOnly: boolean;
};

export function mobileWidgetsAvailable() {
  const platform = detectPlatform();
  return (platform === 'ios' || platform === 'android') && !isDemoMode();
}

export function widgetEligible(n: LocalNote, access: Pick<WidgetAccess, 'protectedViews' | 'isItemProtected'>) {
  return n.deleted === 0 && n.trashed === 0 && n.archived !== 1 && n.pinProtected !== 1 &&
    !access.isItemProtected(n) && !inSection(n, access.protectedViews);
}

export function widgetPinnedCandidate(n: LocalNote, access: WidgetAccess) {
  return !access.sharedSpaceOnly && n.type === 'note' && widgetEligible(n, access) &&
    (n.locked !== 1 || resolvePrefs(access.userSettings.listPrefs, 'global').showLocked);
}
