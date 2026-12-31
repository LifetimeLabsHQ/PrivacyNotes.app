import { FolderPicker } from '../FolderPicker';
import { SpaceGlyph } from '../SpaceSwitch';
import { foldersIn, type SpaceId } from '../spaces';
import { countSelectedTags, TagPicker } from '../TagPicker';
import { ConfirmModal } from '../ConfirmModal';
import { formatDay } from '../intlFormat';
import { Trans } from 'react-i18next';
import { PILLAR_GLYPHS, BoxArrowDown, Copy } from '../icons';
import { keyText } from '../shortcutMatch';
import { Kbd, Checkbox } from '../ui';
import { ReadOnlySkipNotice } from '../readOnlyNotice';
import { deleteCheckedTasksInNote } from '../tasks';
import type { UserSettings } from '../userSettings';
import type { View } from '../views';
import type { useFolderActions } from './useFolderActions';
import type { TFunction } from 'i18next';
import type { LocalNote } from '../db';
import type { TagCounts } from '../sidebarScope';
import type { Dispatch, SetStateAction } from 'react';
import type { useCalendarMenus } from './useCalendarMenus';
import type { useTagActions } from './useTagActions';
import { personaLoginList, personaTrashAsk, personaTrashLines } from '../personaLinks';
import { activeLocale } from '../i18n';
import type { useSpacesState } from './useSpacesState';
import type { useSettingsDoors } from './useSettingsDoors';

/**
 * The folder picker.
 */
export function renderFolderPicker(args: {
  spacesBag: ReturnType<typeof useSpacesState>;
  settingsDoors: ReturnType<typeof useSettingsDoors>;
  folderPicker: ReturnType<typeof useFolderActions>['folderPicker'];
  userSettings: UserSettings;
  spaceMoveLabel: (to: SpaceId) => string;
  allSpacesFolderCounts: Map<string, number>;
  folderCounts: Map<string, number>;
  setFolderPicker: ReturnType<typeof useFolderActions>['setFolderPicker'];
  handleMoveNotesToFolder: ReturnType<typeof useFolderActions>['handleMoveNotesToFolder'];
  flashToast: (message: string) => void;
  t: TFunction<"notes", undefined>;
  handleMoveFolder: (id: string, newParentId: string | null) => void;
  handleCreateFolder: (name: string, parentId: string | null, space?: SpaceId) => string | null;
  handleRenameFolder: (id: string, name: string) => void;
  handleReorderFolders: (id: string, parentId: string | null, orderedIds: string[]) => void;
}) {
  const {
    spacesBag, settingsDoors, folderPicker, userSettings, spaceMoveLabel, allSpacesFolderCounts, folderCounts, setFolderPicker,
    handleMoveNotesToFolder, flashToast, t, handleMoveFolder, handleCreateFolder, handleRenameFolder, handleReorderFolders,
  } = args;
  const { spaceFolderList, spacesOn, liveSpaces, spaceOfFolder, spaceName } = spacesBag;
  const { folderSortField, folderSortDir, setFolderSortField } = settingsDoors;
  return folderPicker && (
    <FolderPicker
      // Re-parenting stays inside the open space; a folder changes space
      // through its own menu item. Filing a note may cross spaces.
      folders={folderPicker.mode === 'folder' ? spaceFolderList : userSettings.folders}
      sections={spacesOn && folderPicker.mode === 'note' ? liveSpaces.map((s) => ({
        key: s.id,
        label: s.name,
        icon: <SpaceGlyph space={s.id} />,
        folders: foldersIn(userSettings.folders, spaceOfFolder, s.id),
        unfiled: s.id === 'personal' || folderPicker.onlyTasks,
      })).filter((sec) => !folderPicker.space || sec.key === folderPicker.space) : undefined}
      title={folderPicker.mode === 'note' && folderPicker.space ? spaceMoveLabel(folderPicker.space) : undefined}
      mode={folderPicker.mode}
      currentSpace={folderPicker.currentSpace}
      currentFolderId={folderPicker.mode === 'note' ? folderPicker.currentFolderId : undefined}
      movingFolderId={folderPicker.mode === 'folder' ? folderPicker.folderId : undefined}
      counts={spacesOn ? allSpacesFolderCounts : folderCounts}
      sortField={folderSortField}
      sortDir={folderSortDir}
      onPick={(target, space) => {
        const p = folderPicker;
        setFolderPicker(null);
        if (p.mode === 'note') {
          void handleMoveNotesToFolder(p.noteIds, target, space).then(saved => {
            if (saved && p.space) flashToast(t('shell:spaces.itemMovedToSpace', { space: spaceName(p.space) }));
          });
        } else handleMoveFolder(p.folderId, target);
      }}
      onCreateFolder={(name, parentId) => handleCreateFolder(name, parentId, folderPicker.mode === 'note' ? folderPicker.space : undefined)}
      onRenameFolder={handleRenameFolder}
      onReorderFolders={(id, parentId, orderedIds) => {
        handleReorderFolders(id, parentId, orderedIds);
        // The drop only survives if this device stops overruling it.
        setFolderSortField('custom');
      }}
      onClose={() => setFolderPicker(null)}
    />
  );
}

