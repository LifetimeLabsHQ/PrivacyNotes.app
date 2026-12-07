import { useMemo, useState, useEffect } from 'react';
import { editedAtOf, deriveDisplayTitle } from '../notesViewUtils';
import { folderPathLabels } from '../folders';
import { inSection } from '../sectionLock';
import { normalizeTag } from '../notesRepo';
import { compareTagNames } from '../tagOrder';
import { readClipPictures, CLIP_PICTURES_EVENT } from '../clipMessages';
import { publishShareCatalog } from '../useShareInbox';
import type { LocalNote } from '../db';
import type { useSettingsState } from './useShellState';

/**
 * What the phone share sheet may offer (task lists, folders, tags), published only while App Lock is off.
 * Moved out of NotesView.tsx as one unbroken run of statements; NotesView calls it where the run was, so hook and effect order hold.
 */
export function useShareCatalog(args: {
  settingsBag: ReturnType<typeof useSettingsState>;
  allNotes: LocalNote[];
  foldersUnlocked: boolean;
  firstSyncDone: boolean;
}) {
  const { settingsBag, allNotes, foldersUnlocked, firstSyncDone } = args;
  const { protectedViews, userSettings } = settingsBag;
  // Organizer options shared by the Android share modal and mirrored to the
  // iOS share extension while App Lock is off (non-PIN items only).
  const shareTaskListOptions = useMemo(() => {
    const tasksProtected = protectedViews.includes('tasks');
    const out: { id: string; title: string }[] = [];
    if (tasksProtected) return out;
    const candidates = allNotes
      .filter(
        (n) =>
          n.deleted === 0 &&
          n.trashed === 0 &&
          n.archived !== 1 &&
          n.type === 'task' &&
          n.locked !== 1 &&
          n.pinProtected !== 1,
      )
      .slice()
      .sort((a, b) => editedAtOf(b).localeCompare(editedAtOf(a)));
    for (const n of candidates) {
      out.push({ id: n.id, title: deriveDisplayTitle(n) });
      if (out.length >= 100) break;
    }
    return out;
  }, [allNotes, protectedViews]);

  const shareFolderOptions = useMemo(() => {
    if (!foldersUnlocked) return [];
    const labels = folderPathLabels(userSettings.folders);
    return [...labels.entries()]
      .map(([id, name]) => ({ id, name }))
      .sort((a, b) => a.name.localeCompare(b.name))
      .slice(0, 150);
  }, [foldersUnlocked, userSettings.folders]);

  const shareCatalogTags = useMemo(() => {
    const counts = new Map<string, number>();
    for (const n of allNotes) {
      if (n.deleted !== 0 || n.trashed !== 0 || n.archived === 1 || n.type === 'template') continue;
      if (n.pinProtected === 1 || inSection(n, protectedViews)) continue;
      for (const raw of n.tags ?? []) {
        const tag = normalizeTag(raw);
        if (tag) counts.set(tag, (counts.get(tag) ?? 0) + 1);
      }
    }
    return [...counts.entries()]
      .sort((a, b) => b[1] - a[1] || compareTagNames(a[0], b[0]))
      .slice(0, 100)
      .map(([tag]) => tag);
  }, [allNotes, protectedViews]);

  const [clipPicturesPref, setClipPicturesPref] = useState(readClipPictures);
  useEffect(() => {
    const sync = () => setClipPicturesPref(readClipPictures());
    window.addEventListener(CLIP_PICTURES_EVENT, sync);
    return () => window.removeEventListener(CLIP_PICTURES_EVENT, sync);
  }, []);

  // Mirror non-PIN organizer metadata to the iOS share extension while App Lock
  // is off. When App Lock is on, clear the catalog immediately so no vault
  // titles or tags sit readable in the app group container.
  useEffect(() => {
    if (!firstSyncDone) return;
    if (userSettings.appLockEnabled) {
      publishShareCatalog(null);
      return;
    }
    const notesProtected = protectedViews.includes('all');
    publishShareCatalog({
      foldersUnlocked: foldersUnlocked && !notesProtected,
      taskLists: shareTaskListOptions,
      folders: notesProtected ? [] : shareFolderOptions,
      tags: shareCatalogTags,
      clipPictures: clipPicturesPref,
    });
  }, [
    firstSyncDone,
    userSettings.appLockEnabled,
    protectedViews,
    foldersUnlocked,
    shareTaskListOptions,
    shareFolderOptions,
    shareCatalogTags,
    clipPicturesPref,
  ]);
  return { shareTaskListOptions, shareFolderOptions };
}
