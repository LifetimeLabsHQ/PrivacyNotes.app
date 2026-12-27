import { useSyncExternalStore } from 'react';
import { onLockWipe } from './lockWipe';

const wipes = new Set<() => void>();
const listeners = new Set<() => void>();
let revision = 0;
let session = new AbortController();

onLockWipe(wipeMedia);

// Replacing a store refreshes readers without ending the vault's open overlays.
export function mediaWipeSignal(): AbortSignal {
  return session.signal;
}

export function listenForMediaWipe(wipe: () => void) {
  wipes.add(wipe);
  return () => { wipes.delete(wipe); };
}

export function onMediaWipe(wipe: () => void) {
  listenForMediaWipe(wipe);
  // The effect clears the store before installing its replacement. Keep
  // only the account id across that gap, never the store or its key.
  let owner: string | null = null;
  return (store: { mediaOwner: string } | null) => {
    wipe();
    if (!store) return;
    if (store.mediaOwner === owner) refreshReaders();
    owner = store.mediaOwner;
  };
}

export function wipeMedia(refresh = false): void {
  const ended = session;
  session = new AbortController();
  ended.abort();
  for (const wipe of wipes) {
    try { wipe(); } catch { /* the other cache still needs clearing */ }
  }
  if (refresh) refreshReaders();
}

function refreshReaders(): void {
  // A single pane can lock while the rest of the vault stays open. Give
  // the gate a chance to unmount its readers before the others reload.
  revision++;
  queueMicrotask(() => { for (const notify of listeners) notify(); });
}

function subscribe(notify: () => void) {
  listeners.add(notify);
  return () => { listeners.delete(notify); };
}

export function useMediaRevision(): number {
  return useSyncExternalStore(subscribe, () => revision);
}