/**
 * The bulk tag picker.
 */
export function renderTagPicker(args: {
  tagPickerFor: string[] | null;
  notes: LocalNote[];
  isNoteLocked: (n: LocalNote) => boolean;
  tagCounts: TagCounts;
  setTagPickerFor: Dispatch<SetStateAction<string[] | null>>;
  applyTagTo: (ids: string[], tag: string, showToast?: boolean) => void;
  removeTagFrom: (ids: string[], tag: string, showToast?: boolean) => void;
}) {
  const { tagPickerFor, notes, isNoteLocked, tagCounts, setTagPickerFor, applyTagTo, removeTagFrom } = args;
  return tagPickerFor && (() => {
    const idSet = new Set(tagPickerFor);
    const picked = notes.filter((n) => idSet.has(n.id));
    const multi = picked.length > 1;
    const selectedTagCounts = countSelectedTags(picked, isNoteLocked);
    const ids = picked.map((n) => n.id);
    return (
      <TagPicker
        allTags={tagCounts.tags}
        selectedCount={picked.length}
        selectedTagCounts={selectedTagCounts}
        onSelect={(tag) => {
          if (!multi) setTagPickerFor(null);
          applyTagTo(ids, tag, !multi);
        }}
        onRemove={(tag) => {
          if (!multi) setTagPickerFor(null);
          removeTagFrom(ids, tag, !multi);
        }}
        onClose={() => setTagPickerFor(null)}
      />
    );
  })();
}

/**
 * The Calendar question dialog.
 */
export function renderCalendarQuestion(args: {
  calendarActions: ReturnType<typeof useCalendarMenus>['calendarActions'];
  t: TFunction<"notes", undefined>;
}) {
  const { calendarActions, t } = args;
  return calendarActions.question && (() => {
    const q = calendarActions.question;
    const del = q.kind === 'delete';
    return (
      <ConfirmModal
        // Above the item's "..." menu, where the Schedule view asks it.
        layer="z-[60]"
        title={t(del ? 'shell:repeat.deleteTitle' : 'shell:repeat.changeTitle')}
        confirmLabel=""
        variant={del ? 'danger' : 'info'}
        onConfirm={() => {}}
        onClose={calendarActions.dismissQuestion}
        choices={[
          { label: t('shell:repeat.thisOccurrence'), onSelect: () => q.answer('this') },
          ...(q.allowFollowing === false ? [] : [
            { label: t('shell:repeat.thisAndFollowing'), onSelect: () => q.answer('following') },
          ]),
          ...(q.allowAll === false ? [] : [
            { label: t('shell:repeat.allOccurrences'), onSelect: () => q.answer('all') },
          ]),
        ]}
      >
        <span dir="auto" className="font-medium text-pn">{q.title || t('common:state.untitled')}</span>
        <span className="block mt-1">{formatDay(q.day, 'weekdayDate')}</span>
      </ConfirmModal>
    );
  })();
}

/**
 * The bulk trash notice when nothing can be trashed.
 */
export function renderBulkTrashEmpty(args: {
  bulkTrashPending: { ids: string[]; skipped: number; } | null;
  t: TFunction<"notes", undefined>;
  dismissBulkTrash: () => void;
}) {
  const { bulkTrashPending, t, dismissBulkTrash } = args;
  return bulkTrashPending && bulkTrashPending.ids.length === 0 && (
    <ConfirmModal
      title={t('notes:noteRow.readOnly')}
      confirmLabel={t('bulkTrash.readOnlyAcknowledge')}
      cancelLabel={null}
      variant="warning"
      onConfirm={dismissBulkTrash}
      onClose={dismissBulkTrash}
    >
      <Trans
        i18nKey="notes:bulkTrash.readOnlyBlocked"
        count={bulkTrashPending.skipped}
        values={{ count: bulkTrashPending.skipped }}
        components={{ highlight: <span className="font-medium text-pn" /> }}
      />
    </ConfirmModal>
  );
}

