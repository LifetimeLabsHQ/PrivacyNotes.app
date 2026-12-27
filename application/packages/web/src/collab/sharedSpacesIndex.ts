/**
 * Lightweight zero-dependency Shared Spaces list stored in localStorage under
 * the canonical `privacynotes.` prefix (`.demo` bucketed) so sign-out,
 * account-switch, duress wipes, and fresh demo tabs sweep it cleanly.
 */

import { credentialKey, isDemoMode } from '../demo';
import type { SpaceSection } from '../spaces';

export interface SharedSpaceSummary {
  spaceId: string;
  name: string;
  icon: string | null;
  role: 'owner' | 'backup' | 'member';
  memberCount: number;
  createdAt: number;
  initialHiddenSections?: SpaceSection[];
}

export const DEMO_SHARED_SPACE_ID = '00000000-0000-4000-8000-00000000c011';

function storageKey(): string {
  return credentialKey('privacynotes.sharedSpaces');
}

export function readSharedSpaceList(): SharedSpaceSummary[] {
  try {
    const raw = localStorage.getItem(storageKey());
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) return parsed as SharedSpaceSummary[];
    }
  } catch {
    /* ignore storage errors */
  }
  if (isDemoMode()) {
    const seed: SharedSpaceSummary[] = [
      {
        spaceId: DEMO_SHARED_SPACE_ID,
        name: 'Groceries & Home',
        icon: null,
        role: 'owner',
        memberCount: 1,
        createdAt: Date.now(),
      },
    ];
    writeSharedSpaceList(seed);
    return seed;
  }
  return [];
}

export function writeSharedSpaceList(list: readonly SharedSpaceSummary[]): void {
  try {
    localStorage.setItem(storageKey(), JSON.stringify(list));
  } catch {
    /* ignore quota errors */
  }
}

export function clearSharedSpaceList(): void {
  try {
    localStorage.removeItem('privacynotes.sharedSpaces');
    localStorage.removeItem('privacynotes.sharedSpaces.demo');
    localStorage.removeItem('pn_shared_spaces_v1');
    localStorage.removeItem('pn_shared_spaces_demo_v1');
  } catch {
    /* ignore */
  }
}
