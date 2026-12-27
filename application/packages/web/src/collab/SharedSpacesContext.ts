/**
 * Zero-crypto React context exposing the Shared Spaces list, active view,
 * and join-link modal state to `SpaceSwitch`, `CreateSpaceModal`, and `NotesView`.
 */

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { isDemoMode } from '../demo';
import i18n from '../i18n';
import type { View } from '../views';
import { SPACE_SECTIONS, type SpaceSection } from '../spaces';
import { collabEnabled, MAX_SHARED_SPACES } from './collabConfig';
import { takePendingCollabLink, type ParsedCollabLink } from './joinLink';
import { readSharedSpaceList, writeSharedSpaceList, type SharedSpaceSummary } from './sharedSpacesIndex';

type SharedSpaceSyncState = 'live' | 'reconnecting' | 'offline' | 'revoked';

interface SharedSpacePeer {
  clientId: number;
  name: string;
  color: string;
}

/**
 * Isolated sidebar navigation contract published by `SharedSpaceWorkspace` while
 * a Shared Space is open. Keeps `TagsRail` and `CollapsedSidebar` scoped strictly
 * to the Shared Space's own pillar counts, folders, and tags with zero private data.
 */
interface SharedSpaceSidebarNav {
  view: View;
  onSelectView: (view: View) => void;
  viewCounts: Partial<Record<View, number>>;
  trashedCount: number;
  allowedViews: ReadonlySet<View>;
  hasSelectedFolder: boolean;
  hasSelectedTag: boolean;
  renderBrowse: (mode: 'tags' | 'folders', onPick?: () => void) => ReactNode;
  spaceName: string;
  spaceIcon: string | null;
  memberCount: number;
  onlinePeers: readonly SharedSpacePeer[];
  syncState: SharedSpaceSyncState;
  keyVersion: number;
  canInvite: boolean;
  mobileEditorOpen: boolean;
  onOpenPeople: () => void;
  onOpenSettings: () => void;
  onOpenInvite: () => void;
}

export interface SharedSpacesContextValue {
  enabled: boolean;
  spaces: readonly SharedSpaceSummary[];
  activeSpaceId: string | null;
  activeSpace: SharedSpaceSummary | null;
  activeNav: SharedSpaceSidebarNav | null;
  setActiveNav: (nav: SharedSpaceSidebarNav | null) => void;
  joinModalOpen: boolean;
  pendingJoinLink: ParsedCollabLink | null;
  openSharedSpace: (spaceId: string) => void;
  closeSharedSpace: () => void;
  openJoinSharedSpace: (link?: ParsedCollabLink | null) => void;
  closeJoinSharedSpace: () => void;
  createSharedSpace: (name: string, icon: string | null, hiddenSections?: readonly SpaceSection[]) => SharedSpaceSummary | null;
  isPendingCreate: (spaceId: string) => boolean;
  clearPendingCreate: (spaceId: string) => void;
  addJoinedSharedSpace: (space: SharedSpaceSummary) => void;
  updateSharedSpaceSummary: (spaceId: string, patch: Partial<Pick<SharedSpaceSummary, 'name' | 'memberCount' | 'icon'>>) => void;
  removeSharedSpaceSummary: (spaceId: string) => void;
}

const noop = () => {};

const DEFAULT_VALUE: SharedSpacesContextValue = {
  enabled: false,
  spaces: [],
  activeSpaceId: null,
  activeSpace: null,
  activeNav: null,
  setActiveNav: noop,
  joinModalOpen: false,
  pendingJoinLink: null,
  openSharedSpace: noop,
  closeSharedSpace: noop,
  openJoinSharedSpace: noop,
  closeJoinSharedSpace: noop,
  createSharedSpace: () => null,
  isPendingCreate: () => false,
  clearPendingCreate: noop,
  addJoinedSharedSpace: noop,
  updateSharedSpaceSummary: noop,
  removeSharedSpaceSummary: noop,
};

