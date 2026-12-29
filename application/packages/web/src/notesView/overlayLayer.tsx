import type { TaskPort } from './useStandalone';
import { isStandaloneType } from '../tasks/standaloneType';
import { lazyModal, lazyPart } from '../chunkLoad';
import { FolderNamesContext } from '../folderNames';
import { CheckInUnitsContext } from '../checkIn';
import { MobileTabsSheet } from './MobileTabsSheet';
import { MediaOverlays } from './MediaOverlays';
import { uploadFailure } from '../uploadFailure';
import { validateAttachment, formatFileSize } from '../attachmentValidation';
import { proUnlocked } from '../demo';
import { PRO_BASE_STORAGE_BYTES } from '../pricing';
import { attachmentLine } from '../fileNames';
import { createNote, getNote, updateNoteFrom } from '../notesRepo';
import { Suspense, type Dispatch, type SetStateAction, type RefObject, type MutableRefObject } from 'react';
import { TemplatesModal, NoteHistoryModal } from './settingsCategories';
import { DrawingVersion } from '../drawing/DrawingItem';
import type { LocalNote } from '../db';
import { withLoginExtras, loginExtrasOf, withCardExtras, cardExtrasOf, withSshExtras, sshExtrasOf, withIdentityExtras, identityExtrasOf, withWifiExtras, wifiExtrasOf, withPersonaExtras, personaExtrasOf, withCustomExtras, customExtrasOf } from '../loginExtras';
import { isValidExpiryDay, vaultExpiryAlertsOf, withVaultExpiry } from '../vaultExpiry';
import { withTrackerContent } from '../editStamp';
import { createNoteVersion, historyGeneration, versionContent, withHistoryWrite } from '../noteVersions';
import { loginPasswordEdit } from '../vaultFormSave';
import { markVersionActivity } from '../imageGC';
import { isLocalTruthOnly } from '../localOnly';
import { keepCurrentText } from '../replacedCopies';
import { trackersEqual } from '../trackerTypes';
import { Snackbar } from '../ui';
import { noteOwnColor, type NoteOwnColor } from '../itemStyles';
import type { useNoteLists } from './useNoteLists';
import type { ListPrefs } from '../listPrefs';
import type { MediaRef } from '../mediaRefs';
import type { Authed, SizeToast } from './shellTypes';
import type { AttachmentStore } from '../attachmentStore';
import type { TFunction } from 'i18next';
import type { useTemplates } from '../templates/useTemplates';
import type { UserSettings } from '../userSettings';
import type { SupabaseClient } from '@notes/shared';
import type { FolderDef } from '../folders';
import type { DayIndex } from '../notesViewUtils';
import type { Alert } from '../schedule';
import type { useCalendarMenus } from './useCalendarMenus';
import type { useShellState } from './useShellState';
import type { useStorageQuota } from './useStorageUsage';
import type { useCalendarItems } from './useCalendarItems';

// Loaded only when creating or inspecting an item right on the Calendar grid.
const CalendarEventModalLazy = lazyModal(() => import('../CalendarEventModal').then((m) => m.default));

const CanvasVersion = lazyPart(() => import('../canvas/CanvasItem').then((m) => m.CanvasVersion));

const DoodleVersion = lazyPart(() => import('../doodle/DoodleItem').then((m) => m.DoodleVersion));

