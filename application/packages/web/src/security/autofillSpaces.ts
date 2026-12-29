import type { AutofillSpace } from '@notes/shared/extension';
import { credentialKey } from '../demo';
import { createFolder } from '../folders';
import i18n from '../i18n';
import { firstRootIn, folderSpaces, isSpaceId, liveSpaceIds, resolveSpaces, setRootSpace, spaceDisplayName } from '../spaces';
import { loadLocalSettings, updateLocalSettings, type UserSettings } from '../userSettings';

export function privateAutofillSpaces(settings: UserSettings, enabled: boolean): AutofillSpace[] {
  if (!enabled || !settings.spaces) return [];
  return resolveSpaces(settings.spaceSlots, i18n.t).map(({ id, name }) => ({ id, name, shared: false }));
}

export function loginFolders(settings: UserSettings) {
  return folderSpaces(settings.folders, settings.itemStyles, new Set(liveSpaceIds(settings.spaceSlots)));
}

/** A missing or hidden destination must never silently become Unfiled. */
export function loginDestination(id: string, unlocked: boolean, preferred?: string | null): string | null | false {
  if (!isSpaceId(id)) return false;
  if (id === 'personal' && !preferred) return null;
  if (!unlocked) return false;
  const settings = loadLocalSettings();
  if (!settings.spaces || !liveSpaceIds(settings.spaceSlots).includes(id)) return false;
  const map = loginFolders(settings);
  if (preferred) return map.get(preferred) === id ? preferred : false;
  const root = firstRootIn(settings.folders, map, id);
  if (root) return root;
  const added = createFolder(settings.folders, spaceDisplayName(settings.spaceSlots, id, i18n.t));
  if (!added) return false;
  const next = updateLocalSettings(prev => ({
    ...prev, folders: added.folders, itemStyles: setRootSpace(prev.itemStyles, added.created.id, id),
  }));
  if (loginFolders(next).get(added.created.id) !== id) return false;
  window.dispatchEvent(new Event('pn-autofill-new-root'));
  return added.created.id;
}

export const AUTOFILL_CHANGED = 'pn-autofill-spaces';

export function excludedPhoneSpaces(): Set<string> {
  try {
    return new Set((localStorage.getItem(credentialKey('privacynotes.phoneSpaces')) ?? '').split(',').filter(isSpaceId));
  } catch {
    return new Set();
  }
}

export function setPhoneSpace(id: string, enabled: boolean) {
  const ids = excludedPhoneSpaces();
  if (enabled) ids.delete(id);
  else ids.add(id);
  localStorage.setItem(credentialKey('privacynotes.phoneSpaces'), [...ids].join(','));
  window.dispatchEvent(new Event(AUTOFILL_CHANGED));
}