export const SharedSpacesContext = createContext<SharedSpacesContextValue>(DEFAULT_VALUE);

export function useSharedSpacesContext(): SharedSpacesContextValue {
  return useContext(SharedSpacesContext);
}

/** Lightweight hook mounted once inside NotesView (pulls zero Yjs/crypto code). */
export function useSharedSpacesShell(authSync?: {
  authenticated: boolean;
  getToken: () => Promise<string | null>;
}): SharedSpacesContextValue {
  const enabled = collabEnabled();
  const [spaces, setSpaces] = useState<SharedSpaceSummary[]>(() => (enabled ? readSharedSpaceList() : []));
  const spacesRef = useRef(spaces);
  spacesRef.current = spaces;
  const pendingCreateIdsRef = useRef<Set<string>>(new Set());
  const [activeSpaceId, setActiveSpaceId] = useState<string | null>(null);
  const [activeNav, setActiveNav] = useState<SharedSpaceSidebarNav | null>(null);
  const [joinModalOpen, setJoinModalOpen] = useState(false);
  const [pendingJoinLink, setPendingJoinLink] = useState<ParsedCollabLink | null>(null);

  useEffect(() => {
    if (!enabled) return;
    const check = () => {
      const link = takePendingCollabLink();
      if (link) {
        setPendingJoinLink(link);
        setJoinModalOpen(true);
      }
    };
    check();
    window.addEventListener('hashchange', check);
    return () => window.removeEventListener('hashchange', check);
  }, [enabled]);

  // Hydrate Shared Spaces list from the control plane on sign-in (lazy-loaded).
  const isAuthed = Boolean(authSync?.authenticated);
  const getToken = authSync?.getToken;
  useEffect(() => {
    if (!enabled || isDemoMode() || !isAuthed || !getToken) {
      return;
    }
    const supabaseUrl = import.meta.env.VITE_SUPABASE_URL as string | undefined;
    const anonKey = import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined;
    if (!supabaseUrl || !anonKey) return;
    let cancelled = false;
    void (async () => {
      try {
        const [{ collabServerClient }, token] = await Promise.all([
          import('./collabClient'),
          getToken(),
        ]);
        if (!token || cancelled) return;
        const snap = await collabServerClient.list({
          supabaseUrl,
          anonKey,
          getToken: async () => token,
        });
        if (cancelled) return;
        setSpaces((prev) => {
          const prevById = new Map(prev.map((s) => [s.spaceId, s]));
          const seen = new Set<string>();
          const next: SharedSpaceSummary[] = snap.spaces.map((sp) => {
            seen.add(sp.id);
            const existing = prevById.get(sp.id);
            const members = sp.signed_roster?.payload?.members ?? [];
            const mem = snap.memberships.find((m) => m.space_id === sp.id);
            return {
              spaceId: sp.id,
              name: existing?.name ?? i18n.t('shell:spaces.sharedDefaultName'),
              icon: existing?.icon ?? null,
              role: mem?.role ?? 'member',
              memberCount: Math.max(1, members.length),
              createdAt: existing?.createdAt ?? (Date.parse(sp.created_at) || Date.now()),
            };
          });
          // Keep Spaces whose initial create-space POST is still in flight.
          for (const local of prev) {
            if (!seen.has(local.spaceId) && pendingCreateIdsRef.current.has(local.spaceId)) {
              next.push(local);
            }
          }
          writeSharedSpaceList(next);
          return next;
        });
      } catch {
        /* offline or control plane not yet deployed */
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [enabled, isAuthed, getToken]);

  const openSharedSpace = useCallback((spaceId: string) => {
    setActiveSpaceId(spaceId);
  }, []);

  const closeSharedSpace = useCallback(() => {
    setActiveNav(null);
    setActiveSpaceId(null);
  }, []);

  const openJoinSharedSpace = useCallback((link: ParsedCollabLink | null = null) => {
    if (!enabled) return;
    setPendingJoinLink(link);
    setJoinModalOpen(true);
  }, [enabled]);

  const closeJoinSharedSpace = useCallback(() => {
    setJoinModalOpen(false);
    setPendingJoinLink(null);
  }, []);

  const createSharedSpace = useCallback((name: string, icon: string | null, hiddenSections?: readonly SpaceSection[]) => {
    if (!enabled) return null;
    if (spacesRef.current.length >= MAX_SHARED_SPACES) return null;
    const cleanHidden = hiddenSections
      ? SPACE_SECTIONS.filter((s) => hiddenSections.includes(s))
      : [];
    const created: SharedSpaceSummary = {
      spaceId: crypto.randomUUID(),
      name: name.trim() || i18n.t('shell:spaces.sharedDefaultName'),
      icon,
      role: 'owner',
      memberCount: 1,
      createdAt: Date.now(),
      ...(cleanHidden.length > 0 && cleanHidden.length < SPACE_SECTIONS.length
        ? { initialHiddenSections: cleanHidden }
        : {}),
    };
    pendingCreateIdsRef.current.add(created.spaceId);
    const next = [...spacesRef.current, created];
    spacesRef.current = next;
    writeSharedSpaceList(next);
    setSpaces(next);
    setActiveSpaceId(created.spaceId);
    return created;
  }, [enabled]);

  const isPendingCreate = useCallback((spaceId: string) => {
    return pendingCreateIdsRef.current.has(spaceId);
  }, []);

  const clearPendingCreate = useCallback((spaceId: string) => {
    pendingCreateIdsRef.current.delete(spaceId);
  }, []);

  const addJoinedSharedSpace = useCallback((space: SharedSpaceSummary) => {
    setSpaces((prev) => {
      const exists = prev.some((s) => s.spaceId === space.spaceId);
      const next = exists ? prev.map((s) => (s.spaceId === space.spaceId ? { ...s, ...space } : s)) : [...prev, space];
      writeSharedSpaceList(next);
      return next;
    });
    setActiveSpaceId(space.spaceId);
  }, []);

  const updateSharedSpaceSummary = useCallback(
    (spaceId: string, patch: Partial<Pick<SharedSpaceSummary, 'name' | 'memberCount' | 'icon'>>) => {
      setSpaces((prev) => {
        const next = prev.map((s) => (s.spaceId === spaceId ? { ...s, ...patch } : s));
        writeSharedSpaceList(next);
        return next;
      });
    },
    [],
  );

  const removeSharedSpaceSummary = useCallback((spaceId: string) => {
    pendingCreateIdsRef.current.delete(spaceId);
    setSpaces((prev) => {
      const next = prev.filter((s) => s.spaceId !== spaceId);
      writeSharedSpaceList(next);
      return next;
    });
    setActiveSpaceId((cur) => (cur === spaceId ? null : cur));
  }, []);

  const activeSpace = useMemo(
    () => (activeSpaceId ? spaces.find((s) => s.spaceId === activeSpaceId) ?? null : null),
    [spaces, activeSpaceId],
  );

  return useMemo(
    () => ({
      enabled,
      spaces,
      activeSpaceId,
      activeSpace,
      activeNav,
      setActiveNav,
      joinModalOpen,
      pendingJoinLink,
      openSharedSpace,
      closeSharedSpace,
      openJoinSharedSpace,
      closeJoinSharedSpace,
      createSharedSpace,
      isPendingCreate,
      clearPendingCreate,
      addJoinedSharedSpace,
      updateSharedSpaceSummary,
      removeSharedSpaceSummary,
    }),
    [
      enabled,
      spaces,
      activeSpaceId,
      activeSpace,
      activeNav,
      joinModalOpen,
      pendingJoinLink,
      openSharedSpace,
      closeSharedSpace,
      openJoinSharedSpace,
      closeJoinSharedSpace,
      createSharedSpace,
      isPendingCreate,
      clearPendingCreate,
      addJoinedSharedSpace,
      updateSharedSpaceSummary,
      removeSharedSpaceSummary,
    ],
  );
}