export function renderPhoneTabs(args: {
  shell: ReturnType<typeof useShellState>;
  noteLists: ReturnType<typeof useNoteLists>;
  folderNames: Map<string, string>;
  checkInUnits: { weightUnit: "kg" | "lb"; waterUnit: "glasses" | "l" | "oz"; caffeineUnit: "cups" | "mg"; bloodGlucoseUnit: "mgdL" | "mmolL"; };
  tabsShown: boolean;
  listPrefs: ListPrefs;
  isNoteLocked: (n: LocalNote) => boolean;
  showTab: (id: string) => void;
  closeTab: (id: string) => void;
  closeAllTabs: () => void;
  handleNewTab: () => void;
  setQuickSwitcherQuery: Dispatch<SetStateAction<string | null>>;
}) {
  const {
    shell, noteLists, folderNames, checkInUnits, tabsShown, listPrefs, isNoteLocked, showTab, closeTab, closeAllTabs,
    handleNewTab, setQuickSwitcherQuery,
  } = args;
  const { mobileTabsOpen, selectedId, setQuickSwitcherInTab, setMobileTabsOpen } = shell;
  const { spaceTabs, openTabs } = noteLists;
  return (
    <FolderNamesContext.Provider value={folderNames}>
      <CheckInUnitsContext.Provider value={checkInUnits}>
        <MobileTabsSheet
          open={mobileTabsOpen && !tabsShown}
          tabs={spaceTabs.tabs}
          activeId={selectedId}
          pinnedIds={openTabs.pinnedIds}
          listPrefs={listPrefs}
          isNoteLocked={isNoteLocked}
          onActivate={showTab}
          onCloseTab={closeTab}
          onCloseAll={closeAllTabs}
          onTogglePin={(id) => openTabs.setPinned(id, !openTabs.pinnedIds.has(id))}
          onNewTab={() => void handleNewTab()}
          onFindNote={() => {
            setQuickSwitcherInTab(true);
            setQuickSwitcherQuery('');
          }}
          onClose={() => setMobileTabsOpen(false)}
        />
      </CheckInUnitsContext.Provider>
    </FolderNamesContext.Provider>
  );
}

export function renderMediaOverlays(args: {
  shell: ReturnType<typeof useShellState>;
  storageQuota: ReturnType<typeof useStorageQuota>;
  picturesInFiles: () => MediaRef[];
  auth: Authed;
  attachmentStoreRef: RefObject<AttachmentStore | null>;
  t: TFunction<"notes", undefined>;
  spaceFolderForNew: () => string | null | false;
  refresh: () => Promise<LocalNote[]>;
  runSync: () => Promise<void>;
}) {
  const { shell, storageQuota, picturesInFiles, auth, attachmentStoreRef, t, spaceFolderForNew, refresh, runSync } = args;
  const { setShowUpgrade, setImportToast, setSelectedId } = shell;
  const { viewQuota, refreshStorage } = storageQuota;
  return (
    <MediaOverlays
      getPickerItems={picturesInFiles}
      isPro={auth.isPro}
      onOpenUpgrade={(trigger) => setShowUpgrade({ trigger })}
      onNotify={(message) => {
        setImportToast(message);
        window.setTimeout(() => setImportToast(null), 4000);
      }}
      onSaveNewFile={async (file, signal) => {
        const store = attachmentStoreRef.current;
        if (!store) return { ok: false, error: t('media:viewer.saveToNotesFailed') };
        const v = validateAttachment(
          file,
          proUnlocked(auth.isPro),
          (viewQuota?.maxTotalBytes ?? 0) > PRO_BASE_STORAGE_BYTES,
        );
        if (!v.ok) return { ok: false, error: v.error };
        try {
          const folderId = spaceFolderForNew();
          if (folderId === false) return { ok: false, error: t('media:viewer.saveToNotesFailed') };
          const { uuid, meta, uploaded } = await store.uploadAttachment(file, { signal });
          void uploaded.catch(() => {});
          signal?.throwIfAborted();
          const line = attachmentLine(meta.name, formatFileSize(meta.size), meta.mime, uuid);
          const note = await createNote(meta.name, line, [], undefined, 'file', folderId);
          await refresh();
          signal?.throwIfAborted();
          void runSync();
          setSelectedId(note.id);
          void uploaded.then(() => refreshStorage()).catch(() => {});
          return { ok: true };
        } catch (err) {
          if (signal?.aborted) return { ok: false, error: '' };
          return { ok: false, error: uploadFailure(err, store.inOwnStorageNow()).error };
        }
      }}
    />
  );
}

