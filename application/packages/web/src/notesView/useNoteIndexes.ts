import { isStandaloneType } from '../tasks/standaloneType';
import { useCallback, useDeferredValue, useMemo, useState, useEffect, useLayoutEffect, useRef } from 'react';
import { buildLinkIndexWithResolver, buildFileUses, type LinkResolverSnapshot } from '../connectionsIndex';
import { noteLinkName, hasStructuredBody, NO_NOTES } from '../notesViewUtils';
import { canvasLinkText } from '../canvas/doc';
import { formNotesText } from '../vaultBody';
import { isRelatedSource, RELATED_INDEX } from '../relatedLoader';
import { useIndexSync } from '../searchIndexSync';
import { useMeaningState, restorePlugins, pluginsShown, MEANING_INDEX } from '../onDeviceAi';
import { useJobs, stopJobsForNote, stopAllJobs } from '../plugins/jobs';
import { usePluginRequest, closePluginSheet } from '../plugins/pluginDoors';
import { runLockWipes } from '../lockWipe';
import { hasPin, shouldPromptForPin } from '../pin';
import { isViewShut } from '../useShutViews';
import { credentialKey } from '../demo';
import type { LocalNote } from '../db';
import type { View } from '../views';
import type { Authed } from './shellTypes';
import type { useShellState, useSettingsState } from './useShellState';

// O(1) live gate fingerprint over PIN expiry, protected sections, and per-note
// relock storage so ConnectionsPill detects expiry between NotesView renders.
function readLiveGateState(protectedViews: readonly View[], pinTimeoutMinutes: number): string {
  const pinOpen = hasPin() && !shouldPromptForPin(pinTimeoutMinutes);
  let shutMask = '';
  for (let i = 0; i < protectedViews.length; i++) {
    const view = protectedViews[i]!;
    if (isViewShut(view, pinTimeoutMinutes)) {
      shutMask = shutMask ? `${shutMask},${view}` : view;
    }
  }
  let relocked = '';
  try {
    relocked = sessionStorage.getItem(credentialKey('privacynotes.relockedNotes')) ?? '';
  } catch {
    relocked = '\0err';
  }
  return `${pinOpen ? '1' : '0'}|${shutMask}|${relocked}`;
}

function scanLockedIds(source: readonly LocalNote[], check: (n: LocalNote) => boolean): string {
  if (source.length === 0) return '';
  const locked: string[] = [];
  for (let i = 0; i < source.length; i++) {
    const n = source[i]!;
    if (check(n)) locked.push(n.id);
  }
  return locked.join(' ');
}

/**
 * The indexes built from the notes: note-links and file uses, related notes, the meaning index, and the plugin
 * jobs that stop with their note.
 * Moved out of NotesView.tsx as one unbroken run of statements; NotesView calls it where the run was, so hook and effect order hold.
 */
