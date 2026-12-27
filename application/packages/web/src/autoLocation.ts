/**
 * "Automatically add my location": a note or journal entry the person writes
 * (`counted`, never an import or share) gets the place the phone reads once.
 * Per-type switch, this device only, off by default, phones only.
 */
import { useSyncExternalStore } from 'react';
import { hasLiveSignIn, signedOutSince, signInStamp } from './liveSignIn';
import { canReadPosition } from './currentPosition';
import type { NoteLocation } from './noteLocation';
import { traitsOf } from './noteTypes';

/** The item types that can get a place on their own. */
export type AutoLocationType = 'note' | 'journal';

type Prefs = Record<AutoLocationType, boolean>;

const KEY = 'privacynotes.location.auto';
const OFF: Prefs = { note: false, journal: false };
const listeners = new Set<() => void>();
let cached: Prefs | null = null;
let account = 0;

export function clearAutoLocation(): void {
  account++;
  cached = OFF;
  try { localStorage.removeItem(KEY); } catch { /* private mode */ }
  for (const fn of listeners) fn();
}

export function readAutoLocation(): Prefs {
  if (cached) return cached;
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? '{}') as Partial<Prefs>;
    cached = { note: raw.note === true, journal: raw.journal === true };
  } catch {
    cached = OFF;
  }
  return cached;
}

export function writeAutoLocation(type: AutoLocationType, on: boolean): void {
  cached = { ...readAutoLocation(), [type]: on };
  try { localStorage.setItem(KEY, JSON.stringify(cached)); } catch { /* private mode */ }
  for (const fn of listeners) fn();
}

/** The switches, live: the settings row and the place window show the same state. */
export function useAutoLocation(): Prefs {
  return useSyncExternalStore(
    (fn) => { listeners.add(fn); return () => { listeners.delete(fn); }; },
    readAutoLocation,
    () => OFF,
  );
}

/** Whether a new item of this type gets a place on this device. The type's
 *  own switch, if it has one, comes from the note-type table. */
export function autoLocationOn(type: string): boolean {
  const own = traitsOf(type).autoPlace;
  return own !== null && readAutoLocation()[own] && canReadPosition();
}

type Writer = (id: string, place: NoteLocation, current: () => boolean) => Promise<boolean>;
type LocationSession = { write: Writer; appLockDue: () => boolean; reLockGeneration: () => number };
let session: LocationSession | null = null;
let mount = 0;

// Only NotesView needs the lock watcher. Importing it here would also
// bring share commands into the About and Ninja windows.
export function setAutoLocationWriter(next: LocationSession | null): void {
  mount++;
  session = next;
}

/** Read the phone's position once and give the new item its place. Silent on every failure. */
export function startAutoLocation(id: string, type: string): void {
  if (!session || !autoLocationOn(type) || !hasLiveSignIn() || session.appLockDue()) return;
  const { write, appLockDue, reLockGeneration } = session;
  const lock = reLockGeneration();
  const owner = account;
  const started = mount;
  // Sign-out flushes edits while NotesView is still mounted.
  const stamp = signInStamp();
  void (async () => {
    const [{ readCurrentPosition }, { loadPlaces, nearestPlace }, { activeLocale }, { makeLocation }] = await Promise.all([
      import('./currentPosition'),
      import('./placeSearch'),
      import('./i18n'),
      import('./noteLocation'),
    ]);
    const current = () => owner === account && started === mount && autoLocationOn(type)
      && hasLiveSignIn() && !signedOutSince(stamp) && lock === reLockGeneration() && !appLockDue();
    if (!current()) return;
    const fix = await readCurrentPosition();
    if (!fix.ok || !current()) return;
    const rows = await loadPlaces(activeLocale()).catch(() => []);
    const place = makeLocation(fix.lat, fix.lng, nearestPlace(rows, fix.lat, fix.lng)?.name);
    if (place && current()) await write(id, place, current);
  })().catch(() => {});
}

/**
 * Turn a switch on or off. Turning one on asks for the phone's permission
 * now, while the person is looking at the switch, and stays off when the
 * phone refuses. A slow first reading still turns it on.
 */
export async function turnAutoLocation(type: AutoLocationType, on: boolean): Promise<'denied' | 'off' | null> {
  if (on) {
    const owner = account;
    const { readCurrentPosition } = await import('./currentPosition');
    const fix = await readCurrentPosition();
    if (owner !== account) return null;
    if (!fix.ok && fix.error !== 'timeout') return fix.error;
  }
  writeAutoLocation(type, on);
  return null;
}