// A docked picker may stay open across several selections. Use the tab active at each pick.
function templateOptions(templates: ReturnType<typeof useTemplates>, openCreatedTab: (id: string) => void, opts?: { keepOpen?: boolean }) {
  const picker = templates.templatesModal;
  return picker?.mode === 'create' && picker.inNewTab ? { ...opts, onCreated: openCreatedTab } : opts;
}

export function renderTemplatesModal(args: {
  templates: ReturnType<typeof useTemplates>;
  openCreatedTab: (id: string) => void;
  templateNotes: LocalNote[];
  userSettings: UserSettings;
  auth: Authed;
}) {
  const { templates, templateNotes, userSettings, auth, openCreatedTab } = args;
  return templates.templatesModal && (
    <Suspense fallback={null}>
      <TemplatesModal
        key={templates.templatesModal.mode === 'create' ? `${templates.templatesModal.initialTab ?? 'my'}:${templates.templatesModal.initialFilter ?? 'all'}` : 'insert'}
        mode={templates.templatesModal.mode}
        initialFilter={templates.templatesModal.mode === 'create' ? templates.templatesModal.initialFilter : undefined}
        initialTab={templates.templatesModal.mode === 'create' ? templates.templatesModal.initialTab : undefined}
        templates={templateNotes}
        defaultTemplates={userSettings.defaultTemplates}
        isPro={proUnlocked(auth.isPro)}
        onSelectTemplate={(tpl, opts) => {
          const mode = templates.templatesModal?.mode;
          const range = templates.templatesModal?.mode === 'insert' ? templates.templatesModal.range : undefined;
          if (mode === 'insert') void templates.handleInsertTemplate(tpl, range, opts);
          else void templates.handleUseTemplate(tpl, templateOptions(templates, openCreatedTab, opts));
        }}
        onNewTemplate={(targetType, opts) => void templates.handleNewTemplate(targetType, templateOptions(templates, openCreatedTab, opts))}
        onImportTemplates={(files, opts) => void templates.handleImportTemplates(files, templateOptions(templates, openCreatedTab, opts))}
        onAddStarter={(starter, opts) => void templates.handleAddStarter(starter, templateOptions(templates, openCreatedTab, opts))}
        onUseGalleryTemplate={(tpl, opts) => {
          const mode = templates.templatesModal?.mode;
          const range = templates.templatesModal?.mode === 'insert' ? templates.templatesModal.range : undefined;
          void templates.handleUseGalleryTemplate(tpl, { ...templateOptions(templates, openCreatedTab, opts), mode, range });
        }}
        onSaveGalleryTemplate={(tpl, opts) => void templates.handleSaveGalleryTemplate(tpl, templateOptions(templates, openCreatedTab, opts))}
        onEditTemplate={(tpl, opts) => templates.handleEditTemplate(tpl, templateOptions(templates, openCreatedTab, opts))}
        onDuplicateTemplate={(tpl, opts) => void templates.handleDuplicateTemplate(tpl, templateOptions(templates, openCreatedTab, opts))}
        onToggleDefault={templates.toggleTemplateDefault}
        onDeleteTemplate={(tpl) => void templates.handleDeleteTemplate(tpl)}
        onClose={() => templates.setTemplatesModal(null)}
      />
    </Suspense>
  );
}