export function useNoteIndexes(args: {
  shell: ReturnType<typeof useShellState>;
  settingsBag: ReturnType<typeof useSettingsState>;
  isNoteLocked: (n: LocalNote) => boolean;
  gatedIdsKey: string;
  auth: Authed;
}) {
  const { shell, settingsBag, isNoteLocked, gatedIdsKey, auth } = args;
  const { selectedId, showGraph, pinUnlockVersion } = shell;
  const { notes, userSettings, shutViews, protectedViews } = settingsBag;
  // Which items link to which, for the Connections panel, and which notes use
  // each file item, for Files and the file's panel. One build for both.
  // A locked note answers to its gated name, so the locked set keys the memo.
  // Deferred: the scan reads every body, and a save must not wait for it.
  const deferredLinkNotes = useDeferredValue(notes);
  const { liveLinkNotes, pinProtectedLinkNotes, hasNonPinGated } = useMemo(() => {
    const gated = gatedIdsKey ? new Set(gatedIdsKey.split(' ')) : null;
    const live: LocalNote[] = [];
    const pinProtected: LocalNote[] = [];
    let nonPinGated = false;
    for (let i = 0; i < deferredLinkNotes.length; i++) {
      const n = deferredLinkNotes[i]!;
      if (n.trashed || n.type === 'template') continue;
      if (isStandaloneType(n.type) && !(n.type === 'taskItem' && !n.archived && n.trackers?.taskState === 'open' && !gated?.has(n.id))) continue;
      live.push(n);
      if (n.pinProtected === 1) pinProtected.push(n);
      else if (gated?.has(n.id)) nonPinGated = true;
    }
    return { liveLinkNotes: live, pinProtectedLinkNotes: pinProtected, hasNonPinGated: nonPinGated };
  }, [deferredLinkNotes, gatedIdsKey]);
  const deferredTemplateNotes = useMemo(() => deferredLinkNotes.filter((n) => n.trashed === 0 && n.type === 'template'), [deferredLinkNotes]);
  // Live gate snapshot for liveLinkNotes: never defers a relock or section shut,
  // and fails closed to a full scan when protectedViews or timeout is absent.
  const lockCheckRef = useRef(isNoteLocked);
  lockCheckRef.current = isNoteLocked;
  const pinTimeoutMinutes = userSettings?.pinTimeoutMinutes;
  const hasRealPinConfig = Array.isArray(protectedViews) && typeof pinTimeoutMinutes === 'number';
  const canScanPinOnly = hasRealPinConfig && shutViews.size === 0 && protectedViews.length === 0 && !hasNonPinGated;
  const liveGateState = hasRealPinConfig && (!canScanPinOnly || pinProtectedLinkNotes.length > 0)
    ? readLiveGateState(protectedViews, pinTimeoutMinutes)
    : null;
  const memoLinkGatedKey = useMemo(() => {
    void gatedIdsKey;
    void shutViews;
    void protectedViews;
    void pinTimeoutMinutes;
    void pinUnlockVersion;
    void liveGateState;
    if (!hasRealPinConfig) return '';
    return scanLockedIds(canScanPinOnly ? pinProtectedLinkNotes : liveLinkNotes, lockCheckRef.current);
  }, [liveLinkNotes, pinProtectedLinkNotes, hasRealPinConfig, canScanPinOnly, gatedIdsKey, shutViews, protectedViews, pinTimeoutMinutes, pinUnlockVersion, liveGateState]);
  const linkGatedKey = hasRealPinConfig ? memoLinkGatedKey : scanLockedIds(liveLinkNotes, isNoteLocked);
  // Store the latest resolver in one ref instead of returning it from useMemo,
  // so React's current/alternate fibers never retain two 200k title maps at once.
  const linkResolverRef = useRef<LinkResolverSnapshot<LocalNote> | null>(null);
  const getLinkResolver = useCallback(() => linkResolverRef.current, []);
  const gateSnapshot = {
    items: liveLinkNotes as readonly LocalNote[],
    pinProtected: pinProtectedLinkNotes as readonly LocalNote[],
    hasRealPinConfig,
    canScanPinOnly,
    protectedViews: (hasRealPinConfig ? protectedViews : []) as readonly View[],
    pinTimeoutMinutes: hasRealPinConfig ? pinTimeoutMinutes : 0,
    liveState: liveGateState,
    gatedKey: linkGatedKey,
  };
  const gateSnapshotRef = useRef(gateSnapshot);
  gateSnapshotRef.current = gateSnapshot;
  const getLinkGatedKey = useCallback(
    (items: readonly LocalNote[], check?: (n: LocalNote) => boolean): string => {
      const snap = gateSnapshotRef.current;
      if (items !== snap.items || (check && check !== lockCheckRef.current) || !snap.hasRealPinConfig) {
        return scanLockedIds(items, check ?? lockCheckRef.current);
      }
      if (snap.canScanPinOnly && snap.pinProtected.length === 0) return '';
      const nowState = readLiveGateState(snap.protectedViews, snap.pinTimeoutMinutes);
      if (nowState === snap.liveState) return snap.gatedKey;
      const recomputed = scanLockedIds(snap.canScanPinOnly ? snap.pinProtected : snap.items, lockCheckRef.current);
      snap.liveState = nowState;
      snap.gatedKey = recomputed;
      if (linkResolverRef.current && linkResolverRef.current.gatedKey !== recomputed) {
        linkResolverRef.current = null;
      }
      return recomputed;
    },
    [],
  );
  useEffect(() => {
    const dropResolver = () => { linkResolverRef.current = null; };
    window.addEventListener('pn-pin-relock', dropResolver);
    window.addEventListener('pn-security-clear', dropResolver);
    return () => {
      window.removeEventListener('pn-pin-relock', dropResolver);
      window.removeEventListener('pn-security-clear', dropResolver);
    };
  }, []);
  const linkIndex = useMemo(() => {
    linkResolverRef.current = null;
    const { index, resolver } = buildLinkIndexWithResolver(liveLinkNotes, {
      nameOf: (n) => noteLinkName(n, isNoteLocked(n)),
      // A contact, login, or canvas (mind map links & spatial note embeds) links from its content.
      isSource: (n) => !hasStructuredBody(n.type) || n.type === 'canvas' || n.body.includes('[['),
      textOf: (n) => (n.type === 'canvas' ? canvasLinkText(n.body) : hasStructuredBody(n.type) ? formNotesText(n) : n.body),
    });
    linkResolverRef.current = resolver
      ? { items: liveLinkNotes, gatedKey: linkGatedKey, nameScheme: 'noteLinkName', resolver }
      : null;
    return index;
    // eslint-disable-next-line react-hooks/exhaustive-deps -- isNoteLocked changes identity every render; linkGatedKey carries what it reads.
  }, [liveLinkNotes, linkGatedKey]);
  const fileUses = useMemo(() => buildFileUses(liveLinkNotes, linkIndex, deferredTemplateNotes), [liveLinkNotes, linkIndex, deferredTemplateNotes]);

  // The related notes of the Connections panel follow the same state, from
  // the notes that may be listed there: live markdown notes, never one behind
  // a PIN. The index starts with the first note opened, so a session that
  // opens none never pays for it.
  const [relatedArmed, setRelatedArmed] = useState(false);
  useEffect(() => {
    if (selectedId || showGraph) setRelatedArmed(true);
  }, [selectedId, showGraph]);
  const relatedInput = useMemo(() => {
    if (!relatedArmed || !userSettings.linkSuggestions) return NO_NOTES;
    const gated = new Set(gatedIdsKey.split(' '));
    return notes.filter((n) => isRelatedSource(n) && !gated.has(n.id));
  }, [notes, gatedIdsKey, relatedArmed, userSettings.linkSuggestions]);
  const deferredRelatedInput = useDeferredValue(relatedInput);
  const relatedWordsVersion = useIndexSync(deferredRelatedInput, RELATED_INDEX);
  // The meaning index (part 2, Smart connections): the same notes,
  // once the user turned the on-device model on for this device.
  const meaningOn = useMeaningState().status === 'on';
  // A plugin job stops, its result with it, when its note is deleted, locked
  // or PIN-guarded, and when this view closes (sign-out). A job without
  // an owner cannot establish that its source is outside a closed gate.
  const pluginJobs = useJobs();
  const sectionShut = shutViews.size > 0;
  const pluginRequest = usePluginRequest();
  // Remove noise clears its request before the module and model are ready.
  // The delayed start needs the current gate even after sign-out (pluginSheetLock.test.ts).
  const cleanupGate = useRef<((id: string) => boolean) | null>(null);
  useLayoutEffect(() => {
    cleanupGate.current = (id) => {
      if (!id) return !gatedIdsKey && !sectionShut;
      const note = notes.find((n) => n.id === id);
      return !!note && !note.deleted && !note.trashed && !isNoteLocked(note);
    };
    return () => { cleanupGate.current = null; };
  }, [notes, isNoteLocked, gatedIdsKey, sectionShut]);
  const canStartCleanup = (id: string) => cleanupGate.current?.(id) ?? false;
  useEffect(() => {
    if (!pluginJobs.length && !pluginRequest) return;
    const gated = new Set(gatedIdsKey.split(' '));
    const live = new Map(notes.map((n) => [n.id, n]));
    const unavailable = (id: string) => {
      if (!id) return !!gatedIdsKey || sectionShut;
      const n = live.get(id);
      return !n || n.deleted || n.trashed || gated.has(id);
    };
    if (pluginRequest && unavailable(pluginRequest.noteId || selectedId || '')) closePluginSheet();
    for (const job of pluginJobs) if (unavailable(job.noteId)) stopJobsForNote(job.noteId);
  }, [pluginJobs, pluginRequest, selectedId, notes, gatedIdsKey, sectionShut]);
  useEffect(() => () => {
    stopAllJobs();
    closePluginSheet();
  }, []);
  // Clear session-only search caches when the notes view unmounts.
  useEffect(() => () => {
    linkResolverRef.current = null;
    runLockWipes();
  }, []);
  useEffect(() => restorePlugins(auth.isPro), [auth.isPro]);
  // With Settings > Plugins, the meaning index is fed whenever Smart
  // connections is on, from boot, so Find duplicates and the tag and folder
  // suggestions work with Suggested connections off and before a note opens.
  const pluginsFeed = pluginsShown();
  const meaningInput = useMemo(() => {
    if (!pluginsFeed || !meaningOn) return NO_NOTES;
    const gated = new Set(gatedIdsKey.split(' '));
    return notes.filter((n) => isRelatedSource(n) && !gated.has(n.id));
  }, [pluginsFeed, meaningOn, notes, gatedIdsKey]);
  const deferredMeaningInput = useDeferredValue(meaningInput);
  const meaningVersion = useIndexSync(pluginsFeed ? deferredMeaningInput : meaningOn ? deferredRelatedInput : NO_NOTES, MEANING_INDEX);
  // Both counters only grow, so their sum bumps whenever either index changes.
  const relatedIndexVersion = relatedWordsVersion + meaningVersion;
  return { liveLinkNotes, linkIndex, getLinkGatedKey, getLinkResolver, fileUses, pluginRequest, canStartCleanup, relatedIndexVersion };
}