/**
 * The bulk trash confirm.
 */
function bulkTrashAsk(personas: readonly unknown[], pending: { checked?: boolean }) {
  return personaTrashAsk(personas.length > 0 || !!pending.checked);
}

export function renderBulkTrash(args: {
  view: View;
  bulkTrashPending: { ids: string[]; skipped: number; hidden?: number; checked?: boolean; } | null;
  t: TFunction<"notes", undefined>;
  setSkipTrashConfirm: Dispatch<SetStateAction<boolean>>;
  executeBulkDeleteForever: () => Promise<void>;
  skipTrashConfirm: boolean;
  mutateSettings: (updater: (prev: UserSettings) => UserSettings) => void;
  executeBulkTrash: () => Promise<void>;
  dismissBulkTrash: () => void;
  /** The personas among the items that logins use: a line each. */
  personaLines: { id: string; name: string; logins: number; gatedLogins: number; gated: boolean; titles: string[]; more: number }[];
}) {
  const {
    view, bulkTrashPending, t, setSkipTrashConfirm, executeBulkDeleteForever, skipTrashConfirm, mutateSettings, executeBulkTrash,
    dismissBulkTrash, personaLines,
  } = args;
  return bulkTrashPending && bulkTrashPending.ids.length > 0 && (
    <ConfirmModal
      title={t('common:actions.delete')}
      confirmLabel={t('bulkTrash.confirm')}
      variant="warning"
      confirmIcon={PILLAR_GLYPHS.trash}
      titleIcon={PILLAR_GLYPHS.trash}
      enterConfirms={bulkTrashAsk(personaLines, bulkTrashPending).enterConfirms}
      focusCancel={!bulkTrashAsk(personaLines, bulkTrashPending).enterConfirms}
      extra={{
        label: t('shell:contextMenu.deleteForever'),
        // "Don't ask again" is about the Trash step, so this answer
        // leaves the setting as it is.
        onSelect: () => { setSkipTrashConfirm(false); void executeBulkDeleteForever(); },
      }}
      footnote={bulkTrashAsk(personaLines, bulkTrashPending).keyHint && (
        <Trans
          i18nKey="notes:bulkTrash.keys"
          values={{ trash: keyText('moveToTrash'), ask: keyText('deleteAsk') }}
          // The key caps the footer's New button draws.
          components={{ kbd: <Kbd>{null}</Kbd> }}
        />
      )}
      onConfirm={() => {
        // "Don't ask again" turns the question off on every device; the
        // Editor settings turn it back on.
        if (skipTrashConfirm && bulkTrashAsk(personaLines, bulkTrashPending).dontAskAgain) mutateSettings((prev) => ({ ...prev, confirmTrash: false }));
        setSkipTrashConfirm(false);
        void executeBulkTrash();
      }}
      onClose={() => { setSkipTrashConfirm(false); dismissBulkTrash(); }}
    >
      <Trans
        i18nKey={bulkTrashPending.checked ? 'notes:bulkTrash.checked' : 'notes:bulkTrash.body'}
        count={bulkTrashPending.ids.length}
        values={{ count: bulkTrashPending.ids.length }}
        components={{ highlight: <span className="font-medium text-pn" /> }}
      />
      {view === 'files' && <p className="mt-3">{t('bulkTrash.fromFiles', { count: bulkTrashPending.ids.length })}</p>}
      {!!bulkTrashPending.hidden && <p className="mt-3">{t('bulkTrash.hidden', { count: bulkTrashPending.hidden })}</p>}
      <ReadOnlySkipNotice count={bulkTrashPending.skipped} />
      {personaLines.map((p) => (
        <p key={p.id} className="mt-3">
          {personaTrashLines(p, (titles, more, users, sites) => personaLoginList(t, titles, more, activeLocale(), users, sites)).map((l) => t(l.key, l.opts)).join(' ')}
        </p>
      ))}
      {bulkTrashAsk(personaLines, bulkTrashPending).dontAskAgain && <Checkbox
        label={t('bulkTrash.dontAskAgain')}
        checked={skipTrashConfirm}
        onChange={(e) => setSkipTrashConfirm(e.target.checked)}
        // The window's body text, not the darker label of a settings row.
        className="mt-4 !text-pn-muted"
      />}
    </ConfirmModal>
  );
}