export function renderNoteHistory(args: {
  taskPort: TaskPort;
  shell: ReturnType<typeof useShellState>;
  historyNote: LocalNote | undefined;
  isNoteLocked: (n: LocalNote) => boolean;
  supabase: SupabaseClient;
  auth: Authed;
  t: TFunction<"notes", undefined>;
  contentHash: (n: LocalNote) => Promise<string>;
  lastVersionHashRef: MutableRefObject<Map<string, string>>;
  restartVersionSession: (id: string) => void;
  patchLocal: (id: string, patch: Partial<LocalNote>, nextUpdatedAt: string, opts?: { edit?: false; }) => void;
  editingBodyRef: MutableRefObject<Map<string, string>>;
  setEditorRevision: Dispatch<SetStateAction<number>>;
  scheduleSync: () => void;
}) {
  const {
    taskPort, shell, historyNote, isNoteLocked, supabase, auth, t, contentHash, lastVersionHashRef, restartVersionSession, patchLocal,
    editingBodyRef, setEditorRevision, scheduleSync,
  } = args;
  const { setHistoryForNoteId, setSettingsCategory, setShowSettings, selectedId } = shell;
  return historyNote && (!isStandaloneType(historyNote.type) || taskPort.open) && !isNoteLocked(historyNote) && (
    <NoteHistoryModal
      key={historyNote.id}
      taskContext={isStandaloneType(historyNote.type) ? { row: historyNote, port: taskPort } : undefined}
      noteId={historyNote.id}
      noteType={historyNote.type}
      drawingVersion={(body) => <DrawingVersion body={body} />}
      canvasVersion={(body) => <Suspense fallback={null}><CanvasVersion body={body} /></Suspense>}
      doodleVersion={(body) => <Suspense fallback={null}><DoodleVersion body={body} /></Suspense>}
      supabase={supabase}
      encryptionKey={auth.encryptionKey}
      serverHistory={proUnlocked(auth.isPro)}
      onClose={() => setHistoryForNoteId(null)}
      onOpenSync={() => { setHistoryForNoteId(null); setSettingsCategory('me'); setShowSettings(true); }}
      onHistoryCleared={() => {
        restartVersionSession(historyNote.id);
        lastVersionHashRef.current.delete(historyNote.id);
      }}
      onRestore={async (v) => {
        const id = historyNote.id;
        const task = isStandaloneType(historyNote.type);
        const server = proUnlocked(auth.isPro) && !isLocalTruthOnly();
        const generation = server ? await historyGeneration(id) : null;
        const current = await getNote(id);
        if (!current || current.type !== historyNote.type || v.noteId !== id || (task !== isStandaloneType(v.type))) {
          throw new Error(t('billing:history.restoreFailed'));
        }
        // A read-only note takes no restore (updateNote refuses its text),
        // so the dialog stays open and says why rather than closing on a
        // restore that did not happen.
        if (current.locked === 1) throw new Error(t('shell:noteOptionsMenu.readOnlyDescription'));
        // A login's extras come back only from a version that recorded
        // them; an older version leaves the current ones as they are.
        // A journal entry's tracker values come back the same way, and
        // its date and schedule stay what they are now.
        const edit = loginPasswordEdit(current, v.body);
        const patchFor = (n: LocalNote) => {
          const trackers = n.type === 'login' && v.login !== undefined
            ? withLoginExtras(n.trackers, loginExtrasOf({ login: v.login }))
            : n.type === 'card' && v.card !== undefined
              ? withCardExtras(n.trackers, cardExtrasOf({ card: v.card }))
              : n.type === 'ssh-key' && v.ssh !== undefined
                ? withSshExtras(n.trackers, sshExtrasOf({ ssh: v.ssh }))
                : n.type === 'identity' && v.identity !== undefined
                  ? withIdentityExtras(n.trackers, identityExtrasOf({ identity: v.identity }))
                  : n.type === 'wifi' && v.wifi !== undefined
                    ? withWifiExtras(n.trackers, wifiExtrasOf({ wifi: v.wifi }))
                  : n.type === 'persona' && v.persona !== undefined
                    ? withPersonaExtras(n.trackers, personaExtrasOf({ persona: v.persona }))
                    : n.type === 'custom' && (v.custom !== undefined || v.vaultExpiry !== undefined || v.vaultExpiryAlerts !== undefined)
                      ? (() => {
                          let next = v.custom !== undefined ? withCustomExtras(n.trackers, customExtrasOf({ custom: v.custom })) : { ...n.trackers };
                          if (v.vaultExpiry !== undefined || v.vaultExpiryAlerts !== undefined) {
                            const day = isValidExpiryDay(v.vaultExpiry) ? v.vaultExpiry : null;
                            const alerts = v.vaultExpiryAlerts === null
                              ? null
                              : v.vaultExpiryAlerts !== undefined
                                ? (vaultExpiryAlertsOf({ vaultExpiryAlerts: v.vaultExpiryAlerts }) ?? null)
                                : undefined;
                            next = withVaultExpiry(next, {
                              ...(v.vaultExpiry !== undefined ? { day } : {}),
                              ...(alerts !== undefined ? { alerts } : {}),
                            });
                          }
                          return next;
                        })()
                    : n.type === 'journal' && v.trackers !== undefined
                    ? withTrackerContent(n.trackers, v.trackers)
                    : undefined;
          return { title: v.title, body: edit.body, tags: v.tags, ...(trackers ? { trackers } : {}) };
        };
        let restored: LocalNote | undefined;
        if (task) {
          const { previewContent } = await import('../tasks/taskHistory');
          const { sameTaskRevision } = await import('../tasks/standaloneProjection');
          const access = taskPort.scope.access();
          if (!access?.canRead(current) || !sameTaskRevision(current, historyNote) || current.archived || current.trashed ||
            current.deleted) throw new Error(t('shell:standalone.changed'));
          try { restored = previewContent(current, v); } catch { /* Show the review message below. */ }
          if (!restored) throw new Error(t('shell:standalone.versionConflict'));
        } else {
          restored = { ...current, ...patchFor(current) };
        }
        if ((await contentHash(restored)) === (await contentHash(current))) return;
        // Save the current state as a version first, whatever the editing
        // session says, and stop if that fails: a restore must never be
        // the only copy of what it replaces. The restored state may be the
        // oldest version, which that save just pushed past the cap, so the
        // next edit starts a new editing session and saves it again.
        const isLocalCopy = v.id.startsWith('replaced:');
        const keepOpts = v.localReason === 'totp' ? { by: 'totp' as const } : undefined;
        if (generation !== null) {
          const snap = await withHistoryWrite(id, () => createNoteVersion(supabase, auth.pubkey, auth.encryptionKey, edit.snapshot ?? current, undefined, generation));
          if (snap.ok) {
            markVersionActivity();
            lastVersionHashRef.current.set(id, await contentHash(current));
          } else if (isLocalCopy && snap.code !== 'retired' && snap.code !== 'pending_delete') {
            // A local copy (e.g. saved before a 2FA change) can be restored
            // offline or before the note's first sync reaches the server:
            // keep the current state locally so nothing is lost.
            await keepCurrentText(current, undefined, keepOpts);
          } else {
            throw new Error(t('billing:history.restoreSnapshotFailed'));
          }
        } else {
          // No server history: the current text stays on this device
          // beside the copy it is restored from (replacedCopies.ts).
          await keepCurrentText(current, undefined, keepOpts);
        }
        if (task) {
          try {
            await taskPort.change([current], { kind: 'version', version: v });
            restartVersionSession(id);
          } catch {
            throw new Error(t('shell:standalone.changed'));
          }
          return;
        }
        // Compare again inside the write. A concurrent pull can replace
        // fields the pre-restore snapshot never saw.
        // A journal's schedule and location survive a restore. They can
        // change during the upload without invalidating the saved text.
        const replaced = (n: LocalNote) => n.type === 'journal'
          ? versionContent({ ...n, trackers: undefined })
          : versionContent(n);
        const journalValues = (n: LocalNote) => withTrackerContent(undefined, n.trackers ?? {});
        const patch = await updateNoteFrom(id, (row) =>
          row.type === current.type && replaced(row) === replaced(current)
            && (row.type !== 'journal' || trackersEqual(journalValues(row), journalValues(current)))
            ? patchFor(row)
            : null,
        );
        if (!patch) throw new Error(t('billing:history.restoreFailed'));
        restartVersionSession(id);
        patchLocal(id, patch, new Date().toISOString());
        // Remount the open editor or vault item so it shows the restored
        // content, and drop any buffered body so a later flush cannot
        // write the pre-restore text back. A vault form's unsaved draft
        // goes with the remount.
        if (selectedId === id) {
          editingBodyRef.current.delete(id);
          setEditorRevision((r) => r + 1);
        }
        scheduleSync();
      }}
    />
  );
}

