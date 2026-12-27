import { isSpaceId } from '../spaceIds';
import { matchesShareTask, type ShareTaskOption } from '../tasks/shareTask';
import type { useSpacesState } from './useSpacesState';
import type { TFunction } from 'i18next';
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

// Publish the phone share sheet choices only while App Lock is off.
export function useShareCatalog(props: Pick<ReturnType<typeof useSpacesState>,
  'storedSpaces' | 'spacesOn' | 'liveSpaces' | 'activeSpace' | 'spaceName' | 'liveIds'
> & Pick<ReturnType<typeof useSettingsState>, 'protectedViews' | 'userSettings'> & {
  t: TFunction<'notes'>;
  allNotes: LocalNote[];
  foldersUnlocked: boolean;
  firstSyncDone: boolean;
}) {
  const { allNotes, foldersUnlocked, firstSyncDone, t, storedSpaces, spacesOn, liveSpaces, activeSpace,
    spaceName, liveIds, protectedViews, userSettings } = props;
  // Organizer options shared by the Android share modal and mirrored to the
  // iOS share extension while App Lock is off (non-PIN items only).
  const shareTaskListOptions = useMemo(() => {
    const out: ShareTaskOption[] = [];
    if (protectedViews.includes('tasks')) return out;
    const allowed = (id: typeof activeSpace) => spacesOn ? liveIds.has(id) : id === 'personal';
    for (const space of liveSpaces) {
      if (!allowed(space.id)) continue;
      const entry = { title: [t('shell:standalone.inbox'), space.name].join(' · '),
        taskDestination: { kind: 'inbox' as const, spaceId: space.id } };
      if (space.id === activeSpace) out.unshift(entry);
      else out.push(entry);
    }
    const candidates = allNotes.filter(n => !n.deleted && !n.trashed && !n.archived &&
      (n.type === 'task' || n.type === 'taskGroup') && !n.locked && !n.pinProtected)
      .sort((a, b) => editedAtOf(b).localeCompare(editedAtOf(a)));
    for (const n of candidates) {
      const list = n.type === 'taskGroup';
      const spaceId = list ? n.trackers?.taskSpace : (n.folderId ? storedSpaces.get(n.folderId) : 'personal');
      if (!isSpaceId(spaceId) || !allowed(spaceId)) continue;
      const taskDestination = { kind: list ? 'list' as const : 'document' as const, spaceId, id: n.id };
      if (!matchesShareTask(n, taskDestination, id => storedSpaces.get(id))) continue;
      const kind = list ? t('footerStats.lists', { count: 1 }) : t('shell:standalone.legacy');
      out.push({ title: [deriveDisplayTitle(n), kind, spaceName(spaceId)].join(' · '), taskDestination });
      if (out.length >= 100) break;
    }
    return out;
  }, [allNotes, protectedViews, activeSpace, liveIds, liveSpaces, spacesOn, spaceName, storedSpaces, t]);

  const shareFolderOptions = useMemo(() => {
    if (!foldersUnlocked || protectedViews.includes('all')) return [];
    const labels = folderPathLabels(userSettings.folders);
    return [...labels.entries()]
      .map(([id, name]) => ({ id, name, spaceId: storedSpaces.get(id) }))
      .sort((a, b) => a.name.localeCompare(b.name))
      .slice(0, 150);
  }, [foldersUnlocked, userSettings.folders, storedSpaces, protectedViews]);

  const shareCatalogTags = useMemo(() => {
    const platform = typeof __PN_BUILD_PLATFORM__ === 'string' ? __PN_BUILD_PLATFORM__ : '';
    if (platform !== 'ios' && platform !== 'android') return [];
    const counts = new Map<string, number>();
    for (const n of allNotes) {
      if (n.deleted !== 0 || n.trashed !== 0 || n.archived === 1 || n.type === 'template') continue;
      if (n.locked === 1 || n.pinProtected === 1 || inSection(n, protectedViews)) continue;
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
    if (userSettings.appLockEnabled) {
      void publishShareCatalog(null);
      return;
    }
    if (!firstSyncDone) return;
    const notesProtected = protectedViews.includes('all');
    void publishShareCatalog({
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
