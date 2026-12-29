import { useEffect, useLayoutEffect, useMemo, useSyncExternalStore } from 'react';
import type { LocalNote } from '../db';
import { isDemoMode } from '../demo';
import { createListeners } from '../listeners';
import { readFlag } from '../localStore';
import type { View } from '../views';

/**
 * The boot side of search inside files: reading the device switch (off unless
 * the person turns it on, never in the demo), the notes view's protected
 * sections, and the list's merge. The index (`attachmentTextIndex.ts`) loads
 * only while it is on; Settings writes the switch through `keepJobText.ts`.
 */

type Engine = typeof import('./attachmentTextIndex');
export const INDEX_KEY = 'privacynotes.search.indexAttachments';
let engine: Engine | null = null;
let loading: Promise<Engine> | null = null;

export const attachmentIndexOn = (): boolean => !isDemoMode() && readFlag(INDEX_KEY);
export const attachmentChanges = createListeners();

const NOOP_SUBSCRIBE = () => () => {};
const FALSE_SNAPSHOT = () => false;
const ZERO_SNAPSHOT = () => 0;

export function useAttachmentIndexOn(enabled = true): boolean {
  return useSyncExternalStore(
    enabled ? attachmentChanges.subscribe : NOOP_SUBSCRIBE,
    enabled ? attachmentIndexOn : FALSE_SNAPSHOT,
    enabled ? attachmentIndexOn : FALSE_SNAPSHOT,
  );
}

if (typeof window !== 'undefined') window.addEventListener('storage', (event) => {
  if (event.key !== INDEX_KEY && event.key !== null) return;
  if (!attachmentIndexOn()) engine?.clearAttachmentTextMemory();
  attachmentChanges.notify();
});

export function loadAttachmentSearch(): Promise<Engine> {
  loading ??= import('./attachmentTextIndex').then(
    (m) => {
      engine = m;
      attachmentChanges.notify();
      return m;
    },
    (err: unknown) => {
      loading = null;
      throw err;
    },
  );
  return loading;
}

/** The index, once it has loaded. */
export const attachmentSearch = (): Engine | null => engine;

type FileReadStatus = ReturnType<Engine['fileReadStatus']>;
const readStatus = (): FileReadStatus => engine?.fileReadStatus() ?? null;
/** Settings' line under the switch: null until the notes view has read this device's PDFs. */
export function useFileReadStatus(): FileReadStatus {
  return useSyncExternalStore(attachmentChanges.subscribe, readStatus, readStatus);
}

let readWanted = false;
const wanted = () => readWanted;
/** Settings asks the notes view to read this device's PDFs now, not at the next search, so its line can show the read. */
export function askFileRead(): void {
  readWanted = true;
  attachmentChanges.notify();
}

/** The protected sections of the open notes view; null with none open, which indexes and lists nothing. */
export const attachmentGate: { views: readonly View[] | null } = { views: null };

const revision = () => engine?.indexVersion() ?? -1;

/** Both Ninja and the list may be the first search after a file arrives. */
export function useFileText(active: boolean, sources: readonly LocalNote[], isGated: (n: LocalNote) => boolean, views?: readonly View[]): number {
  const version = useSyncExternalStore(
    active ? attachmentChanges.subscribe : NOOP_SUBSCRIBE,
    active ? revision : ZERO_SNAPSHOT,
    active ? revision : ZERO_SNAPSHOT,
  );
  const files = active ? (engine?.cacheVersion() ?? 0) : 0;
  useEffect(() => {
    if (!active) return;
    let current = true;
    void loadAttachmentSearch().then(async (m) => {
      if (!current || !attachmentIndexOn()) return;
      readWanted = false;
      await m.indexLocalPdfs(sources, isGated);
    }).catch(() => undefined);
    return () => { current = false; };
  }, [active, sources, isGated, files, views]);
  return version;
}

/**
 * The list with the notes whose files hold the words added after the word
 * matches, from the same pool, while the switch is on. Its reply lands once
 * the index has read the sealed cache; a wipe or switch-off draws it again.
 */
export function useAttachmentMerge(
  query: string,
  pool: readonly LocalNote[],
  lexical: LocalNote[],
  sources: readonly LocalNote[],
  gatedIdsKey: string,
  folderPaths: ReadonlyMap<string, string>,
  protectedViews: readonly View[],
  on: boolean,
): LocalNote[] {
  const enabled = useAttachmentIndexOn();
  const asked = useSyncExternalStore(attachmentChanges.subscribe, wanted, wanted);
  useLayoutEffect(() => {
    attachmentGate.views = protectedViews;
    return () => {
      attachmentGate.views = null;
      engine?.clearAttachmentTextMemory();
    };
  }, [protectedViews]);
  // A synced protection flag can change during an open PIN window.
  const protectedIds = useMemo(
    () => enabled ? sources.filter((n) => n.pinProtected === 1).map((n) => n.id).join(' ') : '',
    [sources, enabled],
  );
  useLayoutEffect(() => engine?.syncAttachmentGate(gatedIdsKey, protectedIds), [gatedIdsKey, protectedIds, protectedViews]);
  const isGated = useMemo(() => {
    const shut = new Set(gatedIdsKey.split(' '));
    return (n: LocalNote) => shut.has(n.id);
  }, [gatedIdsKey]);
  useFileText(enabled && ((on && !!query.trim()) || asked), sources, isGated, protectedViews);
  return (enabled && attachmentGate.views === protectedViews && engine?.mergedFor(lexical, query, pool, gatedIdsKey, on, folderPaths)) || lexical;
}
