import type { LocalNote } from './db';
import { wipeGeneration } from './lockWipe';
import type { NotesIndexOps } from './searchIndexSync';
import { PLUGINS_ORIGIN } from './hosts';
import { useSyncExternalStore } from 'react';
import { isDemoMode, proUnlocked } from './demo';
import { MEANING_FLAG, pluginFlagOn, pluginState, setPlanPro, setPluginState, usePluginState, type PluginState } from './plugins/pluginState';

// Only the model is cached. Keep note vectors in memory and rebuild them each session.

/**
 * The one switch for everything Settings > Plugins shows a user: the rail
 * item, the Editor link row, the door text, the in-note chips and menu items,
 * the scan action and the settings search entries. A DEV build shows them.
 */
const PLUGINS_RELEASED = true;

export function pluginsShown(): boolean {
  return PLUGINS_RELEASED || import.meta.env.DEV;
}

/**
 * The one model, bekko-static at 256 dims with its whole vocabulary, so every
 * language it reads works (plan sections 4b and 4c), as the files we host. Each name carries the start of its SHA-256, so a new model is a new
 * name and the browser never mixes two; the whole hash is checked before the
 * model loads. `tools/embed-model/convert.mjs` prints these lines.
 */
export const MEANING_FILES = [
  { name: 'bekko256-vocab-3646307292d4.txt', bytes: 1_814_140, sha256: '3646307292d41b3bc33500b26a0110601d2887da9579375c22d2c3254460f61d' },
  { name: 'bekko256-vectors-e4275d533077.bin', bytes: 52_000_012, sha256: 'e4275d5330778850e830a7e196a9f3197d1e360ef0425a794545e6c44731f8a6' },
] as const;
export const MEANING_BYTES = MEANING_FILES.reduce((sum, f) => sum + f.bytes, 0);

export const ENABLED_KEY = MEANING_FLAG;
const NO_DOOR_KEY = 'privacynotes.onDeviceAi.noDoor';
const BASE_KEY = 'privacynotes.onDeviceAi.modelBase';
export const CACHE = 'pn-on-device-ai';

/**
 * Where the model files are served: our plugin host, in its `models/` folder
 * (`.github/workflows/model-upload.yml` puts them there). A development build
 * reads the local copy the dev server serves from
 * `packages/web/node_modules/.cache/pn-models/` (made by `convert.mjs`), or
 * the address in the `localStorage` key above, such as the host itself.
 */
export function modelBase(): string {
  if (import.meta.env.DEV) {
    try {
      const local = localStorage.getItem(BASE_KEY);
      if (local) return local.endsWith('/') ? local : `${local}/`;
    } catch {
      // no storage: the local copy
    }
    return '/node_modules/.cache/pn-models/';
  }
  return `${PLUGINS_ORIGIN}/models/`;
}

/** The state of Smart connections: its entry in the plugin store (`plugins/pluginState.ts`). */
export type MeaningState = PluginState;

/** The heavy half (onDeviceAiModel.ts) reports progress through this. */
export function setMeaningState(next: MeaningState) {
  setPluginState('smartConnections', next);
}

export function useMeaningState(): MeaningState {
  return usePluginState('smartConnections');
}

/**
 * Whether the meaning index holds every note: Find duplicates and the tag
 * and folder suggestions wait for it ("Reading your notes").
 */
let indexReady = false;
const readyListeners = new Set<() => void>();

export function setMeaningIndexReady(ready: boolean): void {
  if (ready === indexReady) return;
  indexReady = ready;
  for (const l of readyListeners) l();
}

const NOOP_SUBSCRIBE = () => () => {};
const FALSE_SNAPSHOT = () => false;

export function useMeaningIndexReady(enabled = true): boolean {
  return useSyncExternalStore(
    enabled
      ? (l) => {
          readyListeners.add(l);
          return () => { readyListeners.delete(l); };
        }
      : NOOP_SUBSCRIBE,
    enabled ? () => indexReady : FALSE_SNAPSHOT,
    enabled ? () => indexReady : FALSE_SNAPSHOT,
  );
}

const enabledHere = () => pluginFlagOn('smartConnections');

