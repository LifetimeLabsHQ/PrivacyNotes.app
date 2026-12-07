import { createContext, useContext } from 'react';
import i18n from './i18n';
import type { RegisterMap } from './registers';
import {
  isSpaceOn,
  liveSpaceIds,
  resolveSpaces,
  spaceDisplayName,
  SPACE_SLOTS,
  type HiddenSpace,
  type ResolvedSpace,
  type SpaceId,
  type SpareSpaceId,
  type SpaceView,
} from './spaces';

export interface SpacesContextValue {
  spacesOn: boolean;
  spaceSlots: RegisterMap;
  liveSpaces: ResolvedSpace[];
  liveIds: ReadonlySet<SpaceId>;
  spaceById: ReadonlyMap<SpaceId, ResolvedSpace>;
  spaceName: (v: SpaceView) => string;
  isOn: (id: SpaceId) => boolean;
  hiddenSpaces: HiddenSpace[];
  storedRootCounts: ReadonlyMap<SpaceId, number>;
  liveRootCounts: ReadonlyMap<SpaceId, number>;
  emptyOffSlot: SpareSpaceId | null;
  createSpace: (name: string, icon: string | null) => SpaceId | null;
  renameSpace: (id: SpaceId, name: string | null) => void;
  setSpaceIcon: (id: SpaceId, icon: string | null) => void;
  setSpaceOn: (id: SpareSpaceId, on: boolean) => void;
  clearHiddenSpace: (id: SpareSpaceId) => void;
  openCreateSpace: () => void;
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
  hiddenSpaces: [],
  storedRootCounts: EMPTY_COUNTS,
  liveRootCounts: EMPTY_COUNTS,
  emptyOffSlot: 's1',
  createSpace: () => null,
  renameSpace: noop,
  setSpaceIcon: noop,
  setSpaceOn: noop,
  clearHiddenSpace: noop,
  openCreateSpace: noop,
  openManageSpaces: noop,
};

export const SpacesContext = createContext<SpacesContextValue>(DEFAULT_SPACES_CONTEXT);

export function useSpaces(): SpacesContextValue {
  return useContext(SpacesContext);
}
