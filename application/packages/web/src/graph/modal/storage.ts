import { credentialKey } from '../../demo';
import type { GraphLens } from './types';

export const GRAPH_LENS_STORAGE_KEY = 'privacynotes.graph.lens';
export const GRAPH_LOCK_STORAGE_KEY = 'privacynotes.graph.locked';
export const GRAPH_ACTIVE_VIEW_STORAGE_KEY = 'privacynotes.graph.activeView';
export const GRAPH_PLACES_PANEL_STORAGE_KEY = 'privacynotes.graph.placesPanel';

function activeLensStorageKey(): string {
  return credentialKey(GRAPH_LENS_STORAGE_KEY);
}

function activeLockStorageKey(): string {
  return credentialKey(GRAPH_LOCK_STORAGE_KEY);
}

function activeViewStorageKey(): string {
  return credentialKey(GRAPH_ACTIVE_VIEW_STORAGE_KEY);
}

function activePlacesPanelStorageKey(): string {
  return credentialKey(GRAPH_PLACES_PANEL_STORAGE_KEY);
}

export function readSavedPlacesPanelOpen(): boolean {
  try {
    const raw = localStorage.getItem(activePlacesPanelStorageKey());
    if (raw === '0') return false;
    if (raw === '1') return true;
  } catch {
    // Storage unavailable.
  }
  return true;
}

export function writeSavedPlacesPanelOpen(open: boolean): void {
  try {
    localStorage.setItem(activePlacesPanelStorageKey(), open ? '1' : '0');
  } catch {
    // Storage unavailable.
  }
}

export function readSavedGraphLocked(defaultLocked: boolean): boolean {
  try {
    const raw = localStorage.getItem(activeLockStorageKey());
    if (raw === '1') return true;
    if (raw === '0') return false;
  } catch {
    // Storage unavailable.
  }
  return defaultLocked;
}

export function writeSavedGraphLocked(locked: boolean): void {
  try {
    localStorage.setItem(activeLockStorageKey(), locked ? '1' : '0');
  } catch {
    // Storage unavailable.
  }
}

export function readSavedActiveViewId(): string | null {
  try {
    const raw = localStorage.getItem(activeViewStorageKey());
    if (raw && /^[a-z0-9]{12}$/.test(raw)) return raw;
  } catch {
    // Storage unavailable.
  }
  return null;
}

export function writeSavedActiveViewId(id: string | null): void {
  try {
    if (id) localStorage.setItem(activeViewStorageKey(), id);
    else localStorage.removeItem(activeViewStorageKey());
  } catch {
    // Storage unavailable.
  }
}

export function readSavedLens(): GraphLens {
  try {
    const raw = localStorage.getItem(activeLensStorageKey());
    if (raw === 'graph' || raw === 'places' || raw === 'inbox') return raw;
  } catch {
    // Storage unavailable.
  }
  return 'graph';
}

export function writeSavedLens(lens: GraphLens): void {
  try {
    localStorage.setItem(activeLensStorageKey(), lens);
  } catch {
    // Storage unavailable.
  }
}