/**
 * The archive confirm.
 */
export function renderArchiveConfirm(args: {
  archivePending: { count: number; run: () => Promise<void>; } | null;
  t: TFunction<"notes", undefined>;
  skipArchiveConfirm: boolean;
  mutateSettings: (updater: (prev: UserSettings) => UserSettings) => void;
  setSkipArchiveConfirm: Dispatch<SetStateAction<boolean>>;
  setArchivePending: Dispatch<SetStateAction<{ count: number; run: () => Promise<void>; } | null>>;
}) {
  const { archivePending, t, skipArchiveConfirm, mutateSettings, setSkipArchiveConfirm, setArchivePending } = args;
  return archivePending && (
    <ConfirmModal
      title={t('shell:contextMenu.archive')}
      confirmLabel={t('shell:contextMenu.archive')}
      variant="info"
      confirmIcon={BoxArrowDown}
      titleIcon={BoxArrowDown}
      enterConfirms
      onConfirm={() => {
        // "Don't ask again" turns the question off on every device; the
        // Editor settings turn it back on.
        if (skipArchiveConfirm) mutateSettings((prev) => ({ ...prev, confirmArchive: false }));
        setSkipArchiveConfirm(false);
        void archivePending.run();
      }}
      onClose={() => { setSkipArchiveConfirm(false); setArchivePending(null); }}
    >
      <Trans
        i18nKey="notes:archiveConfirm.body"
        count={archivePending.count}
        values={{ count: archivePending.count }}
        components={{ highlight: <span className="font-medium text-pn" /> }}
      />
      <Checkbox
        label={t('bulkTrash.dontAskAgain')}
        checked={skipArchiveConfirm}
        onChange={(e) => setSkipArchiveConfirm(e.target.checked)}
        className="mt-4 !text-pn-muted"
      />
    </ConfirmModal>
  );
}

/**
 * The duplicate confirm.
 */
export function renderDuplicateConfirm(args: {
  duplicatePending: string[] | null;
  t: TFunction<"notes", undefined>;
  setDuplicatePending: Dispatch<SetStateAction<string[] | null>>;
  handleBulkDuplicate: (ids: string[]) => Promise<void>;
}) {
  const { duplicatePending, t, setDuplicatePending, handleBulkDuplicate } = args;
  return duplicatePending !== null && (
    <ConfirmModal
      title={t('shell:contextMenu.duplicate')}
      confirmLabel={t('shell:contextMenu.duplicate')}
      variant="info"
      confirmIcon={Copy}
      titleIcon={Copy}
      enterConfirms
      onConfirm={() => {
        setDuplicatePending(null);
        void handleBulkDuplicate(duplicatePending);
      }}
      onClose={() => setDuplicatePending(null)}
    >
      <Trans
        i18nKey="notes:duplicateConfirm.body"
        count={duplicatePending.length}
        values={{ count: duplicatePending.length }}
        components={{ highlight: <span className="font-medium text-pn" /> }}
      />
    </ConfirmModal>
  );
}

/**
 * The confirm for deleting checked tasks.
 */
export function renderDeleteChecked(args: {
  deleteCheckedPending: { note: LocalNote; count: number; } | null;
  t: TFunction<"notes", undefined>;
  setDeleteCheckedPending: Dispatch<SetStateAction<{ note: LocalNote; count: number; } | null>>;
  applyTaskRewrite: (n: LocalNote, rewrite: (id: string, body: string, isGated: (n: LocalNote) => boolean) => Promise<string | null>) => Promise<void>;
}) {
  const { deleteCheckedPending, t, setDeleteCheckedPending, applyTaskRewrite } = args;
  return deleteCheckedPending && (
    <ConfirmModal
      title={t('deleteCheckedTasks.title')}
      confirmLabel={t('common:actions.delete')}
      variant="danger"
      onConfirm={() => {
        const { note } = deleteCheckedPending;
        setDeleteCheckedPending(null);
        void applyTaskRewrite(note, deleteCheckedTasksInNote);
      }}
      onClose={() => setDeleteCheckedPending(null)}
    >
      <Trans
        i18nKey="notes:deleteCheckedTasks.body"
        count={deleteCheckedPending.count}
        values={{ count: deleteCheckedPending.count }}
        components={{ highlight: <span className="font-medium text-pn" /> }}
      />
    </ConfirmModal>
  );
}