export function renderSizeToast(args: {
  shell: ReturnType<typeof useShellState>;
  t: TFunction<"notes", undefined>;
  undoSplit: (toast: Extract<SizeToast, { kind: 'split'; }>) => Promise<void>;
  notes: LocalNote[];
  handleSplitNote: (n: LocalNote) => Promise<void>;
}) {
  const { shell, t, undoSplit, notes, handleSplitNote } = args;
  const { sizeToast, sizeToastTimer, setSizeToast } = shell;
  return sizeToast && (
    <Snackbar
      actionLabel={sizeToast.kind === 'split' ? t('editor.undo') : t('split.action')}
      onAction={() => {
        const current = sizeToast;
        window.clearTimeout(sizeToastTimer.current);
        setSizeToast(null);
        if (current.kind === 'split') {
          void undoSplit(current);
          return;
        }
        const n = notes.find((x) => x.id === current.noteId);
        if (n) void handleSplitNote(n);
      }}
    >
      {sizeToast.kind === 'split'
        ? t('split.done', { title: sizeToast.title })
        : t('split.overLimit', { title: sizeToast.title || t('common:state.untitled') })}
    </Snackbar>
  );
}

export function renderCalendarModal(args: {
  navigateToNoteByTitle: (target: string, sourceNoteId: string) => void;
  shell: ReturnType<typeof useShellState>;
  calendarItems: ReturnType<typeof useCalendarItems>;
  liveNotes: LocalNote[];
  userSettings: UserSettings;
  spaceFolderList: FolderDef[];
  foldersUnlocked: boolean;
  calendarDays: DayIndex;
  calendarDefaults: { timed: Alert[]; allDay: Alert[]; };
  auth: Authed;
  setNoteColor: (noteId: string, color: NoteOwnColor | null) => void;
  calendarActions: ReturnType<typeof useCalendarMenus>['calendarActions'];
  requestTrash: (ids: string[], ask?: boolean) => void;
}) {
  const {
    shell, calendarItems, liveNotes, userSettings, spaceFolderList, foldersUnlocked, calendarDays, calendarDefaults, auth,
    setNoteColor, calendarActions, requestTrash, navigateToNoteByTitle,
  } = args;
  const { calendarModal, setShowUpgrade, setCalendarModal } = shell;
  const { createFromCalendarModal, saveCalendarItemContent, openCalendarItem } = calendarItems;
  return calendarModal && (() => {
    const edited = calendarModal.mode === 'edit' ? liveNotes.find((n) => n.id === calendarModal.id) ?? null : null;
    if (calendarModal.mode === 'edit' && !edited) return null;
    const rawLookColor = edited ? noteOwnColor(userSettings.itemStyles, edited.id) : null;
    const initialColor = rawLookColor && rawLookColor !== 'none' ? rawLookColor : null;
    return (
      <Suspense fallback={null}>
        <CalendarEventModalLazy
          state={calendarModal}
          item={edited}
          initialColor={initialColor}
          folders={spaceFolderList}
          foldersUnlocked={foldersUnlocked}
          calendarDays={calendarDays}
          calendarDefaults={calendarDefaults}
          isPro={auth.isPro}
          alertsUnlocked={proUnlocked(auth.isPro)}
          onUpgrade={() => setShowUpgrade({ trigger: 'alerts' })}
          onClose={() => setCalendarModal(null)}
          onCreate={createFromCalendarModal}
          onSaveContent={saveCalendarItemContent}
          onSetColor={(id, color) => setNoteColor(id, color)}
          onEditSchedule={calendarActions.edit}
          onDeleteEvent={(n, occurrence, wasRepeating) => {
            const trash = () => requestTrash([n.id]);
            const series = calendarModal.mode === 'edit' ? calendarModal.wasRepeating ?? wasRepeating : wasRepeating;
            if (!calendarActions.deleteOccurrence(n.id, occurrence, trash, undefined, series)) trash();
          }}
          onOpenFull={openCalendarItem}
          onOpenNoteLink={navigateToNoteByTitle}
        />
      </Suspense>
    );
  })();
}
