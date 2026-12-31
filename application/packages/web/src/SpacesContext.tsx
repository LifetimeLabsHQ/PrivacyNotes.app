import { createContext, useContext } from 'react';
import i18n from './i18n';
import type { RegisterMap } from './registers';
import {
  isSpaceOn,
  isSpaceSectionOn,
  isSpaceTrackersOn,
  liveSpaceIds,
  resolveSpaces,
  spaceDisplayName,
  spaceHiddenSections,
  SPACE_SLOTS,
  type HiddenSpace,
  type ResolvedSpace,
  type SpaceId,
  type SpaceSection,
  type SpareSpaceId,
  type SpaceView,
} from './spaces';
import type { View } from './views';

export interface SpacesContextValue {
  spacesOn: boolean;
  spaceSlots: RegisterMap;
  liveSpaces: ResolvedSpace[];
  liveIds: ReadonlySet<SpaceId>;
  spaceById: ReadonlyMap<SpaceId, ResolvedSpace>;
  spaceName: (v: SpaceView) => string;
  isOn: (id: SpaceId) => boolean;
  /** Whether trackers are visible in the currently viewed private space (or All spaces). */
  trackersVisible: boolean;
  /** Whether any active private space hides trackers while Spaces is enabled. */
  trackersRestricted: boolean;
  isSpaceTrackersOn: (id: SpaceId) => boolean;
  setSpaceTrackers: (id: SpaceId, visible: boolean) => void;
  /** Effective hidden sidebar views for the currently viewed private space (or All spaces). */
  effectiveHiddenViews: View[];
  spaceHiddenSections: (id: SpaceId) => SpaceSection[];
  isSpaceSectionOn: (id: SpaceId, section: SpaceSection) => boolean;
  setSpaceSection: (id: SpaceView, section: SpaceSection, visible: boolean, explain?: (message: string) => void) => void;
  setSpaceHiddenSections: (id: SpaceId, hidden: readonly SpaceSection[]) => void;
  hiddenSpaces: HiddenSpace[];
  occupied?: ReadonlySet<SpaceId>;
  storedRootCounts: ReadonlyMap<SpaceId, number>;
  liveRootCounts: ReadonlyMap<SpaceId, number>;
  storedFeedCounts?: ReadonlyMap<SpaceId, number>;
  emptyOffSlot: SpareSpaceId | null;
  createSpace: (
    name: string,
    icon: string | null,
    opts?: { hiddenSections?: readonly SpaceSection[]; trackersVisible?: boolean },
  ) => SpaceId | null;
  renameSpace: (id: SpaceId, name: string | null) => void;
  setSpaceIcon: (id: SpaceId, icon: string | null) => void;
  setSpaceOn: (id: SpareSpaceId, on: boolean) => void;
  removeSpace: (id: SpareSpaceId) => void;
  clearHiddenSpace: (id: SpareSpaceId) => void;
  openCreateSpace: (mode?: 'private' | 'shared') => void;
  openManageSpaces: () => void;
}

const DEFAULT_LIVE_IDS: ReadonlySet<SpaceId> = new Set<SpaceId>(liveSpaceIds({}));
const EMPTY_COUNTS: ReadonlyMap<SpaceId, number> = new Map(SPACE_SLOTS.map((id) => [id, 0]));
const noop = () => {};

export const DEFAULT_SPACES_CONTEXT: SpacesContextValue = {
  spacesOn: false,
  spaceSlots: {},
  get liveSpaces() {
    return resolveSpaces({}, i18n.t);
  },
  liveIds: DEFAULT_LIVE_IDS,
  get spaceById() {
    return new Map<SpaceId, ResolvedSpace>(resolveSpaces({}, i18n.t).map((s) => [s.id, s]));
  },
  spaceName: (v) => spaceDisplayName({}, v, i18n.t),
  isOn: (id) => isSpaceOn({}, id),
  trackersVisible: true,
  trackersRestricted: false,
  isSpaceTrackersOn: (id) => isSpaceTrackersOn({}, id),
  setSpaceTrackers: noop,
  effectiveHiddenViews: [],
  spaceHiddenSections: (id) => spaceHiddenSections({}, id),
  isSpaceSectionOn: (id, section) => isSpaceSectionOn({}, id, section),
  setSpaceSection: noop,
  setSpaceHiddenSections: noop,
  hiddenSpaces: [],
  storedRootCounts: EMPTY_COUNTS,
  liveRootCounts: EMPTY_COUNTS,
  storedFeedCounts: EMPTY_COUNTS,
  emptyOffSlot: 's1',
  createSpace: () => null,
  renameSpace: noop,
  setSpaceIcon: noop,
  setSpaceOn: noop,
  removeSpace: noop,
  clearHiddenSpace: noop,
  openCreateSpace: noop,
  openManageSpaces: noop,
};

export const SpacesContext = createContext<SpacesContextValue>(DEFAULT_SPACES_CONTEXT);

export function useSpaces(): SpacesContextValue {
  return useContext(SpacesContext);
}