/**
 * The confirm for deleting a tag.
 */
export function renderTagConfirm(args: {
  tagConfirm: { type: 'merge' | 'delete' | 'delete-with-notes'; tag: string; targetTag?: string; count: number; skipped?: number; onConfirm: () => void; } | null;
  t: TFunction<"notes", undefined>;
  setTagConfirm: ReturnType<typeof useTagActions>['setTagConfirm'];
  /** The personas among the tag's notes that logins use: a line each. */
  personaLines: { id: string; name: string; logins: number; gatedLogins: number; gated: boolean; titles: string[]; more: number }[];
}) {
  const { tagConfirm, t, setTagConfirm, personaLines } = args;
  return tagConfirm && (() => {
    // Every note behind "delete tag and notes" can be read-only, and
    // then there is nothing left to ask: the modal states the reason
    // and offers one way out instead of a choice.
    const tagTrashBlocked =
      tagConfirm.type === 'delete-with-notes' &&
      tagConfirm.count === 0 &&
      (tagConfirm.skipped ?? 0) > 0;
    const tagTitle =
      tagTrashBlocked ? t('notes:noteRow.readOnly')
      : tagConfirm.type === 'merge' ? t('tagConfirm.mergeTitle')
      : tagConfirm.type === 'delete' ? t('shell:tagsRail.deleteTag')
      : t('shell:tagsRail.deleteTagAndNotes');
    const tagConfirmLabel =
      tagTrashBlocked ? t('bulkTrash.readOnlyAcknowledge')
      : tagConfirm.type === 'merge' ? t('tagConfirm.mergeConfirm')
      : tagConfirm.type === 'delete' ? t('shell:tagsRail.deleteTag')
      : t('common:actions.delete');
    return (
    <ConfirmModal
      title={tagTitle}
      confirmLabel={tagConfirmLabel}
      cancelLabel={tagTrashBlocked ? null : undefined}
      variant={tagConfirm.type === 'delete-with-notes' && !tagTrashBlocked ? 'danger' : 'warning'}
      focusCancel={tagConfirm.type === 'delete-with-notes' && personaLines.length > 0}
      onConfirm={tagTrashBlocked ? () => setTagConfirm(null) : tagConfirm.onConfirm}
      onClose={() => setTagConfirm(null)}
    >
      {tagConfirm.type === 'merge' && (
        <Trans
          i18nKey="notes:tagConfirm.mergeBody"
          count={tagConfirm.count}
          values={{ targetTag: tagConfirm.targetTag, tag: tagConfirm.tag, count: tagConfirm.count }}
          components={{ highlight: <span className="font-medium text-pn" /> }}
        />
      )}
      {tagConfirm.type === 'delete' && (
        <Trans
          i18nKey="notes:tagConfirm.deleteBody"
          count={tagConfirm.count}
          values={{ tag: tagConfirm.tag, count: tagConfirm.count }}
          components={{ highlight: <span className="font-medium text-pn" /> }}
        />
      )}
      {tagConfirm.type === 'delete-with-notes' && !tagTrashBlocked && (
        <>
          <Trans
            i18nKey="notes:tagConfirm.deleteWithNotesBody"
            count={tagConfirm.count}
            values={{ tag: tagConfirm.tag, count: tagConfirm.count }}
            components={{ highlight: <span className="font-medium text-pn" /> }}
          />
          <ReadOnlySkipNotice count={tagConfirm.skipped ?? 0} />
          {personaLines.map((p) => (
            <p key={p.id} className="mt-3">
              {personaTrashLines(p, (titles, more, users, sites) => personaLoginList(t, titles, more, activeLocale(), users, sites)).map((l) => t(l.key, l.opts)).join(' ')}
            </p>
          ))}
        </>
      )}
      {tagTrashBlocked && (
        <Trans
          i18nKey="notes:bulkTrash.readOnlyBlocked"
          count={tagConfirm.skipped ?? 0}
          values={{ count: tagConfirm.skipped ?? 0 }}
          components={{ highlight: <span className="font-medium text-pn" /> }}
        />
      )}
    </ConfirmModal>
    );
  })();
}
