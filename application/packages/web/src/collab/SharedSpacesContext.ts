/**
 * React context exposing the Shared Spaces list, active view,
 * and join-link modal state to `SpaceSwitch`, `CreateSpaceModal`, and `NotesView`.
 */

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { isDemoMode } from '../demo';
import i18n from '../i18n';
import { hasLocalDataKey, onSessionWipe } from '../localKey';
import { wipeGeneration } from '../lockWipe';
import type { View } from '../views';
import { SPACE_SECTIONS, type SpaceSection } from '../spaces';
import { collabEnabled, MAX_SHARED_SPACES } from './collabConfig';
import { takePendingCollabLink, type ParsedCollabLink } from './joinLink';
import type { SharedSpaceSummary } from './sharedSpacesIndex';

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
  canCreate: boolean;
  mobileEditorOpen: boolean;
  onOpenPeople: () => void;
  onOpenSettings: () => void;
  onOpenInvite: () => void;
  onOpenNinja: (seed?: string, helpId?: string) => void;
  onToggleNinja: () => void;
  onCloseNinja: () => void;
}

const ROOM_LIMIT = { reason: 'room_limit', max: MAX_SHARED_SPACES } as const;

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
  createBlocker: typeof ROOM_LIMIT | null;
  createSharedSpace: (name: string, icon: string | null, hiddenSections?: readonly SpaceSection[]) => SharedSpaceSummary | null;
  isPendingCreate: (spaceId: string) => boolean;
  clearPendingCreate: (spaceId: string) => void;
  addJoinedSharedSpace: (space: SharedSpaceSummary) => void;
  updateSharedSpaceSummary: (spaceId: string, patch: Partial<Pick<SharedSpaceSummary, 'name' | 'memberCount' | 'icon' | 'autofillDevice' | 'browserGrants'>>) => void;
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
  createBlocker: null,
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

/** Mounted inside NotesView so the sidebar can render without loading Yjs. */
export function useSharedSpacesShell(authSync?: {
  authenticated: boolean;
  getToken: () => Promise<string | null>;
}): SharedSpacesContextValue {
  const [index, setIndex] = useState<typeof import('./sharedSpacesIndex')>();
  const enabled = !!index;
  const writeSharedSpaceList = index?.writeSharedSpaceList ?? noop;
  const [spaces, setSpaces] = useState<SharedSpaceSummary[]>([]);
  const spacesRef = useRef(spaces);
  spacesRef.current = spaces;
  const pendingCreateIdsRef = useRef<Set<string>>(new Set());
  const [activeSpaceId, setActiveSpaceId] = useState<string | null>(null);
  const [activeNav, setActiveNav] = useState<SharedSpaceSidebarNav | null>(null);
  const [joinModalOpen, setJoinModalOpen] = useState(false);
  const [pendingJoinLink, setPendingJoinLink] = useState<ParsedCollabLink | null>(null);
  const authenticated = authSync?.authenticated;
  const getToken = authSync?.getToken;

  useEffect(() => {
    let lock = wipeGeneration();
    let generation = 0;
    const load = async () => {
      if (authenticated === false && !isDemoMode()) return;
      const start = generation;
      const current = () => start === generation;
      const list = await import('./sharedSpacesIndex');
      if (!current() || !list.canPersistCollab()) return;
      const cached = list.readSharedSpaceList();
      if (authenticated && !isDemoMode()) void list.upgradeLegacyCollabStore(current).catch(noop);
      if (!collabEnabled()) return;
      setSpaces(cached);
      setIndex(list);
      if (!authenticated || !getToken || isDemoMode()) return;
      const snap = await list.fetchSharedSpaceList(getToken, current);
      if (!snap || !current()) return;
      setSpaces((prev) => {
        if (!current()) return prev;
        const next = list.mergeSharedSpaceList(prev, snap, pendingCreateIdsRef.current, i18n.t('shell:spaces.sharedDefaultName'));
        list.writeSharedSpaceList(next);
        return next;
      });
    };
    const reset = () => {
      generation++;
      setIndex(undefined);
      spacesRef.current = [];
      setSpaces([]);
      pendingCreateIdsRef.current.clear();
      setActiveSpaceId(null);
      setActiveNav(null);
      setPendingJoinLink(null);
      setJoinModalOpen(false);
    };
    if (authenticated === false && !isDemoMode()) reset();
    else void load().catch(noop);
    const refreshAccess = () => {
      if (document.visibilityState === 'visible' && spacesRef.current.some(s => s.autofillDevice)) {
        generation++;
        void load().catch(noop);
      }
    };
    document.addEventListener('visibilitychange', refreshAccess);
    const unsubscribe = onSessionWipe(() => {
      reset();
      // A curtain lock retains the key until reload. A key replacement must
      // finish clearing the previous ring before we read the list again.
      if (lock === wipeGeneration() && hasLocalDataKey()) void load().catch(noop);
      lock = wipeGeneration();
    });
    return () => {
      generation++;
      document.removeEventListener('visibilitychange', refreshAccess);
      unsubscribe();
    };
  }, [authenticated, getToken]);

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
  }, [enabled, writeSharedSpaceList]);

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
  }, [writeSharedSpaceList]);

  const updateSharedSpaceSummary = useCallback(
    (spaceId: string, patch: Partial<Pick<SharedSpaceSummary, 'name' | 'memberCount' | 'icon' | 'autofillDevice' | 'browserGrants'>>) => {
      setSpaces((prev) => {
        const next = prev.map((s) => (s.spaceId === spaceId ? { ...s, ...patch } : s));
        writeSharedSpaceList(next);
        return next;
      });
    },
    [writeSharedSpaceList],
  );

  const removeSharedSpaceSummary = useCallback((spaceId: string) => {
    pendingCreateIdsRef.current.delete(spaceId);
    setSpaces((prev) => {
      const next = prev.filter((s) => s.spaceId !== spaceId);
      writeSharedSpaceList(next);
      return next;
    });
    setActiveSpaceId((cur) => (cur === spaceId ? null : cur));
  }, [writeSharedSpaceList]);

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
      createBlocker: spaces.length >= MAX_SHARED_SPACES ? ROOM_LIMIT : null,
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
