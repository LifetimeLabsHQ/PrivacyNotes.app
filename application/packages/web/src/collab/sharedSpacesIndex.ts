/**
 * The sidebar needs the list before the collaboration runtime loads.
 */

import { base64ToBytes, bytesToBase64, decryptJsonAad, encryptJsonAad } from '@notes/shared';
import { credentialKey, isDemoMode } from '../demo';
import { openWithRing } from '../keyRing';
import { isWipeSignOutActive, mayWriteUnstamped, signOutMarkLeft } from '../liveSignIn';
import { hasLocalDataKey, localDataKeyCopy } from '../localKey';
import type { SpaceSection } from '../spaces';
import type { ServerSharedSpacesSnapshot } from './collabClient';

export interface SharedSpaceSummary {
  spaceId: string;
  name: string;
  icon: string | null;
  role: 'owner' | 'backup' | 'member';
  memberCount: number;
  createdAt: number;
  initialHiddenSections?: SpaceSection[];
  initialOwnerName?: string;
  autofillDevice?: string;
  /** Local consent only. A server row alone never authorizes a new upload. */
  browserGrants?: Record<string, string>;
}

export const DEMO_SHARED_SPACE_ID = '00000000-0000-4000-8000-00000000c011';
export const COLLAB_DB_NAME = 'privacynotes-collab-v1';
export const COLLAB_DB_VERSION = 4;
const LIST_AAD = 'pn-local-v1:sharedSpaces';

// A timed-out final sync can still hold the key after the sign-out mark goes.
export function canPersistCollab(): boolean {
  return isDemoMode() || (hasLocalDataKey() && !signOutMarkLeft() && !isWipeSignOutActive() && mayWriteUnstamped());
}

function storageKey(): string {
  return credentialKey('privacynotes.sharedSpaces');
}

export function readSharedSpaceList(): SharedSpaceSummary[] {
  if (!canPersistCollab()) return [];
  const key = isDemoMode() ? null : localDataKeyCopy();
  if (!key && !isDemoMode()) return [];
  try {
    const raw = localStorage.getItem(storageKey());
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        const legacy = parsed.map((s: SharedSpaceSummary) => ({ ...s, autofillDevice: undefined, browserGrants: undefined }));
        if (key) {
          // A quota failure must not leave the unsealed list in place.
          try { sealList(legacy, key); } catch {
            if (localStorage.getItem(storageKey()) === raw) localStorage.removeItem(storageKey());
          }
        }
        return legacy;
      }
      if (key) {
        const list = openWithRing('local', key, (k) =>
          decryptJsonAad<SharedSpaceSummary[]>(base64ToBytes(parsed.ct), base64ToBytes(parsed.n), k, LIST_AAD));
        if (Array.isArray(list)) return list;
      }
    }
  } catch {
    /* ignore storage errors */
  } finally {
    key?.fill(0);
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

function sealList(list: readonly SharedSpaceSummary[], key: Uint8Array): void {
  const { nonce, ciphertext } = encryptJsonAad(list, key, LIST_AAD);
  localStorage.setItem(storageKey(), JSON.stringify({ n: bytesToBase64(nonce), ct: bytesToBase64(ciphertext) }));
}

export function writeSharedSpaceList(list: readonly SharedSpaceSummary[]): void {
  if (!canPersistCollab()) return;
  const key = isDemoMode() ? null : localDataKeyCopy();
  try {
    if (isDemoMode()) {
      localStorage.setItem(storageKey(), JSON.stringify(list));
    } else if (key) {
      sealList(list, key);
    }
  } catch {
    /* ignore quota errors */
  } finally {
    key?.fill(0);
  }
}

export function clearSharedSpaceList(): void {
  try {
    localStorage.removeItem(storageKey());
    localStorage.removeItem(isDemoMode() ? 'pn_shared_spaces_demo_v1' : 'pn_shared_spaces_v1');
  } catch {
    /* ignore */
  }
}

// Dexie stores ten times its schema version. Retire the key at sign-in
// without opening a database for people who never shared.
export async function upgradeLegacyCollabStore(current: () => boolean): Promise<void> {
  const dbs = await indexedDB.databases?.().catch(() => undefined);
  if (!current() || (dbs && !dbs.some((db) => db.name === COLLAB_DB_NAME && (db.version ?? 0) < COLLAB_DB_VERSION * 10))) return;
  const store = await import('./collabStore');
  if (current()) await store.openCollabStore(!dbs);
}

export async function fetchSharedSpaceList(getToken: () => Promise<string | null>, current: () => boolean) {
  const supabaseUrl = import.meta.env.VITE_SUPABASE_URL as string | undefined;
  const anonKey = import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined;
  if (!supabaseUrl || !anonKey) return null;
  const [{ collabServerClient }, token] = await Promise.all([import('./collabClient'), getToken()]);
  if (!token || !current()) return null;
  return collabServerClient.list({ supabaseUrl, anonKey, getToken: async () => token });
}

export function mergeSharedSpaceList(
  prev: SharedSpaceSummary[], snap: ServerSharedSpacesSnapshot, pending: ReadonlySet<string>, defaultName: string,
): SharedSpaceSummary[] {
  const prevById = new Map(prev.map((s) => [s.spaceId, s]));
  const seen = new Set<string>();
  const next: SharedSpaceSummary[] = snap.spaces.map((sp) => {
    seen.add(sp.id);
    const existing = prevById.get(sp.id);
    const members = sp.signed_roster?.payload?.members ?? [];
    const spaceGroups = (snap.memberDeviceGroups ?? []).filter((g) => g.space_id === sp.id);
    const groupedCount = spaceGroups.length > 0 ? spaceGroups.length : members.length;
    const mem = snap.memberships.find((m) => m.space_id === sp.id);
    return {
      spaceId: sp.id,
      ...(existing?.autofillDevice && snap.memberships.some(m => m.space_id === sp.id &&
        m.device_id === existing.autofillDevice && m.key_version === sp.key_version)
        ? { autofillDevice: existing.autofillDevice } : {}),
      ...(existing?.browserGrants ? { browserGrants: existing.browserGrants } : {}),
      name: existing?.name ?? defaultName,
      icon: existing?.icon ?? null,
      role: mem?.role ?? 'member',
      memberCount: Math.max(1, groupedCount),
      createdAt: existing?.createdAt ?? (Date.parse(sp.created_at) || Date.now()),
    };
  });
  // Keep Spaces whose initial create-space POST is still in flight.
  for (const local of prev) {
    if (!seen.has(local.spaceId) && pending.has(local.spaceId)) next.push(local);
  }
  return next;
}