type MeaningModule = {
  index: NotesIndexOps;
  reset: typeof import('./onDeviceAiModel').resetMeaningIndex;
  nearest: typeof import('./onDeviceAiModel').nearestInMeaning;
  nearestScored: typeof import('./onDeviceAiModel').nearestScored;
  turnOn: typeof import('./onDeviceAiModel').turnMeaningOn;
  search: typeof import('./onDeviceAiModel').meaningSearch;
};

let meaning: MeaningModule | null = null;
let meaningLoading: Promise<MeaningModule> | null = null;

function loadMeaning(): Promise<MeaningModule> {
  meaningLoading ??= import('./onDeviceAiModel').then((m) => (meaning = {
    index: m.MEANING_INDEX_OPS,
    reset: m.resetMeaningIndex,
    nearest: m.nearestInMeaning,
    nearestScored: m.nearestScored,
    turnOn: m.turnMeaningOn,
    search: m.meaningSearch,
  }));
  return meaningLoading;
}

/** Search by meaning in the list (search/meaningMerge.tsx), once the model has loaded. */
export const meaningSearch = () => meaning?.search;

/**
 * At boot, and whenever the plan changes: a device that turned a plugin on
 * loads it from its cache, on a Pro account only. A free account (a refund)
 * keeps the files, but nothing loads, and the card shows the Pro mark (D23).
 * Smart connections builds its index at boot; the other plugins load on first
 * use. Never in the demo: it shares this origin's flags with a signed-in tab,
 * and it cannot download plugins.
 */
export function restorePlugins(isPro: boolean | undefined): void {
  setPlanPro(isPro === true);
  if (isDemoMode() || isPro === undefined || !enabledHere()) return;
  const { status } = pluginState('smartConnections');
  if (!proUnlocked(isPro)) {
    if (status === 'needsPro') return;
    if (meaning) void import('./onDeviceAiModel').then((m) => m.suspendMeaning());
    else setMeaningState({ status: 'needsPro' });
    return;
  }
  if (status === 'off' || status === 'needsPro') void loadMeaning().then((m) => m.turnOn());
}

/**
 * The index of the account that leaves goes with it: a sign-out and an
 * account switch call this, so the next account's notes view builds its own
 * and no vector of the earlier account is scored in its searches
 * (beta.privacynotes.app #214 item 4). The model stays loaded.
 */
export function dropMeaningIndex(): void {
  meaning?.reset();
}

/** The meaning index as `useIndexSync` drives it; fed no notes while the model is off. */
export const MEANING_INDEX: NotesIndexOps = {
  ready: () => !!meaning && meaning.index.ready(),
  wantsFullBuild: (changed) => !meaning || meaning.index.wantsFullBuild(changed),
  update: (notes, changed) => meaning?.index.update(notes, changed),
  async buildSliced(notes) {
    const generation = wipeGeneration();
    const { index } = await loadMeaning();
    if (generation !== wipeGeneration()) return false;
    return index.buildSliced(notes);
  },
};

/** The notes nearest in meaning to one note, best first. Empty while meaning is off. */
export function meaningHits(note: Pick<LocalNote, 'id' | 'title' | 'body'>, skip: (id: string) => boolean, limit: number): string[] {
  return meaning ? meaning.nearest(note, skip, limit) : [];
}

/** The nearest notes with their scores, for the tag and folder suggestions. Empty while meaning is off. */
export function meaningNeighbors(note: Pick<LocalNote, 'id' | 'title' | 'body'>, skip: (id: string) => boolean, limit: number): { id: string; score: number }[] {
  return meaning ? meaning.nearestScored(note, skip, limit) : [];
}

/** "Not now": hides the panel's offer line in every note until the app starts again. Memory only. */
let doorLater = false;

/** Whether the panel's offer line is hidden: "Not now" this session, or "Don't show again" on this device. */
export function meaningDoorClosed(): boolean {
  if (doorLater) return true;
  try {
    return localStorage.getItem(NO_DOOR_KEY) === '1';
  } catch {
    return false;
  }
}

export function laterMeaningDoor(): void {
  doorLater = true;
}

/** Undo after "Don't show again". */
export function reopenMeaningDoor(): void {
  try {
    localStorage.removeItem(NO_DOOR_KEY);
  } catch {
    // nothing stored
  }
}

/** "Don't show again": hides the offer line in every note on this device, for good. */
export function closeMeaningDoor(): void {
  try {
    localStorage.setItem(NO_DOOR_KEY, '1');
  } catch {
    // A private window: closed for this session only (the panel keeps it in state).
  }
}
