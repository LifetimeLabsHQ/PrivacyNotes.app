import { credentialKey } from '../../demo';
import type { GraphLens } from './types';

export const GRAPH_LENS_STORAGE_KEY = 'privacynotes.graph.lens';
export const GRAPH_LOCK_STORAGE_KEY = 'privacynotes.graph.locked';
export const GRAPH_ACTIVE_VIEW_STORAGE_KEY = 'privacynotes.graph.activeView';
export const GRAPH_PLACES_PANEL_STORAGE_KEY = 'privacynotes.graph.placesPanel';

function readSavedBool(key: string, fallback: boolean): boolean {
  try {
    const raw = localStorage.getItem(credentialKey(key));
    if (raw === '1') return true;
    if (raw === '0') return false;
  } catch {
    // Storage unavailable.
  }
  return fallback;
}

function writeSavedBool(key: string, value: boolean): void {
  try {
    localStorage.setItem(credentialKey(key), value ? '1' : '0');
  } catch {
    // Storage unavailable.
  }
}

export const readSavedPlacesPanelOpen = () => readSavedBool(GRAPH_PLACES_PANEL_STORAGE_KEY, true);
export const writeSavedPlacesPanelOpen = (open: boolean) => writeSavedBool(GRAPH_PLACES_PANEL_STORAGE_KEY, open);
export const readSavedGraphLocked = (defaultLocked: boolean) => readSavedBool(GRAPH_LOCK_STORAGE_KEY, defaultLocked);
export const writeSavedGraphLocked = (locked: boolean) => writeSavedBool(GRAPH_LOCK_STORAGE_KEY, locked);

export function readSavedActiveViewId(): string | null {
  try {
    const raw = localStorage.getItem(credentialKey(GRAPH_ACTIVE_VIEW_STORAGE_KEY));
    if (raw && /^[a-z0-9]{12}$/.test(raw)) return raw;
  } catch {
    // Storage unavailable.
  }
  return null;
}

export function writeSavedActiveViewId(id: string | null): void {
  try {
    if (id) localStorage.setItem(credentialKey(GRAPH_ACTIVE_VIEW_STORAGE_KEY), id);
    else localStorage.removeItem(credentialKey(GRAPH_ACTIVE_VIEW_STORAGE_KEY));
  } catch {
    // Storage unavailable.
  }
}

export function readSavedLens(): GraphLens {
  try {
    const raw = localStorage.getItem(credentialKey(GRAPH_LENS_STORAGE_KEY));
    if (raw === 'graph' || raw === 'places' || raw === 'inbox') return raw;
  } catch {
    // Storage unavailable.
  }
  return 'graph';
}

export function writeSavedLens(lens: GraphLens): void {
  try {
    localStorage.setItem(credentialKey(GRAPH_LENS_STORAGE_KEY), lens);
  } catch {
    // Storage unavailable.
  }
}
